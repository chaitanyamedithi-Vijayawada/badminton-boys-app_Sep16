import { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

// Admin "Money sent" log: every top-up a player has sent in, newest first.
// Read-only view of the existing `top_up` rows in `transactions`, so it never
// adds money and cannot double count. Reversal credits (a player removed from
// a played match) are also stored as `top_up` but are not money sent, so they
// are left out. Loads a page at a time to stay light as the ledger grows.

const PAGE = 25;

interface MoneySentRow {
  id: string;
  amount: number;
  created_at: string;
  note: string | null;
  players: { name: string } | null;
}

function sourceOf(note: string | null): string {
  const n = (note ?? '').toLowerCase();
  if (n.startsWith('payment deposit')) return 'Interac payment';
  if (n.startsWith('transfer deposit')) return 'Transfer';
  return note?.trim() ? note.split('·')[0].trim() : 'Added by admin';
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function MoneySentLog({ embedded = false }: { embedded?: boolean } = {}) {
  const { players } = useApp();
  const [rows, setRows] = useState<MoneySentRow[]>([]);
  const [limit, setLimit] = useState(PAGE);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const { data, error: err } = await supabase
      .from('transactions')
      .select('id, amount, created_at, note, players(name)')
      .eq('type', 'top_up')
      .or('note.is.null,note.not.ilike.*reversal*')
      .order('created_at', { ascending: false })
      .range(0, limit); // one extra row tells us whether there is more
    setLoading(false);
    if (err) { setError(err.message); return; }
    setError('');
    const list = (data ?? []) as unknown as MoneySentRow[];
    setHasMore(list.length > limit);
    setRows(list.slice(0, limit));
  }, [limit]);

  // Balances change whenever a top-up is confirmed, so reload with them.
  useEffect(() => { void load(); }, [load, players]);

  return (
    <div className={embedded ? 'mt-3' : 'neon-card card-emerald mb-4'}>
      {embedded ? (
        <div style={{ fontSize: 10 }} className="text-slate-500 mb-1.5">Money sent · top-ups added to players, newest first</div>
      ) : (
        <>
          <div className="text-sm font-semibold text-slate-200 mb-1">Money sent</div>
          <div className="text-[11px] text-slate-500 mb-3">Every top-up added to players, newest first.</div>
        </>
      )}
      {loading ? (
        <div className="text-sm text-slate-500 text-center py-2">Loading…</div>
      ) : error ? (
        <div className="text-sm text-red-400 text-center py-2">Could not load top-ups: {error}</div>
      ) : rows.length === 0 ? (
        <div className="text-sm text-slate-500 text-center py-2">No top-ups yet</div>
      ) : (
        <div className="flex flex-col">
          <div className="flex items-center text-[10px] uppercase tracking-wider text-slate-500 px-1 pb-1 border-b border-slate-800">
            <span className="w-24">Date</span>
            <span className="flex-1">Player</span>
            <span className="w-20 text-right">Amount</span>
          </div>
          {rows.map((r, i) => (
            <div
              key={r.id}
              className="flex items-center py-2 px-1"
              style={i < rows.length - 1 ? { borderBottom: '1px solid rgba(31,41,55,0.6)' } : undefined}
            >
              <span className="w-24 text-xs text-slate-400">{fmtDate(r.created_at)}</span>
              <span className="flex-1 min-w-0 pr-2">
                <span className="text-sm text-slate-200 block truncate">{r.players?.name ?? 'Unknown player'}</span>
                <span className="text-[10px] text-slate-500 block truncate">{sourceOf(r.note)}</span>
              </span>
              <span className="w-20 text-right text-sm font-semibold text-emerald-400">+${Number(r.amount).toFixed(2)}</span>
            </div>
          ))}
          {hasMore && (
            <button
              onClick={() => setLimit(l => l + PAGE)}
              className="mt-2 w-full py-2 rounded-lg bg-slate-800/50 border border-slate-700/40 text-slate-300 text-xs font-medium hover:bg-slate-700/50 transition-colors"
            >
              Show more
            </button>
          )}
        </div>
      )}
    </div>
  );
}
