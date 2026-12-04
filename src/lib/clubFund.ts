// Club Fund: where the club's money came from, where it went, and where the
// fund holder stands. Pure functions so the numbers are easy to test.
//
// The app never holds money. Members pay the fund holder directly (recorded
// as confirmed top-ups); the fund holder, or sometimes another member, pays
// for courts, birdies and other things (recorded as spending). The fund
// holder's position is simply: money received minus money they spent.

export type SpendCategory = 'courts' | 'birdies' | 'other';

export interface TopUpRow {
  amount: number;
  created_at: string;
  note?: string | null;
  /** Admin who approved the top-up (player id); missing on older rows. */
  approved_by?: string | null;
  /** How the member paid: cash, interac, ... */
  method?: string | null;
}

/** Top-ups one admin approved: total, and how much of it was cash in hand. */
export interface ApproverRow { id: string; total: number; cash: number; count: number }

export interface SpendRow {
  category: SpendCategory;
  amount: number;
  /** yyyy-mm-dd or ISO timestamp. */
  date: string;
  /** Player id who paid; null/undefined means the fund holder. */
  paid_by?: string | null;
  hours?: number;
  note?: string | null;
}

export interface MemberBalance { id: string; name: string; balance: number; archived?: boolean | null }

export interface MonthRow { month: string; moneyIn: number; moneyOut: number }

export interface ClubFundSummary {
  moneyIn: number;
  spent: Record<SpendCategory, number>;
  totalSpent: number;
  courtHoursBought: number;
  /** Spending paid by the fund holder. */
  holderSpent: number;
  /** Spending paid by other members (credited to their wallets). */
  membersSpent: number;
  /** Money received minus money the fund holder spent. Positive: holding club money. Negative: owed. */
  holderPosition: number;
  /** Sum of members' wallet balances (fund holder and treasurer accounts left out). */
  membersCredit: number;
  membersCount: number;
  lowCount: number;
  /** Value of court hours already paid for but not played yet. */
  unplayedCourtValue: number;
  months: MonthRow[];
  /** Real top-ups grouped by the admin who approved them, biggest first. */
  approvals: ApproverRow[];
  /** Real top-ups with no approver recorded (older rows). */
  unapprovedIn: number;
}

/**
 * Top-up rows that are not real money: a reversal credit stored as a top-up,
 * or an opening balance carried over when the app started.
 */
export function isRealTopUp(t: TopUpRow): boolean {
  if (!(Number(t.amount) > 0)) return false;
  const note = (t.note ?? '').trim();
  return !/^(reversal|opening balance)/i.test(note);
}

const monthOf = (d: string): string => d.slice(0, 7);

/**
 * Where the current fund holder's figures start: the last handover to them
 * (with the cash they took over), or the beginning of the records.
 */
export interface HolderStart { at: string | null; cash: number }

/** Is a row inside the current holder's time? A date-only row (yyyy-mm-dd) on
 *  the handover day itself counts as the outgoing holder's. */
export function onOrAfter(d: string, at: string | null): boolean {
  if (at == null) return true;
  return d.length <= 10 ? d > at.slice(0, 10) : d >= at;
}

/** Court payment rows: correction rows (no money) are skipped. */
export function courtPaymentsToSpend(rows: { amount: number; hours_purchased?: number | null; paid_at: string; paid_by?: string | null; note?: string | null }[]): SpendRow[] {
  return rows
    .filter(r => Number(r.amount) > 0)
    .map(r => ({
      category: 'courts' as const,
      amount: Number(r.amount),
      date: r.paid_at,
      paid_by: r.paid_by ?? null,
      hours: Number(r.hours_purchased || 0),
      note: r.note ?? null,
    }));
}

/** Misc charges become birdies or other spending. */
export function miscChargesToSpend(rows: { total_amount: number; created_at: string; category?: string | null; paid_by?: string | null; note?: string | null }[]): SpendRow[] {
  return rows
    .filter(r => Number(r.total_amount) > 0)
    .map(r => ({
      category: categoryOfMisc(r.category, r.note),
      amount: Number(r.total_amount),
      date: r.created_at,
      paid_by: r.paid_by ?? null,
      note: r.note ?? null,
    }));
}

export function categoryOfMisc(category?: string | null, note?: string | null): SpendCategory {
  if (category === 'birdies' || category === 'other') return category;
  return /birdie|shuttle/i.test(note ?? '') ? 'birdies' : 'other';
}

