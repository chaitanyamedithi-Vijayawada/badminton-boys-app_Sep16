import { ChevronRight, Clock } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { readPaymentConfig, formatMoney, isDropIn } from '../../lib/payments';
import { lowBalanceRule, isLowBalance } from '../../lib/lowBalance';

// Top of Home: your balance, big. Tapping it opens Wallet (pay / I paid /
// history). Hidden when the group doesn't track payments, and for drop-in
// players, who pay on their own.
export default function BalanceCard() {
  const { myName, players, settings, playerTransfers, setActiveTab, isLoggedIn } = useApp();

  const me = players.find(p => p.name === myName);
  const payCfg = readPaymentConfig(settings);
  if (!me || !isLoggedIn || payCfg.mode === 'off' || isDropIn(payCfg, me.id)) return null;

  const perSession = payCfg.mode === 'per_session';
  const balance = me.balance ?? 0;
  const owed = Math.max(0, -balance);
  // Per-session groups show what you owe, but money left over is a credit.
  const credit = perSession && balance > 0.005;
  const low = perSession ? owed > 0.005 : isLowBalance(me, lowBalanceRule(settings));
  // An "I paid" still waiting for the organiser (not in the balance yet).
  const pendingAmount = playerTransfers
    .filter(t => t.player_name === myName && t.status === 'pending')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const pending = pendingAmount > 0.005;
  const amount = formatMoney(perSession && !credit ? owed : balance, payCfg.currency);
  const label = perSession ? (owed > 0.005 ? 'You owe' : credit ? 'Credit' : 'All paid up') : 'Your balance';
  const action = pending ? null : low ? (perSession ? 'Pay now' : 'Top up') : 'Wallet';

  return (
    <button
      type="button"
      onClick={() => setActiveTab('fees')}
      className="neon-card !rounded-2xl mb-3 w-full text-left block"
      aria-label={`${label} ${amount}. Open Wallet.`}
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">{label}</span>
        {pending ? (
          <span className="flex items-center gap-1 text-xs font-semibold text-amber-400">
            <Clock size={12} aria-hidden="true" /> {formatMoney(pendingAmount, payCfg.currency)} pending
          </span>
        ) : (
          <span className={`flex items-center gap-0.5 text-xs font-semibold ${low ? 'text-violet-300' : 'text-slate-400'}`}>
            {action} <ChevronRight size={13} aria-hidden="true" />
          </span>
        )}
      </div>
      <div className={`text-[40px] leading-none font-extrabold tracking-tight mt-2 ${low ? 'text-red-400' : 'text-emerald-400'}`}>
        {amount}
      </div>
    </button>
  );
}
