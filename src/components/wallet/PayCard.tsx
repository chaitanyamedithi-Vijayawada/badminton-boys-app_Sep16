import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Send, Check, Clock, AlertCircle, X, List } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useOnline } from '../../hooks/useOnline';
import { supabase } from '../../lib/supabase';
import { notifyTransferSubmitted } from '../../lib/notifications';
import { readPaymentConfig, formatMoney, suggestedAmount, METHOD_LABELS, isDropIn } from '../../lib/payments';
import PayNow from '../PayNow';
import { showConfirmation } from '../../lib/confirm';
import { transferToTrack, transferSteps, type TransferLike, type StepState } from '../../lib/transferStatus';

// The member's balance with the club's ways to pay and the "I paid" button.
// Lives in Wallet → My Wallet; Home shows a small summary that links here.
export default function PayCard({ onShowHistory }: { onShowHistory?: () => void } = {}) {
  const {
    myName, players, showToast, playerTransfers, loadPlayerTransfers, isLoggedIn, settings,
  } = useApp();
  const online = useOnline();
  const [submitting, setSubmitting] = useState(false);
  const [showPayConfirm, setShowPayConfirm] = useState(false);
  const [customAmount, setCustomAmount] = useState('50');

  const myPlayer = players.find(p => p.name === myName);
  const myBalance = myPlayer?.balance ?? 0;
  // Admin → Payments decides what this card says and how players pay.
  const payCfg = readPaymentConfig(settings);
  const perSession = payCfg.mode === 'per_session';
  const owed = Math.max(0, -myBalance);
  // Drop-in players pay on their own: sessions aren't charged here.
  const dropIn = isDropIn(payCfg, myPlayer?.id);
  const isLow = !dropIn && (perSession ? owed > 0.005 : myBalance < 15);
  const money = (n: number) => formatMoney(n, payCfg.currency);
  const currencySymbol = money(0).replace(/[\d.,\s\u00a0]/g, '') || payCfg.currency;
  const firstMethod = payCfg.methods[0];

  // Pre-fill what they owe (pay per session) or a top-up (wallet).
  useEffect(() => {
    const n = suggestedAmount(payCfg, myBalance);
    setCustomAmount(n > 0 ? String(n) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myBalance, payCfg.mode]);

  const myPendingTransfer = playerTransfers.find(
    t => t.player_name === myName && t.status === 'pending'
  );
  // The "I paid" tracker: the waiting payment, or the latest one for 3 days.
  const tracked = transferToTrack(playerTransfers, myName);
  // The pay form is open by default only when they owe or are running low.
  const [panelOpen, setPanelOpen] = useState(isLow);
  useEffect(() => { if (isLow) setPanelOpen(true); }, [isLow]);

  const handleSubmitTransfer = async () => {
    if (!myName || submitting) return;
    if (!online) { showToast("You're offline. Try again when you have signal."); return; }
    if (myPendingTransfer) { showToast('You already have a pending transfer'); return; }
    const parsed = parseFloat(customAmount);
    if (!parsed || parsed <= 0) { showToast('Enter a valid amount'); return; }
    setSubmitting(true);
    const { error } = await supabase.from('player_transfers').insert({
      player_name: myName, amount: parsed,
      recipient: firstMethod?.payee || settings.payment_recipient_name || '',
      method: payCfg.methods.length === 1 && firstMethod ? METHOD_LABELS[firstMethod.type] : (payCfg.methods.length > 1 ? 'Other' : 'Interac'),
      status: 'pending',
    });
    if (error) {
      setSubmitting(false);
      showToast('Could not send that. Please try again.');
      return;
    }
    await loadPlayerTransfers();
    notifyTransferSubmitted(myName, parsed);
    setSubmitting(false);
    setPanelOpen(false);
    showConfirmation({
      tone: 'waiting',
      title: `Thanks! ${money(parsed)} sent for review`,
      lines: ['An organiser will confirm it soon.', 'Your balance updates once it is confirmed.'],
    });
  };

  return (
    <>
      {myName && myPlayer && isLoggedIn && payCfg.mode !== 'off' && (
        <div className={`neon-card !rounded-2xl mb-3`}>
          {/* Balance first, big, with the two things people come here for under it. */}
          <div className="text-xs text-slate-400 mb-0.5">
            {perSession ? (owed > 0.005 ? 'You owe' : myBalance > 0.005 ? 'Credit' : 'All paid up') : 'My balance'}
          </div>
          <div className={`text-4xl font-bold tabular-nums tracking-tight ${isLow ? 'text-red-400' : 'text-emerald-400'}`}>
            {perSession && myBalance <= 0.005 ? money(owed) : money(myBalance)}
          </div>
          {dropIn && (
            <div className="text-xs text-slate-400 mt-1">You're a drop-in player: you pay on your own, so sessions aren't charged here.</div>
          )}
          {isLow && (
            <div className="text-xs text-red-400 mt-1 flex items-center gap-1.5">
              <AlertCircle size={12} className="flex-shrink-0" />
              {perSession ? 'Please pay for your recent sessions.' : 'Balance low! Top up soon.'}
            </div>
          )}

          <div className="flex gap-2 mt-3">
            <button
              onClick={() => {
                if (myPendingTransfer) { showToast('Your last payment is still waiting for the organiser'); return; }
                if (!online) { showToast("You're offline. Try again when you have signal."); return; }
                setPanelOpen(o => !o);
              }}
              style={!online && !myPendingTransfer ? { opacity: 0.5 } : undefined}
              aria-expanded={panelOpen && !myPendingTransfer}
              className={`flex-1 flex items-center justify-center gap-1.5 rounded-full py-2 text-sm font-semibold transition-all ${
                myPendingTransfer ? 'bg-white/5 text-slate-400 border border-white/10' : 'btn-gradient text-white hover:brightness-110'
              }`}
            >
              {myPendingTransfer ? <><Clock size={14} /> Waiting</> : <><Send size={14} /> I paid</>}
            </button>
            {onShowHistory && (
              <button
                onClick={onShowHistory}
                className="flex-1 flex items-center justify-center gap-1.5 rounded-full py-2 text-sm font-semibold bg-white/5 text-slate-200 border border-white/10 hover:bg-white/10 transition-all"
              >
                <List size={14} /> History
              </button>
            )}
          </div>

          {panelOpen && !myPendingTransfer && (
            <div className="border-t border-slate-700/40 pt-3 mt-3">
              <div className="text-xs text-slate-500 mb-2">
                Pay {firstMethod?.payee || settings.payment_recipient_name || 'an admin'} directly, then tap Notify Admin
              </div>
              <PayNow cfg={payCfg} amount={parseFloat(customAmount) || 0} note={`${settings.club_name || 'Group'} · ${myName}`} />
              <div className="flex gap-2">
                <div className="relative w-28 flex-shrink-0">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm font-semibold pointer-events-none">{currencySymbol}</span>
                  <input
                    type="number" min="1" step="1" value={customAmount}
                    onChange={e => setCustomAmount(e.target.value)}
                    className="w-full bg-slate-800/80 border border-slate-600/60 rounded-xl pl-7 pr-3 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-violet-500/60"
                    placeholder="50"
                  />
                </div>
                <button
                  onClick={() => {
                    const parsed = parseFloat(customAmount);
                    if (!parsed || parsed <= 0) { showToast('Enter a valid amount'); return; }
                    setShowPayConfirm(true);
                  }}
                  disabled={submitting}
                  className="flex-1 flex items-center justify-center gap-2 btn-gradient hover:brightness-110 disabled:bg-none disabled:bg-slate-700 disabled:text-slate-500 text-white rounded-xl py-2.5 text-sm font-semibold transition-all shadow-lg shadow-[#7c5cff]/20"
                >
                  <Send size={14} />
                  {submitting ? 'Submitting...' : 'Notify Admin'}
                </button>
              </div>
            </div>
          )}

          {tracked && <TransferTracker transfer={tracked} money={money} />}
        </div>
      )}
      {/* Payment confirmation modal */}
      {showPayConfirm && createPortal(
        <div className="fixed inset-0 z-[200] flex items-center justify-center px-5"
          style={{ background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)' }}>
          <div className="w-full max-w-sm rounded-2xl overflow-hidden"
            style={{
              background: 'var(--card-bg)',
              border: '1px solid rgba(124,92,255,0.3)',
              boxShadow: '0 24px 60px -20px rgba(0,0,0,0.7)',
            }}>
            {/* Header */}
            <div style={{
              background: 'rgba(255,255,255,0.04)',
              borderBottom: '1px solid rgba(124,92,255,0.2)',
              padding: '20px 24px 16px',
              textAlign: 'center',
            }}>
              <div style={{ marginBottom: 10, display: 'flex', justifyContent: 'center', color: 'var(--accent)' }}><Send size={34} /></div>
              <div style={{ fontSize: 18, fontWeight: 700, color: '#f1f5f9', marginBottom: 4 }}>
                Confirm Payment
              </div>
              <div style={{ fontSize: 12, color: '#64748b' }}>
                {payCfg.methods.length === 1 && firstMethod ? `Sending via ${METHOD_LABELS[firstMethod.type]}` : 'Paid directly to the organiser'}
              </div>
            </div>

            {/* Amount */}
            <div style={{ padding: '20px 24px', textAlign: 'center' }}>
              <div style={{ fontSize: 12, color: '#64748b', marginBottom: 4 }}>Amount</div>
              <div style={{ fontSize: 36, fontWeight: 800, color: '#7c5cff', marginBottom: 4 }}>
                {money(parseFloat(customAmount) || 0)}
              </div>
              <div style={{ fontSize: 12, color: '#475569' }}>to {firstMethod?.payee || settings.payment_recipient_name || 'an admin'}{firstMethod?.handle ? ` · ${firstMethod.handle}` : ''}</div>

              <div style={{
                margin: '16px 0',
                padding: '12px 16px',
                background: 'rgba(251,191,36,0.08)',
                border: '1px solid rgba(251,191,36,0.2)',
                borderRadius: 12,
                fontSize: 12,
                color: '#fbbf24',
                lineHeight: 1.5,
              }}>
                <AlertCircle size={14} className="inline-block align-[-2px] mr-1.5" />Only tap confirm if you have <strong>already sent</strong> the money. Admin will verify and update your balance.
              </div>

              <div className="flex gap-3 mt-4">
                <button
                  onClick={() => setShowPayConfirm(false)}
                  style={{
                    flex: 1, padding: '12px', borderRadius: 12,
                    background: 'transparent', border: '1px solid #334155',
                    color: '#94a3b8', fontSize: 14, fontWeight: 600, cursor: 'pointer',
                  }}
                >
                  Cancel
                </button>
                <button
                  onClick={() => { setShowPayConfirm(false); handleSubmitTransfer(); }}
                  style={{
                    flex: 1, padding: '12px', borderRadius: 12,
                    background: 'var(--accent)',
                    border: 'none', color: '#fff',
                    fontSize: 14, fontWeight: 700, cursor: 'pointer',
                    
                  }}
                >
                  Yes, I sent it
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}

const fmtWhen = (iso?: string | null) => (iso
  ? new Date(iso).toLocaleString('en-CA', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  : '');

const DOT: Record<StepState, { bg: string; fg: string; border: string }> = {
  done:    { bg: '#10b981', fg: '#fff', border: '#10b981' },
  current: { bg: 'rgba(251,191,36,0.15)', fg: '#fbbf24', border: '#fbbf24' },
  todo:    { bg: 'transparent', fg: '#475569', border: '#334155' },
  failed:  { bg: '#ef4444', fg: '#fff', border: '#ef4444' },
};

// Sent → Organiser confirmed → Added to balance, as a small vertical timeline.
function TransferTracker({ transfer, money }: { transfer: TransferLike; money: (n: number) => string }) {
  const steps = transferSteps(transfer);
  return (
    <div className="border-t border-slate-700/40 pt-3 mt-3" aria-label="Your last payment">
      <div className="text-xs text-slate-400 mb-2">
        Your payment of <span className="text-slate-200 font-semibold tabular-nums">{money(Number(transfer.amount))}</span>
      </div>
      <ol className="list-none m-0 p-0">
        {steps.map((st, i) => {
          const d = DOT[st.state];
          const last = i === steps.length - 1;
          return (
            <li key={st.key} className="flex gap-3">
              <div className="flex flex-col items-center" style={{ width: 18 }}>
                <span className="flex items-center justify-center rounded-full flex-shrink-0"
                  style={{ width: 18, height: 18, background: d.bg, border: `1.5px solid ${d.border}`, color: d.fg }}>
                  {st.state === 'done' && <Check size={11} strokeWidth={3} />}
                  {st.state === 'failed' && <X size={11} strokeWidth={3} />}
                  {st.state === 'current' && <Clock size={10} strokeWidth={2.5} />}
                </span>
                {!last && <span style={{ width: 1.5, flex: 1, minHeight: 14, background: st.state === 'done' ? '#10b981' : '#334155' }} />}
              </div>
              <div className={`min-w-0 ${last ? '' : 'pb-2.5'}`}>
                <div className={`text-[13px] leading-[18px] font-semibold ${
                  st.state === 'todo' ? 'text-slate-500' : st.state === 'failed' ? 'text-red-400' : st.state === 'current' ? 'text-amber-300' : 'text-slate-100'
                }`}>{st.title}</div>
                {(st.at || st.detail) && (
                  <div className="text-[11px] text-slate-500 leading-snug">
                    {[fmtWhen(st.at), st.detail].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
