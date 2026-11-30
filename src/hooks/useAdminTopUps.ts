import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { isAdminTopUpNote } from '../lib/adminTopUps';

// Top-ups an admin added to players (confirmed Interac payments and manual
// top-ups), for the Admin tab's Transfer History. Read-only view of existing
// `top_up` rows in `transactions`, so it never adds money.
// See isAdminTopUpNote for what is left out.
export interface AdminTopUp {
  id: string;
  player_name: string;
  amount: number;
  created_at: string;
  note: string | null;
}

export function useAdminTopUps(refreshKey: unknown): AdminTopUp[] {
  const [rows, setRows] = useState<AdminTopUp[]>([]);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('transactions')
      .select('id, amount, created_at, note, players(name)')
      .eq('type', 'top_up')
      .order('created_at', { ascending: false });
    if (error) return;
    type Row = { id: string; amount: number; created_at: string; note: string | null; players: { name: string } | null };
    setRows(((data ?? []) as unknown as Row[])
      .filter(r => isAdminTopUpNote(r.note))
      .map(r => ({
        id: r.id,
        player_name: r.players?.name ?? 'Unknown player',
        amount: Number(r.amount),
        created_at: r.created_at,
        note: r.note,
      })));
  }, []);

  // Balances change whenever a top-up is confirmed, so reload with them.
  useEffect(() => { void load(); }, [load, refreshKey]);

  return rows;
}
