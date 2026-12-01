import { describe, it, expect } from 'vitest';
import { buildPlayerLedger, sessionBalanceChange, type LedgerRow } from '../ledger';
import { fetchAllRows } from '../fetchAll';

const row = (p: Partial<LedgerRow>): LedgerRow => ({ type: 'match_charge', amount: 0, session_id: null, created_at: '', note: '', ...p });

describe('session balance change', () => {
  // Two extra sessions on back-to-back days at the same price, then today.
  const ledger = buildPlayerLedger([
    row({ type: 'top_up', amount: 120, created_at: '2026-11-20T10:00:00Z' }),
    row({ amount: -8.41, session_id: '97', created_at: '2026-11-26T03:00:00Z', note: 'Match — 2026-11-25 · wednesday (2026-11-28)' }),
    row({ amount: -11.35, created_at: '2026-11-28T06:00:00Z', note: 'Extra Session — Training · 2026-11-27' }),
    row({ amount: -11.35, created_at: '2026-11-28T17:35:00Z', note: 'Extra Session — Tournament · 2026-11-28' }),
  ]);

  it('gives each session its own before and after balance', () => {
    const a = sessionBalanceChange(ledger, { isExtra: true, sessionDate: '2026-11-27' })!;
    const b = sessionBalanceChange(ledger, { isExtra: true, sessionDate: '2026-11-28' })!;
    expect(a.before).toBeCloseTo(111.59);
    expect(a.after).toBeCloseTo(100.24);
    expect(b.before).toBeCloseTo(100.24);
    expect(b.after).toBeCloseTo(88.89);
    expect(ledger.balance).toBeCloseTo(88.89);
  });

  it('uses session_id for regular sessions', () => {
    const c = sessionBalanceChange(ledger, { completedId: 97 })!;
    expect(c.before).toBeCloseTo(120);
    expect(c.charge).toBeCloseTo(8.41);
    expect(c.after).toBeCloseTo(111.59);
  });

  it('shows nothing when there is no ledger row', () => {
    expect(sessionBalanceChange(ledger, { completedId: 1 })).toBeNull();
    expect(sessionBalanceChange(null, { completedId: 97 })).toBeNull();
  });
});

describe('fetchAllRows', () => {
  const all = Array.from({ length: 2345 }, (_, i) => i);
  it('reads past the 1,000-row cap', async () => {
    const { data } = await fetchAllRows<number>(async (from, to) => ({ data: all.slice(from, Math.min(to + 1, from + 1000)), error: null }));
    expect(data.length).toBe(2345);
  });
  it('still reads everything when the server cap is smaller than the page', async () => {
    const { data } = await fetchAllRows<number>(async (from, to) => ({ data: all.slice(from, Math.min(to + 1, from + 500)), error: null }));
    expect(data).toEqual(all);
  });
});
