// Fund holder statement: how much of the money the fund holder paid for court
// hours has been recovered (hours played and charged to players) and how much
// is still owed (hours bought but not yet played).
//
// Unplayed hours are taken to belong to the most recent purchases (hours are
// used oldest first). Rows with no amount (backfills, corrections) only move
// the hour count; they carry no money.

export interface CourtPaymentRow {
  id: string;
  amount: number;
  hours_purchased: number;
  paid_at: string;
  note?: string;
}

export interface StatementLine {
  id: string;
  paidAt: string;
  note?: string;
  amount: number;
  hours: number;
  rate: number;        // $ per hour for this purchase
  hoursUnplayed: number;
  recovered: number;   // $ already charged back through play
  owed: number;        // $ still to come back
}

export interface Statement {
  lines: StatementLine[];   // newest first, paid purchases only
  totalPaid: number;
  totalRecovered: number;
  totalOwed: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function fundHolderStatement(payments: CourtPaymentRow[], remainingHours: number): Statement {
  const paid = payments
    .filter(p => Number(p.amount) > 0 && Number(p.hours_purchased) > 0)
    .sort((a, b) => (a.paid_at < b.paid_at ? 1 : a.paid_at > b.paid_at ? -1 : 0));

  let left = Math.max(0, Number(remainingHours) || 0);
  const lines: StatementLine[] = paid.map(p => {
    const amount = Number(p.amount);
    const hours = Number(p.hours_purchased);
    const rate = amount / hours;
    const hoursUnplayed = Math.min(hours, left);
    left -= hoursUnplayed;
    const owed = r2(hoursUnplayed * rate);
    return {
      id: p.id, paidAt: p.paid_at, note: p.note, amount, hours,
      rate: r2(rate), hoursUnplayed, owed, recovered: r2(amount - owed),
    };
  });

  const totalPaid = r2(lines.reduce((s, l) => s + l.amount, 0));
  const totalOwed = r2(lines.reduce((s, l) => s + l.owed, 0));
  return { lines, totalPaid, totalOwed, totalRecovered: r2(totalPaid - totalOwed) };
}

/**
 * Only the recent payment(s): those not yet fully recovered, or the latest one
 * when everything has been recovered. Totals cover just those payments.
 */
export function recentStatement(payments: CourtPaymentRow[], remainingHours: number): Statement {
  const all = fundHolderStatement(payments, remainingHours);
  const open = all.lines.filter(l => l.owed > 0);
  const lines = open.length ? open : all.lines.slice(0, 1);
  const totalPaid = r2(lines.reduce((s, l) => s + l.amount, 0));
  const totalOwed = r2(lines.reduce((s, l) => s + l.owed, 0));
  return { lines, totalPaid, totalOwed, totalRecovered: r2(totalPaid - totalOwed) };
}
