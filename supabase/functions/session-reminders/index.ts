import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { refuseUnlessTrusted } from "../_shared/security.ts";
import { clubClient, clubIdsFor, type ClubClient } from "../_shared/clubs.ts";
import {
  hasSavedPlayDays, readPlayDays, readTimeZone, wallClockNow, upcomingWeekKey, sessionDateForWeek,
  cutoffAt, wallToInstantMs, sessionLabel, formatClock, formatTimeRange, ymd,
  sessionStartAt, dayLabel,
} from "../_shared/schedule.ts";

const service = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
);

const SEND_NOTIFICATION_URL = `${Deno.env.get('SUPABASE_URL')}/functions/v1/send-notification`;
// Calls to other functions use the service role key: send-notification and
// send-email refuse the public anon key.
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const REMINDER_LEAD_MS = 2 * 60 * 60 * 1000; // "cancel by" alert: 2h before the withdraw cutoff
// "See you tomorrow" alert: about a day before the session starts. Cron runs
// every 15 min; the wide window means a missed run still sends (once).
const DAY_BEFORE_MS = 24 * 60 * 60 * 1000;
const DAY_BEFORE_WINDOW_MS = 12 * 60 * 60 * 1000;

type AlertKind = 'reminder' | 'cancel_by';

type Who = { id: string; name: string };

