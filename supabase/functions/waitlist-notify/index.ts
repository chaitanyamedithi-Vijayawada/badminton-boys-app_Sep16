import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { refuseUnlessTrusted } from "../_shared/security.ts";
import { clubClient, clubIdsFor, type ClubClient } from "../_shared/clubs.ts";
import { hasSavedPlayDays, readPlayDays, readTimeZone, wallClockNow, upcomingWeekKey, sessionLabel, type PlayDay } from "../_shared/schedule.ts";

const service = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const SEND_NOTIFICATION_URL = `${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`;
// Calls to other functions use the service role key: send-notification and
// send-email refuse the public anon key.
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;


// Waitlist math - mirrors src/lib/waitlist.ts exactly.
const MAX_COURTS = 4;
const BASE_PER_COURT = 4;
const EXTRA_PER_COURT = 1;
function capacityFor(courts: number): number { return courts * (BASE_PER_COURT + EXTRA_PER_COURT); }
function courtsOpenFor(total: number): number {
  return Math.min(Math.max(1, Math.floor(total / BASE_PER_COURT)), MAX_COURTS);
}
interface Attendee { name: string; isGuest: boolean; votedAt: string; }
function computeWaitlist(attendees: Attendee[]): { accepted: Attendee[]; waitlisted: Attendee[] } {
  const ordered = [...attendees].sort((a, b) => {
    const ta = a.votedAt || '￿';
    const tb = b.votedAt || '￿';
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
  const total = ordered.length;
  const capacity = capacityFor(courtsOpenFor(total));
  const acceptedCount = Math.min(total, capacity);
  return { accepted: ordered.slice(0, acceptedCount), waitlisted: ordered.slice(acceptedCount) };
}

// courts_booked (0/missing = off) vs the courts the players need. The admins'
// push carries no venue details; Home shows the ready-made email/text.
// Remembered per session id in settings.court_alert_<day> = "<week>:<courts>",
// so each new court count alerts once and the key never piles up.
async function alertExtraCourt(
  supabase: ClubClient, settings: Record<string, string>, pd: PlayDay, all: PlayDay[],
  week: string, total: number, dryRun: boolean,
): Promise<string | null> {
  const booked = Math.floor(Number(settings['courts_booked']));
  if (!Number.isFinite(booked) || booked <= 0) return null;
  const needed = courtsOpenFor(total);
  if (needed <= booked) return null;
  const key = `court_alert_${pd.id}`;
  const [lastWeek, lastCourts] = (settings[key] ?? '').split(':');
  if (lastWeek === week && Number(lastCourts) >= needed) return null;
  if (dryRun) return `would alert: ${total} going, need ${needed}, booked ${booked}`;
  const label = sessionLabel(pd, all);
  try {
    await fetch(SEND_NOTIFICATION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SERVICE_KEY}`, 'apikey': SERVICE_KEY },
      body: JSON.stringify({
        headings: { en: `🏸 Need court ${needed} for ${label}` },
        contents: { en: `${total} going and you book ${booked}. Open Home to ask the venue for another court.` },
        to: { admins: true },
        club_id: supabase.clubId,
      }),
    });
  } catch (e) {
    console.warn('waitlist-notify court alert error', String(e));
    return null;
  }
  await supabase.from('settings').upsert({ key, value: `${week}:${needed}` }, { onConflict: 'key' });
  return `alerted: ${total} going, need ${needed}, booked ${booked}`;
}

// By player id: names repeat across clubs.
async function pushToPlayer(clubId: string | null, playerId: string | undefined, playerName: string, title: string, message: string) {
  if (!playerId) return;
  try {
    await fetch(SEND_NOTIFICATION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SERVICE_KEY}`, 'apikey': SERVICE_KEY },
      body: JSON.stringify({
        headings: { en: title },
        contents: { en: message },
        kind: 'waitlist',
        to: { player_id: playerId },
        club_id: clubId,
      }),
    });
  } catch (e) {
    console.warn('waitlist-notify push error for', playerName, String(e));
  }
}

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

