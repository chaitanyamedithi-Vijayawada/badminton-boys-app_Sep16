// ── Club payment rules ────────────────────────────────────────────────────────
// How a club collects money, chosen in Admin → Payments. CourtCrew never takes
// or sends money: it works out who owes what, shows people how to pay the
// organiser directly, and records payments the organiser confirms.
//
// Everything lives in the settings table (key/value). With nothing saved, a
// club behaves exactly as before: prepaid wallet, court cost split by hours,
// guests charged to their host, Interac to payment_recipient_email.
//
// No imports: this file is copied word for word to
// supabase/functions/_shared/payments.ts (a test checks they match).

export type PaymentMode = 'wallet' | 'per_session' | 'off';
export type PriceMode = 'split' | 'fixed';
export type GuestRule = 'host' | 'in_person';
export type MethodType = 'interac' | 'upi' | 'paypal' | 'venmo' | 'zelle' | 'bank' | 'cash' | 'other';

export interface PayMethod {
  type: MethodType;
  /** Email, phone, UPI ID, PayPal.me or Venmo username, bank details, or a note. */
  handle: string;
  /** Who receives it, shown to players (optional). */
  payee?: string;
}

export interface PaymentConfig {
  mode: PaymentMode;
  priceMode: PriceMode;
  /** Price per player per session when priceMode is 'fixed'. */
  fixedPrice: number;
  guestRule: GuestRule;
  /** ISO 4217 code, e.g. CAD, USD, INR, GBP. */
  currency: string;
  methods: PayMethod[];
  /** Pay per session: RSVP is blocked once a player owes more than this (0 = never). */
  maxOwed: number;
  /**
   * Drop-in players (player ids): they pay on their own (e.g. at the venue),
   * so the app never charges them. They still count in the cost split, so the
   * others pay the same as if the drop-in had paid in the app.
   */
  dropInIds: string[];
}

export const PAYMENT_SETTING_KEYS = [
  'payment_mode', 'price_mode', 'fixed_price', 'guest_rule',
  'club_currency', 'payment_methods', 'max_owed', 'dropin_players',
] as const;

export const METHOD_LABELS: Record<MethodType, string> = {
  interac: 'Interac e-Transfer',
  upi: 'UPI',
  paypal: 'PayPal',
  venmo: 'Venmo',
  zelle: 'Zelle',
  bank: 'Bank transfer',
  cash: 'Cash',
  other: 'Other',
};

const METHOD_TYPES = Object.keys(METHOD_LABELS) as MethodType[];

/** Method key from a stored label or key ("Interac", "Interac e-Transfer", "zelle"); unknown → other. */
export function methodKeyOf(label: string | null | undefined): MethodType {
  const v = (label ?? '').trim().toLowerCase();
  const hit = METHOD_TYPES.find(k => k === v || METHOD_LABELS[k].toLowerCase() === v);
  if (hit) return hit;
  return METHOD_TYPES.find(k => v.startsWith(k)) ?? 'other';
}

const num = (v: string | undefined, fallback: number, min: number, max: number): number => {
  if (v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Parse the payment_methods JSON; drops anything malformed. */
export function parseMethods(raw: string | undefined): PayMethod[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list
      .filter((m: unknown): m is PayMethod => {
        const o = m as PayMethod;
        return !!o && typeof o === 'object' && METHOD_TYPES.includes(o.type) && typeof o.handle === 'string';
      })
      .map(m => ({ type: m.type, handle: m.handle.trim(), ...(m.payee?.trim() ? { payee: m.payee.trim() } : {}) }))
      .filter(m => m.handle !== '' || m.type === 'cash')
      .slice(0, 8);
  } catch {
    return [];
  }
}

/** Parse the dropin_players JSON (a list of player ids); drops anything malformed. */
export function parseDropIns(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const ids = list.filter((v: unknown): v is string => typeof v === 'string' && v.trim() !== '').map(v => v.trim());
    return Array.from(new Set(ids)).slice(0, 1000);
  } catch {
    return [];
  }
}

/** Is this player a drop-in (pays on their own, never charged in the app)? */
export function isDropIn(cfg: Pick<PaymentConfig, 'dropInIds'>, playerId: string | null | undefined): boolean {
  return !!playerId && cfg.dropInIds.includes(String(playerId));
}

