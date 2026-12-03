import { useState, useEffect,useMemo} from 'react';
import { DollarSign, ToggleLeft, ToggleRight, Send, AlertCircle, Lock, Unlock, KeyRound, CalendarPlus, ShieldCheck, X, CheckCircle, Delete, Pencil, ChevronDown, ScanFace } from 'lucide-react';
import { hiddenAdmins, HIDDEN_ADMINS_KEY } from '../lib/homeAdmins';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { getWeekKey, getCompletedWeekKey, sortExtraSessionsByDate, parseCourtSplit, courtSplitCourtHours, DEFAULT_COURT_SPLIT } from '../lib/constants';
import type { CourtSplit, CourtSplitSegment } from '../lib/constants';
import { getCurrentWeekRange, isExtraSessionEnded, getPacificNow, getSessionLabel, getPlayDay, getLastEndedSessionDate } from '../lib/cutoff';
import { sessionEndAt, weekKeyForDate, ymd } from '../lib/schedule';
import PlayDaysConfig from '../components/admin/PlayDaysConfig';
import type { Day, Player } from '../types';
import PlayerAvatar from '../components/PlayerAvatar';
import LowBalanceReminders from '../components/admin/LowBalanceReminders';
import PaymentSettings from '../components/admin/PaymentSettings';
import CourtHoursAlert from '../components/admin/CourtHoursAlert';
import { useAdminTopUps } from '../hooks/useAdminTopUps';

import {
  canUseBiometrics, biometricLabel, hasPasskeyOnDevice, hasAdminPasskeyOnDevice, prepareAdminUnlock,
  enableAdminPasskey, disableAdminPasskey, adminPasskeyOfferDismissed, dismissAdminPasskeyOffer,
  type PreparedPasskey,
} from '../lib/passkeys';
import { notifyBroadcast, notifyTopUpConfirmed, notifyPaymentConfirmedPush } from '../lib/notifications';
import { methodKeyOf } from '../lib/payments';
import { lowBalanceRule, isLowBalance } from '../lib/lowBalance';
import { ADMIN_SECTIONS, readAdminSection, saveAdminSection, type AdminSection } from '../lib/adminSections';

const TRANSFER_ALERT_STYLES = `
  @keyframes heartbeat {
    0%,100% { transform: scale(1); }
    14%      { transform: scale(1.04); }
    28%      { transform: scale(1); }
    42%      { transform: scale(1.04); }
    56%      { transform: scale(1); }
  }
  @keyframes borderRotate {
    0%   { background-position: 0% 50%; }
    50%  { background-position: 100% 50%; }
    100% { background-position: 0% 50%; }
  }
  .transfer-alert-wrapper {
    padding: 2px;
    border-radius: 22px;
    background: var(--accent);
    background-size: 300% 300%;
    animation: none;
    transform-origin: center;
    margin-bottom: 1rem;
  }
  .transfer-alert-inner {
    border-radius: 20px;
    overflow: hidden;
  }
`;



