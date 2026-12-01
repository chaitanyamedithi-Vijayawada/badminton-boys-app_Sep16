import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { buildPlayerLedger, type LedgerRow, type PlayerLedger } from '../lib/ledger';

/**
 * One player's ledger with per-session charges and running balances.
 * Reloads when `refreshKey` changes (pass the player's balance so a new charge
 * or top-up refreshes it). Returns null until loaded or if it can't load.
 */
export function usePlayerLedger(playerId: string | undefined, refreshKey?: unknown): PlayerLedger | null {
  const [ledger, setLedger] = useState<PlayerLedger | null>(null);

  useEffect(() => {
    if (!playerId) { setLedger(null); return; }
    let cancelled = false;
    (async () => {
      const { data, error } = await fetchAllRows<LedgerRow>(
        (from, to) => supabase
          .from('transactions')
          .select('type, amount, session_id, created_at, note')
          .eq('player_id', playerId)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to) as unknown as PromiseLike<{ data: LedgerRow[] | null; error: unknown }>,
      );
      if (cancelled) return;
      setLedger(error ? null : buildPlayerLedger(data));
    })();
    return () => { cancelled = true; };
  }, [playerId, refreshKey]);

  return ledger;
}
