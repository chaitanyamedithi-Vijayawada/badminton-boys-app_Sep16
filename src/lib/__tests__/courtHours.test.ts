import { describe, it, expect, vi } from 'vitest';
vi.mock('../supabase', () => ({ supabase: {} }));
import { computeCourtHours, fmtHoursLeft } from '../courtHours';

describe('computeCourtHours', () => {
  const bought = [{ hours_purchased: 20, paid_at: '2026-11-01' }, { hours_purchased: 10, paid_at: '2026-12-01' }];
  const played = [
    { courts_count: 2, session_hours: 2, created_at: '2026-11-10' },
    { courts_count: 3, session_hours: 1.5, created_at: '2026-12-05' },
  ];

  it('is bought minus played', () => {
    expect(computeCourtHours(bought, played).remaining).toBe(30 - 4 - 4.5);
  });

  it('uses the admin baseline when set', () => {
    const t = computeCourtHours(bought, played, JSON.stringify({ value: 12, date: '2026-11-20' }));
    expect(t.remaining).toBe(12 + 10 - 4.5);
    expect(t.override).toEqual({ value: 12, date: '2026-11-20' });
  });

  it('ignores a broken baseline', () => {
    expect(computeCourtHours(bought, played, 'nope').remaining).toBe(21.5);
  });

  it('formats with at most one decimal', () => {
    expect(fmtHoursLeft(14.5)).toBe('14.5');
    expect(fmtHoursLeft(20)).toBe('20');
    expect(fmtHoursLeft(3.333)).toBe('3.3');
  });
});
