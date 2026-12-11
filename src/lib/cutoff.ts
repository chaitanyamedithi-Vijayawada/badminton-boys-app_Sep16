import type { Day } from '../types';
import {
  DEFAULT_PLAY_DAYS, DEFAULT_TIME_ZONE, type PlayDay,
  wallClockNow, ymd, upcomingSessionDate, sessionStartAt, sessionEndAt,
  cutoffAt, isVotingWindowOpen, lastEndedSessionDate,
  readPlayDays, readTimeZone, playDayFor, sessionHours, cleanPlayDays, weekdayOfId, sessionLabel,
} from './schedule';

// ── Active club schedule ─────────────────────────────────────────────────────
// Set from the settings table by AppContext.loadSettings(); until then the
// original schedule (Sat + Wed, Vancouver) applies.
let activePlayDays: PlayDay[] = DEFAULT_PLAY_DAYS.map(d => ({ ...d }));
let activeTimeZone = DEFAULT_TIME_ZONE;
let hasSavedSchedule = false;

export function applyClubSchedule(settings: Record<string, string | undefined>): void {
  activePlayDays = readPlayDays(settings);
  try { hasSavedSchedule = cleanPlayDays(JSON.parse(settings.play_days || '[]')).length > 0; } catch { hasSavedSchedule = false; }
  activeTimeZone = readTimeZone(settings);
}

/** The club's play days, in display order. */
export function getPlayDays(): PlayDay[] {
  return activePlayDays;
}

/** The play day config for `day` (falls back to a default so callers never crash). */
export function getPlayDay(day: Day): PlayDay {
  return playDayFor(activePlayDays, day)
    ?? playDayFor(DEFAULT_PLAY_DAYS, day)
    ?? { id: day, day: weekdayOfId(day) ?? 'saturday', start: '18:00', end: '20:00', cutoffDaysBefore: 1, cutoffTime: '18:00' };
}

/** "Saturday", or "Saturday 6:00 PM" when the club plays twice that day. */
export function getSessionLabel(day: Day): string {
  return sessionLabel(getPlayDay(day), activePlayDays);
}

export function getClubTimeZone(): string {
  return activeTimeZone;
}

// ── Trusted clock ────────────────────────────────────────────────────────────
let serverOffsetMs = 0;
let offsetFetched = false;

