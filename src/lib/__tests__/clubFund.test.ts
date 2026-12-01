import { describe, expect, it } from 'vitest';
import {
  summarizeClubFund, isRealTopUp, courtPaymentsToSpend, miscChargesToSpend,
  categoryOfMisc, myMonthSummary, sessionsCovered, splitCents, paymentPeriods, purchaseRecovery, clubFundMonth,
} from '../clubFund';

describe('isRealTopUp', () => {
  it('skips reversals, opening balances and non-positive rows', () => {
    expect(isRealTopUp({ amount: 50, created_at: '2026-11-01', note: 'Payment Deposit Confirmed by Admin' })).toBe(true);
    expect(isRealTopUp({ amount: 10.48, created_at: '2026-11-01', note: 'Reversal Credit — Removed from Match' })).toBe(false);
    expect(isRealTopUp({ amount: 40, created_at: '2026-05-22', note: 'Opening balance' })).toBe(false);
    expect(isRealTopUp({ amount: -1476.54, created_at: '2026-05-22', note: 'Opening balance — advance' })).toBe(false);
    expect(isRealTopUp({ amount: 0, created_at: '2026-11-01' })).toBe(false);
  });
});

describe('spend rows', () => {
  it('drops hour-only corrections from court payments', () => {
    const rows = courtPaymentsToSpend([
      { amount: 0, hours_purchased: 55.5, paid_at: '2026-05-01' },
      { amount: 840, hours_purchased: 37, paid_at: '2026-11-27', paid_by: null },
    ]);
    expect(rows).toEqual([{ category: 'courts', amount: 840, date: '2026-11-27', paid_by: null, hours: 37, note: null }]);
  });

  it('reads the category, or guesses birdies from the note', () => {
    expect(categoryOfMisc('other', 'Birdie purchase')).toBe('other');
    expect(categoryOfMisc(null, '10 birdie packs')).toBe('birdies');
    expect(categoryOfMisc(undefined, 'Shuttlecock purchase')).toBe('birdies');
    expect(categoryOfMisc(null, 'Nets')).toBe('other');
    expect(miscChargesToSpend([{ total_amount: 160, created_at: '2026-10-31T10:00:00Z', note: 'birdies' }])[0].category).toBe('birdies');
  });
});

describe('summarizeClubFund', () => {
  const base = {
    topUps: [
      { amount: 100, created_at: '2026-10-22T10:00:00Z', note: 'Payment Deposit Confirmed by Admin', approved_by: 'p-holder', method: 'interac' },
      { amount: 80, created_at: '2026-11-02T10:00:00Z', note: 'Cash', approved_by: 'p-a', method: 'cash' },
      { amount: 9.08, created_at: '2026-11-03T10:00:00Z', note: 'Reversal Credit — Removed from Match' },
    ],
    spend: [
      { category: 'courts' as const, amount: 908, date: '2026-10-17', hours: 40 },
      { category: 'birdies' as const, amount: 40, date: '2026-11-05T00:00:00Z', paid_by: 'p-siva' },
      { category: 'birdies' as const, amount: 20, date: '2026-11-06T00:00:00Z', paid_by: 'p-holder' },
    ],
    balances: [
      { id: 'p-holder', name: 'Fund Holder', balance: -500 },
      { id: 'p-t', name: 'Treasurer', balance: -5.71 },
      { id: 'p-a', name: 'Ann', balance: 30 },
      { id: 'p-b', name: 'Bo', balance: 10 },
    ],
    holderId: 'p-holder',
    excludeNames: ['fund holder', 'TREASURER'],
    lowThreshold: 20,
    courtHoursRemaining: 30,
    courtRate: 22.7,
  };

  it('splits money in, money out and the fund holder position', () => {
    const s = summarizeClubFund(base);
    expect(s.moneyIn).toBe(180);
    expect(s.spent).toEqual({ courts: 908, birdies: 60, other: 0 });
    expect(s.totalSpent).toBe(968);
    expect(s.courtHoursBought).toBe(40);
    expect(s.holderSpent).toBe(928);
    expect(s.membersSpent).toBe(40);
    expect(s.holderPosition).toBe(-748);
  });

  it('leaves the fund holder and treasurer accounts out of members credit', () => {
    const s = summarizeClubFund(base);
    expect(s.membersCredit).toBe(40);
    expect(s.membersCount).toBe(2);
    expect(s.lowCount).toBe(1);
    expect(s.unplayedCourtValue).toBe(681);
  });

  it('groups real top-ups by the admin who approved them', () => {
    const s = summarizeClubFund(base);
    expect(s.approvals).toEqual([
      { id: 'p-holder', total: 100, cash: 0, count: 1 },
      { id: 'p-a', total: 80, cash: 80, count: 1 },
    ]);
    expect(s.unapprovedIn).toBe(0);
    expect(summarizeClubFund({ ...base, topUps: [{ amount: 20, created_at: '2026-11-01' }] }).unapprovedIn).toBe(20);
  });

  it('groups money in and out by month, newest first', () => {
    const s = summarizeClubFund(base);
    expect(s.months).toEqual([
      { month: '2026-11', moneyIn: 80, moneyOut: 60 },
      { month: '2026-10', moneyIn: 100, moneyOut: 908 },
    ]);
  });

  it('treats spending with no payer as the fund holder’s', () => {
    const s = summarizeClubFund({ ...base, holderId: null });
    expect(s.holderSpent).toBe(908);
    expect(s.membersSpent).toBe(60);
  });
});

