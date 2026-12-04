// Fund holder handover: when the person holding the club's money steps down,
// work out what they should pass on, and keep a record so the next holder
// starts from a clean number. Pure functions, no names: the holder is a setting.
//
// What the outgoing holder hands over = club cash they hold + what they owe
// for their own play.
//   club cash  = cash they started with (from the previous handover, or a
//                figure the admin enters for the first one)
//              + real top-ups members paid in since they started
//              − courts/birdies/other the holder paid for since they started
//   own play   = their own wallet balance, leaving out "Opening balance" rows
//                (a balance carried over when the app started is not play).
//                A negative wallet means they owe the club, so it adds.
// Records are kept in settings.fund_handovers (JSON list, newest last).

import { isRealTopUp, onOrAfter, type HolderStart, type SpendRow, type TopUpRow } from './clubFund';

export type { HolderStart };

export const HANDOVERS_KEY = 'fund_handovers';

export interface FundHandover {
  /** ISO time of the handover; the new holder's figures start here. */
  at: string;
  from: string;
  to: string;
  /** Club cash the outgoing holder should have held (worked out). */
  cashHeld: number;
  /** Outgoing holder's own wallet, opening rows left out (negative = owes). */
  ownBalance: number;
  /** Total the admin recorded as handed over (cash + own play owed). */
  handedOver: number;
  /** Club cash the new holder starts with. */
  startCash: number;
  by: string;
  note?: string;
}

export function readHandovers(settings: Record<string, string | undefined>): FundHandover[] {
  try {
    const raw = JSON.parse(settings[HANDOVERS_KEY] || '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .filter(h => h && typeof h.at === 'string' && typeof h.to === 'string')
      .map(h => ({
        at: h.at, from: String(h.from ?? ''), to: h.to,
        cashHeld: num(h.cashHeld), ownBalance: num(h.ownBalance), handedOver: num(h.handedOver),
        startCash: num(h.startCash), by: String(h.by ?? ''), ...(h.note ? { note: String(h.note) } : {}),
      }))
      .sort((a, b) => a.at.localeCompare(b.at));
  } catch {
    return [];
  }
}

/** The handover that started the current holder's time, if they got the fund through one. */
export function currentHandover(handovers: FundHandover[], holderName: string): FundHandover | null {
  const last = handovers[handovers.length - 1];
  return last && holderName && last.to.trim().toLowerCase() === holderName.trim().toLowerCase() ? last : null;
}

export function holderStart(handovers: FundHandover[], holderName: string): HolderStart {
  const h = currentHandover(handovers, holderName);
  return h ? { at: h.at, cash: h.startCash } : { at: null, cash: 0 };
}

export interface HandoverStatement {
  since: string | null;
  startCash: number;
  moneyIn: number;
  holderSpent: number;
  cashHeld: number;
  ownBalance: number;
  /** cashHeld − ownBalance: what to pass on. Negative means the club owes them. */
  toHandOver: number;
}

export function handoverStatement(input: {
  topUps: TopUpRow[];
  spend: SpendRow[];
  holderId?: string | null;
  start: HolderStart;
  /** The outgoing holder's own transactions (amount + note). */
  ownTransactions: { amount: number; note?: string | null }[];
}): HandoverStatement {
  const at = input.start.at;
  const moneyIn = round2(input.topUps.filter(t => isRealTopUp(t) && onOrAfter(t.created_at, at)).reduce((s, t) => s + Number(t.amount), 0));
  const holderSpent = round2(input.spend
    .filter(r => onOrAfter(r.date, at))
    .filter(r => !r.paid_by || (input.holderId != null && r.paid_by === input.holderId))
    .reduce((s, r) => s + r.amount, 0));
  const cashHeld = round2(input.start.cash + moneyIn - holderSpent);
  const ownBalance = round2(input.ownTransactions
    .filter(t => !/^opening balance/i.test((t.note ?? '').trim()))
    .reduce((s, t) => s + Number(t.amount), 0));
  return { since: at, startCash: round2(input.start.cash), moneyIn, holderSpent, cashHeld, ownBalance, toHandOver: round2(cashHeld - ownBalance) };
}

function num(v: unknown): number { const n = Number(v); return Number.isFinite(n) ? n : 0; }
function round2(n: number): number { return Math.round(n * 100) / 100; }
