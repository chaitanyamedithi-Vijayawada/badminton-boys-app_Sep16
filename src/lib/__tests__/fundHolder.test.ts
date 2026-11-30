import { describe, expect, it } from 'vitest';
import { fundHolderStatement, recentStatement } from '../fundHolder';

const pay = (id: string, paid_at: string, amount: number, hours: number) =>
  ({ id, paid_at, amount, hours_purchased: hours });

describe('fundHolderStatement', () => {
  it('puts unplayed hours on the newest purchase', () => {
    const s = fundHolderStatement(
      [pay('a', '2026-10-31', 840, 37), pay('b', '2026-11-27', 840, 37)],
      29.5,
    );
    expect(s.lines.map(l => l.id)).toEqual(['b', 'a']);
    expect(s.lines[0]).toMatchObject({ hoursUnplayed: 29.5, owed: 669.73, recovered: 170.27 });
    expect(s.lines[1]).toMatchObject({ hoursUnplayed: 0, owed: 0, recovered: 840 });
    expect(s.totalPaid).toBe(1680);
    expect(s.totalOwed).toBe(669.73);
    expect(s.totalRecovered).toBe(1010.27);
  });

  it('spills unplayed hours into older purchases', () => {
    const s = fundHolderStatement([pay('a', '2026-01-01', 100, 10), pay('b', '2026-02-01', 200, 10)], 15);
    expect(s.lines.find(l => l.id === 'b')!.owed).toBe(200);
    expect(s.lines.find(l => l.id === 'a')!.owed).toBe(50);
    expect(s.totalOwed).toBe(250);
  });

  it('ignores zero-amount corrections and never goes negative', () => {
    const s = fundHolderStatement([pay('c', '2026-03-01', 0, 5), pay('a', '2026-01-01', 100, 10)], -3);
    expect(s.lines.map(l => l.id)).toEqual(['a']);
    expect(s.totalOwed).toBe(0);
    expect(s.totalRecovered).toBe(100);
  });

  it('caps what is owed at what was paid', () => {
    const s = fundHolderStatement([pay('a', '2026-01-01', 100, 10)], 50);
    expect(s.totalOwed).toBe(100);
    expect(s.totalRecovered).toBe(0);
  });

  it('recent view keeps only the payment still being paid back', () => {
    const s = recentStatement([pay('a', '2026-10-31', 840, 37), pay('b', '2026-11-27', 840, 37)], 29.5);
    expect(s.lines.map(l => l.id)).toEqual(['b']);
    expect(s).toMatchObject({ totalPaid: 840, totalRecovered: 170.27, totalOwed: 669.73 });
  });

  it('recent view shows the latest payment once everything is recovered', () => {
    const s = recentStatement([pay('a', '2026-10-31', 840, 37), pay('b', '2026-11-27', 840, 37)], 0);
    expect(s.lines.map(l => l.id)).toEqual(['b']);
    expect(s.totalOwed).toBe(0);
  });
});