describe('my wallet helpers', () => {
  const txns = [
    { type: 'match_charge', amount: -11.35, created_at: '2026-11-28T17:00:00Z' },
    { type: 'match_charge', amount: -12.65, created_at: '2026-11-25T03:00:00Z' },
    { type: 'misc_charge', amount: -5.71, created_at: '2026-11-10T03:00:00Z' },
    { type: 'top_up', amount: 50, created_at: '2026-11-02T03:00:00Z' },
    { type: 'top_up', amount: 100, created_at: '2026-10-22T03:00:00Z' },
  ];

  it('sums one month', () => {
    expect(myMonthSummary(txns, '2026-11')).toEqual({ toppedUp: 50, sessions: -24, sessionCount: 2, other: -5.71 });
  });

  it('estimates sessions a balance covers', () => {
    expect(sessionsCovered(30, txns)).toEqual({ count: 2, typical: 12 });
    expect(sessionsCovered(-5, txns)).toBeNull();
    expect(sessionsCovered(30, [])).toBeNull();
  });
});

describe('splitCents', () => {
  const cents = (xs: number[]) => xs.reduce((s, x) => s + Math.round(x * 100), 0);
  it('adds up to exactly the total, in whole cents', () => {
    for (const [total, n] of [[160, 28], [38.08, 26], [19.5, 28], [100, 3], [0.01, 4], [217.58, 27]] as const) {
      const shares = splitCents(total, n);
      expect(shares).toHaveLength(n);
      expect(cents(shares)).toBe(Math.round(total * 100));
      shares.forEach(s => expect(Math.round(s * 100) / 100).toBe(s));
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(0.0100001);
    }
  });
  it('gives the leftover cents to the first shares', () => {
    expect(splitCents(100, 3)).toEqual([33.34, 33.33, 33.33]);
    expect(splitCents(160, 28).filter(s => s === 5.72)).toHaveLength(12);
    expect(splitCents(5, 0)).toEqual([]);
  });
});

