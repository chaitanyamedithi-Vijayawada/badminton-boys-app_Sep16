import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mascotSvg from '../../assets/mascot.svg?raw';
import '../mascot/mascot.css';
import { useApp } from '../../context/AppContext';
import { invokeFunction } from '../../lib/auth';
import { getClubId } from '../../lib/clubScope';
import { accountEmail, markWizardDone, wizardDone } from '../../lib/firstRun';
import { loadEmailMap } from '../../lib/emails';
import { firstName } from '../../lib/mascot';
import { hasSavedPlayDays } from '../../lib/schedule';
import { DEMO_MODE, supabase } from '../../lib/supabase';
import PlayDaysConfig from '../admin/PlayDaysConfig';

type Step = 'hi' | 'name' | 'pin' | 'days' | 'done';
const STEPS: Step[] = ['hi', 'name', 'pin', 'days', 'done'];

/**
 * First run for a new group's admin: the mascot walks in and sets up the
 * three things a group needs before anyone can play (name, admin PIN, play
 * days + court price). About a minute; "Skip" at any point leaves the Home
 * checklist to finish later. Shown once per group, only while the group has
 * no play days saved.
 */
export default function GroupSetupWizard() {
  const { isLoggedIn, currentUser, settings, dataReady, myName, pinVerified, submitPin, loadSettings } = useApp();
  const clubId = getClubId();
  const [closed, setClosed] = useState(() => wizardDone(clubId));
  const [step, setStep] = useState<Step>('hi');
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [pinSet, setPinSet] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const art = useRef<HTMLDivElement>(null);

  const isAdmin = currentUser?.role === 'admin';
  const show = !closed && !DEMO_MODE && isLoggedIn && isAdmin && dataReady && !hasSavedPlayDays(settings);

  useEffect(() => { if (show && !name) setName(settings.club_name ?? ''); }, [show, settings.club_name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!show) return;
    void invokeFunction<{ ok?: boolean; set?: boolean }>('pin-auth', { action: 'admin-pin-status' })
      .then(({ data }) => setPinSet(data?.ok ? !!data.set : false));
  }, [show]);
  // Play days saved from the embedded form: on to the last step.
  useEffect(() => { if (step === 'days' && hasSavedPlayDays(settings)) setStep('done'); }, [step, settings]);
  // Replay the hop on every step so the mascot reacts.
  useEffect(() => {
    const svg = art.current?.querySelector('svg');
    if (!svg) return;
    svg.setAttribute('data-state', step === 'done' ? 'win' : 'idle');
  }, [step, show]);

  if (!show && step !== 'done') return null;
  if (closed) return null;

  const finish = () => { markWizardDone(clubId); setClosed(true); };
  const go = (s: Step) => { setError(''); setStep(s); };

  const savePin = async () => {
    setBusy(true); setError('');
    try {
      if (pinVerified) {
        // Already unlocked: nothing to type.
      } else if (pinSet) {
        if (!(await submitPin(pin))) { setError('Wrong admin PIN.'); return; }
      } else {
        if (!/^\d{4,6}$/.test(pin)) { setError('Use 4 to 6 digits.'); return; }
        if (pin !== pin2) { setError("The two PINs don't match."); return; }
        const { data, error: e } = await invokeFunction<{ ok?: boolean }>('pin-auth', { action: 'set-admin', newPin: pin });
        if (e || !data?.ok) { setError('Could not save the PIN. Try again.'); return; }
        if (!(await submitPin(pin))) { setError('PIN saved, but unlock failed. Try again.'); return; }
      }
      // Admin mode is on now, so the group name can be saved.
      const clean = name.trim();
      if (clean && clean !== settings.club_name) {
        await supabase.from('settings').upsert({ key: 'club_name', value: clean }, { onConflict: 'key' });
        await loadSettings();
      }
      go('days');
    } finally { setBusy(false); }
  };

  const say: Record<Step, string> = {
    hi: `Hi${myName ? ` ${firstName(myName)}` : ''}! Let's set up your group. It takes a minute.`,
    name: 'First, your group name. You can change it later.',
    pin: pinSet ? 'Enter your admin PIN.' : 'Pick an admin PIN. Only admins need it.',
    days: 'When do you play, and what does a court cost?',
    done: 'All set! Now invite your players.',
  };
  const idx = STEPS.indexOf(step);
  const input = 'w-full rounded-xl bg-slate-800 border border-white/10 px-3 py-3 text-slate-100 text-base mt-2';

  // Portal: a page animation (transform) would otherwise trap position:fixed.
  return createPortal(
    <div className="fixed inset-0 z-[9998] overflow-y-auto" style={{ background: 'var(--top-color)' }} role="dialog" aria-label="Set up your group">
      <div className="w-full max-w-[420px] mx-auto px-6 pt-10 pb-10 text-slate-100">
        <div className="flex items-center justify-between">
          <div className="flex gap-1.5" aria-hidden="true">
            {STEPS.map((s, i) => (
              <span key={s} className={`h-1.5 rounded-full transition-all duration-500 ${i <= idx ? 'w-6 bg-orange-500' : 'w-3 bg-white/15'}`} />
            ))}
          </div>
          {step !== 'done' && <button onClick={finish} className="text-sm text-slate-400 px-2 py-1">Skip</button>}
        </div>

        <div className="flex flex-col items-center mt-4">
          <div key={step} className="gw-bubble">{say[step]}</div>
          <div ref={art} className={`gw-mascot${step === 'days' ? ' gw-small' : ''}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: mascotSvg }} />
        </div>

        <div key={`body-${step}`} className="setup-guide-in">
          {step === 'hi' && (
            <button onClick={() => go('name')} className="mt-2 w-full rounded-xl bg-orange-500 font-bold py-3">Let's go</button>
          )}

          {step === 'name' && (
            <>
              <label className="block text-sm text-slate-400">Group name
                <input className={input} value={name} maxLength={60} onChange={e => setName(e.target.value)} />
              </label>
              <button disabled={name.trim().length < 2} onClick={() => go('pin')}
                className="mt-4 w-full rounded-xl bg-orange-500 font-bold py-3 disabled:opacity-50">Next</button>
            </>
          )}

          {step === 'pin' && (
            pinVerified ? (
              <button onClick={() => void savePin()} className="mt-2 w-full rounded-xl bg-orange-500 font-bold py-3">Next</button>
            ) : (
              <>
                <label className="block text-sm text-slate-400">{pinSet ? 'Admin PIN' : 'New admin PIN (4 to 6 digits)'}
                  <input className={input} type="password" inputMode="numeric" autoComplete="off" maxLength={pinSet ? 8 : 6}
                    value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, ''))} />
                </label>
                {!pinSet && (
                  <label className="block mt-3 text-sm text-slate-400">Type it again
                    <input className={input} type="password" inputMode="numeric" autoComplete="off" maxLength={6}
                      value={pin2} onChange={e => setPin2(e.target.value.replace(/\D/g, ''))} />
                  </label>
                )}
                <button disabled={busy || pin.length < 4 || pinSet === null} onClick={() => void savePin()}
                  className="mt-4 w-full rounded-xl bg-orange-500 font-bold py-3 disabled:opacity-50">{busy ? 'Saving…' : 'Next'}</button>
              </>
            )
          )}

          {step === 'days' && <div className="-mx-1"><PlayDaysConfig setup /></div>}

          {step === 'done' && (
            <button onClick={finish} className="mt-2 w-full rounded-xl bg-orange-500 font-bold py-3">Go to Home</button>
          )}
          {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Gives a new player row the email the person signed in with, so nobody has
 * to type it again. Only fills an empty email; never changes one.
 */
export function useEnsureEmailSaved() {
  const { isLoggedIn, myName, currentUser, dataReady } = useApp();
  const playerId = currentUser?.id;
  useEffect(() => {
    const email = accountEmail();
    if (DEMO_MODE || !isLoggedIn || !dataReady || !myName || !playerId || !email) return;
    let cancelled = false;
    void loadEmailMap().then(async map => {
      if (cancelled || map[playerId]) return;
      await supabase.from('players').update({ email }).eq('id', playerId);
    });
    return () => { cancelled = true; };
  }, [isLoggedIn, dataReady, myName, playerId]);
}
