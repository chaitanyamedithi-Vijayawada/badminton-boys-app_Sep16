// A stand-in for the Supabase client, used only in guest demo mode.
//
// It answers the same calls the app makes (from().select().eq()…, insert,
// update, upsert, delete, realtime channels, auth, functions, storage) from
// an in-memory copy of the demo club (./seed.ts). Nothing goes over the
// network: reads come from memory, writes change memory, and server-only
// actions (functions, RPCs, uploads) are refused with a friendly note.

import { notifyDemoBlocked } from './mode';

export type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;

type Result = { data: unknown; error: { message: string; code?: string } | null; count?: number | null; status?: number };
type Pred = (r: Row) => boolean;
type ChangeListener = { table: string; event: string; cb: (payload: unknown) => void };

// Tables whose id column is a number (bigint). Every other table uses uuids.
const NUMERIC_ID_TABLES = new Set(['completed_sessions', 'broadcast_messages', 'extra_sessions', 'extra_session_rsvps']);
// Natural keys used when upsert() is called without onConflict.
const DEFAULT_CONFLICT: Record<string, string[]> = { settings: ['key'] };

const DEMO_ERROR = { message: 'Not available in the demo', code: 'demo' };

let uuidCounter = 0;
export function demoUuid(): string {
  uuidCounter += 1;
  const n = uuidCounter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${n}`;
}

function clone<T>(v: T): T {
  return v === undefined ? v : JSON.parse(JSON.stringify(v));
}

function cmp(a: unknown, b: unknown): number {
  if (a === b) return 0;
  if (a === null || a === undefined) return 1;
  if (b === null || b === undefined) return -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return String(a) < String(b) ? -1 : 1;
}

function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || a === undefined || b === null || b === undefined) return false;
  // Ids and numbers can arrive as strings or numbers.
  return String(a) === String(b);
}

function likeToRegex(pattern: string, flags: string): RegExp {
  const esc = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.');
  return new RegExp(`^${esc}$`, flags);
}

function contains(have: unknown, want: unknown): boolean {
  if (Array.isArray(want)) return Array.isArray(have) && want.every(w => have.some(h => same(h, w)));
  if (want && typeof want === 'object') {
    if (!have || typeof have !== 'object') return false;
    return Object.entries(want as Row).every(([k, v]) => same((have as Row)[k], v));
  }
  return same(have, want);
}

function opPred(col: string, op: string, value: unknown): Pred {
  switch (op) {
    case 'eq': return r => same(r[col], value);
    case 'neq': return r => !same(r[col], value);
    case 'gt': return r => r[col] != null && cmp(r[col], value) > 0;
    case 'gte': return r => r[col] != null && cmp(r[col], value) >= 0;
    case 'lt': return r => r[col] != null && cmp(r[col], value) < 0;
    case 'lte': return r => r[col] != null && cmp(r[col], value) <= 0;
    case 'is': return r => (value === null ? r[col] == null : r[col] === value);
    case 'in': return r => (value as unknown[]).some(v => same(r[col], v));
    case 'like': return r => likeToRegex(String(value), '').test(String(r[col] ?? ''));
    case 'ilike': return r => likeToRegex(String(value), 'i').test(String(r[col] ?? ''));
    case 'contains': return r => contains(r[col], value);
    default: return () => true;
  }
}

// Turns the string form used by .not()/.filter() ("(a,b)", "null") into a value.
function parseFilterValue(op: string, raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  if (raw === 'null') return null;
  if (op === 'in') return raw.replace(/^\(|\)$/g, '').split(',').map(s => s.trim().replace(/^"|"$/g, ''));
  return raw;
}

export class DemoDatabase {
  tables: Tables;
  private listeners: ChangeListener[] = [];
  private nextNumericId = 100000;

  constructor(tables: Tables) {
    this.tables = tables;
  }

  rows(table: string): Row[] {
    // The real club_fund_ledger is a view over transactions.
    if (table === 'club_fund_ledger') return this.rows('transactions');
    if (!this.tables[table]) this.tables[table] = [];
    return this.tables[table];
  }

  newId(table: string): string | number {
    if (NUMERIC_ID_TABLES.has(table)) return this.nextNumericId++;
    return demoUuid();
  }

  listen(l: ChangeListener) { this.listeners.push(l); }
  unlisten(cb: ChangeListener['cb']) { this.listeners = this.listeners.filter(l => l.cb !== cb); }

  emit(table: string, eventType: 'INSERT' | 'UPDATE' | 'DELETE', next: Row | null, old: Row | null) {
    const payload = { schema: 'public', table, eventType, new: next ?? {}, old: old ?? {} };
    this.listeners
      .filter(l => l.table === table && (l.event === '*' || l.event === eventType))
      .forEach(l => {
        // Async like the real thing, so the caller's own reload runs first.
        setTimeout(() => { try { l.cb(payload); } catch { /* ignore */ } }, 0);
      });
  }
}

type Op = 'select' | 'insert' | 'update' | 'upsert' | 'delete';

class DemoQuery implements PromiseLike<Result> {
  private op: Op = 'select';
  private preds: Pred[] = [];
  private orders: { col: string; asc: boolean; nullsFirst: boolean }[] = [];
  private limitN: number | null = null;
  private rangeFrom = 0;
  private singleMode: 'one' | 'maybe' | null = null;
  private returning = false;
  private selectCols = '*';
  private countMode = false;
  private headOnly = false;
  private payload: Row[] = [];
  private patch: Row = {};
  private conflict: string[] | null = null;
  private ignoreDuplicates = false;

  constructor(private db: DemoDatabase, private table: string) {}

  // ── Starting the query ──
  select(cols = '*', opts?: { count?: string; head?: boolean }) {
    if (this.op === 'select') this.selectCols = cols || '*';
    else this.returning = true;
    if (opts?.count) this.countMode = true;
    if (opts?.head) this.headOnly = true;
    return this;
  }
  insert(values: Row | Row[]) { this.op = 'insert'; this.payload = Array.isArray(values) ? values : [values]; return this; }
  upsert(values: Row | Row[], opts?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert';
    this.payload = Array.isArray(values) ? values : [values];
    this.conflict = opts?.onConflict ? opts.onConflict.split(',').map(s => s.trim()) : null;
    this.ignoreDuplicates = !!opts?.ignoreDuplicates;
    return this;
  }
  update(values: Row) { this.op = 'update'; this.patch = values; return this; }
  delete() { this.op = 'delete'; return this; }

  // ── Filters ──
  eq(c: string, v: unknown) { this.preds.push(opPred(c, 'eq', v)); return this; }
  neq(c: string, v: unknown) { this.preds.push(opPred(c, 'neq', v)); return this; }
  gt(c: string, v: unknown) { this.preds.push(opPred(c, 'gt', v)); return this; }
  gte(c: string, v: unknown) { this.preds.push(opPred(c, 'gte', v)); return this; }
  lt(c: string, v: unknown) { this.preds.push(opPred(c, 'lt', v)); return this; }
  lte(c: string, v: unknown) { this.preds.push(opPred(c, 'lte', v)); return this; }
  is(c: string, v: unknown) { this.preds.push(opPred(c, 'is', v)); return this; }
  in(c: string, v: unknown[]) { this.preds.push(opPred(c, 'in', v)); return this; }
  like(c: string, v: string) { this.preds.push(opPred(c, 'like', v)); return this; }
  ilike(c: string, v: string) { this.preds.push(opPred(c, 'ilike', v)); return this; }
  contains(c: string, v: unknown) { this.preds.push(opPred(c, 'contains', v)); return this; }
  match(obj: Row) { Object.entries(obj).forEach(([c, v]) => this.preds.push(opPred(c, 'eq', v))); return this; }
  not(c: string, op: string, v: unknown) {
    const p = opPred(c, op, parseFilterValue(op, v));
    this.preds.push(r => !p(r));
    return this;
  }
  filter(c: string, op: string, v: unknown) { this.preds.push(opPred(c, op, parseFilterValue(op, v))); return this; }
  or(expr: string) {
    // "a.eq.1,b.is.null" — enough for simple cases.
    const parts = expr.split(',').map(p => p.split('.'));
    const preds = parts.map(([c, op, ...rest]) => opPred(c, op, parseFilterValue(op, rest.join('.'))));
    this.preds.push(r => preds.some(p => p(r)));
    return this;
  }

  // ── Shaping ──
  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    const asc = opts?.ascending !== false;
    this.orders.push({ col, asc, nullsFirst: opts?.nullsFirst ?? !asc });
    return this;
  }
  limit(n: number) { this.limitN = n; return this; }
  range(from: number, to: number) { this.rangeFrom = from; this.limitN = to - from + 1; return this; }
  single() { this.singleMode = 'one'; return this; }
  maybeSingle() { this.singleMode = 'maybe'; return this; }
  abortSignal() { return this; }
  throwOnError() { return this; }

  then<A = Result, B = never>(
    ok?: ((v: Result) => A | PromiseLike<A>) | null,
    fail?: ((e: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    let res: Result;
    try { res = this.run(); } catch (e) { res = { data: null, error: { message: String(e) } }; }
    return Promise.resolve(res).then(ok, fail);
  }

  // ── Running ──
  private matches(r: Row) { return this.preds.every(p => p(r)); }

  private withEmbeds(r: Row): Row {
    // Supports "players(name)" / "players!inner(name)" on rows with player_id.
    const out: Row = { ...r };
    const m = /players(?:!inner)?\(([^)]*)\)/.exec(this.selectCols);
    if (m && 'player_id' in r) {
      const p = this.db.rows('players').find(x => same(x.id, r.player_id));
      const cols = m[1].split(',').map(s => s.trim()).filter(Boolean);
      out.players = p ? Object.fromEntries(cols.map(c => [c, p[c] ?? null])) : null;
    }
    return out;
  }

  private shape(rows: Row[]): Result {
    let list = rows;
    if (this.orders.length) {
      list = [...list].sort((a, b) => {
        for (const o of this.orders) {
          const av = a[o.col], bv = b[o.col];
          const an = av == null, bn = bv == null;
          if (an !== bn) return (an ? -1 : 1) * (o.nullsFirst ? 1 : -1);
          const c = cmp(av, bv);
          if (c !== 0) return o.asc ? c : -c;
        }
        return 0;
      });
    }
    const total = list.length;
    if (this.rangeFrom) list = list.slice(this.rangeFrom);
    if (this.limitN != null) list = list.slice(0, this.limitN);
    let embedded = list.map(r => this.withEmbeds(r));
    if (/players!inner\(/.test(this.selectCols)) embedded = embedded.filter(r => r.players);
    const data = clone(embedded);
    const count = this.countMode ? total : null;
    if (this.headOnly) return { data: null, error: null, count, status: 200 };
    if (this.singleMode) {
      if (data.length === 1) return { data: data[0], error: null, count, status: 200 };
      if (data.length === 0 && this.singleMode === 'maybe') return { data: null, error: null, count, status: 200 };
      return { data: null, error: { message: `Expected one row, got ${data.length}`, code: 'PGRST116' }, count, status: 406 };
    }
    return { data, error: null, count, status: 200 };
  }

  private fill(row: Row): Row {
    const out: Row = { ...clone(row) };
    if (out.id === undefined || out.id === null) out.id = this.db.newId(this.table);
    if (out.created_at === undefined) out.created_at = new Date().toISOString();
    return out;
  }

  private run(): Result {
    const table = this.db.rows(this.table);
    switch (this.op) {
      case 'select':
        return this.shape(table.filter(r => this.matches(r)));

      case 'insert': {
        const added = this.payload.map(r => this.fill(r));
        table.push(...added);
        added.forEach(r => this.db.emit(this.table, 'INSERT', r, null));
        return this.returning ? this.shape(added) : { data: null, error: null, status: 201 };
      }

      case 'upsert': {
        const keys = this.conflict ?? DEFAULT_CONFLICT[this.table] ?? ['id'];
        const touched: Row[] = [];
        this.payload.forEach(v => {
          const hasKeys = keys.every(k => v[k] !== undefined);
          const existing = hasKeys ? table.find(r => keys.every(k => same(r[k], v[k]))) : undefined;
          if (existing) {
            if (this.ignoreDuplicates) return;
            const old = { ...existing };
            Object.assign(existing, clone(v), { id: existing.id });
            touched.push(existing);
            this.db.emit(this.table, 'UPDATE', existing, old);
          } else {
            const row = this.fill(v);
            table.push(row);
            touched.push(row);
            this.db.emit(this.table, 'INSERT', row, null);
          }
        });
        return this.returning ? this.shape(touched) : { data: null, error: null, status: 201 };
      }

      case 'update': {
        const hit = table.filter(r => this.matches(r));
        hit.forEach(r => {
          const old = { ...r };
          Object.assign(r, clone(this.patch));
          this.db.emit(this.table, 'UPDATE', r, old);
        });
        return this.returning ? this.shape(hit) : { data: null, error: null, status: 204 };
      }

      case 'delete': {
        const hit = table.filter(r => this.matches(r));
        this.db.tables[this.table] = table.filter(r => !this.matches(r));
        hit.forEach(r => this.db.emit(this.table, 'DELETE', null, r));
        return this.returning ? this.shape(hit) : { data: null, error: null, status: 204 };
      }
    }
  }
}

class DemoChannel {
  private cbs: ChangeListener['cb'][] = [];
  constructor(private db: DemoDatabase) {}
  on(_type: string, filter: { event?: string; table?: string }, cb: ChangeListener['cb']) {
    if (filter?.table) {
      this.db.listen({ table: filter.table, event: filter.event ?? '*', cb });
      this.cbs.push(cb);
    }
    return this;
  }
  subscribe(cb?: (status: string) => void) {
    if (cb) setTimeout(() => cb('SUBSCRIBED'), 0);
    return this;
  }
  unsubscribe() {
    this.cbs.forEach(cb => this.db.unlisten(cb));
    this.cbs = [];
    return Promise.resolve('ok');
  }
  send() { return Promise.resolve('ok'); }
}

export interface DemoSessionUser {
  playerName: string;
}

/** Builds the stand-in client around a demo database. */
export function createDemoClient(db: DemoDatabase, user: DemoSessionUser) {
  const session = {
    access_token: 'demo',
    refresh_token: 'demo',
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600 * 24 * 365,
    user: {
      id: 'demo-user',
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: { player_name: user.playerName, is_admin: false },
      user_metadata: {},
      created_at: new Date().toISOString(),
    },
  };

  const refused = (what: string) => {
    notifyDemoBlocked(what);
    return Promise.resolve({ data: null, error: DEMO_ERROR });
  };

  return {
    from: (table: string) => new DemoQuery(db, table),

    rpc: (name: string) => refused(name),

    channel: (_name?: string) => new DemoChannel(db),
    removeChannel: (ch: DemoChannel) => { void ch?.unsubscribe?.(); return Promise.resolve('ok'); },
    removeAllChannels: () => Promise.resolve([]),
    getChannels: () => [],

    functions: {
      invoke: (name: string) => refused(name),
    },

    auth: {
      getSession: () => Promise.resolve({ data: { session }, error: null }),
      getUser: () => Promise.resolve({ data: { user: session.user }, error: null }),
      setSession: () => Promise.resolve({ data: { session, user: session.user }, error: null }),
      refreshSession: () => Promise.resolve({ data: { session, user: session.user }, error: null }),
      signOut: () => Promise.resolve({ error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },

    storage: {
      from: (bucket: string) => ({
        upload: () => refused(`upload to ${bucket}`),
        remove: () => Promise.resolve({ data: [], error: null }),
        list: () => Promise.resolve({ data: [], error: null }),
        // Warm-up GIFs are public club-neutral files, so they still show.
        getPublicUrl: (path: string) => ({ data: { publicUrl: publicFileUrl(bucket, path) } }),
      }),
    },
  };
}

function publicFileUrl(bucket: string, path: string): string {
  if (bucket !== 'warmups') return '';
  const base = (import.meta.env?.VITE_SUPABASE_URL as string | undefined) ?? '';
  return base ? `${base}/storage/v1/object/public/${bucket}/${path}` : '';
}