export function summarizeClubFund(input: {
  topUps: TopUpRow[];
  spend: SpendRow[];
  balances: MemberBalance[];
  /** Player id of the fund holder, if any. Spending with this paid_by counts as theirs. */
  holderId?: string | null;
  /** Names left out of members' credit: the fund holder and a "treasurer" account. */
  excludeNames?: string[];
  lowThreshold?: number;
  courtHoursRemaining: number;
  courtRate: number;
  monthsBack?: number;
  /** Current holder's start (after a handover). Only changes holderPosition. */
  start?: HolderStart;
}): ClubFundSummary {
  const exclude = new Set((input.excludeNames ?? []).filter(Boolean).map(n => n.trim().toLowerCase()));
  const real = input.topUps.filter(isRealTopUp);
  const moneyIn = round2(real.reduce((s, t) => s + Number(t.amount), 0));

  const spent: Record<SpendCategory, number> = { courts: 0, birdies: 0, other: 0 };
  let holderSpent = 0;
  let membersSpent = 0;
  let courtHoursBought = 0;
  for (const r of input.spend) {
    spent[r.category] += r.amount;
    if (r.category === 'courts') courtHoursBought += r.hours ?? 0;
    const byHolder = !r.paid_by || (input.holderId != null && r.paid_by === input.holderId);
    if (byHolder) holderSpent += r.amount;
    else membersSpent += r.amount;
  }
  (Object.keys(spent) as SpendCategory[]).forEach(k => { spent[k] = round2(spent[k]); });
  const totalSpent = round2(spent.courts + spent.birdies + spent.other);

  const members = input.balances.filter(b => !exclude.has(b.name.trim().toLowerCase()));
  const membersCredit = round2(members.reduce((s, b) => s + b.balance, 0));
  const low = input.lowThreshold ?? 0;
  // Same rule as the Players tab and reminder emails: archived players left out, whole cents.
  const lowCount = members.filter(b => !b.archived && Math.round(b.balance * 100) / 100 < low).length;

  const monthMap = new Map<string, MonthRow>();
  const bucket = (m: string) => {
    let row = monthMap.get(m);
    if (!row) { row = { month: m, moneyIn: 0, moneyOut: 0 }; monthMap.set(m, row); }
    return row;
  };
  real.forEach(t => { bucket(monthOf(t.created_at)).moneyIn += Number(t.amount); });
  input.spend.forEach(r => { bucket(monthOf(r.date)).moneyOut += r.amount; });
  const months = [...monthMap.values()]
    .map(m => ({ ...m, moneyIn: round2(m.moneyIn), moneyOut: round2(m.moneyOut) }))
    .sort((a, b) => b.month.localeCompare(a.month))
    .slice(0, input.monthsBack ?? 6);

  const byApprover = new Map<string, ApproverRow>();
  let unapprovedIn = 0;
  for (const t of real) {
    const a = Number(t.amount);
    if (!t.approved_by) { unapprovedIn += a; continue; }
    let row = byApprover.get(t.approved_by);
    if (!row) { row = { id: t.approved_by, total: 0, cash: 0, count: 0 }; byApprover.set(t.approved_by, row); }
    row.total += a;
    row.count += 1;
    if (t.method === 'cash') row.cash += a;
  }
  const approvals = [...byApprover.values()]
    .map(r => ({ ...r, total: round2(r.total), cash: round2(r.cash) }))
    .sort((a, b) => b.total - a.total);

  return {
    approvals,
    unapprovedIn: round2(unapprovedIn),
    moneyIn,
    spent,
    totalSpent,
    courtHoursBought,
    holderSpent: round2(holderSpent),
    membersSpent: round2(membersSpent),
    holderPosition: holderPositionSince(real, input.spend, input.holderId, input.start),
    membersCredit,
    membersCount: members.length,
    lowCount,
    unplayedCourtValue: round2(Math.max(0, input.courtHoursRemaining) * input.courtRate),
    months,
  };
}

export interface ClubFundMonth {
  month: string;
  /** Real top-ups received this month. */
  moneyIn: number;
  spent: Record<SpendCategory, number>;
  totalSpent: number;
  /** Spending this month paid by other members (credited to their wallets). */
  membersSpent: number;
  /** Fund holder's running position going into this month and at its end (not reset monthly). */
  carriedIn: number;
  carriedOut: number;
  approvals: ApproverRow[];
  unapprovedIn: number;
}

/**
 * One month of the Club Fund: what came in, what went out, and the fund
 * holder's running position carried into and out of that month.
 */
