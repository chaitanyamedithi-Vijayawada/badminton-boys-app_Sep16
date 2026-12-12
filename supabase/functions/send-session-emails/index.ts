import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { refuseUnlessTrusted } from "../_shared/security.ts";
import { clubClient, clubIdsFor, type ClubClient } from "../_shared/clubs.ts";
import { readPlayDays, playDayFor, formatTimeRange } from "../_shared/schedule.ts";
import { readPaymentConfig, isDropIn } from "../_shared/payments.ts";

const service = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const SEND_EMAIL_URL = `${Deno.env.get('SUPABASE_URL')}/functions/v1/send-email`;
// Calls to other functions use the service role key: send-notification and
// send-email refuse the public anon key.
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

// Auto-sends the summary email for a regular (weekly play-day) session once
// it has been finalized (by finalize-regular-sessions, the client, or the admin
// "Log past session" tool). This ONLY emails — it never finalizes or charges,
// so balances stay owned entirely by the finalize path. Dedup via
// session_emails_sent (keyed by completed_sessions.id) guarantees one send per
// session; history is pre-seeded so only sessions finalized from now on are
// ever emailed.
//
// A session is marked "emailed" ONLY when every eligible recipient's send
// actually succeeded (or there were no emails on file). If any send fails
// (e.g. Resend hiccup), the row is left unmarked so the next run retries,
// instead of silently recording a send that never landed.

const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

Deno.serve(async (req: Request) => {
  // Only the scheduled job (cron secret), other functions and unlocked admins.
  const refused = await refuseUnlessTrusted(req);
  if (refused) return refused;
  let dryRun = false;
  try { dryRun = (await req.json())?.dryRun === true; } catch { /* cron: empty body */ }

  try {
    const clubs: Record<string, unknown> = {};
    for (const clubId of await clubIdsFor(req)) {
      clubs[clubId ?? 'default'] = await runForClub(clubClient(service, clubId), dryRun);
    }
    return new Response(JSON.stringify({ success: true, dryRun, clubs }),
      { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } });
  }
});

