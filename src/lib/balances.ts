import { supabase, DEMO_MODE } from './supabase';
import { fetchAllRows } from './fetchAll';
import { getClubId } from './clubScope';

export interface BalanceRow {
  balance: number;
  /** Money in (sum of positive rows). */
  receivables: number;
  /** Money out, as a positive number. */
  payables: number;
}

/**
 * Every player's wallet balance, keyed by player id.
 *
 * Reads the `player_balances` view, which adds up the ledger in the database
 * and returns one row per player, so the app never downloads the whole
 * `transactions` table. If the view isn't there (older database, or the demo
 * club), it falls back to paging through the ledger.
 */
export async function loadPlayerBalances(): Promise<{ map: Record<string, BalanceRow>; error: unknown }> {
  if (!DEMO_MODE) {
    const { data, error } = await fetchAllRows<{ player_id: string; balance: number; receivables: number; payables: number }>(
      (from, to) => supabase
        .from('player_balances')
        .select('player_id, balance, receivables, payables')
        .order('player_id')
        .range(from, to),
    );
    if (!error) {
      const map: Record<string, BalanceRow> = {};
      data.forEach(r => {
        map[r.player_id] = {
          balance: Number(r.balance) || 0,
          receivables: Number(r.receivables) || 0,
          payables: Number(r.payables) || 0,
        };
      });
      return { map, error: null };
    }
  }

  const { data, error } = await fetchAllRows<{ player_id: string; amount: number }>(
    (from, to) => supabase
      .from('transactions')
      .select('player_id, amount')
      .order('id')
      .range(from, to),
  );
  const map: Record<string, BalanceRow> = {};
  data.forEach(t => {
    const amt = Number(t.amount);
    const m = (map[t.player_id] ??= { balance: 0, receivables: 0, payables: 0 });
    m.balance += amt;
    if (amt >= 0) m.receivables += amt;
    else m.payables -= amt;
  });
  return { map, error };
}

/** Just the balance per player id. */
export async function loadBalanceMap(): Promise<Record<string, number>> {
  const { map } = await loadPlayerBalances();
  const out: Record<string, number> = {};
  Object.entries(map).forEach(([id, b]) => { out[id] = b.balance; });
  // Members read only their own ledger rows. Where the group turned on
  // "Show balances to everyone" (settings.show_balances), member_balances()
  // returns every member's total; otherwise it returns nothing.
  const club = getClubId();
  if (!DEMO_MODE && club) {
    const { data, error } = await supabase.rpc('member_balances', { p_club: club });
    if (!error && Array.isArray(data)) {
      (data as { player_id: string; balance: number }[]).forEach(r => {
        if (!(r.player_id in out)) out[r.player_id] = Number(r.balance) || 0;
      });
    }
  }
  return out;
}