/** Read a club's payment rules from the settings key/value map. */
export function readPaymentConfig(s: Record<string, string | undefined>): PaymentConfig {
  const mode: PaymentMode = s.payment_mode === 'per_session' || s.payment_mode === 'off' ? s.payment_mode : 'wallet';
  const priceMode: PriceMode = s.price_mode === 'fixed' ? 'fixed' : 'split';
  const guestRule: GuestRule = s.guest_rule === 'in_person' ? 'in_person' : 'host';
  const currency = /^[A-Z]{3}$/.test(s.club_currency ?? '') ? (s.club_currency as string) : 'CAD';
  let methods = parseMethods(s.payment_methods);
  // Clubs set up before payment methods existed: keep the old Interac recipient.
  if (methods.length === 0 && s.payment_recipient_email?.trim()) {
    methods = [{
      type: 'interac',
      handle: s.payment_recipient_email.trim(),
      ...(s.payment_recipient_name?.trim() ? { payee: s.payment_recipient_name.trim() } : {}),
    }];
  }
  return {
    mode,
    priceMode,
    fixedPrice: num(s.fixed_price, 0, 0, 10000),
    guestRule,
    currency,
    methods,
    maxOwed: num(s.max_owed, 30, 0, 100000),
    dropInIds: parseDropIns(s.dropin_players),
  };
}

// ── Charges ───────────────────────────────────────────────────────────────────

export interface PlayerCharge { name: string; amount: number }
export interface GuestCharge { host: string; guest: string; amount: number }

/**
 * Apply the club's rules to the charges the cost split produced.
 * - off: nobody is charged in the app.
 * - fixed price: every player (and every host-paid guest) pays fixedPrice.
 * - guests paid in person: no guest charge lands on the host.
 * Amounts stay positive; callers negate them when writing ledger rows.
 */
export function applyPaymentRules(
  cfg: PaymentConfig,
  charges: { playerCharges: PlayerCharge[]; guestCharges: GuestCharge[] },
): { playerCharges: PlayerCharge[]; guestCharges: GuestCharge[] } {
  if (cfg.mode === 'off') return { playerCharges: [], guestCharges: [] };
  const price = (amount: number) => (cfg.priceMode === 'fixed' ? Math.round(cfg.fixedPrice * 100) / 100 : amount);
  const playerCharges = charges.playerCharges
    .map(c => ({ name: c.name, amount: price(c.amount) }))
    .filter(c => c.amount > 0);
  const guestCharges = cfg.guestRule === 'in_person'
    ? []
    : charges.guestCharges
      .map(c => ({ host: c.host, guest: c.guest, amount: price(c.amount) }))
      .filter(c => c.amount > 0);
  return { playerCharges, guestCharges };
}

/**
 * Leave drop-in players out of the charges: their own share, and the share of
 * any guest they bring, is paid outside the app. Pass the drop-ins' names.
 * The others' shares are unchanged (the split already counted the drop-ins).
 */
export function skipDropIns(
  charges: { playerCharges: PlayerCharge[]; guestCharges: GuestCharge[] },
  dropInNames: Iterable<string>,
): { playerCharges: PlayerCharge[]; guestCharges: GuestCharge[] } {
  const skip = new Set(dropInNames);
  if (skip.size === 0) return charges;
  return {
    playerCharges: charges.playerCharges.filter(c => !skip.has(c.name)),
    guestCharges: charges.guestCharges.filter(c => !skip.has(c.host)),
  };
}

/** Names of the drop-in players among these players. */
export function dropInNamesOf(
  cfg: Pick<PaymentConfig, 'dropInIds'>,
  players: { id?: string | null; name: string }[],
): string[] {
  return players.filter(p => isDropIn(cfg, p.id)).map(p => p.name);
}

// ── Whole cents ───────────────────────────────────────────────────────────────

/**
 * Share a total out by weight (e.g. hours played) in whole cents. The shares
 * always add up to exactly the total: each gets its exact share rounded down,
 * and the leftover cents go to the biggest remainders (earliest first on a tie).
 * $45.40 across 3 equal weights is 15.14 + 15.13 + 15.13.
 */
export function allocateCents(total: number, weights: number[]): number[] {
  const w = weights.map(x => (Number.isFinite(x) && x > 0 ? x : 0));
  const cents = Math.round(total * 100);
  const sum = w.reduce((s, x) => s + x, 0);
  if (w.length === 0) return [];
  if (sum <= 0 || cents <= 0) return w.map(() => 0);
  const exact = w.map(x => (cents * x) / sum);
  const out = exact.map(e => Math.floor(e + 1e-9));
  let left = cents - out.reduce((s, c) => s + c, 0);
  const order = exact
    .map((e, i) => ({ i, r: e - out[i] }))
    .filter(o => w[o.i] > 0)
    .sort((a, b) => (b.r - a.r) || (a.i - b.i));
  for (let k = 0; left > 0 && order.length > 0; k++, left--) out[order[k % order.length].i] += 1;
  return out.map(c => c / 100);
}