export async function fetchServerTimeOffset(): Promise<void> {
  if (offsetFetched) return;
  try {
    const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/server-time`;
    const res = await fetch(url);
    if (!res.ok) return;
    const { iso } = await res.json();
    const serverNow = new Date(iso).getTime();
    // A bad or missing timestamp would make every date NaN and crash Home.
    if (!Number.isFinite(serverNow)) return;
    const clientNow = Date.now();
    serverOffsetMs = serverNow - clientNow;
    offsetFetched = true;
  } catch {
    serverOffsetMs = 0;
  }
}

/** Now, as a wall-clock Date in the club's time zone. */
export function getPacificNow(): Date {
  return wallClockNow(activeTimeZone, Date.now() + serverOffsetMs);
}

/** Alias with a club-neutral name. */
export const getClubNow = getPacificNow;

// ── Weeks ────────────────────────────────────────────────────────────────────

/** Saturday of the current Monday–Sunday week (admin "this week" panels). */
export function getCurrentWeekKey(): string {
  const now = getPacificNow();
  const dow = now.getDay();
  const sat = new Date(now);
  sat.setHours(0, 0, 0, 0);
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  sat.setDate(sat.getDate() + mondayOffset + 5);
  return ymd(sat);
}

export function getCurrentWeekRange(): { start: string; end: string } {
  const now = getPacificNow();
  const dow = now.getDay();
  const monday = new Date(now);
  monday.setHours(0, 0, 0, 0);
  monday.setDate(monday.getDate() + (dow === 0 ? -6 : 1 - dow));
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);
  return { start: ymd(monday), end: ymd(sunday) };
}

// The session the withdraw cutoff / voting gates track: rolls to next week
// as soon as this week's session ENDS (the roster rolls 2 hours later).
function getCurrentSessionDate(day: Day): Date {
  return upcomingSessionDate(getPlayDay(day), getPacificNow(), 0);
}

/** Date of the most recent session of `day` that has ended. */
export function getLastEndedSessionDate(day: Day): Date {
  return lastEndedSessionDate(getPlayDay(day), getPacificNow());
}

// ── Gates ────────────────────────────────────────────────────────────────────

export function isSessionEndPassed(day: Day): boolean {
  const now = getPacificNow();
  const end = sessionEndAt(getCurrentSessionDate(day), getPlayDay(day));
  return now.getTime() >= end.getTime();
}

export function isExtraSessionEnded(sessionDate: string, endTime: string): boolean {
  const now = getPacificNow();
  const [y, mo, d] = sessionDate.split('-').map(Number);
  const [h, mi] = endTime.split(':').map(Number);
  const nowWall = now.getFullYear() * 100000000 + (now.getMonth() + 1) * 1000000
    + now.getDate() * 10000 + now.getHours() * 100 + now.getMinutes();
  const endWall = y * 100000000 + mo * 1000000 + d * 10000 + h * 100 + mi;
  return nowWall > endWall;
}

export function isExtraCutoffPassed(cutoffTime: string): boolean {
  const now = getPacificNow();
  const cutoff = new Date(cutoffTime);
  if (isNaN(cutoff.getTime())) return false;
  const nowWall = now.getFullYear() * 100000000 + (now.getMonth() + 1) * 1000000
    + now.getDate() * 10000 + now.getHours() * 100 + now.getMinutes();
  const cutoffWall = cutoff.getFullYear() * 100000000 + (cutoff.getMonth() + 1) * 1000000
    + cutoff.getDate() * 10000 + cutoff.getHours() * 100 + cutoff.getMinutes();
  return nowWall > cutoffWall;
}

/** True within 24 hours of the session start. */
export function isVotingClosed(day: Day): boolean {
  const now = getPacificNow();
  const start = sessionStartAt(getCurrentSessionDate(day), getPlayDay(day));
  return start.getTime() - now.getTime() <= 24 * 60 * 60 * 1000;
}

// Voting for the next session opens at 4:00 AM on the day AFTER a session of
// that type, and is closed on the session day itself.
export function isDayVotingOpen(day: Day): boolean {
  return isVotingWindowOpen(getPlayDay(day), getPacificNow());
}

export function isCutoffPassed(day: Day): boolean {
  const now = getPacificNow();
  return now > cutoffAt(getCurrentSessionDate(day), getPlayDay(day));
}

/**
 * "Pacific Time" from the club's IANA zone ("America/Vancouver"). Uses the
 * common zone name so odd city ids (America/Cambridge_Bay) never show; falls
 * back to "<City> time" where the device has no name for the zone.
 */
export function timeZoneCityLabel(tz: string): string {
  try {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' })
      .formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value
      ?.replace(/\s*\(.*\)$/, '').trim();
    if (name && !/^GMT/.test(name)) return name;
  } catch { /* unknown zone or older browser */ }
  const city = (tz.split('/').pop() || tz).replace(/_/g, ' ');
  return /^(UTC|GMT|Zulu|Universal)$/i.test(city) ? 'UTC' : `${city} time`;
}

/** "Thu Dec 3, 6 PM" (minutes shown only when not on the hour). */
export function formatDeadline(d: Date): string {
  const date = `${d.toLocaleDateString('en-US', { weekday: 'short' })} ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`;
  const h12 = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  const mins = d.getMinutes() ? `:${String(d.getMinutes()).padStart(2, '0')}` : '';
  return `${date}, ${h12}${mins} ${d.getHours() >= 12 ? 'PM' : 'AM'}`;
}

export function getCutoffInfo(day: Day): { passed: boolean; label: string; deadline: string } {
  const passed = isCutoffPassed(day);
  // cutoffAt is a wall-clock time in the club's zone, so say which zone.
  const at = cutoffAt(getCurrentSessionDate(day), getPlayDay(day));
  const deadline = `${formatDeadline(at)} · ${timeZoneCityLabel(getClubTimeZone())}`;
  const label = passed
    ? `Cancel deadline passed (${deadline}). You can still join!`
    : `Cancel by ${deadline}`;
  return { passed, label, deadline };
}

/** When players can no longer RSVP: 24 h before the session (server rule). */
export function getRsvpClosesDeadline(day: Day): string {
  const start = sessionStartAt(getCurrentSessionDate(day), getPlayDay(day));
  return formatDeadline(new Date(start.getTime() - 24 * 60 * 60 * 1000));
}

export function getCutoffLabel(day: Day): string {
  return getCutoffInfo(day).label;
}

export function minutesSinceSessionEnd(day: Day): number {
  const now = getPacificNow();
  const pd = getPlayDay(day);
  const end = sessionEndAt(lastEndedSessionDate(pd, now), pd);
  return Math.floor((now.getTime() - end.getTime()) / 60000);
}

/**
 * Default hours billed per court for a regular session when the admin has
 * not set them for that week. Clubs that saved their own play days bill the
 * session length; the original schedule keeps its flat 2 hours.
 */
export function defaultSessionHours(day: Day): number {
  if (!hasSavedSchedule) return 2;
  const hrs = sessionHours(getPlayDay(day));
  return hrs > 0 ? Math.round(hrs * 100) / 100 : 2;
}