export function clubFundMonth(input: {
  topUps: TopUpRow[];
  spend: SpendRow[];
  holderId?: string | null;
  month: string;
  /** Month key of a date; pass one that uses the club's time zone. */
  keyOf?: (d: string) => string;
  /** Current holder's start: the running position counts from here. */
  start?: HolderStart;
}): ClubFundMonth {
  const at = input.start?.at ?? null;
  const inTime = (d: string) => onOrAfter(d, at);
  const keyOf = input.keyOf ?? monthOf;
  const real = input.topUps.filter(isRealTopUp);
  const byHolder = (r: SpendRow) => !r.paid_by || (input.holderId != null && r.paid_by === input.holderId);
  let before = 0, moneyIn = 0, membersSpent = 0, unapprovedIn = 0, posIn = 0, startCashIn = 0;
  const spent: Record<SpendCategory, number> = { courts: 0, birdies: 0, other: 0 };
  const byApprover = new Map<string, ApproverRow>();
  for (const t of real) {
    const a = Number(t.amount);
    const k = keyOf(t.created_at);
    if (k < input.month && inTime(t.created_at)) before += a;
    if (k !== input.month) continue;
    moneyIn += a;
    if (inTime(t.created_at)) posIn += a;
    if (!t.approved_by) { unapprovedIn += a; continue; }
    let row = byApprover.get(t.approved_by);
    if (!row) { row = { id: t.approved_by, total: 0, cash: 0, count: 0 }; byApprover.set(t.approved_by, row); }
    row.total += a;
    row.count += 1;
    if (t.method === 'cash') row.cash += a;
  }
  let holderThisMonth = 0;
  for (const r of input.spend) {
    const k = keyOf(r.date);
    const holder = byHolder(r);
    if (k < input.month) { if (holder && inTime(r.date)) before -= r.amount; continue; }
    if (k > input.month) continue;
    spent[r.category] += r.amount;
    if (holder) { if (inTime(r.date)) holderThisMonth += r.amount; }
    else membersSpent += r.amount;
  }
  // The cash taken over at a handover joins the position in the handover's month.
  if (at && input.start) {
    const hk = keyOf(at);
    if (hk < input.month) before += input.start.cash;
    else if (hk === input.month) startCashIn = input.start.cash;
  }
  (Object.keys(spent) as SpendCategory[]).forEach(k => { spent[k] = round2(spent[k]); });
  return {
    month: input.month,
    moneyIn: round2(moneyIn),
    spent,
    totalSpent: round2(spent.courts + spent.birdies + spent.other),
    membersSpent: round2(membersSpent),
    carriedIn: round2(before),
    carriedOut: round2(before + startCashIn + posIn - holderThisMonth),
    approvals: [...byApprover.values()]
      .map(r => ({ ...r, total: round2(r.total), cash: round2(r.cash) }))
      .sort((a, b) => b.total - a.total),
    unapprovedIn: round2(unapprovedIn),
  };
}

/** Month summary for one member's own wallet. */
export function myMonthSummary(
  transactions: { type: string; amount: number; created_at: string; session_id?: string | null }[],
  month: string,
  /** Month key of a timestamp; pass one that uses the club's time zone. */
  keyOf: (iso: string) => string = monthOf,
) {
  const inMonth = transactions.filter(t => keyOf(t.created_at) === month);
  let toppedUp = 0, sessions = 0, sessionCount = 0, other = 0;
  for (const t of inMonth) {
    const a = Number(t.amount);
    if (t.type === 'top_up' && a > 0) toppedUp += a;
    else if (t.type === 'match_charge') { sessions += a; if (a < 0) sessionCount += 1; }
    else other += a;
  }
  return { toppedUp: round2(toppedUp), sessions: round2(sessions), sessionCount, other: round2(other) };
}

/** Roughly how many more sessions a balance covers, from recent session charges. */
export function sessionsCovered(balance: number, transactions: { type: string; amount: number }[]): { count: number; typical: number } | null {
  const recent = transactions.filter(t => t.type === 'match_charge' && Number(t.amount) < 0).slice(0, 6);
  if (recent.length === 0 || balance <= 0) return null;
  const typical = recent.reduce((s, t) => s - Number(t.amount), 0) / recent.length;
  if (typical <= 0) return null;
  return { count: Math.floor(balance / typical), typical: round2(typical) };
}

function holderPositionSince(real: TopUpRow[], spend: SpendRow[], holderId: string | null | undefined, start?: HolderStart): number {
  const at = start?.at ?? null;
  const inSince = real.filter(t => onOrAfter(t.created_at, at)).reduce((s, t) => s + Number(t.amount), 0);
  const outSince = spend
    .filter(r => onOrAfter(r.date, at) && (!r.paid_by || (holderId != null && r.paid_by === holderId)))
    .reduce((s, r) => s + r.amount, 0);
  return round2((start?.cash ?? 0) + inSince - outSince);
}

function round2(n: number): number { return Math.round(n * 100) / 100; }

/**
 * Split a total into `count` shares in whole cents that add up to exactly the
 * total. The first shares get the leftover cents, so $160 across 28 is
 * 12 × $5.72 + 16 × $5.71 = $160.00 (never $159.99 or $160.01).
 */