/**
 * An extra session's cost split equally in whole cents: one share per player
 * and one per guest. A guest's share is charged to their host; a guest with no
 * host is counted in the split but charged to nobody (as before).
 */
export function splitEqually(
  totalCost: number,
  goingNames: string[],
  guests: { name: string; brought_by?: string | null }[],
): { playerCharges: PlayerCharge[]; guestCharges: GuestCharge[] } {
  const shares = allocateCents(totalCost, [...goingNames.map(() => 1), ...guests.map(() => 1)]);
  return {
    playerCharges: goingNames.map((name, i) => ({ name, amount: shares[i] })),
    guestCharges: guests
      .map((g, j) => ({ host: g.brought_by ?? '', guest: g.name, amount: shares[goingNames.length + j] }))
      .filter(c => !!c.host),
  };
}

// ── RSVP gate ─────────────────────────────────────────────────────────────────

/**
 * May this player vote Going / add a guest?
 * wallet: balance must be at least min_vote_balance (0 disables).
 * per_session: blocked only when they owe more than maxOwed (0 disables).
 * off: never blocked.
 */
export function canRsvp(cfg: PaymentConfig, balance: number, minVoteBalance: number): boolean {
  if (cfg.mode === 'off') return true;
  if (cfg.mode === 'per_session') return cfg.maxOwed <= 0 || balance >= -cfg.maxOwed;
  return minVoteBalance <= 0 || balance >= minVoteBalance;
}

/** Amount to pre-fill when a player pays: what they owe, or a default top-up. */
export function suggestedAmount(cfg: PaymentConfig, balance: number, defaultTopUp = 50): number {
  const owed = Math.round(Math.max(0, -balance) * 100) / 100;
  if (cfg.mode === 'per_session') return owed;
  return owed > 0 ? Math.max(owed, defaultTopUp) : defaultTopUp;
}

// ── Money display ─────────────────────────────────────────────────────────────

export function formatMoney(amount: number, currency = 'CAD'): string {
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(amount);
  } catch {
    return `${amount < 0 ? '-' : ''}${currency} ${Math.abs(amount).toFixed(2)}`;
  }
}

// ── Pay now ───────────────────────────────────────────────────────────────────

export type PayAction =
  | { kind: 'link'; href: string; label: string }
  | { kind: 'copy'; text: string; label: string }
  | { kind: 'none'; label: string };

/**
 * What the "Pay" button does for a method. Links open the payment app with the
 * amount filled in where that app supports it; the rest copy the handle so the
 * player can paste it into their banking app.
 */
export function payAction(m: PayMethod, amount: number, currency: string, note: string): PayAction {
  const amt = amount > 0 ? (Math.round(amount * 100) / 100).toFixed(2) : '';
  const handle = m.handle.trim();
  switch (m.type) {
    case 'upi': {
      const q = [`pa=${encodeURIComponent(handle)}`];
      if (m.payee) q.push(`pn=${encodeURIComponent(m.payee)}`);
      if (amt) q.push(`am=${amt}`);
      q.push(`cu=${encodeURIComponent(currency)}`);
      if (note) q.push(`tn=${encodeURIComponent(note.slice(0, 50))}`);
      return { kind: 'link', href: `upi://pay?${q.join('&')}`, label: 'Open UPI app' };
    }
    case 'paypal': {
      const user = handle.replace(/^https?:\/\/(www\.)?paypal\.me\//i, '').replace(/\/.*$/, '');
      if (!/^[A-Za-z0-9._-]+$/.test(user)) return { kind: 'copy', text: handle, label: 'Copy PayPal' };
      return { kind: 'link', href: `https://paypal.me/${user}${amt ? `/${amt}${currency}` : ''}`, label: 'Open PayPal' };
    }
    case 'venmo': {
      const user = handle.replace(/^@/, '');
      if (!/^[A-Za-z0-9_-]+$/.test(user)) return { kind: 'copy', text: handle, label: 'Copy Venmo' };
      const q = [`txn=pay`];
      if (amt) q.push(`amount=${amt}`);
      if (note) q.push(`note=${encodeURIComponent(note)}`);
      return { kind: 'link', href: `https://venmo.com/${user}?${q.join('&')}`, label: 'Open Venmo' };
    }
    case 'cash':
      return { kind: 'none', label: 'Pay in person' };
    case 'interac':
      return { kind: 'copy', text: handle, label: 'Copy email' };
    case 'zelle':
      return { kind: 'copy', text: handle, label: 'Copy Zelle' };
    default:
      return { kind: 'copy', text: handle, label: 'Copy details' };
  }
}
