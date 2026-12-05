// ── Club schedule: which weekdays the club plays, and when ──────────────────
// Pure logic with no imports, shared word-for-word with the edge functions
// (supabase/functions/_shared/schedule.ts — a test keeps the two identical).
//
// Admins set the schedule in the Admin tab. It is stored in `settings`:
//   play_days      JSON array of PlayDay (see below), in display order
// A club can play on any weekdays, and more than once on the same weekday.
// Each weekly session has an `id`, which is what rsvps.day, guests.day,
// attendance.day and completed_sessions.day store: the first session on a
// weekday uses the plain weekday name ("saturday", as always), a second one
// on the same weekday gets "saturday-2", and so on.
//   club_timezone  IANA zone, e.g. "America/Vancouver"
// When nothing is saved yet, the club keeps its original schedule:
// Saturday 7–9 AM (withdraw cutoff Thursday 6 PM) and Wednesday 6–8 PM
// (cutoff Tuesday 5 PM, or the times in the older `wed_time` setting).
//
// Dates: every Date here is a "wall-clock" Date in the club's time zone
// (built with new Date(y, m, d, h, mi)), the same convention as cutoff.ts.
//
// Week keys: a regular session is filed under the Saturday that ends its
// Sunday–Saturday week (yyyy-mm-dd). This is what rsvps.week, guests.week and
// completed_sessions.week have always held, so no stored data changes.

export const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type Weekday = typeof WEEKDAYS[number];

export interface PlayDay {
  id: string;               // stored key: "saturday", "saturday-2", …
  day: Weekday;
  start: string;            // "HH:MM", 24-hour
  end: string;              // "HH:MM", 24-hour; not after start = ends next day
  cutoffDaysBefore: number; // withdraw cutoff: this many days before the session…
  cutoffTime: string;       // …at this time ("HH:MM", 24-hour)
}

export const DEFAULT_TIME_ZONE = 'America/Vancouver';
export const MAX_PLAY_DAYS = 14;
export const MAX_SESSIONS_PER_DAY = 3;
const ID_RE = /^(sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?:-([2-9]))?$/;

/** True for a valid session id ("saturday", "saturday-2", …). */
export function isSessionId(v: unknown): v is string {
  return typeof v === 'string' && ID_RE.test(v);
}

/** The weekday a session id falls on ("saturday-2" → "saturday"). */
export function weekdayOfId(id: string): Weekday | null {
  const m = ID_RE.exec(id);
  return m ? (m[1] as Weekday) : null;
}

export const DEFAULT_PLAY_DAYS: PlayDay[] = [
  { id: 'saturday', day: 'saturday', start: '07:00', end: '09:00', cutoffDaysBefore: 2, cutoffTime: '18:00' },
  { id: 'wednesday', day: 'wednesday', start: '18:00', end: '20:00', cutoffDaysBefore: 1, cutoffTime: '17:00' },
];

const pad2 = (n: number) => String(n).padStart(2, '0');

export function isWeekday(v: unknown): v is Weekday {
  return typeof v === 'string' && (WEEKDAYS as readonly string[]).includes(v);
}

/** "7:00 AM", "7 pm", "19:30" → { h, m } in 24h, or null. */
export function parseClock(input: string | null | undefined): { h: number; m: number } | null {
  if (!input) return null;
  const match = String(input).trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!match) return null;
  let h = Number(match[1]);
  const m = match[2] ? Number(match[2]) : 0;
  if (m > 59) return null;
  if (match[3]) {
    if (h < 1 || h > 12) return null;
    if (match[3] === 'pm' && h !== 12) h += 12;
    if (match[3] === 'am' && h === 12) h = 0;
  } else if (h > 23) {
    return null;
  }
  return { h, m };
}

/** Normalise any accepted clock text to "HH:MM", or null. */
export function toHHMM(input: string | null | undefined): string | null {
  const t = parseClock(input);
  return t ? `${pad2(t.h)}:${pad2(t.m)}` : null;
}

/** "18:00" → "6:00 PM". */
export function formatClock(hhmm: string): string {
  const t = parseClock(hhmm);
  if (!t) return hhmm;
  const suffix = t.h >= 12 ? 'PM' : 'AM';
  const h12 = t.h % 12 === 0 ? 12 : t.h % 12;
  return `${h12}:${pad2(t.m)} ${suffix}`;
}

export function formatTimeRange(pd: PlayDay): string {
  return `${formatClock(pd.start)} – ${formatClock(pd.end)}`;
}

export function weekdayIndex(day: Weekday): number {
  return WEEKDAYS.indexOf(day);
}

/** "saturday" (or "saturday-2") → "Saturday". */
export function dayLabel(day: string): string {
  const w = weekdayOfId(day) ?? day;
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : w;
}

/**
 * Display name for a session: "Saturday", or "Saturday 6:00 PM" when the
 * club plays more than once that weekday.
 */