function SplitCourtConfig({ day }: { day: Day }) {
  const { settings, loadSettings, showToast, ratePerCourt, verifyAdminPin } = useApp();

  const stored = parseCourtSplit(settings[`court_split_${day}`]);
  const [enabled, setEnabled] = useState<boolean>(stored?.enabled ?? false);
  const [segments, setSegments] = useState<CourtSplitSegment[]>(
    stored && stored.segments.length ? stored.segments : DEFAULT_COURT_SPLIT.segments
  );

  // Re-sync if settings are reloaded (e.g. after our own save or a realtime update).
  useEffect(() => {
    const s = parseCourtSplit(settings[`court_split_${day}`]);
    setEnabled(s?.enabled ?? false);
    if (s && s.segments.length) setSegments(s.segments);
  }, [settings, day]);

  const perHour = ratePerCourt / 2;
  const courtHours = courtSplitCourtHours({ enabled: true, segments });
  const total = courtHours * perHour;

  const persist = async (next: CourtSplit) => {
    await supabase.from('settings').upsert(
      { key: `court_split_${day}`, value: JSON.stringify(next) },
      { onConflict: 'key' }
    );
    await loadSettings();
  };

  const handleToggle = async () => {
    if (!verifyAdminPin()) return;
    const next = !enabled;
    setEnabled(next);
    await persist({ enabled: next, segments });
    showToast(next ? `${getSessionLabel(day)} split-court ON` : `${getSessionLabel(day)} split-court OFF — back to normal`);
  };

  const commit = async (segs: CourtSplitSegment[]) => {
    setSegments(segs);
    await persist({ enabled, segments: segs });
  };

  const setCourts = (i: number, courts: number) =>
    commit(segments.map((s, idx) => (idx === i ? { ...s, courts } : s)));
  const setHours = (i: number, hours: number) =>
    commit(segments.map((s, idx) => (idx === i ? { ...s, hours } : s)));
  const addSegment = () => commit([...segments, { courts: 1, hours: 1 }]);
  const removeSegment = (i: number) => {
    if (segments.length <= 1) return;
    commit(segments.filter((_, idx) => idx !== i));
  };

  return (
    <div className="bg-white/[0.05] border border-violet-400/10 rounded-xl p-3 mb-2">
      <div className="flex items-center justify-between">
        <div>
          <div className="text-sm font-medium text-slate-200 capitalize">{day} · split court</div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            Different courts per hour — turn on for this session, off after
          </div>
        </div>
        <button
          onClick={handleToggle}
          className={`flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full border ${
            enabled
              ? 'bg-amber-900/40 text-amber-400 border-amber-700/40'
              : 'bg-slate-800/60 text-slate-400 border-slate-700/50'
          }`}
        >
          {enabled ? <ToggleRight size={14} /> : <ToggleLeft size={14} />}
          {enabled ? 'On' : 'Off'}
        </button>
      </div>

      {enabled && (
        <div className="mt-3 space-y-2">
          {segments.map((seg, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 w-12">Block {i + 1}</span>
              <select
                value={seg.courts}
                onChange={e => setCourts(i, Number(e.target.value))}
                className="bg-slate-900/60 border border-slate-700/50 rounded-lg px-2 py-1 text-xs text-slate-100 focus:outline-none"
              >
                {[1,2,3,4,5,6,7,8,9].map(n => <option key={n} value={n}>{n} court{n !== 1 ? 's' : ''}</option>)}
              </select>
              <span className="text-[11px] text-slate-500">for</span>
              <input
                type="number"
                min="0.5"
                step="0.5"
                value={seg.hours}
                onChange={e => setHours(i, Number(e.target.value))}
                className="w-16 bg-slate-900/60 border border-slate-700/50 rounded-lg px-2 py-1 text-xs text-slate-100 focus:outline-none"
              />
              <span className="text-[11px] text-slate-500">hr</span>
              {segments.length > 1 && (
                <button onClick={() => removeSegment(i)} className="ml-auto text-red-400/60 hover:text-red-400 p-1">
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
          <button
            onClick={addSegment}
            className="text-xs text-violet-400 hover:text-violet-300 font-medium"
          >
            + Add another block
          </button>
          <div className="mt-2 pt-2 border-t border-slate-700/40 flex items-center justify-between text-xs">
            <span className="text-slate-400">{courtHours} court-hours @ ${perHour.toFixed(2)}/hr</span>
            <span className="text-violet-300 font-semibold">Total: ${total.toFixed(2)}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function VotingLockToggle({ day }: { day: Day }) {
  const { settings, loadSettings, showToast } = useApp();
  const isLocked = settings[`voting_locked_${day}`] === 'true';

  const toggle = async () => {
    const newVal = !isLocked;
    await supabase.from('settings').upsert(
      { key: `voting_locked_${day}`, value: String(newVal) },
      { onConflict: 'key' }
    );
    await loadSettings();
    showToast(newVal ? `${getSessionLabel(day)} voting locked 🔒` : `${getSessionLabel(day)} voting unlocked 🔓`);
  };

  return (
    <div style={{
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'space-between',
      background: isLocked ? 'rgba(251,191,36,0.08)' : 'rgba(15,23,42,0.5)',
      border: `1px solid ${isLocked ? 'rgba(251,191,36,0.3)' : 'rgba(30,41,59,0.8)'}`,
      borderRadius: 12,
      padding: '12px 16px',
      marginBottom: 8,
      transition: 'all 0.3s',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        {isLocked ? <Lock size={18} color="#fbbf24" /> : <Unlock size={18} color="#94a3b8" />}
        <div>
          <div style={{ fontSize: 13, fontWeight: 600, color: isLocked ? '#fbbf24' : '#94a3b8' }}>
            {getSessionLabel(day)} voting
          </div>
          <div style={{ fontSize: 11, color: '#55556a', marginTop: 2 }}>
            {isLocked ? 'Players cannot vote' : 'Players can vote freely'}
          </div>
        </div>
      </div>
      <button
        onClick={toggle}
        style={{
          padding: '6px 16px',
          borderRadius: 8,
          border: 'none',
          background: isLocked ? '#fbbf24' : '#1e293b',
          color: isLocked ? '#94a3b8' : '#94a3b8',
          fontSize: 12,
          fontWeight: 600,
          cursor: 'pointer',
          transition: 'all 0.2s',
        }}
      >
        {isLocked ? 'Unlock' : 'Lock'}
      </button>
    </div>
  );
}

// Admin control for the minimum balance a player must hold to vote Going or
// add a guest. Stored in settings.min_vote_balance (default 30); 0 disables it.
function MinVoteBalanceConfig() {
  const { settings, loadSettings, showToast, verifyAdminPin } = useApp();
  const [val, setVal] = useState<string>(settings['min_vote_balance'] ?? '30');

  useEffect(() => { setVal(settings['min_vote_balance'] ?? '30'); }, [settings]);

  const save = async () => {
    if (!verifyAdminPin()) return;
    const n = parseFloat(val);
    if (isNaN(n) || n < 0) { showToast('Enter a valid amount (0 to disable)'); return; }
    await supabase.from('settings').upsert({ key: 'min_vote_balance', value: String(n) }, { onConflict: 'key' });
    await loadSettings();
    showToast(n > 0 ? `Minimum balance to vote set to $${n.toFixed(2)}` : 'Minimum-balance gate turned off');
  };

  return (
    <div className="bg-white/[0.05] border border-violet-400/10 rounded-xl p-3 mt-2">
      <div className="text-sm font-medium text-slate-200">Minimum balance to vote</div>
      <div className="text-[11px] text-slate-500 mt-0.5 mb-2">
        Players need at least this much to vote Going or add a guest. Set 0 to turn it off. Admins are exempt.
      </div>
      <div className="flex items-center gap-2">
        <span className="text-slate-400 text-sm">$</span>
        <input
          type="number" min="0" step="1" value={val}
          onChange={e => setVal(e.target.value)}
          className="w-24 bg-slate-900/60 border border-slate-700/50 rounded-lg px-2 py-1 text-sm text-slate-100 focus:outline-none"
        />
        <button
          onClick={save}
          className="text-xs font-semibold text-violet-300 bg-slate-800/60 border border-slate-700/40 rounded-lg px-3 py-1.5 hover:bg-slate-700/60 transition-colors"
        >
          Save
        </button>
      </div>
    </div>
  );
}

function PendingPayments() {
  const { pendingPayments, loadPendingPayments, myName, showToast, players, loadWallets } = useApp();
  const approverId = players.find(p => p.name === myName)?.id;

  const handleConfirm = async (id: number, playerName: string, amount: number) => {
    const targetPlayer = players.find(p => p.name === playerName);
    if (!targetPlayer) { showToast('Error: Resolved player profile missing'); return; }
    const oldBalance = targetPlayer.balance;
    const newBalance = oldBalance + amount;
    // Only flip a still-PENDING row. A double-tap (or a second admin) gets no
    // row back and stops here, so the player can't be credited twice.
    const { data: claimed } = await supabase.from('payments')
      .update({ status: 'confirmed', confirmed_by: myName, confirmed_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'pending').select('id');
    if (!claimed?.length) { await loadPendingPayments(); showToast(`Already handled for ${playerName}`); return; }
    const { error: topUpErr } = await supabase.from('transactions').insert({ player_id: targetPlayer.id, type: 'top_up', amount: amount, ...(approverId ? { approved_by: approverId } : {}), note: `Payment Deposit Confirmed by Admin · balance $${oldBalance.toFixed(2)} → $${newBalance.toFixed(2)}` });
    if (topUpErr) {
      // The credit didn't land: put the row back to pending so it can be
      // confirmed again, instead of leaving it 'confirmed' with no money.
      await supabase.from('payments').update({ status: 'pending', confirmed_by: null, confirmed_at: null }).eq('id', id);
      await loadPendingPayments();
      showToast(`Could not credit ${playerName}: ${topUpErr.message}. Still pending, try again.`);
      return;
    }
    await loadPendingPayments();
    await loadWallets();
    void notifyPaymentConfirmedPush(playerName, amount, newBalance);
    if (targetPlayer.email) {
      const emailed = await notifyTopUpConfirmed({
        to: targetPlayer.email,
        playerName,
        amount,
        oldBalance,
        newBalance,
        confirmedBy: myName || 'Admin',
      });
      showToast(
        emailed
          ? `Payment confirmed for ${playerName} · email sent ✓`
          : `Payment confirmed for ${playerName} · email failed (check Resend)`
      );
    } else {
      showToast(`Payment confirmed for ${playerName} · no email on file`);
    }
  };

  const handleReject = async (id: number, playerName: string) => {
    await supabase.from('payments').update({ status: 'rejected', confirmed_by: myName }).eq('id', id).eq('status', 'pending');
    await loadPendingPayments();
    showToast(`Payment rejected for ${playerName}`);
  };

  if (pendingPayments.length === 0) return null;

  return (
    <div className="neon-card mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-3">Pending Payments ({pendingPayments.length})</div>
      <div className="flex flex-col gap-2">
        {pendingPayments.map(p => (
          <div key={p.id} className="bg-white/[0.05] border border-violet-400/10 rounded-xl p-3 flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-slate-100">{p.player_name}</div>
              <div className="text-xs text-slate-400">${Number(p.amount).toFixed(2)} · {new Date(p.created_at).toLocaleDateString()}</div>
            </div>
            <button onClick={() => handleReject(p.id, p.player_name)} className="text-xs px-2.5 py-1.5 rounded-lg bg-red-900/40 text-red-400 border border-red-700/30 font-medium">Reject</button>
            <button onClick={() => handleConfirm(p.id, p.player_name, Number(p.amount))} className="text-xs px-2.5 py-1.5 rounded-lg bg-violet-600 text-white font-medium">Confirm</button>
          </div>
        ))}
      </div>
    </div>
  );
}

// One row in Transfer History: a player transfer, or a top-up an admin added.
interface HistoryRow {
  key: string;
  player_name: string;
  amount: number;
  status: 'confirmed' | 'rejected' | 'top-up';
  created_at: string;
}

function TransferHistory({ transfers, players }: { transfers: HistoryRow[]; players: Player[] }) {
  const grouped = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    transfers.forEach(t => {
      const d = new Date(t.created_at);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const arr = map.get(key) ?? [];
      arr.push(t);
      map.set(key, arr);
    });
    map.forEach(arr => arr.sort((a, b) => b.created_at.localeCompare(a.created_at)));
    return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [transfers]);

  const [openMonth, setOpenMonth] = useState<string | null>(null);

  if (grouped.length === 0) return null;

  return (
    <div className="mt-2">
      <div style={{ fontSize: 10 }} className="text-slate-500 mb-1.5">Transfer History</div>
      <div className="flex flex-col gap-1.5">
        {grouped.map(([key, items]) => {
          const [yr, mo] = key.split('-');
          const date = new Date(Number(yr), Number(mo) - 1, 1);
          const label = date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
          const isOpen = openMonth === key;
          // Only confirmed transfers and admin top-ups actually added money —
          // rejected ones must not count toward the month's total.
          const monthTotal = items
            .filter(t => t.status !== 'rejected')
            .reduce((s, t) => s + Number(t.amount), 0);

          return (
            <div key={key} className="rounded-lg border border-white/[0.06] overflow-hidden">
              <button
                onClick={() => setOpenMonth(isOpen ? null : key)}
                className="w-full flex items-center gap-2 px-3 py-2 bg-white/[0.03] hover:bg-white/[0.06] transition-colors"
              >
                <ChevronDown
                  size={14}
                  className="text-slate-500 flex-shrink-0 transition-transform"
                  style={{ transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }}
                />
                <span className="text-slate-300 font-semibold flex-1 text-left" style={{ fontSize: 12 }}>{label}</span>
                <span className="text-slate-500" style={{ fontSize: 11 }}>{items.length} txns</span>
                <span className="text-slate-400 tabular-nums" style={{ fontSize: 11 }}>${monthTotal.toFixed(2)}</span>
              </button>
              {isOpen && (
                <div className="flex flex-col">
                  {items.map(t => {
                    const tplayer = players.find(p => p.name === t.player_name);
                    return (
                      <div key={t.key} className="flex items-center gap-2 px-3 py-1.5 border-t border-white/[0.04]" style={{ fontSize: 11 }}>
                        <PlayerAvatar player={tplayer} size={20} />
                        <span className="text-slate-300 flex-1">{t.player_name}</span>
                        <span
                          className={t.status !== 'rejected' ? 'text-slate-400' : 'text-slate-600 line-through'}
                          title={t.status !== 'rejected' ? undefined : 'Not added to balance'}
                        >${Number(t.amount).toFixed(2)}</span>
                        <span
                          className="font-medium px-1.5 py-0.5 rounded"
                          style={{
                            fontSize: 10,
                            background: t.status === 'confirmed' ? 'rgba(16,185,129,0.2)' : t.status === 'top-up' ? 'rgba(56,189,248,0.2)' : 'rgba(239,68,68,0.2)',
                            color: t.status === 'confirmed' ? '#34d399' : t.status === 'top-up' ? '#7dd3fc' : '#f87171',
                          }}
                        >
                          {t.status}
                        </span>
                        <span className="text-slate-600" style={{ fontSize: 10 }}>
                          {new Date(t.created_at).toLocaleDateString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// 'pending' shows only transfers waiting for an admin (nothing when there are
// none); 'history' shows the month-by-month record of handled ones.
function PendingTransfers({ view }: { view: 'pending' | 'history' }) {
  const { playerTransfers, loadPlayerTransfers, myName, showToast, players, loadWallets } = useApp();
  const approverId = players.find(p => p.name === myName)?.id;

  const pendingTransfers = playerTransfers.filter(t => t.status === 'pending');
  const adminTopUps = useAdminTopUps(players);
  const recentTransfers = useMemo<HistoryRow[]>(() => [
    ...playerTransfers
      .filter(t => t.status !== 'pending')
      .map(t => ({ key: `t-${t.id}`, player_name: t.player_name, amount: Number(t.amount), status: t.status as 'confirmed' | 'rejected', created_at: t.created_at })),
    ...adminTopUps.map(u => ({ key: `u-${u.id}`, player_name: u.player_name, amount: u.amount, status: 'top-up' as const, created_at: u.created_at })),
  ], [playerTransfers, adminTopUps]);
  const hasAlert = pendingTransfers.length > 0;

  const handleConfirmTransfer = async (id: number, playerName: string, amount: number, transferMethod?: string) => {
    const targetPlayer = players.find(p => p.name === playerName);
    if (!targetPlayer) { showToast('Error: Target profile identity resolution missed'); return; }
    const oldBalance = targetPlayer.balance;
    const newBalance = oldBalance + amount;
    // Only flip a still-PENDING row. A double-tap (or a second admin) gets no
    // row back and stops here, so the player can't be credited twice.
    const { data: claimed } = await supabase.from('player_transfers')
      .update({ status: 'confirmed', confirmed_by: myName, confirmed_at: new Date().toISOString() })
      .eq('id', id).eq('status', 'pending').select('id');
    if (!claimed?.length) { await loadPlayerTransfers(); showToast(`Already handled for ${playerName}`); return; }
    const { error: topUpErr } = await supabase.from('transactions').insert({ player_id: targetPlayer.id, type: 'top_up', amount: amount, method: methodKeyOf(transferMethod), ...(approverId ? { approved_by: approverId } : {}), note: `Transfer Deposit Confirmed by Admin · balance $${oldBalance.toFixed(2)} → $${newBalance.toFixed(2)}` });
    if (topUpErr) {
      // The credit didn't land: put the row back to pending so it can be
      // confirmed again, instead of leaving it 'confirmed' with no money.
      await supabase.from('player_transfers').update({ status: 'pending', confirmed_by: null, confirmed_at: null }).eq('id', id);
      await loadPlayerTransfers();
      showToast(`Could not credit ${playerName}: ${topUpErr.message}. Still pending, try again.`);
      return;
    }
    await loadPlayerTransfers();
    await loadWallets();
    void notifyPaymentConfirmedPush(playerName, amount, newBalance);
    if (targetPlayer.email) {
      const emailed = await notifyTopUpConfirmed({
        to: targetPlayer.email,
        playerName,
        amount,
        oldBalance,
        newBalance,
        confirmedBy: myName || 'Admin',
      });
      showToast(
        emailed
          ? `$${amount.toFixed(2)} transfer confirmed for ${playerName} · email sent ✓`
          : `$${amount.toFixed(2)} confirmed for ${playerName} · email failed (check Resend)`
      );
    } else {
      showToast(`$${amount.toFixed(2)} transfer confirmed for ${playerName} · no email on file`);
    }
  };

  const handleRejectTransfer = async (id: number, playerName: string) => {
    await supabase.from('player_transfers').update({ status: 'rejected', confirmed_by: myName }).eq('id', id).eq('status', 'pending');
    await loadPlayerTransfers();
    showToast(`Transfer rejected for ${playerName}`);
  };

  if (view === 'history') {
    if (recentTransfers.length === 0) return null;
    return (
      <div className="neon-card mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1">Transfer history</div>
        <p className="text-[11px] text-slate-500 mb-2">Confirmed and rejected transfers, plus top-ups added by admins.</p>
        <TransferHistory transfers={recentTransfers} players={players} />
      </div>
    );
  }
  if (!hasAlert) return null;

  const cardContent = (
    <div className="neon-card" style={{ background:'var(--card-bg)', border:'1px solid var(--card-border)', borderRadius:'20px', marginBottom: 0 }}>
      <div style={{ padding: '14px 16px' }}>
        <div className="flex items-center gap-2 mb-2.5">
          <DollarSign size={13} className="text-violet-400" />
          <span style={{ fontSize: 12, fontWeight: 600 }} className="text-slate-200">Player Transfers</span>
          <span className="ml-auto bg-red-900/50 text-red-400 font-bold px-2 py-0.5 rounded-full" style={{ fontSize: 10 }}>
            {pendingTransfers.length} pending
          </span>
        </div>
        {pendingTransfers.map(t => {
          const tplayer = players.find(p => p.name === t.player_name);
          return (
          <div key={t.id} className="bg-amber-900/20 border border-amber-700/30 rounded-xl flex items-center gap-2 mb-2" style={{ padding: '8px 10px' }}>
            <PlayerAvatar player={tplayer} size={26} />
            <div className="flex-1 min-w-0">
              <div style={{ fontSize: 11, fontWeight: 500 }} className="text-slate-100">{t.player_name}</div>
              <div style={{ fontSize: 10 }} className="text-slate-400">${Number(t.amount).toFixed(2)} via {t.method} to {t.recipient} · {new Date(t.created_at).toLocaleDateString()}</div>
            </div>
            <button onClick={() => handleRejectTransfer(t.id, t.player_name)} className="rounded-lg bg-red-900/40 text-red-400 border border-red-700/30 font-medium" style={{ fontSize: 10, padding: '4px 8px' }}>Reject</button>
            <button onClick={() => handleConfirmTransfer(t.id, t.player_name, Number(t.amount), t.method)} className="rounded-lg bg-violet-600 text-white font-medium" style={{ fontSize: 10, padding: '4px 8px' }}>Confirm</button>
          </div>
          );
        })}
      </div>
    </div>
  );

  return (
    <>
      <style>{TRANSFER_ALERT_STYLES}</style>
      <div className="transfer-alert-wrapper"><div className="transfer-alert-inner">{cardContent}</div></div>
    </>
  );
}

function AllBalances() {
  const { players, settings } = useApp();
  const rule = useMemo(() => lowBalanceRule(settings), [settings]);
  const sorted = useMemo(() => players.filter(p => !p.archived).sort((a, b) => a.balance - b.balance), [players]);

  return (
    <div className="neon-card card-rose mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-1">All balances</div>
      <p className="text-[11px] text-slate-500 mb-3">Lowest first. Red means under ${rule.threshold.toFixed(2)}.</p>
      <div className="flex flex-col gap-1.5">
        {sorted.map(p => {
          const isLow = isLowBalance(p, rule);
          const isFundHolder = !!settings.fund_manager && p.name === settings.fund_manager;
          return (
            <div key={p.name} className="flex items-center gap-2">
              <PlayerAvatar player={p} size={28} />
              <div className="flex-1 flex flex-col">
                <span className="text-sm text-slate-300">{p.name}</span>
                {isFundHolder && <span className="text-[10px] text-violet-400 font-medium">Fund holder</span>}
              </div>
              <span className={`text-sm font-bold ${isLow ? 'text-red-400' : 'text-emerald-400'}`}>${p.balance.toFixed(2)}</span>
              {isLow && <AlertCircle size={12} className="text-red-400" />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// Clear a player's PIN so they set a new one at their next login.
function ResetPlayerPin() {
  const { players, resetPlayerPin, verifyAdminPin, showToast } = useApp();
  const [name, setName] = useState('');
  const reset = async () => {
    const p = players.find(x => x.name === name);
    if (!p?.id) return;
    if (!verifyAdminPin()) return;
    if (!window.confirm(`Reset PIN for ${p.name}? They will need to set a new PIN on next login.`)) return;
    await resetPlayerPin(p.id);
    setName('');
    showToast(`${p.name}'s PIN reset ✓`);
  };
  return (
    <div className="neon-card card-rose mb-4">
      <div className="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2"><KeyRound size={14} className="text-rose-400" /> Reset a player's PIN</div>
      <p className="text-[11px] text-slate-500 mb-3">For a player who is locked out and has no email on file. Players with an email can use "Forgot PIN" themselves.</p>
      <div className="flex gap-2">
        <select value={name} onChange={e => setName(e.target.value)} className="flex-1 min-w-0 bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none">
          <option value="">Choose a player</option>
          {players.filter(p => !p.archived).map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
        </select>
        <button onClick={reset} disabled={!name} className="px-4 rounded-xl bg-rose-700/60 hover:bg-rose-600/70 disabled:opacity-40 text-rose-100 text-sm font-semibold border border-rose-600/40 transition-colors">Reset</button>
      </div>
    </div>
  );
}

function CreateExtraSession() {
  const { extraSessions, loadExtraSessions, showToast, verifyAdminPin } = useApp();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ title: '', session_date: '', start_time: '', end_time: '', courts: [] as number[], cutoff_time: '' });
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const activeSessions = sortExtraSessionsByDate(extraSessions.filter(s => {
    return !s.cancelled && !isExtraSessionEnded(s.session_date, s.end_time);
  }));

  const toggleCourt = (n: number) => {
    setForm(f => ({ ...f, courts: f.courts.includes(n) ? f.courts.filter(c => c !== n) : [...f.courts, n].sort((a, b) => a - b) }));
  };

  const handleCreate = async () => {
    if (!verifyAdminPin()) return;
    if (!form.title || !form.session_date || !form.start_time || !form.end_time) { showToast('Please fill all required fields'); return; }
    if (form.courts.length === 0) { showToast('Please select at least one court'); return; }
    // No hard limit on extra sessions
    await supabase.from('extra_sessions').insert({ title: form.title, session_date: form.session_date, start_time: form.start_time, end_time: form.end_time, courts: form.courts, cutoff_time: form.cutoff_time || null, created_by: 'Admin' });
    await loadExtraSessions();
    setShowForm(false);
    setForm({ title: '', session_date: '', start_time: '', end_time: '', courts: [], cutoff_time: '' });
    showToast('Extra session created! ✓');
  };

  const handleDelete = async (id: number) => {
    if (!verifyAdminPin()) return;
    if (!window.confirm('Delete this session?')) return;
    await supabase.from('extra_sessions').delete().eq('id', id);
    await loadExtraSessions();
    showToast('Session deleted ✓');
  };

  const handleRename = async (id: number) => {
    const v = renameValue.trim();
    if (!v) { setRenamingId(null); return; }
    await supabase.from('extra_sessions').update({ title: v }).eq('id', id);
    await loadExtraSessions();
    setRenamingId(null);
    showToast('Session renamed ✓');
  };

  return (
    <div className="neon-card card-amber mb-4">
      <div className="flex items-center gap-2 mb-3">
        <CalendarPlus size={15} className="text-amber-400" />
        <span className="text-sm font-semibold text-slate-200">Extra Sessions</span>
        <span className="text-xs text-slate-500 ml-auto">{activeSessions.length} active</span>
      </div>
      {activeSessions.map(s => (
        <div key={s.id} style={{ background: '#1e1e30', border: '1px solid #252538', borderRadius: 12, padding: '10px 14px', marginBottom: 8, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div className="flex-1 min-w-0">
            {renamingId === s.id ? (
              <input
                autoFocus
                value={renameValue}
                onChange={e => setRenameValue(e.target.value)}
                onBlur={() => handleRename(s.id)}
                onKeyDown={e => { if (e.key === 'Enter') handleRename(s.id); if (e.key === 'Escape') setRenamingId(null); }}
                className="w-full bg-white/[0.06] border border-violet-400/30 rounded-lg px-2 py-1 text-sm text-slate-100 focus:outline-none mb-1"
              />
            ) : (
              <div className="flex items-center gap-1.5">
                <div className="text-sm font-medium text-slate-200">{s.title}</div>
                <button
                  onClick={() => { setRenamingId(s.id); setRenameValue(s.title); }}
                  className="text-slate-600 hover:text-violet-400 transition-colors"
                >
                  <Pencil size={11} />
                </button>
              </div>
            )}
            <div className="text-xs text-slate-500">{new Date(s.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · {s.start_time} – {s.end_time}</div>
            <div className="flex gap-1 mt-1 flex-wrap">
              {s.courts.map(c => <span key={c} className="text-xs bg-purple-900/30 text-purple-400 px-2 py-0.5 rounded-full border border-purple-700/30">Court {c}</span>)}
            </div>
          </div>
          <button onClick={() => handleDelete(s.id)} className="text-red-400/50 hover:text-red-400 transition-colors p-1"><X size={14} /></button>
        </div>
      ))}
      {showForm ? (
        <div className="bg-slate-800/50 rounded-xl p-4 space-y-3">
          <div className="text-xs font-medium text-slate-300 mb-1">New Extra Session</div>
          <input type="text" value={form.title} onChange={e => setForm(f => ({ ...f, title: e.target.value }))} placeholder="Session title (e.g. Sunday Special)" className="w-full bg-slate-900/60 border border-slate-700/40 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-violet-500" />
          <div>
            <label className="text-xs text-slate-500 mb-1 block">Date</label>
            <input type="date" value={form.session_date} onChange={e => setForm(f => ({ ...f, session_date: e.target.value }))} className="w-full bg-slate-900/60 border border-slate-700/40 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-violet-500" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs text-slate-500 mb-1 block">Start time</label>
              <input type="time" value={form.start_time} onChange={e => setForm(f => ({ ...f, start_time: e.target.value }))} className="w-full bg-slate-900/60 border border-slate-700/40 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-violet-500" />
            </div>
            <div>
              <label className="text-xs text-slate-500 mb-1 block">End time</label>
              <input type="time" value={form.end_time} onChange={e => setForm(f => ({ ...f, end_time: e.target.value }))} className="w-full bg-slate-900/60 border border-slate-700/40 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-violet-500" />
            </div>
          </div>
          <div>
            <label className="text-xs text-slate-500 mb-1 block">Courts</label>
            <div className="flex gap-1.5 flex-wrap">
              {[1,2,3,4,5,6,7,8,9].map(n => (
                <button key={n} onClick={() => toggleCourt(n)} className={`w-9 h-9 rounded-lg text-sm font-semibold border transition-all ${form.courts.includes(n) ? 'bg-purple-600 border-purple-500 text-white' : 'bg-slate-900/60 border-slate-700/60 text-slate-400'}`}>{n}</button>
              ))}
            </div>
          </div>
          <div className="flex gap-2 pt-1">
            <button onClick={() => setShowForm(false)} className="flex-1 py-2 rounded-lg bg-slate-700/50 text-slate-300 text-sm border border-slate-600/40">Cancel</button>
            <button onClick={handleCreate} className="flex-1 py-2 rounded-lg bg-purple-600 text-white text-sm font-semibold">Create Session</button>
          </div>
        </div>
      ) : (
        <button onClick={() => { if (!verifyAdminPin()) return; setShowForm(true); }}  className="w-full py-2.5 rounded-xl border border-dashed border-purple-700/40 text-purple-400 text-sm font-medium hover:border-purple-500/60 transition-colors">+ Create Extra Session</button>
      )}
    </div>
  );
}

function PinLockScreen() {
  const { submitPin, myName, unlockAdminWithFaceId, showToast } = useApp();
  const [pin, setPin] = useState('');
  const [shake, setShake] = useState(false);

  // Face ID unlock: fetch the challenge up front so the tap goes straight to
  // the Face ID sheet (Safari needs that). The server does the real check.
  const [faceIdPrep, setFaceIdPrep] = useState<PreparedPasskey | null>(null);
  const [faceIdBusy, setFaceIdBusy] = useState(false);
  const bioName = biometricLabel();
  const loadFaceId = async () => {
    if (!myName || !hasAdminPasskeyOnDevice(myName) || !(await canUseBiometrics())) { setFaceIdPrep(null); return; }
    setFaceIdPrep(await prepareAdminUnlock(myName));
  };
  useEffect(() => { void loadFaceId(); }, [myName]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleFaceId = async () => {
    if (!faceIdPrep || faceIdBusy) return;
    setFaceIdBusy(true);
    const res = await unlockAdminWithFaceId(faceIdPrep);
    setFaceIdBusy(false);
    if (res === 'ok') return;
    if (res === 'failed') showToast(`${bioName} didn't work. Use the admin PIN.`);
    // Challenges are single use: get a fresh one for the next try.
    void loadFaceId();
  };

  const handleDigit = (d: string) => {
    if (pin.length >= 6) return;
    setPin(p => p + d);
  };

  const handleDelete = () => setPin(p => p.slice(0, -1));

  const [checking, setChecking] = useState(false);

  const handleSubmit = async () => {
    if (!pin || checking) return;
    setChecking(true);
    const ok = await submitPin(pin);
    setChecking(false);
    if (!ok) {
      setShake(true);
      setTimeout(() => setShake(false), 500);
      setPin('');
    }
  };

  // Typing on a keyboard works too (desktop / tablets with a keyboard).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) handleDigit(e.key);
      else if (e.key === 'Backspace') handleDelete();
      else if (e.key === 'Enter') void handleSubmit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const PAD = ['1','2','3','4','5','6','7','8','9','','0','⌫'];
  const dots = Math.max(4, pin.length);
  const keyStyle: React.CSSProperties = { background: 'rgba(255,255,255,0.04)', border: '1px solid var(--card-border)' };

  return (
    <div className="px-4 pt-6 pb-6 flex justify-center">
      <div className="neon-card w-full max-w-[340px] flex flex-col items-center" style={{ padding: '28px 22px 22px' }}>
        <div
          className="w-14 h-14 rounded-full flex items-center justify-center mb-4"
          style={{ background: 'color-mix(in srgb, var(--accent) 16%, transparent)', border: '1px solid color-mix(in srgb, var(--accent) 40%, transparent)' }}
        >
          <ShieldCheck size={26} style={{ color: 'var(--accent)' }} />
        </div>
        <div className="fl-label text-[10px] uppercase text-slate-500 mb-1">Admins only</div>
        <h2 className="text-lg font-bold mb-1" style={{ color: 'var(--text-primary)' }}>Admin access</h2>
        <p className="text-xs text-slate-500 mb-6 text-center">Enter the admin PIN to manage sessions, money and players.</p>

        {faceIdPrep && (
          <>
            <button
              onClick={handleFaceId}
              disabled={faceIdBusy}
              className="w-full flex items-center justify-center gap-2 font-semibold py-3 rounded-xl transition-opacity disabled:opacity-50 mb-3"
              style={{ background: 'var(--accent)', color: 'var(--accent-text, #fff)' }}
            >
              <ScanFace size={18} />{faceIdBusy ? 'Checking…' : `Unlock with ${bioName}`}
            </button>
            <div className="text-[11px] text-slate-500 mb-5">or enter the admin PIN</div>
          </>
        )}

        <div className={`flex gap-3 mb-7 transition-transform duration-150 ${shake ? 'translate-x-2' : ''}`} aria-label={`${pin.length} digits entered`}>
          {Array.from({ length: dots }).map((_, i) => (
            <div
              key={i}
              className="w-3.5 h-3.5 rounded-full transition-all duration-150"
              style={i < pin.length
                ? { background: 'var(--accent)', boxShadow: '0 0 10px color-mix(in srgb, var(--accent) 55%, transparent)' }
                : { background: 'transparent', border: '1.5px solid rgba(148,163,184,0.45)' }}
            />
          ))}
        </div>

        <div className="grid grid-cols-3 gap-2.5 w-full">
          {PAD.map((key, i) => {
            if (key === '') return <div key={i} />;
            if (key === '⌫') return (
              <button
                key={i}
                onClick={handleDelete}
                aria-label="Delete"
                style={keyStyle}
                className="h-14 rounded-2xl text-slate-400 flex items-center justify-center active:scale-95 transition-transform"
              >
                <Delete size={18} />
              </button>
            );
            return (
              <button
                key={i}
                onClick={() => handleDigit(key)}
                style={{ ...keyStyle, color: 'var(--text-primary)' }}
                className="fl-num h-14 rounded-2xl text-xl font-semibold active:scale-95 transition-transform"
              >
                {key}
              </button>
            );
          })}
        </div>

        <button
          onClick={handleSubmit}
          disabled={pin.length === 0 || checking}
          className="mt-5 w-full flex items-center justify-center gap-2 font-semibold py-3 rounded-xl transition-opacity disabled:opacity-40"
          style={{ background: 'var(--accent)', color: 'var(--accent-text, #fff)' }}
        >
          <Unlock size={17} />{checking ? 'Checking…' : 'Unlock'}
        </button>
      </div>
    </div>
  );
}

const FACEID_EVENT = 'cc-admin-faceid-changed';
const announce = () => window.dispatchEvent(new Event(FACEID_EVENT));

// Turn Face ID admin unlock on or off for this device. As an "offer" it shows
// once, right after unlocking with the PIN, and only to admins who already
// log in with Face ID here; as a "setting" it lives next to the Admin PIN.
function AdminFaceIdCard({ variant }: { variant: 'offer' | 'setting' }) {
  const { myName, showToast, adminPinKnown, prepareAdminFaceIdSetup } = useApp();
  const bioName = biometricLabel();
  const [available, setAvailable] = useState(false);
  const [on, setOn] = useState(() => hasAdminPasskeyOnDevice(myName));
  const [dismissed, setDismissed] = useState(() => adminPasskeyOfferDismissed(myName));
  const [prep, setPrep] = useState<PreparedPasskey | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void canUseBiometrics().then(ok => { if (live) setAvailable(ok && hasPasskeyOnDevice(myName)); });
    // Keep the offer and the setting in step when either one changes things.
    const sync = () => { setOn(hasAdminPasskeyOnDevice(myName)); setDismissed(adminPasskeyOfferDismissed(myName)); };
    window.addEventListener(FACEID_EVENT, sync);
    return () => { live = false; window.removeEventListener(FACEID_EVENT, sync); };
  }, [myName]);

  // Fetch the challenge before the tap (Safari only opens Face ID on a tap).
  // Only one card holds a challenge at a time: the offer while it shows,
  // otherwise the setting.
  useEffect(() => {
    if (!available || on || !adminPinKnown()) { setPrep(null); return; }
    if (variant === 'offer' ? dismissed : !dismissed) { setPrep(null); return; }
    let live = true;
    void prepareAdminFaceIdSetup().then(p => { if (live) setPrep(p); });
    return () => { live = false; };
  }, [available, on, dismissed, variant]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!available) return null;
  if (variant === 'offer' && (on || dismissed || !prep)) return null;

  const turnOn = async () => {
    if (!prep || busy) return;
    setBusy(true);
    const res = await enableAdminPasskey(prep);
    setBusy(false);
    setPrep(null);
    if (res.ok) { setOn(true); announce(); showToast(`${bioName} will unlock Admin on this device.`); return; }
    if (res.reason === 'failed') showToast(`Could not turn on ${bioName}. Try again.`);
    void prepareAdminFaceIdSetup().then(setPrep);
  };
  const turnOff = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await disableAdminPasskey(myName);
    setBusy(false);
    if (ok) { setOn(false); announce(); showToast(`${bioName} admin unlock turned off.`); }
    else showToast('Could not turn it off. Check your connection.');
  };
  const notNow = () => { dismissAdminPasskeyOffer(myName); setDismissed(true); announce(); };

  if (variant === 'offer') {
    return (
      <div className="neon-card card-cyan mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2"><ScanFace size={15} className="text-cyan-400" /> Unlock Admin with {bioName}?</div>
        <p className="text-[11px] text-slate-500 mb-3">Skip the admin PIN on this device. The PIN keeps working as a backup.</p>
        <div className="flex gap-2">
          <button onClick={turnOn} disabled={busy} className="flex-1 py-2 rounded-xl bg-cyan-700/60 hover:bg-cyan-600/70 disabled:opacity-50 text-cyan-50 text-sm font-semibold border border-cyan-600/40">{busy ? 'Checking…' : `Use ${bioName}`}</button>
          <button onClick={notNow} className="px-4 py-2 rounded-xl bg-slate-800/60 text-slate-300 text-sm border border-slate-700/40">Not now</button>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-4 pt-3 border-t border-slate-700/40 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-sm text-slate-200 flex items-center gap-2"><ScanFace size={14} className="text-rose-400" /> {bioName} unlock</div>
        <p className="text-[11px] text-slate-500">
          {on ? 'On for this device.'
            : prep ? 'Unlock Admin without typing the PIN.'
            : !dismissed && adminPinKnown() ? 'Turn it on from the card at the top of Admin.'
            : 'Unlock Admin with the PIN on this device to turn it on.'}
        </p>
      </div>
      {on ? (
        <button onClick={turnOff} disabled={busy} className="shrink-0 px-3 py-1.5 rounded-xl bg-slate-800/60 text-slate-200 text-xs font-semibold border border-slate-700/40 disabled:opacity-50">Turn off</button>
      ) : prep ? (
        <button onClick={turnOn} disabled={busy} className="shrink-0 px-3 py-1.5 rounded-xl bg-rose-700/60 text-rose-100 text-xs font-semibold border border-rose-600/40 disabled:opacity-50">{busy ? 'Checking…' : 'Turn on'}</button>
      ) : null}
    </div>
  );
}

export default function AdminTab() {
  const { myName, settings, adminNames, showToast, loadSettings, loadPlayers, loadPendingPayments, loadPlayerTransfers, pendingPayments, playerTransfers, pinVerified, changeAdminPin, completedSessions, completeSession, completeExtraSession, extraSessions, players, logout, handleSendSessionEmails, handleSendExtraSessionEmails, playDays } = useApp();
  const CLUB_FIELDS = ['club_name', 'club_location', 'app_url', 'email_from', 'preview_host_suffix'] as const;
  const clubFromSettings = () => Object.fromEntries(CLUB_FIELDS.map(k => [k, settings[k] || ''])) as Record<typeof CLUB_FIELDS[number], string>;
  const [club, setClub] = useState(clubFromSettings);
  const [newAdmin, setNewAdmin] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [fundHolder, setFundHolder] = useState(settings.fund_manager || '');
  const [payName, setPayName] = useState(settings.payment_recipient_name || '');
  const [payEmail, setPayEmail] = useState(settings.payment_recipient_email || '');
  const [broadcastMsg, setBroadcastMsg] = useState('');
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [completing, setCompleting] = useState<Day | null>(null);
  const [finalizingExtra, setFinalizingExtra] = useState<number | null>(null);
  const [emailingKey, setEmailingKey] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');
  const [section, setSection] = useState<AdminSection>(() => readAdminSection());
  const openSection = (id: AdminSection) => { setSection(id); saveAdminSection(id); };

  useEffect(() => {
    if (pinVerified) { loadPendingPayments(); loadPlayerTransfers(); }
    setClub(clubFromSettings());
    setFundHolder(settings.fund_manager || '');
    setPayName(settings.payment_recipient_name || '');
    setPayEmail(settings.payment_recipient_email || '');
  }, [settings, pinVerified]);

  if (!pinVerified) return <PinLockScreen />;

  // Admins live in the server's admin list. set_player_admin only works for an
  // unlocked admin and refuses to remove the last one.
  const setAdmin = async (name: string, makeAdmin: boolean) => {
    const player = players.find(p => p.name === name);
    if (!player?.id) { showToast('Player not found'); return; }
    if (!makeAdmin) {
      const self = name === myName;
      const msg = self
        ? 'Remove yourself as admin? You lose admin access straight away.'
        : `Remove ${name} as admin? Their admin mode ends straight away.`;
      if (!window.confirm(msg)) return;
    }
    setSavingAdmin(true);
    const { error } = await supabase.rpc('set_player_admin', { p_player_id: player.id, p_admin: makeAdmin });
    setSavingAdmin(false);
    if (error) {
      showToast(error.message.includes('at least one admin') ? 'The club needs at least one admin' : `Could not update admins: ${error.message}`);
      return;
    }
    setNewAdmin('');
    await loadPlayers();
    showToast(makeAdmin ? `${name} is now an admin. They get admin mode after their next login.` : `${name} is no longer an admin`);
    if (!makeAdmin && name === myName) logout();
  };

  // Show or hide an admin on the Home screen (they stay an admin either way).
  const toggleHomeAdmin = async (name: string) => {
    const hidden = new Set(hiddenAdmins(settings));
    if (hidden.has(name)) hidden.delete(name); else hidden.add(name);
    const { error } = await supabase.from('settings').upsert(
      { key: HIDDEN_ADMINS_KEY, value: JSON.stringify([...hidden]) }, { onConflict: 'key' });
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast(hidden.has(name) ? `${name} is hidden on Home` : `${name} is shown on Home`);
  };

  const handleSaveClub = async () => {
    if (!club.club_name.trim()) { showToast('Club name required'); return; }
    if (club.app_url.trim() && !/^https:\/\/[^/\s]+$/.test(club.app_url.trim().replace(/\/+$/, ''))) {
      showToast('Web address must look like https://yourclub.com'); return;
    }
    if (club.app_url.trim().replace(/\/+$/, '') !== (settings.app_url || '') && settings.app_url) {
      if (!window.confirm('Changing the web address turns off everyone\'s Face ID login until they set it up again. Continue?')) return;
    }
    const rows = CLUB_FIELDS.map(k => ({ key: k, value: k === 'app_url' ? club[k].trim().replace(/\/+$/, '') : club[k].trim() }));
    const { error } = await supabase.from('settings').upsert(rows, { onConflict: 'key' });
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast('Club details saved');
  };

  const handleSaveFundHolder = async () => {
    const { error } = await supabase.from('settings').upsert({ key: 'fund_manager', value: fundHolder }, { onConflict: 'key' });
    if (error) { showToast(`Save failed: ${error.message}`); return; }
    await loadSettings();
    showToast(fundHolder ? `${fundHolder} is now the fund holder` : 'Fund holder cleared');
  };

  const handleSavePaymentRecipient = async () => {
    if (!payName.trim()) { showToast('Recipient name required'); return; }
    if (!payEmail.trim() || !payEmail.includes('@')) { showToast('Valid email required'); return; }
    const { error: nameErr } = await supabase.from('settings').upsert({ key: 'payment_recipient_name', value: payName.trim() }, { onConflict: 'key' });
    const { error: emailErr } = await supabase.from('settings').upsert({ key: 'payment_recipient_email', value: payEmail.trim() }, { onConflict: 'key' });
    if (nameErr || emailErr) { showToast(`Save failed: ${nameErr?.message || emailErr?.message || 'unknown'}`); return; }
    await loadSettings();
    showToast('Payment recipient updated!');
  };

  const handleBroadcastSend = async () => {
    const msg = broadcastMsg.trim();
    if (!msg) return;
    setBroadcasting(true);
    await supabase.from('broadcast_messages').insert({ content: msg, sent_by: myName || 'Admin' });
    await notifyBroadcast(msg, myName || 'Admin');
    setBroadcasting(false);
    setShowBroadcast(false);
    setBroadcastMsg('');
    showToast('Broadcast sent to all players!');
  };

  const handleCompleteSessionManual = async (day: Day) => {
    if (!window.confirm(`Force manual completion calculation for ${getSessionLabel(day)} session?`)) return;
    setCompleting(day);
    try {
      await completeSession(day);
      showToast(`${getSessionLabel(day)} finalized — use Send Session Emails below 📧`);
    }
    catch (err: unknown) { showToast(`Deduction calculation failed: ${err instanceof Error ? err.message : String(err)}`); }
    finally { setCompleting(null); }
  };

  // Resend session emails any time — no time limit. Reuses the same handlers the
  // Home tab uses; this panel just keeps them permanently reachable for admins.
  const runResend = async (key: string, fn: () => Promise<void>) => {
    if (emailingKey) return;
    setEmailingKey(key);
    try { await fn(); } finally { setEmailingKey(null); }
  };

  // Only the CURRENT week's sessions (Pacific Mon–Sun). These stay available
  // through Sunday 11:59 PM Pacific, then clear when the new week begins Monday.
  const weekRange = getCurrentWeekRange();
  const inThisWeek = (date?: string | null) => !!date && date >= weekRange.start && date <= weekRange.end;
  const latestRegular = playDays
    .map(pd => ({ pd, cs: completedSessions.find(s => s.day === pd.id && !s.is_extra && inThisWeek(s.session_date)) }))
    .filter((x): x is { pd: typeof x.pd; cs: NonNullable<typeof x.cs> } => !!x.cs);

  const finalizedExtraSessions = extraSessions
    .filter(s => s.auto_deducted && !s.cancelled && s.session_date >= weekRange.start && s.session_date <= weekRange.end)
    .sort((a, b) => new Date(b.session_date).getTime() - new Date(a.session_date).getTime());

  const fmtSessionDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
      return new Date(dateStr + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    } catch { return dateStr; }
  };

  const handleScheduleReminder = async () => {
    const week = getWeekKey();
    const msg = `Session reminder for week ${week}`;
    await supabase.from('broadcast_messages').insert({ content: msg, sent_by: myName || 'Admin' });
    await notifyBroadcast(msg, myName || 'Admin');
    showToast('Reminder sent!');
  };

  const handleChangePin = async () => {
    const pin = newPin.trim();
    if (!/^\d{4,8}$/.test(pin)) { showToast('PIN must be 4–8 digits'); return; }
    if (!window.confirm(`Change the admin PIN to ${pin}? You'll use this next time you unlock admin mode.`)) return;
    if (!(await changeAdminPin(pin))) return;
    setNewPin('');
    showToast(`Admin PIN updated. ${biometricLabel()} unlock was turned off on every device.`);
  };

  // ── Things that need an admin now ─────────────────────────────────
  // Shown above the sections so they are never hidden behind a tap.
  const readyToFinalize: { day: Day; label: string }[] = [];
  playDays.forEach(pd => {
    // Each play day's most recent ended session (the one completeSession()
    // records), only within this Mon–Sun week, 2 hours after it ended.
    const d = pd.id;
    const date = getLastEndedSessionDate(d);
    if (!inThisWeek(ymd(date))) return;
    const week = weekKeyForDate(date);
    if (completedSessions.some(s => s.day === d && !s.is_extra && s.week === week)) return;
    const end = sessionEndAt(date, getPlayDay(d));
    if (getPacificNow().getTime() >= end.getTime() + 2 * 60 * 60 * 1000) {
      readyToFinalize.push({ day: d, label: getSessionLabel(d) });
    }
  });
  const pendingExtra = extraSessions.filter(s => isExtraSessionEnded(s.session_date, s.end_time) && !s.auto_deducted && !s.cancelled);
  const pendingTransferCount = playerTransfers.filter(t => t.status === 'pending').length;
  const todoCount = readyToFinalize.length + pendingExtra.length + pendingTransferCount + pendingPayments.length;

  return (
    <div className="px-4 pt-4 pb-6">
      <AdminFaceIdCard variant="offer" />

      <div className="flex items-center gap-2 mb-3">
        <span className="text-xs uppercase tracking-wide font-semibold text-slate-400">Needs you</span>
        {todoCount > 0
          ? <span className="bg-red-900/50 text-red-400 font-bold px-2 py-0.5 rounded-full text-[10px]">{todoCount}</span>
          : <span className="text-xs text-emerald-400 flex items-center gap-1"><CheckCircle size={12} /> All caught up</span>}
      </div>

      <PendingTransfers view="pending" />
      <PendingPayments />

      {/* Finalizing charges money, so it never runs on its own: the admin taps. */}
      {readyToFinalize.length > 0 && (
        <div className="neon-card mb-4" style={{ borderColor: 'rgba(245, 158, 11, 0.4)', background: 'rgba(245,158,11,0.06)' }}>
          <div className="text-xs uppercase tracking-wide text-amber-400 font-semibold mb-2">
            Ready to finalize
          </div>
          <div className="text-[11px] text-slate-400 mb-3">
            {readyToFinalize.length > 1 ? 'Sessions have' : 'Session has'} ended more than 2 hours ago. Tap to finalize and apply charges.
          </div>
          {readyToFinalize.map(r => (
            <button
              key={r.day}
              disabled={completing === r.day}
              onClick={() => handleCompleteSessionManual(r.day)}
              className="w-full mb-2 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              {completing === r.day ? 'Finalizing…' : `✓ Finalize ${r.label} session`}
            </button>
          ))}
        </div>
      )}

      {pendingExtra.length > 0 && (
        <div className="neon-card card-purple mb-4" style={{ border: '1px solid rgba(168,85,247,0.3)' }}>
          <div className="flex items-center gap-2 mb-3">
            <CheckCircle size={15} className="text-purple-400" />
            <span className="text-sm font-semibold text-slate-200">Finalize extra sessions</span>
          </div>
          <div className="text-xs text-slate-500 mb-3">
            These sessions have ended but fees have not been deducted yet. Tap Finalize to deduct fees and send emails.
          </div>
          {pendingExtra.map(s => (
            <div key={s.id} className="flex items-center justify-between bg-slate-800/50 rounded-xl px-4 py-3 mb-2">
              <div>
                <div className="text-sm font-medium text-slate-200">{s.title}</div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {new Date(s.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })} · {s.start_time} – {s.end_time}
                </div>
              </div>
              <button
                onClick={async () => {
                  if (!window.confirm(`Finalize "${s.title}" and deduct fees from all going players?`)) return;
                  setFinalizingExtra(s.id);
                  try { await completeExtraSession(s.id); }
                  catch (err: unknown) { showToast(`Error: ${err instanceof Error ? err.message : String(err)}`); }
                  finally { setFinalizingExtra(null); }
                }}
                disabled={finalizingExtra === s.id}
                className="text-xs px-3 py-1.5 rounded-lg bg-purple-700/60 hover:bg-purple-600/70 text-purple-200 font-semibold border border-purple-600/40 transition-colors disabled:opacity-50"
              >
                {finalizingExtra === s.id ? 'Finalizing...' : 'Finalize'}
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="sticky top-0 z-10 -mx-4 px-4 pt-1 pb-3 mt-2" style={{ background: 'var(--bg-gradient)' }}>
        <div className="fl-seg" role="tablist" aria-label="Admin sections">
          {ADMIN_SECTIONS.map(s => (
            <button
              key={s.id}
              role="tab"
              aria-selected={section === s.id}
              aria-pressed={section === s.id}
              onClick={() => openSection(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      {section === 'sessions' && (
        <div className="fl-tab-in">
          <CreateExtraSession />
      {/* ── Send Session Emails (always available — no time limit) ──────── */}
      {(latestRegular.length > 0 || finalizedExtraSessions.length > 0) && (
        <div className="neon-card card-cyan mb-4">
          <div className="flex items-center gap-2 mb-3">
            <Send size={15} className="text-violet-400" />
            <span className="text-sm font-semibold text-slate-200">Send Session Emails</span>
            <span className="ml-auto text-[10px] text-slate-500">any time</span>
          </div>
          <div className="text-xs text-slate-500 mb-3">
            Re-send the recap email to all players who have an email saved. Works any time after a session — including extra sessions.
          </div>
          <div className="flex flex-col gap-2">
            {latestRegular.map(({ pd, cs }) => (
              <button
                key={pd.id}
                disabled={emailingKey !== null}
                onClick={() => runResend(pd.id, () => handleSendSessionEmails(pd.id))}
                className="w-full py-2.5 rounded-xl bg-slate-800/50 border border-slate-700/40 text-slate-200 text-sm font-medium hover:bg-slate-700/50 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {emailingKey === pd.id ? 'Sending…' : `${getSessionLabel(pd.id)} session${cs.session_date ? ` · ${fmtSessionDate(cs.session_date)}` : ''}`}
              </button>
            ))}
            {finalizedExtraSessions.map(s => (
              <button
                key={s.id}
                disabled={emailingKey !== null}
                onClick={() => runResend(`extra-${s.id}`, () => handleSendExtraSessionEmails(s.id))}
                className="w-full py-2.5 rounded-xl bg-slate-800/50 border border-slate-700/40 text-slate-200 text-sm font-medium hover:bg-slate-700/50 transition-colors flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                {emailingKey === `extra-${s.id}`
                  ? 'Sending…'
                  : `${s.title || 'Extra session'}${s.session_date ? ` · ${fmtSessionDate(s.session_date)}` : ''}`}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="neon-card card-amber mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2"><Lock size={14} /> Lock voting</div>
        <p className="text-[11px] text-slate-500 mb-3">Stop players changing their vote for a session.</p>
        {playDays.map(pd => <VotingLockToggle key={pd.id} day={pd.id} />)}
      </div>
      <div className="neon-card card-sky mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-3">Courts</div>
        <CourtHoursAlert />
        <div className="text-[11px] text-slate-500 mb-3 bg-white/[0.03] border border-white/[0.06] rounded-lg p-2">
          Courts open automatically as players vote — 1 court per 4 voters (max 4 courts, 20 accepted).
          Extra attendees join the waitlist and auto-promote when a court opens or someone drops.
        </div>
        {playDays.map(pd => <SplitCourtConfig key={pd.id} day={pd.id} />)}
      </div>
      <div className="neon-card mb-4">
        <div className="flex items-center gap-2 mb-3">
          <CheckCircle size={15} className="text-violet-400" />
          <span className="text-sm font-semibold text-slate-200">Complete a session by hand</span>
        </div>
        <div className="text-xs text-slate-500 mb-3">Manually complete a session, deduct fees, and send emails to all players. Use this if auto-completion didn't trigger.</div>
        {playDays.map(pd => pd.id).map(day => {
          const week = getCompletedWeekKey(day);
          const done = completedSessions.some(s => s.week === week && s.day === day);
          return (
            <div key={day} className="flex items-center justify-between bg-slate-800/50 rounded-xl px-4 py-3 mb-2">
              <div>
                <div className="text-sm font-medium text-slate-200">{getSessionLabel(day)}</div>
                <div className="text-xs text-slate-500 mt-0.5">{done ? 'Already completed this week' : 'Not yet completed'}</div>
              </div>
              {done ? (
                <div className="flex items-center gap-1.5 text-emerald-400 text-xs font-semibold"><CheckCircle size={14} /> Done</div>
              ) : (
                <button onClick={() => handleCompleteSessionManual(day)} disabled={completing === day} className="text-xs px-3 py-1.5 rounded-lg bg-emerald-700/60 hover:bg-emerald-600/70 text-emerald-200 font-semibold border border-emerald-600/40 transition-colors disabled:opacity-50">
                  {completing === day ? 'Completing...' : 'Complete'}
                </button>
              )}
            </div>
          );
        })}
      </div>
        </div>
      )}

      {section === 'money' && (
        <div className="fl-tab-in">
          <AllBalances />
          <div className="neon-card card-amber mb-4">
            <div className="text-sm font-semibold text-slate-200 mb-1">Balance rules</div>
            <p className="text-[11px] text-slate-500">Who gets reminded to top up, and who can still vote.</p>
            <LowBalanceReminders />
            <MinVoteBalanceConfig />
          </div>
          <PendingTransfers view="history" />
      <div className="neon-card card-rose mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1">Fund holder</div>
        <p className="text-[11px] text-slate-500 mb-3">The player who collects members' payments and pays for courts and birdies. Wallet → Club Fund shows whether they are owed money. They get no low-balance reminders.</p>
        <div className="flex gap-2">
          <select value={fundHolder} onChange={e => setFundHolder(e.target.value)} className="flex-1 min-w-0 bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none">
            <option value="">No fund holder</option>
            {players.filter(p => !p.archived).map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
          <button onClick={handleSaveFundHolder} className="px-4 rounded-xl bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 text-sm font-semibold border border-slate-700/40 transition-colors">Save</button>
        </div>
      </div>
          <PaymentSettings />
      <div className="neon-card card-cyan mb-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm font-semibold text-slate-200">Payment recipient</span>
        </div>
        <p className="text-[11px] text-slate-500 mb-3">Who players send Interac e-Transfers to. Shown on the Home tab top-up screen.</p>
        <label className="text-[11px] text-slate-400 block mb-1">Name</label>
        <input
          value={payName}
          onChange={e => setPayName(e.target.value)}
          placeholder="Recipient name"
          className="w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none mb-2"
        />
        <label className="text-[11px] text-slate-400 block mb-1">Interac email</label>
        <input
          value={payEmail}
          onChange={e => setPayEmail(e.target.value)}
          placeholder="email@example.com"
          inputMode="email"
          className="w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none mb-3"
        />
        <button onClick={handleSavePaymentRecipient} className="w-full bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40">Save Recipient</button>
      </div>
        </div>
      )}

      {section === 'players' && (
        <div className="fl-tab-in">
      <div className="neon-card card-cyan mb-4">
        <div className="flex items-center gap-2 mb-3">
          <Send size={16} className="text-violet-400" />
          <span className="text-sm font-semibold text-slate-200">Message the club</span>
        </div>
        <div className="flex flex-col gap-2">
          <button onClick={handleScheduleReminder} className="w-full bg-slate-800/50 border border-slate-700/40 text-slate-200 rounded-xl py-2.5 text-sm font-medium text-left px-4 hover:bg-slate-700/50 transition-colors">Send session reminder</button>
          <button onClick={() => setShowBroadcast(v => !v)} className="w-full bg-slate-800/50 border border-slate-700/40 text-slate-200 rounded-xl py-2.5 text-sm font-medium text-left px-4 hover:bg-slate-700/50 transition-colors">Write a message to everyone</button>
          {showBroadcast && (
            <div className="bg-slate-900/60 border border-slate-700/40 rounded-xl p-3 space-y-2">
              <textarea value={broadcastMsg} onChange={e => setBroadcastMsg(e.target.value)} placeholder="Type your message..." rows={3} className="w-full bg-slate-800/60 border border-slate-700/40 rounded-lg px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none resize-none" />
              <div className="flex gap-2">
                <button onClick={() => { setShowBroadcast(false); setBroadcastMsg(''); }} className="flex-1 py-2 rounded-lg bg-slate-700/50 text-slate-300 text-sm border border-slate-600/40">Cancel</button>
                <button onClick={handleBroadcastSend} disabled={!broadcastMsg.trim() || broadcasting} className="flex-1 py-2 rounded-lg bg-violet-600 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-1.5"><Send size={14} />{broadcasting ? 'Sending...' : 'Send'}</button>
              </div>
            </div>
          )}
        </div>
      </div>
      <div className="neon-card card-rose mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1">Admins</div>
        <p className="text-[11px] text-slate-500 mb-3">Admins can unlock admin mode with the admin PIN. A new admin gets it after their next login. Tap "On Home" to hide an admin from the Home screen; they stay an admin.</p>
        <div className="flex flex-col gap-1.5 mb-3">
          {adminNames.map(name => (
            <div key={name} className="flex items-center gap-2 bg-slate-800/40 border border-slate-700/40 rounded-xl px-3 py-2">
              <ShieldCheck size={14} className="text-rose-400 flex-shrink-0" />
              <span className="flex-1 text-sm text-slate-200">{name}{name === myName ? ' (you)' : ''}</span>
              <button
                onClick={() => toggleHomeAdmin(name)}
                title="Show this admin on the Home screen"
                className={`text-xs font-semibold px-2 py-1 rounded-lg hover:bg-slate-700/40 ${hiddenAdmins(settings).includes(name) ? 'text-slate-500' : 'text-emerald-300'}`}
              >{hiddenAdmins(settings).includes(name) ? 'Hidden on Home' : 'On Home'}</button>
              <button
                onClick={() => setAdmin(name, false)}
                disabled={savingAdmin || adminNames.length <= 1}
                className="text-xs font-semibold text-rose-300 disabled:opacity-30 px-2 py-1 rounded-lg hover:bg-rose-500/10"
              >Remove</button>
            </div>
          ))}
        </div>
        <div className="flex gap-2">
          <select value={newAdmin} onChange={e => setNewAdmin(e.target.value)} className="flex-1 min-w-0 bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-slate-100 focus:outline-none">
            <option value="">Choose a player</option>
            {players.filter(p => !p.archived && !adminNames.includes(p.name)).map(p => <option key={p.name} value={p.name}>{p.name}</option>)}
          </select>
          <button onClick={() => newAdmin && setAdmin(newAdmin, true)} disabled={!newAdmin || savingAdmin} className="px-4 rounded-xl bg-rose-700/60 hover:bg-rose-600/70 disabled:opacity-40 text-rose-100 text-sm font-semibold border border-rose-600/40 transition-colors">Add</button>
        </div>
      </div>
          <ResetPlayerPin />
        </div>
      )}

      {section === 'club' && (
        <div className="fl-tab-in">
      <div className="neon-card card-cyan mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1">Club details</div>
        <p className="text-[11px] text-slate-500 mb-3">Shown in emails, push alerts, calendar invites and PDFs.</p>
        {([
          ['club_name', 'Club name', 'e.g. Riverside Badminton'],
          ['club_location', 'Town', 'e.g. Springfield'],
          ['app_url', 'Web address', 'https://yourclub.com'],
          ['email_from', 'Email sender', 'Club name <notifications@yourclub.com>'],
          ['preview_host_suffix', 'Test-link ending (optional)', 'e.g. -yourteam.vercel.app'],
        ] as const).map(([k, label, ph]) => (
          <div key={k}>
            <label className="text-[11px] text-slate-400 block mb-1">{label}</label>
            <input
              value={club[k]}
              onChange={e => setClub(c => ({ ...c, [k]: e.target.value }))}
              placeholder={ph}
              className="w-full bg-slate-800/60 border border-slate-700/40 rounded-xl px-3 py-2 text-sm text-slate-100 outline-none mb-2"
            />
          </div>
        ))}
        <button onClick={handleSaveClub} className="w-full mt-1 bg-slate-800/60 hover:bg-slate-700/60 text-slate-100 rounded-xl py-2 text-sm font-semibold transition-colors border border-slate-700/40">Save club details</button>
      </div>
          <PlayDaysConfig />
      <div className="neon-card card-rose mb-4">
        <div className="text-sm font-semibold text-slate-200 mb-1 flex items-center gap-2"><Lock size={14} className="text-rose-400" /> Admin PIN and {biometricLabel()}</div>
        <p className="text-[11px] text-slate-500 mb-3">Stored in the database so it survives every deploy. Use 4–8 digits.</p>
        <div className="flex gap-2">
          <input
            type="password"
            inputMode="numeric"
            value={newPin}
            onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))}
            placeholder="New PIN"
            maxLength={8}
            className="flex-1 bg-slate-800/60 border border-slate-700/60 rounded-xl px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-rose-500/50"
          />
          <button onClick={handleChangePin} disabled={!newPin.trim()} className="px-4 rounded-xl bg-rose-700/60 hover:bg-rose-600/70 disabled:opacity-40 text-rose-100 text-sm font-semibold border border-rose-600/40 transition-colors">Update</button>
        </div>
        <AdminFaceIdCard variant="setting" />
      </div>
        </div>
      )}

      <button
        onClick={() => {
          if (!window.confirm('Log out?')) return;
          logout();
        }}
        className="w-full py-3 rounded-xl border border-red-900/40 text-red-400 text-sm font-semibold hover:bg-red-900/20 transition-colors mt-2"
      >
        Log Out
      </button>
    </div>
  );
}
