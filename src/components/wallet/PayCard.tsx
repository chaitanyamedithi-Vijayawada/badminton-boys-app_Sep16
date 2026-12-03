import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Send, CheckCircle, Clock, AlertCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { notifyTransferSubmitted } from '../../lib/notifications';
import { readPaymentConfig, formatMoney, suggestedAmount, METHOD_LABELS } from '../../lib/payments';
import PayNow from '../PayNow';
import { showConfirmation } from '../../lib/confirm';

// The member's balance with the club's ways to pay and the "I paid" button.
// Lives in Wallet → My Wallet; Home shows a small summary that links here.
export default function PayCard() {
  const {
    myName, players, showToast, playerTransfers, loadPlayerTransfers, isLoggedIn, settings,
  } = useApp();
  const [submitting, setSubmitting] = useState(false);
  const [showPayConfirm, setShowPayConfirm] = useState(false);
  const [customAmount, setCustomAmount] = useState('50');

  const myPlayer = players.find(p => p.name === myName);
  const myBalance = myPlayer?.balance ?? 0;
  // Admin → Payments decides what this card says and how players pay.
  const payCfg = readPaymentConfig(settings);
  const perSession = payCfg.mode === 'per_session';
  const owed = Math.max(0, -myBalance);
  const isLow = perSession ? owed > 0.005 : myBalance < 15;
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
  const myRecentConfirmed = playerTransfers.find(
    t => t.player_name === myName &&
      t.status === 'confirmed' &&
      (Date.now() - new Date(t.confirmed_at || t.created_at).getTime()) < 24 * 60 * 60 * 1000
  );

  const handleSubmitTransfer = async () => {
    if (!myName || submitting) return;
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
          <div className="flex items-center justify-between mb-3">
            <div>
              <div className="text-xs text-slate-400 mb-0.5">
                {perSession ? (owed > 0.005 ? 'You owe' : 'All paid up') : 'My Balance'} -- <span className="uppercase">{myName}</span>
              </div>
              <div className={`text-2xl font-bold ${isLow ? 'text-red-400 blink' : 'text-emerald-400'}`}>
                {perSession ? money(owed) : money(myBalance)}
              </div>
              {perSession && myBalance > 0.005 && (
                <div className="text-[11px] text-emerald-400/80">{money(myBalance)} credit</div>
              )}
            </div>
            {myPendingTransfer && (
              <div className="flex items-center gap-1.5 bg-amber-900/30 border border-amber-700/30 text-amber-400 text-xs font-semibold px-3 py-1.5 rounded-lg">
                <Clock size={12} /> Pending
              </div>
            )}
          </div>

          {isLow && (
            <div className="text-xs text-red-400 mb-2 flex items-center gap-1.5">
              <AlertCircle size={12} className="flex-shrink-0" />
              {perSession ? 'Please pay for your recent sessions.' : 'Balance low! Top up soon.'}
            </div>
          )}

          {!myPendingTransfer && (
            <div className="border-t border-slate-700/40 pt-3">
              <div className="text-xs text-slate-500 mb-2">
                Pay {firstMethod?.payee || settings.payment_recipient_name || 'an admin'} directly, then tap Notify Admin
              </div>
              <PayNow cfg={payCfg} amount={parseFloat(customAmount) || 0} note={`${settings.club_name || 'Club'} · ${myName}`} />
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

          {myPendingTransfer && (
            <div className="text-xs text-amber-400 mt-2 flex items-center gap-1.5">
              <Clock size={12} />
              Payment of {money(Number(myPendingTransfer.amount))} submitted -- waiting for admin confirmation
            </div>
          )}
          {myRecentConfirmed && !myPendingTransfer && (
            <div className="text-xs text-emerald-400 mt-2 flex items-center gap-1.5">
              <CheckCircle size={12} /> Last transfer confirmed!
            </div>
          )}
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
