import { useState, useEffect, useCallback } from 'react';
import { supabase } from '../lib/supabase';
import { useLiveTables } from '../lib/realtime';
import { loadPlayerBalances } from '../lib/balances';
import { fetchAllRows } from '../lib/fetchAll';

/** Page through club_fund_ledger, or the plain ledger where that view isn't there yet. */
async function fetchFundRows<T>(
  page: (table: 'club_fund_ledger' | 'transactions') => (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
): Promise<{ data: T[]; error: unknown }> {
  const res = await fetchAllRows<T>(page('club_fund_ledger'));
  return res.error ? fetchAllRows<T>(page('transactions')) : res;
}
import { splitCents, type SessionCostRow } from '../lib/clubFund';

const COURT_HOURS_ALERT_THRESHOLD = 20;

interface CurrentUser {
  id?: string;
  name?: string;
  role?: string;
}

interface PlayerBalance {
  id: string;
  name: string;
  balance: number;
  /** Money paid in (sum of positive transactions) — "Receivables" in the fund view. */
  receivables: number;
  /** Money consumed (sum of negative transactions, as a positive number) — "Payables". */
  payables: number;
  archived?: boolean | null;
}

interface Transaction {
  id: string;
  player_id: string;
  type: string;
  amount: number;
  created_at: string;
  note?: string;
  session_id?: string;
  misc_charge_id?: string;
  approved_by?: string | null;
  method?: string | null;
}

interface CourtPayment {
  id: string;
  amount: number;
  hours_purchased: number;
  note?: string;
  paid_at: string;
  /** Player who paid; null means the fund holder. */
  paid_by?: string | null;
}

interface MiscCharge {
  id: string;
  total_amount: number;
  per_player_amount: number;
  note?: string;
  created_at: string;
  /** 'birdies' or 'other'. */
  category?: string | null;
  /** Player who paid; null means the fund holder. */
  paid_by?: string | null;
}

interface TopUpRow {
  amount: number;
  created_at: string;
  note?: string | null;
  approved_by?: string | null;
  method?: string | null;
}

interface PendingSession {
  id: string;
  session_date: string;
  day: string;
  total_cost: number;
  per_person: number;
  players_count: number;
  players: (string | { name?: string; player_name?: string })[];
}

interface CourtHours {
  purchased: number;
  used: number;
  remaining: number;
  /** Set when Remaining came from a manual admin override. */
  override?: { value: number; date: string } | null;
}

interface AddCourtPaymentArgs {
  amount: number;
  hoursPurchased: number;
  note: string;
  paidAt: string;
  /** Member who paid instead of the fund holder; their wallet is credited. */
  paidBy?: string | null;
}

export interface AddSpendingArgs {
  category: 'birdies' | 'other';
  totalAmount: number;
  note: string;
  /** Member who paid instead of the fund holder; their wallet is credited. */
  paidBy?: string | null;
  /** Account names left out of the split (e.g. the treasurer account). */
  excludeNames?: string[];
}

export function useFunds(currentUser: CurrentUser | null) {
  const [fundBalance, setFundBalance]         = useState<number>(0);
  const [playerBalances, setPlayerBalances]   = useState<PlayerBalance[]>([]);
  const [myTransactions, setMyTransactions]   = useState<Transaction[]>([]);
  const [courtPayments, setCourtPayments]     = useState<CourtPayment[]>([]);
  const [miscCharges, setMiscCharges]         = useState<MiscCharge[]>([]);
  const [pendingSessions, setPendingSessions] = useState<PendingSession[]>([]);
  const [courtHours, setCourtHours]           = useState<CourtHours>({ purchased: 0, used: 0, remaining: 0, override: null });
  // Played sessions (date + court cost), for Club Fund's payment-by-payment view.
  const [sessionCosts, setSessionCosts]       = useState<SessionCostRow[]>([]);
  // Per-player charges linked to a birdie/other purchase (misc_charge_id).
  const [miscLinked, setMiscLinked]           = useState<{ misc_charge_id: string | null; amount: number }[]>([]);
  const [courtRate, setCourtRate]             = useState<number>(0);
  const [loading, setLoading]                 = useState<boolean>(true);
  const [error, setError]                     = useState<string | null>(null);
  const [allAdjustments, setAllAdjustments]   = useState<(Transaction & { player_name?: string })[]>([]);
  const [topUps, setTopUps]                   = useState<TopUpRow[]>([]);

  const canManageFunds = currentUser?.role === 'admin' || currentUser?.role === 'treasurer';

  // ── Fetchers ───────────────────────────────────────────────

  const fetchFundBalance = useCallback(async () => {
    const { map, error } = await loadPlayerBalances();
    if (error) throw error;
    setFundBalance(Object.values(map).reduce((sum, b) => sum + b.balance, 0));
  }, []);

  const fetchPlayerBalances = useCallback(async () => {
    const { data: players, error: pErr } = await supabase
      .from('players')
      .select('id, name, archived')
      .order('name');
    if (pErr) throw pErr;

    const { map, error: tErr } = await loadPlayerBalances();
    if (tErr) throw tErr;

    setPlayerBalances(players.map((p: { id: string; name: string; archived?: boolean | null }) => ({
      ...p,
      balance: map[p.id]?.balance ?? 0,
      receivables: map[p.id]?.receivables ?? 0,
      payables: map[p.id]?.payables ?? 0,
    })));
  }, []);

  // Court hourly rate (settings.court_rate) — read live so the court-float
  // value tracks any future rate change rather than a hardcoded number.
  const fetchCourtRate = useCallback(async () => {
    const { data } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'court_rate')
      .maybeSingle();
    const rate = data?.value != null ? parseFloat(String(data.value)) : NaN;
    if (!isNaN(rate)) setCourtRate(rate);
  }, []);

  const fetchMyTransactions = useCallback(async () => {
    if (!currentUser?.id) return;
    const { data, error } = await supabase
      .from('transactions')
      .select('*')
      .eq('player_id', currentUser.id)
      .order('created_at', { ascending: false });
    if (error) throw error;
    setMyTransactions(data);
  }, [currentUser?.id]);

  // Every top-up, for the Club Fund's "money in". A few hundred rows a year.
  // club_fund_ledger: what every member may see of the ledger (no names on
  // top-ups); the plain table is the fallback before that view existed.
  const fetchTopUps = useCallback(async () => {
    const { data, error } = await fetchFundRows<TopUpRow>(
      (table) => (from, to) => supabase
        .from(table)
        .select('amount, created_at, note, approved_by, method')
        .eq('type', 'top_up')
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    );
    if (error) throw error;
    setTopUps(data);
  }, []);

  const fetchMiscLinked = useCallback(async () => {
    const { data, error } = await fetchFundRows<{ misc_charge_id: string | null; amount: number }>(
      (table) => (from, to) => supabase
        .from(table)
        .select('misc_charge_id, amount')
        .eq('type', 'misc_charge')
        .not('misc_charge_id', 'is', null)
        .order('id', { ascending: true })
        .range(from, to),
    );
    if (error) throw error;
    setMiscLinked(data);
  }, []);

  const fetchCourtPayments = useCallback(async () => {
    const { data, error } = await supabase
      .from('court_payments')
      .select('*')
      .order('paid_at', { ascending: false });
    if (error) throw error;
    setCourtPayments(data);
  }, []);

  const fetchMiscCharges = useCallback(async () => {
    const { data, error } = await supabase
      .from('misc_charges')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) throw error;
    setMiscCharges(data);
  }, []);

  const fetchAllAdjustments = useCallback(async () => {
    let data: unknown[] | null;
    let error: unknown;
    const view = await supabase
      .from('club_fund_ledger')
      .select('id, player_id, type, amount, created_at, note, session_id, misc_charge_id, player_name')
      .eq('type', 'adjustment')
      .order('created_at', { ascending: false });
    if (!view.error) {
      data = (view.data ?? []).map((r: Record<string, unknown>) => ({ ...r, players: { name: r.player_name } }));
      error = null;
    } else {
      const table = await supabase
        .from('transactions')
        .select('id, player_id, type, amount, created_at, note, session_id, misc_charge_id, players!inner(name)')
        .eq('type', 'adjustment')
        .order('created_at', { ascending: false });
      data = table.data;
      error = table.error;
    }
    if (error) throw error;
    // players!inner(name) is a many-to-one join, so at runtime `players` is a
    // single object even though the generated type says array.
    type AdjRow = Record<string, unknown> & { players?: { name: string } };
    const mapped = ((data ?? []) as unknown as AdjRow[]).map((t) => ({
      id: t.id as string,
      player_id: t.player_id as string,
      type: t.type as string,
      amount: Number(t.amount),
      created_at: t.created_at as string,
      note: t.note as string | undefined,
      session_id: t.session_id as string | undefined,
      misc_charge_id: t.misc_charge_id as string | undefined,
      player_name: t.players?.name,
    }));
    setAllAdjustments(mapped);
  }, []);

  const fetchPendingSessions = useCallback(async () => {
    const { data, error } = await supabase
      .from('completed_sessions')
      .select('id, session_date, day, total_cost, per_person, players_count, players')
      .eq('auto_deducted', false)
      .order('session_date', { ascending: false });
    if (error) throw error;
    setPendingSessions(data);
  }, []);

  const fetchCourtHours = useCallback(async () => {
    const { data: cpData, error: cpErr } = await supabase
      .from('court_payments')
      .select('hours_purchased, paid_at');
    if (cpErr) throw cpErr;
    const purchased = cpData.reduce((sum: number, r: { hours_purchased: number }) => sum + Number(r.hours_purchased || 0), 0);

    const { data: csData, error: csErr } = await supabase
      .from('completed_sessions')
      .select('courts_count, created_at, session_hours, session_date, total_cost');
    if (csErr) throw csErr;
    setSessionCosts((csData ?? []) as SessionCostRow[]);
    const used = csData.reduce((sum: number, r: { courts_count: number; session_hours?: number }) => sum + (Number(r.courts_count || 0) * Number(r.session_hours ?? 2)), 0);

    const systemCalculated = purchased - used;

    // Use array select to avoid .single() throwing on missing row
    const { data: settingsRows } = await supabase
      .from('settings')
      .select('value')
      .eq('key', 'hours_override');

    let remaining = systemCalculated;
    let displayPurchased = purchased;
    let displayUsed = used;
    let activeOverride: { value: number; date: string } | null = null;
    const settingsData = settingsRows?.[0];

    if (settingsData?.value) {
      try {
        const override = JSON.parse(settingsData.value);
        if (override && typeof override.value === 'number' && override.date) {
          const overrideTime = new Date(override.date).getTime();
          // Court-hours used since the baseline was set.
          const usedSinceOverride = csData
            .filter((s: { created_at: string }) => new Date(s.created_at).getTime() > overrideTime)
            .reduce((sum: number, s: { courts_count: number; session_hours?: number }) => sum + (Number(s.courts_count || 0) * Number(s.session_hours ?? 2)), 0);
          // Hours bought since the baseline was set — these ADD to the balance.
          const purchasedSinceOverride = cpData
            .filter((c: { paid_at?: string }) => c.paid_at && new Date(c.paid_at).getTime() > overrideTime)
            .reduce((sum: number, c: { hours_purchased: number }) => sum + Number(c.hours_purchased || 0), 0);
          // Balance = baseline + bought-since − used-since.
          remaining = override.value + purchasedSinceOverride - usedSinceOverride;
          activeOverride = { value: override.value, date: override.date };
          displayPurchased = override.value + purchasedSinceOverride;
          displayUsed = usedSinceOverride;
        }
      } catch { /* ignore malformed override */ }
    }

    setCourtHours({ purchased: displayPurchased, used: displayUsed, remaining, override: activeOverride });
  }, []);

  // ── Load all ───────────────────────────────────────────────

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // Club Fund is open to every member, so its inputs load for everyone.
      await Promise.all([
        fetchFundBalance(),
        fetchMyTransactions(),
        fetchCourtHours(),
        fetchPlayerBalances(),
        fetchCourtPayments(),
        fetchMiscCharges(),
        fetchMiscLinked(),
        fetchCourtRate(),
        fetchTopUps(),
      ]);
      if (canManageFunds) {
        await Promise.all([
          fetchPendingSessions(),
          fetchAllAdjustments(),
        ]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [
    canManageFunds,
    fetchFundBalance,
    fetchMyTransactions,
    fetchPlayerBalances,
    fetchCourtPayments,
    fetchMiscCharges,
    fetchMiscLinked,
    fetchPendingSessions,
    fetchAllAdjustments,
    fetchCourtHours,
    fetchCourtRate,
    fetchTopUps,
  ]);

  useEffect(() => { loadAll(); }, [loadAll]);

  // ── Realtime ───────────────────────────────────────────────
  useLiveTables('funds_realtime',
    ['transactions', 'court_payments', 'misc_charges', 'completed_sessions', 'settings']
      .map(table => ({ table, group: 'funds', onChange: () => loadAll() })),
    { onResume: () => loadAll() },
  );

  // ── Mutations ──────────────────────────────────────────────

  // An admin adds money a player gave them (cash in hand, or a transfer seen
  // in their bank). Records who approved it and how it was paid.
  const addTopUp = async (playerId: string, amount: number, note = '', method = 'cash'): Promise<void> => {
    const { error } = await supabase.from('transactions').insert({
      player_id: playerId,
      type: 'top_up',
      amount: Math.round(Math.abs(amount) * 100) / 100,
      note,
      method,
      ...(currentUser?.id ? { approved_by: currentUser.id } : {}),
    });
    if (error) throw error;
    await loadAll();
  };

  // A member who paid for something instead of the fund holder gets the
  // amount back as wallet credit, so the club doesn't owe them anything.
  // Linked to the charge (misc_charge_id), so removing the charge removes it too.
  const creditPayer = async (playerId: string, amount: number, what: string, miscChargeId?: string): Promise<void> => {
    const { error } = await supabase.from('transactions').insert({
      player_id: playerId,
      type: 'adjustment',
      amount: Math.round(Math.abs(amount) * 100) / 100,
      note: `Paid for the club — ${what}`,
      ...(miscChargeId ? { misc_charge_id: miscChargeId } : {}),
    });
    if (error) throw error;
  };

  // Birdies or other club spending, split equally across the active members.
  // Archived players and named accounts (e.g. the treasurer) are left out.
  const addSpending = async ({ category, totalAmount, note, paidBy, excludeNames = [] }: AddSpendingArgs): Promise<void> => {
    const { data: players, error: pErr } = await supabase
      .from('players')
      .select('id, name, archived');
    if (pErr) throw pErr;

    const skip = new Set(excludeNames.filter(Boolean).map(n => n.trim().toLowerCase()));
    const sharing = (players as { id: string; name: string; archived?: boolean | null }[])
      .filter(p => !p.archived && !skip.has(p.name.trim().toLowerCase()));
    const count = sharing.length;
    if (count === 0) throw new Error('No players to share the cost');

    // Whole cents that add up to exactly the total, so no balance ever
    // carries a fraction of a cent. Sorted by name so the order is stable.
    sharing.sort((a, b) => a.name.localeCompare(b.name));
    const shares = splitCents(totalAmount, count);

    const { data: mc, error: mcErr } = await supabase
      .from('misc_charges')
      .insert({
        total_amount: Math.round(totalAmount * 100) / 100,
        per_player_amount: shares[count - 1],
        note,
        category,
        paid_by: paidBy ?? null,
        created_by: currentUser?.id,
      })
      .select()
      .single();
    if (mcErr) throw mcErr;

    const txns = sharing.map((p, i) => ({
      player_id: p.id,
      type: 'misc_charge',
      amount: -shares[i],
      misc_charge_id: mc.id,
      note,
    }));

    const { error: tErr } = await supabase.from('transactions').insert(txns);
    if (tErr) throw tErr;
    if (paidBy) await creditPayer(paidBy, totalAmount, note || category, mc.id);
    await loadAll();
  };

  const deleteMiscCharge = async (miscChargeId: string): Promise<void> => {
    const { error: tErr } = await supabase
      .from('transactions')
      .delete()
      .eq('misc_charge_id', miscChargeId);
    if (tErr) throw tErr;

    const { error: mErr } = await supabase
      .from('misc_charges')
      .delete()
      .eq('id', miscChargeId);
    if (mErr) throw mErr;

    await loadAll();
  };

  const applyMatchCharges = async (sessionId: string): Promise<void> => {
    const { data: session, error: sErr } = await supabase
      .from('completed_sessions')
      .select('*')
      .eq('id', sessionId)
      .single();
    if (sErr) throw sErr;
    if (session.auto_deducted) throw new Error('Charges already applied for this session');

    const rawPlayers: (string | { name?: string; player_name?: string })[] = session.players ?? [];
    const playerNames = rawPlayers
      .map(p => (typeof p === 'string' ? p : (p.name ?? p.player_name ?? '')))
      .filter(Boolean);

    if (playerNames.length === 0) throw new Error('No players found in session record');

    const { data: matched, error: pErr } = await supabase
      .from('players')
      .select('id, name')
      .in('name', playerNames);
    if (pErr) throw pErr;
    if (!matched.length) throw new Error('No matching players found in players table');

    // Whole-cent shares that add up to exactly the session cost.
    const sortedMatched = [...matched].sort((a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name));
    const shares = Number(session.total_cost) > 0
      ? splitCents(Number(session.total_cost), sortedMatched.length)
      : sortedMatched.map(() => Math.round(Number(session.per_person) * 100) / 100);

    const txns = sortedMatched.map((p: { id: string; name: string }, i: number) => ({
      player_id: p.id,
      type: 'match_charge',
      amount: -shares[i],
      session_id: String(sessionId),
      note: `Match — ${session.session_date} · ${sortedMatched.length} players · $${shares[i].toFixed(2)} each`,
    }));

    const { error: tErr } = await supabase.from('transactions').insert(txns);
    if (tErr) throw tErr;

    const { error: uErr } = await supabase
      .from('completed_sessions')
      .update({ auto_deducted: true })
      .eq('id', sessionId);
    if (uErr) throw uErr;

    await loadAll();
  };

  const addCourtPayment = async ({ amount, hoursPurchased, note, paidAt, paidBy }: AddCourtPaymentArgs): Promise<void> => {
    const { error } = await supabase.from('court_payments').insert({
      amount,
      hours_purchased: hoursPurchased || 0,
      note,
      paid_at: paidAt,
      paid_by: paidBy ?? null,
    });
    if (error) throw error;
    if (paidBy && amount > 0) await creditPayer(paidBy, amount, note || `Courts: ${hoursPurchased} hours`);

    // If an hours override is active, increase it by the new hours purchased
    // so the override stays in sync with actual court payments.
    if (hoursPurchased > 0) {
      const { data: rows } = await supabase
        .from('settings')
        .select('value')
        .eq('key', 'hours_override');
      const raw = rows?.[0]?.value;
      if (raw) {
        try {
          const override = JSON.parse(raw);
          if (override && typeof override.value === 'number') {
            await supabase
              .from('settings')
              .update({ value: JSON.stringify({ ...override, value: override.value + hoursPurchased }) })
              .eq('key', 'hours_override');
          }
        } catch { /* ignore malformed override */ }
      }
    }

    await loadAll();
  };

  const myBalance = myTransactions.reduce((sum, t) => sum + Number(t.amount), 0);

  return {
    fundBalance,
    playerBalances,
    myTransactions,
    myBalance,
    courtPayments,
    miscCharges,
    pendingSessions,
    allAdjustments,
    courtHours,
    sessionCosts,
    miscLinked,
    courtRate,
    courtHoursAlertThreshold: COURT_HOURS_ALERT_THRESHOLD,
    loading,
    error,
    refresh: loadAll,
    addTopUp,
    addSpending,
    topUps,
    applyMatchCharges,
    addCourtPayment,
    deleteMiscCharge,
  };
}