// One club's finalized sessions that still need their summary email.
async function runForClub(supabase: ClubClient, dryRun: boolean): Promise<unknown> {
  {
    // Candidate sessions: regular, finalized, not yet emailed. Window to the last
    // 7 days as a belt-and-suspenders guard on top of the dedup table.
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: sessions, error: sessErr } = await supabase
      .from('completed_sessions')
      .select('*')
      .eq('is_extra', false)
      .gte('created_at', sevenDaysAgo)
      .order('created_at', { ascending: true });
    if (sessErr) throw sessErr;

    const { data: sentRows } = await supabase.from('session_emails_sent').select('session_id');
    const alreadySent = new Set((sentRows ?? []).map((r: { session_id: number }) => Number(r.session_id)));

    const pending = (sessions ?? []).filter((s: { id: number }) => !alreadySent.has(Number(s.id)));
    if (pending.length === 0) {
      return 'No sessions pending emails';
    }

    // Settings (for session times) + balances (from the full ledger).
    const { data: settingRows } = await supabase.from('settings').select('key, value');
    const settings: Record<string, string> = {};
    (settingRows ?? []).forEach((s: { key: string; value: string }) => { settings[s.key] = s.value; });

    const { data: playerRows } = await supabase.from('players').select('id, name, email');
    const nameToId: Record<string, string> = {};
    const nameToEmail: Record<string, string> = {};
    (playerRows ?? []).forEach((p: { id: string | number; name: string; email?: string | null }) => {
      nameToId[p.name] = String(p.id);
      if (p.email) nameToEmail[p.name] = p.email;
    });

    // One row per player from the player_balances view (a plain select of
    // transactions stops at 1,000 rows and showed wrong balances).
    const { data: balRows, error: balErr } = await supabase.from('player_balances').select('player_id, balance');
    if (balErr) throw balErr;
    const balanceMap: Record<string, number> = {};
    (balRows ?? []).forEach((b: { player_id: string | number | null; balance: number }) => {
      if (b.player_id != null) balanceMap[String(b.player_id)] = Number(b.balance);
    });

    const results: Record<string, unknown>[] = [];
    const payCfg = readPaymentConfig(settings);
    const payMode = payCfg.mode;

    for (const cs of pending) {
      const day: string = cs.day;
      const sessionPlayers: string[] = cs.players ?? [];
      const sessionGuests: { name: string; brought_by?: string }[] = cs.guests ?? [];
      const perPerson = Number(cs.per_person);
      const sessionDate = cs.session_date ?? '';

      // Times from Admin → Play days (a removed play day just shows no time).
      const pd = playDayFor(readPlayDays(settings), day);
      const sessionTime = pd ? formatTimeRange(pd) : '';

      const hoursPlayed = cs.courts_count * (cs.session_hours ?? 2);
      const allPlayers = [...sessionPlayers, ...sessionGuests.map(g => g.name)];
      // Drop-in players pay on their own: no charge, so no charge email.
      const chargedPlayers = sessionPlayers.filter(n => !isDropIn(payCfg, nameToId[n]));

      // dryRun: report who would be emailed; never claim or send.
      if (dryRun) {
        results.push({ session_id: cs.id, week: cs.week, day, would_email: chargedPlayers.filter(n => !!nameToEmail[n]) });
        continue;
      }

      // What each player was actually charged for this session (club payment
      // rules can mean a fixed price, no guest charge, or no charge at all).
      const { data: sessionTxns } = await supabase
        .from('transactions').select('player_id, amount')
        .eq('session_id', String(cs.id)).eq('type', 'match_charge');
      const chargedById: Record<string, number> = {};
      (sessionTxns ?? []).forEach((t: { player_id: string | number | null; amount: number }) => {
        if (t.player_id != null) chargedById[String(t.player_id)] = (chargedById[String(t.player_id)] ?? 0) - Number(t.amount);
      });
      // Finalize writes the session row first and its charges a moment later.
      // If the charges aren't there yet, leave it for the next run.
      if (payMode !== 'off' && chargedPlayers.length > 0 && (sessionTxns ?? []).length === 0) {
        results.push({ session_id: cs.id, day, skipped: 'charges_not_written_yet' });
        continue;
      }

      // Atomically CLAIM this session BEFORE sending. session_emails_sent has a
      // PRIMARY KEY on session_id, so when the finalize trigger and the cron
      // both fire in the same minute, only ONE wins this insert — the other
      // gets an empty result and skips. This is what prevents duplicate sends
      // (the old check-then-insert let both runs pass the check and send).
      const { data: claim } = await supabase
        .from('session_emails_sent')
        .upsert({ session_id: cs.id, recipients: 0 }, { onConflict: 'session_id', ignoreDuplicates: true })
        .select();
      if (!claim || claim.length === 0) {
        results.push({ session_id: cs.id, day, skipped: 'already_claimed' });
        continue;
      }

      let eligible = 0;
      let sent = 0;
      let failed = 0;

      // A club with payments off gets no charge emails.
      for (const name of payMode === 'off' ? [] : chargedPlayers) {
        const email = nameToEmail[name];
        if (!email) continue;
        eligible++;
        const guestCount = sessionGuests.filter(g => g.brought_by === name).length;
        const totalDeducted = Math.round((chargedById[nameToId[name]] ?? 0) * 100) / 100;
        const newBalance = balanceMap[nameToId[name]] ?? 0;
        const oldBalance = newBalance + totalDeducted;

        try {
          const res = await fetch(SEND_EMAIL_URL, {
            method: 'POST',
            headers: { 'Authorization': `Bearer ${SERVICE_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              type: 'session',
              club_id: supabase.clubId,
              to: email,
              playerName: name,
              day,
              week: cs.week,
              sessionDate,
              sessionTime,
              hoursPlayed,
              courtsCount: cs.courts_count,
              playersCount: cs.players_count,
              perPerson,
              guestCount,
              totalDeducted,
              oldBalance,
              newBalance,
              allPlayers,
            }),
          });
          if (res.ok) sent++;
          else { failed++; console.error('send-session-emails: send-email rejected for', name, res.status); }
        } catch (e) {
          failed++;
          console.error('send-session-emails: send-email threw for', name, e);
        }
        await sleep(300); // stay under Resend's 5 req/sec free-tier cap
      }

      // Record the real recipient count. If NOBODY got it (total failure),
      // release the claim so a later run retries; otherwise keep the claim so
      // the session is never emailed again.
      if (sent === 0 && eligible > 0) {
        await supabase.from('session_emails_sent').delete().eq('session_id', cs.id);
        results.push({ session_id: cs.id, week: cs.week, day, eligible, sent, failed, released: true });
      } else {
        await supabase.from('session_emails_sent').update({ recipients: sent }).eq('session_id', cs.id);
        results.push({ session_id: cs.id, week: cs.week, day, eligible, sent, failed });
      }
    }

    return results;
  }
}