export function sessionLabel(pd: PlayDay, all: PlayDay[]): string {
  const shared = all.filter(d => d.day === pd.day).length > 1;
  return shared ? `${dayLabel(pd.day)} ${formatClock(pd.start)}` : dayLabel(pd.day);
}

/** "saturday" → "Sat". */
export function shortDayLabel(day: string): string {
  return dayLabel(day).slice(0, 3);
}

function cleanPlayDay(raw: unknown): Omit<PlayDay, 'id'> & { id?: string } | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isWeekday(r.day)) return null;
  const id = isSessionId(r.id) && weekdayOfId(r.id as string) === r.day ? (r.id as string) : undefined;
  const start = toHHMM(r.start as string);
  const end = toHHMM(r.end as string);
  if (!start || !end) return null;
  const before = Math.round(Number(r.cutoffDaysBefore));
  return {
    id,
    day: r.day,
    start,
    end,
    cutoffDaysBefore: Number.isFinite(before) ? Math.min(6, Math.max(0, before)) : 1,
    cutoffTime: toHHMM(r.cutoffTime as string) ?? start,
  };
}

/**
 * Validate a list of play days: drop bad rows, keep each saved id (so a
 * session's history stays attached when times change) and give new sessions
 * the next free id for their weekday.
 */
export function cleanPlayDays(list: unknown): PlayDay[] {
  if (!Array.isArray(list)) return [];
  const rows = list.map(cleanPlayDay).filter((r): r is NonNullable<typeof r> => !!r);
  const used = new Set<string>();
  // Pass 1: rows that carry a valid, unused id keep it.
  const ids = rows.map(r => {
    if (r.id && !used.has(r.id)) { used.add(r.id); return r.id; }
    return undefined;
  });
  const out: PlayDay[] = [];
  rows.forEach((r, i) => {
    let id = ids[i];
    if (!id) {
      const candidates = [r.day, ...[2, 3, 4, 5, 6, 7, 8, 9].map(n => `${r.day}-${n}`)];
      id = candidates.find(c => !used.has(c));
      if (!id) return;
      used.add(id);
    }
    if (out.filter(d => d.day === r.day).length >= MAX_SESSIONS_PER_DAY) return;
    if (out.length >= MAX_PLAY_DAYS) return;
    out.push({ ...r, id });
  });
  return out;
}

/** The club's play days from the settings map (falls back to the original schedule). */
/**
 * True once the group has saved its own play days. A new group has none yet:
 * it sees a setup card instead of sessions, and scheduled jobs skip it.
 */
export function hasSavedPlayDays(settings: Record<string, string | undefined>): boolean {
  if (!settings.play_days) return false;
  try { return cleanPlayDays(JSON.parse(settings.play_days)).length > 0; } catch { return false; }
}

export function readPlayDays(settings: Record<string, string | undefined>): PlayDay[] {
  if (settings.play_days) {
    try {
      const list = cleanPlayDays(JSON.parse(settings.play_days));
      if (list.length > 0) return list;
    } catch { /* fall through to defaults */ }
  }
  // Not set yet: original Saturday + Wednesday, honouring the older
  // free-text Wednesday time setting ({"start":"6:00 PM","end":"8:00 PM"}).
  return DEFAULT_PLAY_DAYS.map(pd => {
    if (pd.day !== 'wednesday' || !settings.wed_time) return { ...pd };
    try {
      const t = JSON.parse(settings.wed_time) as { start?: string; end?: string };
      return { ...pd, start: toHHMM(t.start) ?? pd.start, end: toHHMM(t.end) ?? pd.end };
    } catch {
      return { ...pd };
    }
  });
}

/** The club's IANA time zone from the settings map. */
export function readTimeZone(settings: Record<string, string | undefined>): string {
  const tz = (settings.club_timezone || '').trim();
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_TIME_ZONE;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Current wall-clock time in `tz` as a local Date (the cutoff.ts convention). */
export function wallClockNow(tz: string, nowMs: number = Date.now()): Date {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(nowMs));
  const map: Record<string, string> = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = p.value;
  const hour = map.hour === '24' ? '00' : map.hour;
  return new Date(
    Number(map.year), Number(map.month) - 1, Number(map.day),
    Number(hour), Number(map.minute), Number(map.second),
  );
}

/** The real instant (epoch ms) of a wall-clock Date in zone `tz` (DST-safe). */
export function wallToInstantMs(wall: Date, tz: string): number {
  const asUtc = Date.UTC(
    wall.getFullYear(), wall.getMonth(), wall.getDate(),
    wall.getHours(), wall.getMinutes(), wall.getSeconds(),
  );
  const offsetAt = (utc: number) => {
    const w = wallClockNow(tz, utc);
    return Date.UTC(w.getFullYear(), w.getMonth(), w.getDate(), w.getHours(), w.getMinutes(), w.getSeconds()) - utc;
  };
  const first = asUtc - offsetAt(asUtc);
  return asUtc - offsetAt(first);
}

