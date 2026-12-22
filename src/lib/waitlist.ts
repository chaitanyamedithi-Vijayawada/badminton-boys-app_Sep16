// src/lib/waitlist.ts
//
// Waitlist calculation for regular Sat/Tue sessions.
//
// Rule:
//   - The venue caps at 4 courts.
//   - Court 1 is open from the start, so the first players are in straight
//     away. Another court opens at every 4th voter after that (#8 opens
//     court 2, #12 court 3, #16 court 4). The session still only goes ahead
//     with at least 4 players (auto-cancel / finalize rule).
//   - Each open court accepts up to 5 attendees (4 base + 1 rotation extra).
//     So capacity is: courts × 5, up to a max of 20 accepted attendees.
//   - Groups that say how many courts they book (settings.courts_booked, or
//     courts_booked_<day> for one play day) never open more than that by themselves. An admin opens the next one for that
//     session once the venue has said yes (see courtCapFor).
//   - Attendees are considered in the order they voted (earliest voted_at wins).
//     Each guest counts from when that guest was added (see guestsOfRow).
//   - Everyone beyond capacity goes on the waitlist, in the same time order.
//
// This is a **derived** view — the DB still stores every voter as
// status='going'. The waitlist is computed on the client from the ordering,
// so no schema changes are required.
//
// Copied word for word to supabase/functions/_shared/waitlist.ts (a test checks
// they match): what the app shows and what gets charged must agree.

export const MAX_COURTS = 4;
export const BASE_PER_COURT = 4;   // 4 base players per court
export const EXTRA_PER_COURT = 1;  // 1 extra rotation slot per court

// How many attendees fit given N open courts.
export function capacityFor(courts: number): number {
  return courts * (BASE_PER_COURT + EXTRA_PER_COURT); // = 5 per court
}

// How many courts open at a given total-voter count.
// Court 1 always, then one court per every 4 voters, capped at MAX_COURTS.
// With a cap, never more than the venue has given the group.
export function courtsOpenFor(totalVoters: number, cap?: CourtCap): number {
  const courts = Math.min(Math.max(1, Math.floor(totalVoters / BASE_PER_COURT)), MAX_COURTS);
  return cap ? Math.min(Math.max(courts, cap.min), cap.max) : courts;
}

// The courts a group really has for one session.
export interface CourtCap {
  max: number;   // booked + confirmed extra courts; more never open by themselves
  min: number;   // a confirmed extra court stays open even if someone drops out
}

// settings key holding the total courts the venue confirmed for one session.
export function courtsConfirmedKey(week: string, day: string): string {
  return `courts_confirmed_${week}_${day}`;
}

// settings key for one play day's own number of booked courts.
export function courtsBookedKey(day: string): string {
  return `courts_booked_${day}`;
}

// Courts booked for a play day: its own number once saved (0 = no limit that
// day), else the group's older single number. 0 = not set.
export function courtsBookedFor(settings: Record<string, string | undefined>, day?: string): number {
  const whole = (v: string | undefined) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n > 0 ? Math.min(n, 20) : 0;
  };
  const own = day ? settings[courtsBookedKey(day)] : undefined;
  return whole(own ? own : settings['courts_booked']);
}

// undefined = the group hasn't said how many courts it books: no cap.
export function courtCapFor(
  settings: Record<string, string | undefined>, week: string, day: string,
): CourtCap | undefined {
  const booked = Math.min(courtsBookedFor(settings, day), MAX_COURTS);
  if (!booked) return undefined;
  const confirmed = Math.min(Math.floor(Number(settings[courtsConfirmedKey(week, day)])) || 0, MAX_COURTS);
  return confirmed > booked ? { max: confirmed, min: confirmed } : { max: booked, min: 1 };
}

export interface Attendee {
  name: string;                 // display name (player name, or guest label)
  isGuest: boolean;
  broughtBy?: string;           // host name, only for guests
  votedAt: string;              // ISO timestamp used for ordering
}

export interface WaitlistResult {
  courtsOpen: number;
  capacity: number;
  accepted: Attendee[];
  waitlisted: Attendee[];
}

