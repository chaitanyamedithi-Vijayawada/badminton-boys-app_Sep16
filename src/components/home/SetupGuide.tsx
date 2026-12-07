import { useEffect, useState } from 'react';
import { Check, ChevronRight, Sparkles } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { invokeFunction } from '../../lib/auth';
import { getClubId } from '../../lib/clubScope';
import { MIN_PLAYERS } from '../../lib/invite';
import { hasSavedPlayDays } from '../../lib/schedule';
import { DEMO_MODE } from '../../lib/supabase';
import { readPaymentConfig } from '../../lib/payments';
import { saveAdminSection } from '../../lib/adminSections';

const doneKey = () => `cc-setup-done-${getClubId() ?? 'default'}`;

// First-run guide for a new group's admin: three steps that tick themselves
// off from real data (admin PIN set, play days + court price saved, enough
// players joined). Hidden for good once all three are done.
export default function SetupGuide({ onOpenAdmin }: { onOpenAdmin: () => void }) {
  const { players, settings, pinVerified } = useApp();
  const [pinSet, setPinSet] = useState<boolean | null>(null);
  const payKey = `cc-setup-pay-skip-${getClubId() ?? 'default'}`;
  const [paySkipped, setPaySkipped] = useState(() => {
    try { return localStorage.getItem(payKey) === '1'; } catch { return false; }
  });
  const [hidden] = useState(() => {
    try { return localStorage.getItem(doneKey()) === '1'; } catch { return false; }
  });

  useEffect(() => {
    if (hidden || DEMO_MODE) return;
    if (pinVerified) { setPinSet(true); return; }
    void invokeFunction<{ ok?: boolean; set?: boolean }>('pin-auth', { action: 'admin-pin-status' })
      .then(({ data }) => setPinSet(data?.ok ? !!data.set : null));
  }, [hidden, pinVerified]);

  const active = players.filter(p => !p.archived).length;
  const needed = Math.max(0, MIN_PLAYERS - active);
  const steps: { done: boolean; title: string; text: string; go: () => void; skip?: () => void }[] = [
    { done: pinSet === true, title: 'Set your admin PIN', text: 'Only admins can open the Admin tab with it.', go: onOpenAdmin },
    { done: hasSavedPlayDays(settings) && !!settings.court_rate, title: 'Choose play days and court price',
      text: 'When you play and what one court costs per hour.', go: () => { if (!scrollTo('setup-playdays')) onOpenAdmin(); } },
    { done: needed === 0, title: needed > 0 ? `Invite ${needed} more player${needed === 1 ? '' : 's'}` : 'Invite players',
      text: `Sessions open once ${MIN_PLAYERS} players have joined.`, go: () => { scrollTo('invite-card'); } },
    { done: paySkipped || readPaymentConfig(settings).methods.length > 0 || settings.payment_mode === 'off',
      title: 'How players pay (optional)', text: 'e-Transfer, UPI, cash… so players know where to send money.',
      go: () => { saveAdminSection('money'); onOpenAdmin(); },
      skip: () => { try { localStorage.setItem(payKey, '1'); } catch { /* storage blocked */ } setPaySkipped(true); } },
  ];
  const doneCount = steps.filter(s => s.done).length;
  const allDone = doneCount === steps.length;

  useEffect(() => {
    if (allDone && !hidden) { try { localStorage.setItem(doneKey(), '1'); } catch { /* storage blocked */ } }
  }, [allDone, hidden]);

  if (hidden || DEMO_MODE || pinSet === null || allDone) return null;
  const next = steps.findIndex(s => !s.done);

  return (
    <div className="neon-card !rounded-2xl mb-3 setup-guide-in">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.14em] text-slate-400">
          <Sparkles size={13} className="text-orange-400" aria-hidden="true" /> Set up your group
        </span>
        <span className="text-xs font-semibold text-slate-400">{doneCount} of {steps.length}</span>
      </div>
      <div className="h-1.5 rounded-full bg-white/10 mt-2.5 overflow-hidden">
        <div className="h-full rounded-full bg-orange-500 transition-all duration-700 ease-out" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
      </div>
      <ol className="mt-3 space-y-1">
        {steps.map((s, i) => (
          <li key={s.title}>
            <button
              type="button"
              onClick={s.done ? undefined : s.go}
              disabled={s.done}
              className={`w-full flex items-center gap-3 rounded-xl px-2 py-2 text-left ${i === next ? 'bg-white/[0.04]' : ''}`}
            >
              <span
                className={`w-7 h-7 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-bold ${
                  s.done ? 'bg-emerald-500 text-white setup-tick' : i === next ? 'bg-orange-500 text-white setup-pulse' : 'bg-white/10 text-slate-400'}`}
                aria-hidden="true"
              >
                {s.done ? <Check size={15} strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className={`block text-sm font-semibold ${s.done ? 'text-slate-500 line-through' : 'text-slate-100'}`}>{s.title}</span>
                {!s.done && <span className="block text-xs text-slate-400">{s.text}</span>}
              </span>
              {!s.done && <ChevronRight size={16} className="text-slate-500 flex-shrink-0" aria-hidden="true" />}
            </button>
            {!s.done && s.skip && (
              <button type="button" onClick={s.skip} className="ml-12 text-xs text-slate-500 underline-offset-2 hover:underline">Skip</button>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

function scrollTo(id: string): boolean {
  const el = document.getElementById(id);
  el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  return !!el;
}