describe('paymentPeriods', () => {
  const payments = [
    { amount: 0, hours_purchased: 1, paid_at: '2026-11-23' },
    { amount: 840, hours_purchased: 37, paid_at: '2026-10-31' },
    { amount: 840, hours_purchased: 37, paid_at: '2026-11-27' },
  ];
  const sessions = [
    { session_date: '2026-10-30', total_cost: 99, courts_count: 3, session_hours: 2 },
    { session_date: '2026-11-01', total_cost: 136.2, courts_count: 3, session_hours: 2 },
    { session_date: '2026-11-26', total_cost: 90.8, courts_count: 2, session_hours: 2 },
    { session_date: '2026-11-27', total_cost: 136.2, courts_count: 3, session_hours: 2 },
    { session_date: '2026-11-29', total_cost: 90.8, courts_count: 2, session_hours: 2 },
  ];
  const topUps = [
    { amount: 50, created_at: '2026-11-05T10:00:00Z' },
    { amount: 9.08, created_at: '2026-11-06T10:00:00Z', note: 'Reversal Credit' },
    { amount: 100, created_at: '2026-11-28T10:00:00Z' },
  ];

  it('gives each court payment its own period, newest first', () => {
    const [now, before] = paymentPeriods({ payments, sessions, topUps });
    expect(now).toMatchObject({
      paidOn: '2026-11-27', until: null, amount: 840, hours: 37,
      sessions: 2, sessionsCost: 227, courtHoursUsed: 10, moneyIn: 100, stillToRecover: 613,
    });
    expect(before).toMatchObject({
      paidOn: '2026-10-31', until: '2026-11-27',
      sessions: 2, sessionsCost: 227, courtHoursUsed: 10, moneyIn: 50,
    });
  });

  it('skips hour-only corrections and is empty with no payments', () => {
    expect(paymentPeriods({ payments: [], sessions, topUps })).toEqual([]);
    expect(paymentPeriods({ payments, sessions, topUps })).toHaveLength(2);
  });
});

describe('purchaseRecovery', () => {
  it('compares each purchase with what was charged to players', () => {
    const rows = purchaseRecovery(
      [
        { id: 'a', total_amount: 38.08, created_at: '2026-06-13T10:00:00Z', category: 'birdies' },
        { id: 'b', total_amount: 160, created_at: '2026-10-31T10:00:00Z', note: '10 birdie packs' },
      ],
      [
        ...Array.from({ length: 24 }, () => ({ misc_charge_id: 'a', amount: -1.52 })),
        ...splitCents(160, 28).map(s => ({ misc_charge_id: 'b', amount: -s })),
        { misc_charge_id: null, amount: -3 },
      ],
    );
    expect(rows.map(r => r.id)).toEqual(['b', 'a']);
    expect(rows[0]).toMatchObject({ category: 'birdies', charged: 160, players: 28, stillToRecover: 0 });
    expect(rows[1]).toMatchObject({ charged: 36.48, players: 24, stillToRecover: 1.6 });
  });
});

describe('clubFundMonth', () => {
  const topUps = [
    { amount: 500, created_at: '2026-10-05T18:00:00Z', approved_by: 'a1', method: 'cash' },
    { amount: 300, created_at: '2026-11-03T18:00:00Z', approved_by: 'a1', method: 'interac' },
    { amount: 100, created_at: '2026-11-20T18:00:00Z' },
    { amount: 40, created_at: '2026-11-21T18:00:00Z', note: 'Reversal Credit' },
    { amount: 200, created_at: '2026-12-01T18:00:00Z' },
  ];
  const spend = [
    { category: 'courts' as const, amount: 840, date: '2026-10-01', paid_by: null },
    { category: 'birdies' as const, amount: 60, date: '2026-11-10', paid_by: null },
    { category: 'other' as const, amount: 25, date: '2026-11-12', paid_by: 'm1' },
  ];

  it('shows only that month, with the running position carried in and out', () => {
    const m = clubFundMonth({ topUps, spend, holderId: 'h', month: '2026-11' });
    expect(m.moneyIn).toBe(400);
    expect(m.spent).toEqual({ courts: 0, birdies: 60, other: 25 });
    expect(m.totalSpent).toBe(85);
    expect(m.membersSpent).toBe(25);
    expect(m.carriedIn).toBe(-340);
    expect(m.carriedOut).toBe(0);
    expect(m.approvals).toEqual([{ id: 'a1', total: 300, cash: 0, count: 1 }]);
    expect(m.unapprovedIn).toBe(100);
  });

  it('ends the latest month at the all-time position', () => {
    const all = summarizeClubFund({ topUps, spend, balances: [], holderId: 'h', courtHoursRemaining: 0, courtRate: 0 });
    const dec = clubFundMonth({ topUps, spend, holderId: 'h', month: '2026-12' });
    expect(dec.carriedOut).toBe(all.holderPosition);
  });
});