// Compute accepted vs waitlisted for a session's attendee list.
// The caller assembles the Attendee[] from RSVPs (going only) + guests.
export function computeWaitlist(attendees: Attendee[], cap?: CourtCap): WaitlistResult {
  // Order attendees by voted_at ascending. Missing timestamps sort to the end
  // (they voted before timestamps existed — treat as "unknown late").
  const ordered = [...attendees].sort((a, b) => {
    const ta = a.votedAt || '\uffff';
    const tb = b.votedAt || '\uffff';
    if (ta < tb) return -1;
    if (ta > tb) return 1;
    return 0;
  });

  const total = ordered.length;
  const courtsOpen = courtsOpenFor(total, cap);
  const capacity = capacityFor(courtsOpen);

  // Clamp capacity — if we have more voters than 4 courts × 5 = 20, extras
  // waitlist. If we have fewer voters than capacity, everyone is accepted.
  const acceptedCount = Math.min(total, capacity);

  return {
    courtsOpen,
    capacity,
    accepted: ordered.slice(0, acceptedCount),
    waitlisted: ordered.slice(acceptedCount),
  };
}

export interface RowGuest { name: string; level?: string; brought_by: string; added_at?: string }

// The guests in one `guests` row. A host's guests share a row, so each one
// carries its own added_at inside `friends`; guests saved before that existed
// use the row's created_at (when the host's first guest was added).
export function guestsOfRow(row: { brought_by: string; friends: unknown; created_at?: string | null }): RowGuest[] {
  let friends: unknown = row.friends;
  if (typeof friends === 'string') {
    try { friends = JSON.parse(friends); } catch { return []; }
  }
  if (!Array.isArray(friends)) return [];
  return friends.map((f: { name: string; level?: string; added_at?: string }) => ({
    name: f.name, level: f.level, brought_by: row.brought_by,
    added_at: f.added_at || row.created_at || undefined,
  }));
}

// What to save in `friends`: every guest keeps the time they were added.
export function friendsJson(guests: { name: string; level?: string; added_at?: string }[]): string {
  return JSON.stringify(guests.map(g => ({ name: g.name, level: g.level, added_at: g.added_at })));
}

// Build the attendee list from raw RSVPs + guests + voted-at timestamps and
// compute the waitlist. Shared by the live view (useWaitlist), the waitlist
// alerts and the charging at the end of a session, so all use one order.
export function computeWaitlistFrom(
  rsvps: Record<string, 'going' | 'skip'>,
  guests: { name: string; brought_by?: string; added_at?: string }[],
  timestamps: Record<string, string>,
  cap?: CourtCap,
): WaitlistResult {
  const memberAttendees: Attendee[] = Object.entries(rsvps)
    .filter(([, s]) => s === 'going')
    .map(([name]) => ({ name, isGuest: false, votedAt: timestamps[name] || '' }));
  // Order guests by their OWN add-time, so a late-added
  // guest slots in where it was added rather than inheriting the host's early
  // vote time. Falls back to the host's vote time only if add-time is missing.
  const guestAttendees: Attendee[] = guests.map(g => ({
    name: g.name,
    isGuest: true,
    broughtBy: g.brought_by,
    votedAt: g.added_at || (g.brought_by ? (timestamps[g.brought_by] || '') : ''),
  }));
  return computeWaitlist([...memberAttendees, ...guestAttendees], cap);
}

// Member names that moved from waitlisted (before) to accepted (after) — i.e.
// got promoted when a spot opened. Guests are ignored (we only notify members).
export function newlyPromoted(before: WaitlistResult, after: WaitlistResult): string[] {
  const wasWaitlisted = new Set(before.waitlisted.filter(a => !a.isGuest).map(a => a.name));
  return after.accepted
    .filter(a => !a.isGuest && wasWaitlisted.has(a.name))
    .map(a => a.name);
}

// Member names that moved from accepted (before) to waitlisted (after) — i.e.
// got bumped when a court closed (total dropped below a court threshold) or
// guests pushed them down the order. Guests are ignored (we only notify members).
export function newlyDemoted(before: WaitlistResult, after: WaitlistResult): string[] {
  const wasAccepted = new Set(before.accepted.filter(a => !a.isGuest).map(a => a.name));
  return after.waitlisted
    .filter(a => !a.isGuest && wasAccepted.has(a.name))
    .map(a => a.name);
}

// Utility: split a WaitlistResult into player names vs guest info for callers
// that need them separately (e.g. cost calculation, match scheduler).
export function splitAttendees(list: Attendee[]): {
  playerNames: string[];
  guests: { name: string; broughtBy: string }[];
} {
  const playerNames: string[] = [];
  const guests: { name: string; broughtBy: string }[] = [];
  for (const a of list) {
    if (a.isGuest) guests.push({ name: a.name, broughtBy: a.broughtBy || '' });
    else playerNames.push(a.name);
  }
  return { playerNames, guests };
}
