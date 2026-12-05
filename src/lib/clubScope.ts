// Which club the app is showing, and a wrapper that keeps every database
// call inside it.
//
// One login can belong to several clubs, and the table rules let a member
// read every club they're in. So each read, update and delete on a club table
// gets `.eq('club_id', <current club>)`, each insert/upsert gets the club_id,
// and upsert conflict keys become the per-club ones ('key' -> 'club_id,key').
// Doing it here, once, means no screen can forget it.
//
// Until the database has clubs (my_memberships() missing) the current club
// stays null and every call passes through unchanged, so this ships safely
// before or after the migrations.

/** Tables that carry club_id (20261212000000_clubs.sql). */
export const CLUB_TABLES = new Set([
  'players', 'settings',
  'rsvps', 'attendance', 'guests', 'waitlist_state', 'completed_sessions',
  'extra_sessions', 'extra_session_rsvps', 'extra_session_guests',
  'transactions', 'payments', 'player_transfers', 'court_payments', 'misc_charges',
  'broadcast_messages', 'messages', 'reminders_sent',
  'tournaments', 'tournament_teams', 'tournament_matches', 'tournament_winners',
  'club_fund_ledger', // read-only view (20261215000000)
]);

const STORAGE_KEY = 'cc-club';
let current: string | null = null;

export function getClubId(): string | null { return current; }

export function setClubId(id: string | null) {
  current = id;
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
  } catch { /* private mode: the choice just isn't remembered */ }
}

/** The club last picked on this device, if any. */
export function preferredClubId(): string | null {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}

export type Membership = { club_id: string; player_id: string; player_name: string };

/**
 * Pick the club to show from the logged-in player's memberships: the one
 * used last on this device, else the first. Null when logged out or when the
 * database doesn't have clubs yet.
 */
export function pickClub(memberships: Membership[] | null | undefined, preferred: string | null): string | null {
  if (!memberships?.length) return null;
  return memberships.find(m => m.club_id === preferred)?.club_id ?? memberships[0].club_id;
}

/**
 * Conflict key for an upsert into a club table. Keys made of the row id or
 * of a parent's id (session_id, tournament_id) are already unique across
 * clubs; everything else gets club_id in front.
 */
export function scopeConflict(onConflict: string | undefined): string | undefined {
  if (!onConflict) return onConflict;
  const cols = onConflict.split(',').map(c => c.trim());
  if (cols.includes('club_id') || cols[0] === 'id' || cols[0].endsWith('session_id') || cols[0] === 'tournament_id') {
    return onConflict;
  }
  return ['club_id', ...cols].join(',');
}

function withClub<T>(rows: T, clubId: string): T {
  const add = (r: unknown) => (r && typeof r === 'object' && !('club_id' in (r as object)))
    ? { ...(r as object), club_id: clubId } : r;
  return (Array.isArray(rows) ? rows.map(add) : add(rows)) as T;
}

// The wrapper sits in front of supabase-js's generic query builders, whose
// exact types differ per table; `any` here keeps it one small file.
/* eslint-disable @typescript-eslint/no-explicit-any */
type AnyBuilder = {
  select: (...a: any[]) => any;
  insert: (rows: any, opts?: any) => any;
  upsert: (rows: any, opts?: any) => any;
  update: (values: any, opts?: any) => any;
  delete: (opts?: any) => any;
};

/** Wrap one query builder from client.from(table). */
export function scopeBuilder<B extends AnyBuilder>(builder: B, table: string, clubId: string | null = current): B {
  if (!clubId || !CLUB_TABLES.has(table)) return builder;
  const scoped = Object.create(builder) as B;
  scoped.select = (...a: any[]) => builder.select(...a).eq('club_id', clubId);
  scoped.update = (values: any, opts?: any) => builder.update(values, opts).eq('club_id', clubId);
  scoped.delete = (opts?: any) => builder.delete(opts).eq('club_id', clubId);
  scoped.insert = (rows: any, opts?: any) => builder.insert(withClub(rows, clubId), opts);
  scoped.upsert = (rows: any, opts?: any) =>
    builder.upsert(withClub(rows, clubId), { ...opts, onConflict: scopeConflict(opts?.onConflict) });
  return scoped;
}

/**
 * Headers that tell a server function which club a call is for. Logged out
 * (no current club), the club this device used last, so a PIN or Face ID
 * login finds the right player when names repeat across clubs.
 */
export function clubHeaders(clubId: string | null = current ?? preferredClubId()): Record<string, string> {
  return clubId ? { 'X-Club-Id': clubId } : {};
}

type Invoke = (name: string, opts?: { headers?: Record<string, string>; [k: string]: unknown }) => any;

/**
 * Make client.from() club-scoped for good, and send the club with every
 * functions.invoke(). Call once on the real client.
 */
export function installClubScope<C extends { from: (table: string) => any; functions?: { invoke: Invoke } }>(client: C): C {
  const original = client.from.bind(client);
  client.from = ((table: string) => scopeBuilder(original(table), table)) as C['from'];
  // supabase-js builds a new FunctionsClient on every `client.functions` read,
  // so patching one instance did nothing: wrap the getter instead, so every
  // call really carries X-Club-Id.
  const wrap = (fns: { invoke: Invoke }) => {
    const invoke = fns.invoke.bind(fns);
    fns.invoke = ((name: string, opts: { headers?: Record<string, string> } = {}) =>
      invoke(name, { ...opts, headers: { ...clubHeaders(), ...opts.headers } })) as Invoke;
    return fns;
  };
  let proto: object | null = client;
  let desc: PropertyDescriptor | undefined;
  while (proto && !(desc = Object.getOwnPropertyDescriptor(proto, 'functions'))) proto = Object.getPrototypeOf(proto);
  if (desc?.get) {
    const get = desc.get;
    Object.defineProperty(client, 'functions', { configurable: true, get: () => wrap(get.call(client)) });
  } else if (client.functions) {
    wrap(client.functions);
  }
  return client;
}
/* eslint-enable @typescript-eslint/no-explicit-any */
