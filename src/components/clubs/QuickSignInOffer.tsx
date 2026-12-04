import { useEffect, useState } from 'react';
import { KeyRound, ScanFace, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { invokeFunction } from '../../lib/auth';
import { isDemoMode } from '../../lib/demo/mode';
import {
  biometricLabel, canUseBiometrics, enablePasskey, prepareEnablePasskey, type PreparedPasskey,
} from '../../lib/passkeys';

// After signing in with an emailed code, a player has no PIN yet, so next
// time they'd need another code. Offer a PIN (and then Face ID / fingerprint)
// once, on Home. "Not now" hides it on this device for that player.
const dismissKey = (name: string) => `cc-pin-offer-dismissed-${name}`;
const isDismissed = (name: string) => { try { return localStorage.getItem(dismissKey(name)) === '1'; } catch { return false; } };

export default function QuickSignInOffer() {
  const { myName, players, isLoggedIn, showToast, loadPlayers } = useApp();
  const me = players.find(p => p.name === myName);
  const [hidden, setHidden] = useState(() => !myName || isDismissed(myName));
  const [step, setStep] = useState<'ask' | 'pin' | 'faceid'>('ask');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [prepared, setPrepared] = useState<PreparedPasskey | null>(null);

  useEffect(() => { setHidden(!myName || isDismissed(myName)); setStep('ask'); }, [myName]);

  if (!isLoggedIn || !myName || !me || me.pin || hidden || isDemoMode()) return null;

  const dismiss = () => {
    try { localStorage.setItem(dismissKey(myName), '1'); } catch { /* storage blocked */ }
    setHidden(true);
  };

  const savePin = async () => {
    if (pin !== pin2) { setError('The PINs don\'t match.'); setPin2(''); return; }
    setBusy(true); setError('');
    const { data, error: err } = await invokeFunction<{ ok?: boolean; error?: string }>('pin-auth', { action: 'set-own', newPin: pin });
    if (err || !data?.ok) {
      setBusy(false);
      setError(data?.error === 'has_pin' ? 'You already have a PIN.' : 'Could not save your PIN. Please try again.');
      return;
    }
    const bio = await canUseBiometrics();
    const prep = bio ? await prepareEnablePasskey(myName, pin) : null;
    setBusy(false);
    await loadPlayers();
    if (prep) { setPrepared(prep); setStep('faceid'); return; }
    showToast('PIN saved. Use it to sign in next time.');
    dismiss();
  };

  const turnOnFaceId = async () => {
    if (!prepared) return;
    setBusy(true);
    const res = await enablePasskey(prepared);
    setBusy(false);
    showToast(res.ok ? `${biometricLabel()} is on.` : 'PIN saved. You can turn on Face ID later in your profile.');
    dismiss();
  };

  const box = 'rounded-2xl border border-white/10 bg-slate-800/70 p-4 mb-3';
  const input = 'w-full rounded-xl bg-slate-900 border border-white/10 px-3 py-2.5 text-slate-100 text-center tracking-[0.4em] text-xl';
  const primary = 'flex-1 rounded-xl bg-orange-500 text-white font-bold py-2.5 disabled:opacity-50';
  const secondary = 'flex-1 rounded-xl bg-slate-700 text-slate-200 font-semibold py-2.5';

  return (
    <div className={box}>
      <div className="flex items-start gap-3">
        {step === 'faceid' ? <ScanFace className="text-orange-400 shrink-0" size={22} /> : <KeyRound className="text-orange-400 shrink-0" size={22} />}
        <div className="flex-1 min-w-0">
          {step === 'ask' && (
            <>
              <div className="font-bold text-slate-100">Faster sign-in next time</div>
              <p className="text-sm text-slate-400 mt-1">Set a 4-digit PIN so you don't need an email code every time.</p>
              <div className="flex gap-2 mt-3">
                <button className={primary} onClick={() => setStep('pin')}>Set a PIN</button>
                <button className={secondary} onClick={dismiss}>Not now</button>
              </div>
            </>
          )}
          {step === 'pin' && (
            <>
              <div className="font-bold text-slate-100">Choose a 4-digit PIN</div>
              <input className={`${input} mt-3`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4}
                placeholder="PIN" value={pin} onChange={e => { setPin(e.target.value.replace(/\D/g, '')); setError(''); }} />
              <input className={`${input} mt-2`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={4}
                placeholder="Again" value={pin2} onChange={e => { setPin2(e.target.value.replace(/\D/g, '')); setError(''); }} />
              {error && <p className="text-sm text-red-400 mt-2">{error}</p>}
              <div className="flex gap-2 mt-3">
                <button className={primary} disabled={busy || pin.length !== 4 || pin2.length !== 4} onClick={savePin}>
                  {busy ? 'Saving…' : 'Save PIN'}
                </button>
                <button className={secondary} onClick={dismiss}>Not now</button>
              </div>
            </>
          )}
          {step === 'faceid' && (
            <>
              <div className="font-bold text-slate-100">PIN saved. Use {biometricLabel()} too?</div>
              <p className="text-sm text-slate-400 mt-1">Sign in with one tap on this device.</p>
              <div className="flex gap-2 mt-3">
                <button className={primary} disabled={busy} onClick={turnOnFaceId}>{busy ? 'One moment…' : `Turn on ${biometricLabel()}`}</button>
                <button className={secondary} onClick={dismiss}>Not now</button>
              </div>
            </>
          )}
        </div>
        {step === 'ask' && (
          <button aria-label="Close" onClick={dismiss} className="text-slate-500 p-1 -m-1"><X size={18} /></button>
        )}
      </div>
    </div>
  );
}