// ── Date helpers (wall-clock) ───────────────────────────────────────────────

export function ymd(d: Date): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function parseYmd(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

function atClock(date: Date, hhmm: string): Date {
  const t = parseClock(hhmm) ?? { h: 0, m: 0 };
  const out = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  out.setHours(t.h, t.m, 0, 0);
  return out;
}

function addDays(date: Date, n: number): Date {
  const out = new Date(date);
  out.setDate(out.getDate() + n);
  return out;
}

/** Week key (the Saturday ending the Sun–Sat week) for a session date. */
export function weekKeyForDate(date: Date): string {
  return ymd(addDays(new Date(date.getFullYear(), date.getMonth(), date.getDate()), 6 - date.getDay()));
}

/** The session date for weekday `day` (or a session id) within week `week`. */
export function sessionDateForWeek(week: string, day: string): Date {
  const w = weekdayOfId(day) ?? 'saturday';
  return addDays(parseYmd(week), weekdayIndex(w) - 6);
}

export function sessionDateStringForWeek(week: string, day: string): string {
  return ymd(sessionDateForWeek(week, day));
}

export function sessionStartAt(date: Date, pd: PlayDay): Date {
  return atClock(date, pd.start);
}

export function sessionEndAt(date: Date, pd: PlayDay): Date {
  const end = atClock(date, pd.end);
  if (end.getTime() <= sessionStartAt(date, pd).getTime()) end.setDate(end.getDate() + 1);
  return end;
}

/** Session length in hours (e.g. 2 for 7–9 AM). */
export function sessionHours(pd: PlayDay): number {
  const d = new Date(2000, 0, 3);
  return (sessionEndAt(d, pd).getTime() - sessionStartAt(d, pd).getTime()) / 3_600_000;
}

/** Most recent date (midnight) on or before `now` that falls on weekday `day`. */
export function lastOccurrence(day: Weekday, now: Date): Date {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return addDays(today, -((now.getDay() - weekdayIndex(day) + 7) % 7));
}

/**
 * The session the club is heading into for `day`: this week's if it has not
 * ended `graceMs` ago, otherwise next week's. Returns its date (midnight).
 */
export function upcomingSessionDate(pd: PlayDay, now: Date, graceMs = 0): Date {
  const last = lastOccurrence(pd.day, now);
  if (now.getTime() >= sessionEndAt(last, pd).getTime() + graceMs) return addDays(last, 7);
  return last;
}

/** Week key of the upcoming session (rolls 2 hours after it ends, like before). */
export const ROLL_FORWARD_MS = 2 * 60 * 60 * 1000;
export function upcomingWeekKey(pd: PlayDay, now: Date, graceMs = ROLL_FORWARD_MS): string {
  return weekKeyForDate(upcomingSessionDate(pd, now, graceMs));
}

/** The most recent session of `day` that has already ended, as a date (midnight). */
export function lastEndedSessionDate(pd: PlayDay, now: Date): Date {
  const last = lastOccurrence(pd.day, now);
  return now.getTime() >= sessionEndAt(last, pd).getTime() ? last : addDays(last, -7);
}

/** Withdraw cutoff for the session on `sessionDate`. */
export function cutoffAt(sessionDate: Date, pd: PlayDay): Date {
  return atClock(addDays(sessionDate, -pd.cutoffDaysBefore), pd.cutoffTime);
}

/** "Thursday 6:00 PM" style label for a play day's cutoff. */
export function cutoffLabel(pd: PlayDay): string {
  const idx = (weekdayIndex(pd.day) - pd.cutoffDaysBefore + 7) % 7;
  return `${dayLabel(WEEKDAYS[idx])} ${formatClock(pd.cutoffTime)}`;
}

/**
 * RSVP for the next session opens at 4 AM the day after a session of this
 * type, and stays closed on the session day itself (as it always has).
 */
export const VOTING_OPEN_HOUR = 4;
export function isVotingWindowOpen(pd: PlayDay, now: Date): boolean {
  const idx = weekdayIndex(pd.day);
  const dow = now.getDay();
  if (dow === idx) return false;
  if (dow === (idx + 1) % 7 && now.getHours() < VOTING_OPEN_HOUR) return false;
  return true;
}

/** "Sun" … "Sat" short name of the weekday that RSVPs re-open on. */
export function votingOpensDayShort(pd: PlayDay): string {
  return shortDayLabel(WEEKDAYS[(weekdayIndex(pd.day) + 1) % 7]);
}

/** The session with this id ("saturday", "saturday-2", …). */
export function playDayFor(days: PlayDay[], id: string): PlayDay | undefined {
  return days.find(d => d.id === id);
}

/** Days sorted Monday → Sunday (for pickers). */
export function weekdaysMondayFirst(): Weekday[] {
  return [...WEEKDAYS.slice(1), WEEKDAYS[0]];
}