export function splitCents(total: number, count: number): number[] {
  if (count <= 0) return [];
  const cents = Math.round(total * 100);
  const base = Math.floor(cents / count);
  const extra = cents - base * count;
  return Array.from({ length: count }, (_, i) => (base + (i < extra ? 1 : 0)) / 100);
}

// ── Court payment by court payment ────────────────────────────────────────────
// Each court booking the club pays for (e.g. $840 for 37 hours) starts a new
// period that runs until the next booking. For each period: sessions played
// and their court cost (what players are charged for), and the money members
// paid in. The newest period is the one still being recovered.

export interface SessionCostRow {
  /** yyyy-mm-dd */
  session_date: string;
  total_cost: number;
  courts_count?: number | null;
  session_hours?: number | null;
}

export interface PaymentPeriod {
  /** yyyy-mm-dd of the court payment. */
  paidOn: string;
  amount: number;
  hours: number;
  paid_by: string | null;
  /** yyyy-mm-dd of the next court payment; null for the current period. */
  until: string | null;
  sessions: number;
  /** Court cost of the sessions played in this period. */
  sessionsCost: number;
  courtHoursUsed: number;
  /** Real top-ups members paid in during this period. */
  moneyIn: number;
  /** amount − sessionsCost, never below 0. */
  stillToRecover: number;
}

export function paymentPeriods(input: {
  payments: { amount: number; hours_purchased?: number | null; paid_at: string; paid_by?: string | null }[];
  sessions: SessionCostRow[];
  topUps: TopUpRow[];
  /** Club-calendar yyyy-mm-dd of a timestamp. */
  dayOf?: (iso: string) => string;
}): PaymentPeriod[] {
  const dayOf = input.dayOf ?? ((iso: string) => iso.slice(0, 10));
  const paid = input.payments
    .filter(p => Number(p.amount) > 0)
    .map(p => ({ ...p, day: p.paid_at.slice(0, 10) }))
    .sort((a, b) => a.day.localeCompare(b.day));
  const real = input.topUps.filter(isRealTopUp).map(t => ({ day: dayOf(t.created_at), amount: Number(t.amount) }));
  const inRange = (day: string, from: string, to: string | null) => day >= from && (to == null || day < to);

  return paid.map((p, i) => {
    const until = i + 1 < paid.length ? paid[i + 1].day : null;
    const played = input.sessions.filter(s => inRange(s.session_date.slice(0, 10), p.day, until));
    const sessionsCost = round2(played.reduce((s, r) => s + Number(r.total_cost || 0), 0));
    const courtHoursUsed = played.reduce((s, r) => s + Number(r.courts_count || 0) * Number(r.session_hours ?? 2), 0);
    const moneyIn = round2(real.filter(t => inRange(t.day, p.day, until)).reduce((s, t) => s + t.amount, 0));
    const amount = Number(p.amount);
    return {
      paidOn: p.day,
      amount,
      hours: Number(p.hours_purchased || 0),
      paid_by: p.paid_by ?? null,
      until,
      sessions: played.length,
      sessionsCost,
      courtHoursUsed,
      moneyIn,
      stillToRecover: round2(Math.max(0, amount - sessionsCost)),
    };
  }).reverse();
}

/** A birdie/other purchase: how much of it has been charged to players' wallets. */
export interface PurchaseRecovery {
  id: string;
  date: string;
  category: SpendCategory;
  amount: number;
  paid_by: string | null;
  note: string | null;
  /** Sum of the per-player charges linked to this purchase. */
  charged: number;
  players: number;
  stillToRecover: number;
}

export function purchaseRecovery(
  rows: { id: string; total_amount: number; created_at: string; category?: string | null; paid_by?: string | null; note?: string | null }[],
  /** misc_charge transactions linked by misc_charge_id (amounts are negative). */
  linked: { misc_charge_id: string | null; amount: number }[],
): PurchaseRecovery[] {
  const charged = new Map<string, { sum: number; n: number }>();
  for (const t of linked) {
    if (!t.misc_charge_id) continue;
    const c = charged.get(t.misc_charge_id) ?? { sum: 0, n: 0 };
    c.sum += -Number(t.amount);
    c.n += 1;
    charged.set(t.misc_charge_id, c);
  }
  return rows
    .filter(r => Number(r.total_amount) > 0)
    .map(r => {
      const c = charged.get(r.id) ?? { sum: 0, n: 0 };
      const amount = Number(r.total_amount);
      const got = round2(c.sum);
      return {
        id: r.id,
        date: r.created_at,
        category: categoryOfMisc(r.category, r.note),
        amount,
        paid_by: r.paid_by ?? null,
        note: r.note ?? null,
        charged: got,
        players: c.n,
        stillToRecover: round2(Math.max(0, amount - got)),
      };
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}
