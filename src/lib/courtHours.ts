// Court hours left in the group's bank: hours bought (court_payments) minus
// hours played (completed_sessions courts × session hours). An admin can set a
// baseline (settings.hours_override, JSON {value, date}); then it is
// baseline + bought since − played since. Shared by Wallet and Home.

import { supabase } from './supabase';

export interface CourtPurchaseRow { hours_purchased: number; paid_at?: string | null }
export interface PlayedSessionRow { courts_count: number; session_hours?: number | null; created_at: string }

export interface CourtHoursTotals {
  purchased: number;
  used: number;
  remaining: number;
  /** Set when Remaining came from a manual admin override. */
  override: { value: number; date: string } | null;
}

const playedHours = (s: PlayedSessionRow) => Number(s.courts_count || 0) * Number(s.session_hours ?? 2);

export function computeCourtHours(
  bought: CourtPurchaseRow[],
  played: PlayedSessionRow[],
  overrideJson?: string | null,
): CourtHoursTotals {
  const purchased = bought.reduce((sum, r) => sum + Number(r.hours_purchased || 0), 0);
  const used = played.reduce((sum, s) => sum + playedHours(s), 0);
  if (overrideJson) {
    try {
      const o = JSON.parse(overrideJson);
      if (o && typeof o.value === 'number' && o.date) {
        const t = new Date(o.date).getTime();
        const usedSince = played.filter(s => new Date(s.created_at).getTime() > t).reduce((sum, s) => sum + playedHours(s), 0);
        const boughtSince = bought
          .filter(c => c.paid_at && new Date(c.paid_at).getTime() > t)
          .reduce((sum, c) => sum + Number(c.hours_purchased || 0), 0);
        return {
          purchased: o.value + boughtSince,
          used: usedSince,
          remaining: o.value + boughtSince - usedSince,
          override: { value: o.value, date: o.date },
        };
      }
    } catch { /* ignore malformed override */ }
  }
  return { purchased, used, remaining: purchased - used, override: null };
}

/** "14.5", "20", "-2": hours with at most one decimal. */
export function fmtHoursLeft(n: number): string {
  return String(Math.round(n * 10) / 10);
}

/** Loads the current group's court hours. Null when it has never bought any. */
export async function fetchCourtHoursLeft(): Promise<CourtHoursTotals | null> {
  const [cp, cs, st] = await Promise.all([
    supabase.from('court_payments').select('hours_purchased, paid_at'),
    supabase.from('completed_sessions').select('courts_count, created_at, session_hours'),
    supabase.from('settings').select('value').eq('key', 'hours_override'),
  ]);
  if (cp.error || cs.error) return null;
  const totals = computeCourtHours(
    (cp.data ?? []) as CourtPurchaseRow[],
    (cs.data ?? []) as PlayedSessionRow[],
    (st.data?.[0] as { value?: string } | undefined)?.value,
  );
  if (!totals.override && totals.purchased === 0) return null;
  return totals;
}