// One club: its own play days, time zone, RSVPs and waitlist.
async function runForClub(supabase: ClubClient, dryRun: boolean) {
  {
    const { data: settingRows } = await supabase.from('settings').select('key, value');
    const settings: Record<string, string> = {};
    (settingRows ?? []).forEach((s: { key: string; value: string }) => { settings[s.key] = s.value; });

    const results: Record<string, unknown>[] = [];

    // Every weekly session (Admin → Play days; default Sat + Wed).
    // A new group with no saved play days has no weekly sessions yet.
    const playDays = hasSavedPlayDays(settings) ? readPlayDays(settings) : [];
    const nowWall = wallClockNow(readTimeZone(settings));

    for (const pd of playDays) {
      const day = pd.id;
      const week = upcomingWeekKey(pd, nowWall);

      const cancelled = settings[`cancelled_${day}`] === 'true';
      const locked = settings[`voting_locked_${day}`] === 'true'
        || (day === 'wednesday' && settings['voting_locked_tuesday'] === 'true');
      if (cancelled || locked) { results.push({ day, week, skipped: cancelled ? 'cancelled' : 'locked' }); continue; }

      const { data: rsvpRows } = await supabase
        .from('rsvps').select('player_id, player_name, voted_at')
        .eq('week', week).eq('day', day).eq('status', 'going');
      const { data: guestRows } = await supabase
        .from('guests').select('brought_by, friends, created_at')
        .eq('week', week).eq('day', day);

      const tsByName: Record<string, string> = {};
      const idByName: Record<string, string> = {};
      const members: Attendee[] = (rsvpRows ?? []).map((r: { player_id: string | null; player_name: string; voted_at: string | null }) => {
        tsByName[r.player_name] = r.voted_at ?? '';
        if (r.player_id) idByName[r.player_name] = r.player_id;
        return { name: r.player_name, isGuest: false, votedAt: r.voted_at ?? '' };
      });
      const guests: Attendee[] = [];
      (guestRows ?? []).forEach((g: { brought_by: string; friends: string; created_at: string }) => {
        let friends: { name: string }[] = [];
        try { friends = JSON.parse(g.friends); } catch { /* ignore */ }
        // Order guests by their own add-time (guests.created_at), matching the
        // client's lib/waitlist.ts; fall back to the host's vote time if absent.
        friends.forEach(f => guests.push({
          name: f.name, isGuest: true, votedAt: g.created_at || (tsByName[g.brought_by] ?? ''),
        }));
      });

      const { accepted, waitlisted } = computeWaitlist([...members, ...guests]);

      // More players than the courts the group books (Admin → Group → Venue):
      // tell the admins once per session and court count. They send the
      // request to the venue themselves from Home (never automatic).
      const courtAlert = await alertExtraCourt(supabase, settings, pd, playDays, week, members.length + guests.length, dryRun);
      if (courtAlert) results.push({ day, week, courtAlert });
      const acceptedMembers = accepted.filter(a => !a.isGuest).map(a => a.name);
      const waitlistedMembers = waitlisted.filter(a => !a.isGuest).map(a => a.name);

      const { data: prev } = await supabase
        .from('waitlist_state').select('accepted, waitlisted')
        .eq('week', week).eq('day', day).maybeSingle();

      if (!prev) {
        if (!dryRun) {
          await supabase.from('waitlist_state').upsert(
            { week, day, accepted: acceptedMembers, waitlisted: waitlistedMembers, updated_at: new Date().toISOString() },
            { onConflict: 'week,day' });
        }
        results.push({ day, week, baseline: true, accepted: acceptedMembers, waitlisted: waitlistedMembers });
        continue;
      }

      const prevAccepted = new Set<string>(prev.accepted ?? []);
      const prevWaitlisted = new Set<string>(prev.waitlisted ?? []);
      const promoted = acceptedMembers.filter(n => prevWaitlisted.has(n));
      const demoted = waitlistedMembers.filter(n => prevAccepted.has(n));

      if (dryRun) {
        results.push({ day, week, promoted, demoted, accepted: acceptedMembers, waitlisted: waitlistedMembers });
        continue;
      }

      const label = sessionLabel(pd, playDays);
      await Promise.all([
        ...promoted.map(n => pushToPlayer(supabase.clubId, idByName[n], n, "🏸 You're in!",
          `A spot opened up — you're off the waitlist for ${label}'s session.`)),
        ...demoted.map(n => pushToPlayer(supabase.clubId, idByName[n], n, '📋 Moved to the waitlist',
          `${label}'s lineup changed and a court closed — you're back on the waitlist for now.`)),
      ]);

      await supabase.from('waitlist_state').upsert(
        { week, day, accepted: acceptedMembers, waitlisted: waitlistedMembers, updated_at: new Date().toISOString() },
        { onConflict: 'week,day' });

      results.push({ day, week, promoted, demoted });
    }

    return results;
  }
}
