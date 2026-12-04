import { describe, it, expect } from 'vitest';
import { handoverStatement, readHandovers, holderStart, currentHandover, HANDOVERS_KEY } from '../fundHandover';
import { summarizeClubFund, clubFundMonth, onOrAfter } from '../clubFund';

const topUps = [
  { amount: 500, created_at: '2026-06-01T10:00:00Z' },
  { amount: 300, created_at: '2026-07-01T10:00:00Z' },
  { amount: 100, created_at: '2026-06-02T10:00:00Z', note: 'Opening balance — carried over' },
  { amount: 20, created_at: '2026-06-03T10:00:00Z', note: 'Reversal — overcharge' },
];
const spend = [
  { category: 'courts' as const, amount: 600, date: '2026-06-15' },
  { category: 'birdies' as const, amount: 50, date: '2026-07-10T00:00:00Z' },
  { category: 'birdies' as const, amount: 40, date: '2026-07-11T00:00:00Z', paid_by: 'member-2' },
];

describe('handover statement', () => {
  it('cash held + own play owed, opening rows left out of own play', () => {
    const st = handoverStatement({
      topUps, spend, holderId: 'holder-1', start: { at: null, cash: 0 },
      ownTransactions: [
        { amount: -1000, note: 'Opening balance — advance' },
        { amount: -60, note: 'Saturday session' },
        { amount: 5, note: 'Charge adjustment' },
      ],
    });
    expect(st.moneyIn).toBe(800);
    expect(st.holderSpent).toBe(650); // member-paid birdies are not the holder's
    expect(st.cashHeld).toBe(150);
    expect(st.ownBalance).toBe(-55);
    expect(st.toHandOver).toBe(205);
  });

  it('negative when the club owes the holder more than their play', () => {
    const st = handoverStatement({ topUps: [], spend, holderId: null, start: { at: null, cash: 10 }, ownTransactions: [{ amount: -20 }] });
    expect(st.cashHeld).toBe(-640);
    expect(st.toHandOver).toBe(-620);
  });

  it('the next holder starts from the handover with the cash taken over', () => {
    const settings = { fund_manager: 'New', [HANDOVERS_KEY]: JSON.stringify([{ at: '2026-06-20T00:00:00Z', from: 'Old', to: 'New', cashHeld: 400, ownBalance: -10, handedOver: 410, startCash: 400, by: 'Admin' }]) };
    const hs = readHandovers(settings);
    expect(currentHandover(hs, 'new')?.from).toBe('Old');
    const start = holderStart(hs, settings.fund_manager);
    expect(start).toEqual({ at: '2026-06-20T00:00:00Z', cash: 400 });
    // after the handover: +300 in, −50 holder birdies
    const sum = summarizeClubFund({ topUps, spend, balances: [], holderId: null, courtHoursRemaining: 0, courtRate: 0, start });
    expect(sum.holderPosition).toBe(650);
    expect(sum.moneyIn).toBe(800); // totals unchanged
    expect(holderStart(hs, 'Someone else')).toEqual({ at: null, cash: 0 });
  });

  it('month running position counts from the handover', () => {
    const start = { at: '2026-06-20T00:00:00Z', cash: 400 };
    const june = clubFundMonth({ topUps, spend, month: '2026-06', start });
    expect(june.carriedIn).toBe(0);
    expect(june.carriedOut).toBe(400);
    const july = clubFundMonth({ topUps, spend, month: '2026-07', start });
    expect(july.carriedIn).toBe(400);
    expect(july.carriedOut).toBe(650);
  });

  it('date-only rows on the handover day belong to the outgoing holder', () => {
    expect(onOrAfter('2026-06-20', '2026-06-20T18:00:00Z')).toBe(false);
    expect(onOrAfter('2026-06-21', '2026-06-20T18:00:00Z')).toBe(true);
    expect(onOrAfter('2026-06-20T19:00:00Z', '2026-06-20T18:00:00Z')).toBe(true);
  });

  it('ignores broken records', () => {
    expect(readHandovers({ [HANDOVERS_KEY]: 'nope' })).toEqual([]);
    expect(readHandovers({})).toEqual([]);
  });
});