// Send a single targeted push via send-notification, by player id (names
// repeat across clubs).
async function pushToPlayer(clubId: string | null, who: Who, title: string, message: string, kind: AlertKind) {
  try {
    await fetch(SEND_NOTIFICATION_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${SERVICE_KEY}`, 'apikey': SERVICE_KEY },
      body: JSON.stringify({
        headings: { en: title },
        contents: { en: message },
        kind,
        to: { player_id: who.id },
        club_id: clubId,
      }),
    });
  } catch (e) {
    console.warn('session-reminders push error for', who.name, String(e));
  }
}

// Recipients = every non-archived player EXCEPT those who voted 'skip' for this
// week/day (i.e. non-voters + "going" voters).
async function recipientsFor(supabase: ClubClient, week: string, day: string): Promise<Who[]> {
  const [{ data: players }, { data: skips }] = await Promise.all([
    supabase.from('players').select('id, name').or('archived.is.null,archived.eq.false'),
    supabase.from('rsvps').select('player_name').eq('week', week).eq('day', day).eq('status', 'skip'),
  ]);
  const skipSet = new Set((skips ?? []).map((r: { player_name: string }) => r.player_name));
  return (players ?? []).filter((p: Who) => !skipSet.has(p.name));
}

async function alreadySent(supabase: ClubClient, key: string): Promise<boolean> {
  const { data } = await supabase.from('reminders_sent').select('reminder_key').eq('reminder_key', key).maybeSingle();
  return !!data;
}

Deno.serve(async (req: Request) => {
  // Only the scheduled job (cron secret), other functions and unlocked admins.
  const refused = await refuseUnlessTrusted(req);
  if (refused) return refused;
  let dryRun = false;
  try {
    const body = await req.json();
    dryRun = body?.dryRun === true;
  } catch { /* cron sends an empty body */ }

  try {
    const nowMs = Date.now();
    const clubs: Record<string, unknown> = {};
    for (const clubId of await clubIdsFor(req)) {
      clubs[clubId ?? 'default'] = await runForClub(clubClient(service, clubId), nowMs, dryRun);
    }
    return new Response(JSON.stringify({ success: true, dryRun, clubs }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
      status: 500, headers: { 'Content-Type': 'application/json' },
    });
  }
});

// One club's reminders. Each club has its own play days, time zone and
// players; reminder keys are per club (reminders_sent has club_id).
async function runForClub(supabase: ClubClient, nowMs: number, dryRun: boolean) {
  {

    // Settings map for cancelled / voting-locked gates.
    const { data: settingRows } = await supabase.from('settings').select('key, value');
    const settings: Record<string, string> = {};
    (settingRows ?? []).forEach((s: { key: string; value: string }) => { settings[s.key] = s.value; });

    const results: Record<string, unknown>[] = [];

    // Regular weekly sessions (Admin → Play days; default Sat + Wed).
    // Each cancel-by alert goes out 2 h before that session's withdraw cutoff, in
    // the club's time zone.
    const tz = readTimeZone(settings);
    // A new group with no saved play days has no weekly sessions yet.
    const playDays = hasSavedPlayDays(settings) ? readPlayDays(settings) : [];
    const nowWall = wallClockNow(tz, nowMs);

    for (const pd of playDays) {
      const weekKey = upcomingWeekKey(pd, nowWall);
      const cutoffWall = cutoffAt(sessionDateForWeek(weekKey, pd.id), pd);
      const cutoffMs = wallToInstantMs(cutoffWall, tz);
      const reminderMs = cutoffMs - REMINDER_LEAD_MS;
      const key = `${pd.id}-${weekKey}`;

      const cancelled = settings[`cancelled_${pd.id}`] === 'true';
      const locked = settings[`voting_locked_${pd.id}`] === 'true'
        || (pd.id === 'wednesday' && settings['voting_locked_tuesday'] === 'true');

      const inWindow = nowMs >= reminderMs && nowMs < cutoffMs;

      if (!dryRun) {
        if (cancelled || locked) continue;
        if (!inWindow) continue;
        if (await alreadySent(supabase, key)) continue;
      }

      const recipients = await recipientsFor(supabase, weekKey, pd.id);

      if (dryRun) {
        results.push({ day: pd.id, week: weekKey, key, cancelled, locked, inWindow, reminderAt: new Date(reminderMs).toISOString(), cutoffAt: new Date(cutoffMs).toISOString(), recipients });
        continue;
      }

      const when = ymd(cutoffWall) === ymd(nowWall) ? 'today' : 'tomorrow';
      const title = '⏰ Cancel-by in 2 hours';
      const message = `${sessionLabel(pd, playDays)}: changes close at ${formatClock(pd.cutoffTime)} ${when}. Vote now, or cancel if your plans changed.`;
      await Promise.all(recipients.map(n => pushToPlayer(supabase.clubId, n, title, message, 'cancel_by')));

      await supabase.from('reminders_sent').insert({ reminder_key: key, recipients: recipients.length });
      results.push({ day: pd.id, week: weekKey, sent: recipients.length });
    }

    // "See you tomorrow": a day before each weekly session, tell the players
    // who said they're going whether they're in or on the waitlist. The
    // in/waitlist split comes from waitlist_state, which waitlist-notify keeps
    // fresh every few minutes; without it everyone going gets the plain text.
    for (const pd of playDays) {
      const weekKey = upcomingWeekKey(pd, nowWall);
      const startMs = wallToInstantMs(sessionStartAt(sessionDateForWeek(weekKey, pd.id), pd), tz);
      const sendFrom = startMs - DAY_BEFORE_MS;
      const inWindow = nowMs >= sendFrom && nowMs < sendFrom + DAY_BEFORE_WINDOW_MS;
      const key = `daybefore-${pd.id}-${weekKey}`;
      const cancelled = settings[`cancelled_${pd.id}`] === 'true';

      if (!dryRun) {
        if (cancelled || !inWindow) continue;
        if (await alreadySent(supabase, key)) continue;
      }

      const [{ data: going }, { data: state }] = await Promise.all([
        supabase.from('rsvps').select('player_id, player_name').eq('week', weekKey).eq('day', pd.id).eq('status', 'going'),
        supabase.from('waitlist_state').select('waitlisted').eq('week', weekKey).eq('day', pd.id).maybeSingle(),
      ]);
      const goingPlayers: Who[] = (going ?? []).filter((r: { player_id: string | null }) => r.player_id)
        .map((r: { player_id: string; player_name: string }) => ({ id: r.player_id, name: r.player_name }));
      const goingNames = goingPlayers.map(p => p.name);
      const waitlisted: string[] = (state?.waitlisted as string[] | null) ?? [];

      if (dryRun) {
        results.push({ dayBefore: pd.id, week: weekKey, key, cancelled, inWindow, sendAt: new Date(sendFrom).toISOString(), going: goingNames, waitlisted });
        continue;
      }

      const label = dayLabel(pd.day);
      const time = formatTimeRange(pd);
      await Promise.all(goingPlayers.map((n: Who) => {
        return waitlisted.includes(n.name)
          ? pushToPlayer(supabase.clubId, n, '📋 Tomorrow: you\'re on the waitlist',
              `${label} ${time}. We'll tell you if a spot opens.`, 'reminder')
          : pushToPlayer(supabase.clubId, n, '🏸 See you tomorrow!',
              `${label} ${time}. You're in, see you on court!`, 'reminder');
      }));

      await supabase.from('reminders_sent').insert({ reminder_key: key, recipients: goingNames.length });
      results.push({ dayBefore: pd.id, week: weekKey, sent: goingNames.length });
    }

    // Extra sessions (only those with a cutoff_time set).
    const { data: extras } = await supabase
      .from('extra_sessions')
      .select('id, title, cutoff_time, cancelled')
      .eq('cancelled', false)
      .eq('auto_deducted', false)
      .not('cutoff_time', 'is', null);

    for (const s of extras ?? []) {
      const cutoffMs = new Date(s.cutoff_time).getTime();
      if (isNaN(cutoffMs)) continue;
      const reminderMs = cutoffMs - REMINDER_LEAD_MS;
      const key = `extra-${s.id}`;
      const inWindow = nowMs >= reminderMs && nowMs < cutoffMs;

      if (!dryRun) {
        if (!inWindow) continue;
        if (await alreadySent(supabase, key)) continue;
      }

      // For an extra session, "skip" voters live in extra_session_rsvps.
      const [{ data: players }, { data: skips }] = await Promise.all([
        supabase.from('players').select('id, name').or('archived.is.null,archived.eq.false'),
        supabase.from('extra_session_rsvps').select('player_name').eq('session_id', s.id).eq('status', 'skip'),
      ]);
      const skipSet = new Set((skips ?? []).map((x: { player_name: string }) => x.player_name));
      const recipients: Who[] = (players ?? []).filter((p: Who) => !skipSet.has(p.name));

      if (dryRun) {
        results.push({ extra: s.id, title: s.title, key, inWindow, reminderAt: new Date(reminderMs).toISOString(), cutoffAt: new Date(cutoffMs).toISOString(), recipients });
        continue;
      }

      const closeLocal = new Date(cutoffMs).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
      const title = '⏰ Cancel-by in 2 hours';
      const message = `${s.title}: changes close at ${closeLocal}. Vote now, or cancel if your plans changed.`;
      await Promise.all(recipients.map((n: Who) => pushToPlayer(supabase.clubId, n, title, message, 'cancel_by')));

      await supabase.from('reminders_sent').insert({ reminder_key: key, recipients: recipients.length });
      results.push({ extra: s.id, sent: recipients.length });
    }

    return results;
  }
}
