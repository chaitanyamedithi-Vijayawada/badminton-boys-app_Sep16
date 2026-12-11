import { useState, useEffect } from 'react';
import EmailSignIn from './clubs/EmailSignIn';
import ClubStart from './clubs/ClubStart';
import { Mail, ChevronRight, Check, ArrowLeft, Delete, ScanFace } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { makeInitials } from '../lib/constants';
import PlayerAvatar from './PlayerAvatar';
import { supabase } from '../lib/supabase';
import { enterDemo } from '../lib/demo/mode';
import { canUseBiometrics, biometricLabel, hasPasskeyOnDevice, enablePasskey, prepareEnablePasskey, prepareLoginPasskey, passkeyOfferDismissed, dismissPasskeyOffer, type PreparedPasskey } from '../lib/passkeys';

const PAD = ['1','2','3','4','5','6','7','8','9','','0','⌫'];

// 4 or 6 digits, chosen by the player when they set a PIN.
function PinLengthChoice({ value, onChange }: { value: 4 | 6; onChange: (n: 4 | 6) => void }) {
  return (
    <div role="radiogroup" aria-label="PIN length" style={{
      display: 'flex', gap: 4, padding: 4, borderRadius: 12,
      background: 'var(--card-bg)', border: '1px solid var(--card-border)',
    }}>
      {([4, 6] as const).map(n => (
        <button key={n} role="radio" aria-checked={value === n} onClick={() => onChange(n)} style={{
          padding: '6px 14px', borderRadius: 9, border: 'none', cursor: 'pointer',
          fontSize: 13, fontWeight: 600,
          background: value === n ? 'var(--accent)' : 'transparent',
          color: value === n ? '#fff' : '#94a3b8',
        }}>{n} digits</button>
      ))}
    </div>
  );
}

function PinPad({ pin, onChange, length = 4 }: { pin: string; onChange: (p: string) => void; length?: number }) {
  const handleDigit = (d: string) => {
    if (pin.length >= length) return;
    onChange(pin + d);
  };
  const handleDelete = () => onChange(pin.slice(0, -1));

  return (
    <div style={{ width: '100%', maxWidth: 260, margin: '0 auto' }}>
      {/* Dots */}
      <div style={{ display: 'flex', justifyContent: 'center', gap: length > 4 ? 12 : 16, marginBottom: 24 }}>
        {Array.from({ length }).map((_, i) => (
          <div key={i} style={{
            width: 14, height: 14, borderRadius: '50%',
            background: i < pin.length ? 'var(--accent)' : 'transparent',
            border: `2px solid ${i < pin.length ? 'var(--accent)' : 'var(--card-border)'}`,
            boxShadow: 'none',
            transition: 'all 0.15s',
          }} />
        ))}
      </div>
      {/* Keypad */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
        {PAD.map((key, i) => {
          if (key === '') return <div key={i} />;
          if (key === '⌫') return (
            <button key={i} onClick={handleDelete} style={{
              height: 52, borderRadius: 14,
              background: 'var(--card-bg)', border: '1px solid var(--card-border)',
              color: '#94a3b8', fontSize: 16, cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              transition: 'all 0.15s',
            }}>
              <Delete size={18} />
            </button>
          );
          return (
            <button key={i} onClick={() => handleDigit(key)} style={{
              height: 52, borderRadius: 14,
              background: 'var(--card-bg)', border: '1px solid var(--card-border)',
              color: '#f1f5f9', fontSize: 20, fontWeight: 600, cursor: 'pointer',
              transition: 'all 0.15s',
            }}>
              {key}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export default function NamePicker() {
  const { players, setMyName, setShowNamePicker, showNamePicker, myName, dataReady,
          loadPlayers, loginWithPin, loginWithFaceId, setupPin, isLoggedIn, memberships,
          requestPinReset, startPinSetup, confirmPinReset } = useApp();

  const [step, setStep] = useState<'pick' | 'account' | 'email' | 'pin-entry' | 'forgot' | 'code' | 'pin-setup' | 'pin-confirm' | 'faceid-offer'>('pick');
  // Emailed-code flow: 'reset' = forgot PIN, 'setup' = first PIN for a player
  // whose email the club has. The code is checked when the new PIN is saved.
  const [codeMode, setCodeMode] = useState<'reset' | 'setup' | null>(null);
  const [code, setCode] = useState('');
  const [codeNote, setCodeNote] = useState('');
  const [newPinLength, setNewPinLength] = useState<4 | 6>(4);
  const [bioAvailable, setBioAvailable] = useState(false);
  const [faceIdBusy, setFaceIdBusy] = useState(false);
  const bioName = biometricLabel();

  const [prepared, setPrepared] = useState<PreparedPasskey | null>(null);

  useEffect(() => { canUseBiometrics().then(setBioAvailable); }, []);
  const [selectedName, setSelectedName] = useState('');
  const [email, setEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState('');
  const selectedPinLength = players.find(p => p.name === selectedName)?.pinLength ?? 4;

  // Signed out: the welcome screen shows straight away (App mounts this for
  // guests), without waiting for club data to load.
  useEffect(() => {
    if (!myName) setShowNamePicker(true);
  }, [myName]);

  // If returning user is already logged in, close picker
  useEffect(() => {
    if (dataReady && myName && isLoggedIn && step !== 'faceid-offer') setShowNamePicker(false);
  }, [dataReady, myName, isLoggedIn, step]);

  // Fetch the Face ID challenge ahead of the tap (see lib/passkeys.ts).
  useEffect(() => {
    setPrepared(null);
    if (!bioAvailable || !selectedName) return;
    let live = true;
    if (step === 'pin-entry' && hasPasskeyOnDevice(selectedName)) {
      prepareLoginPasskey(selectedName).then(p => { if (live) setPrepared(p); });
    } else if (step === 'faceid-offer' && pin.length >= 4) {
      prepareEnablePasskey(selectedName, pin).then(p => {
        if (!live) return;
        setPrepared(p);
        if (!p) setPinError(`Couldn't set up ${bioName} right now. You can skip this.`);
      });
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, selectedName, bioAvailable]);

  // If returning user has name but not logged in, go to PIN entry
  useEffect(() => {
    if (dataReady && myName && !isLoggedIn && showNamePicker) {
      const player = players.find(p => p.name === myName);
      if (player?.pin) {
        setSelectedName(myName);
        setStep('pin-entry');
      }
    }
  }, [dataReady, myName, isLoggedIn, showNamePicker, players]);

  useEffect(() => {
    if (!showNamePicker) {
      setStep('pick');
      setSelectedName('');
      setEmail('');
      setPin('');
      setConfirmPin('');
      setPinError('');
      setCodeMode(null);
      setCode('');
      setCodeNote('');
    }
  }, [showNamePicker]);

  // Auto-submit once the PIN is complete (4 or 6 digits)
  useEffect(() => {
    if (step === 'pin-entry' && pin.length === selectedPinLength) {
      handlePinLogin();
    }
  }, [pin, step]);

  useEffect(() => {
    if (step === 'pin-confirm' && confirmPin.length === pin.length) {
      handlePinConfirm();
    }
  }, [confirmPin, step]);

  if (!showNamePicker && myName) return null;

  const handleSelect = async (name: string) => {
    const player = players.find(p => p.name === name);
    setSelectedName(name);
    setEmail(player?.email ?? '');
    setPin('');
    setPinError('');
    setCodeMode(null);
    setCode('');

    if (player?.pin) {
      // Has PIN → go to PIN entry
      setStep('pin-entry');
      return;
    }
    // No PIN yet. If the club has this player's email, they confirm it's
    // them with an emailed code; otherwise they add an email (optional).
    setSaving(true);
    const res = await startPinSetup(name);
    setSaving(false);
    if (res.codeRequired) {
      openCodeStep('setup', res);
    } else {
      setStep('email');
    }
  };

  const minutes = (secs?: number) => Math.max(1, Math.ceil((secs ?? 3600) / 60));

  const openCodeStep = (mode: 'reset' | 'setup', res: { ok: boolean; retryAfterSeconds?: number; error?: string }) => {
    setCodeMode(mode);
    setCode('');
    setPin(''); setConfirmPin('');
    setPinError(res.ok ? '' : res.error === 'too_many'
      ? `Too many codes asked for. Try again in ${minutes(res.retryAfterSeconds)} min, or use the last code you got.`
      : 'Could not send a code. Check your connection and try again.');
    setCodeNote(mode === 'setup'
      ? 'We emailed a 6-digit code to the address the group has for you. Enter it to set your PIN. Not there? Check your Spam folder.'
      : "If the group has an email for you, we've sent a 6-digit code to it. It can take a minute, so check spam too.");
    setStep('code');
  };

  const handleSendResetCode = async () => {
    setSaving(true);
    const res = await requestPinReset(selectedName);
    setSaving(false);
    openCodeStep('reset', res);
  };

  const handleResendCode = async () => {
    setSaving(true);
    const res = codeMode === 'setup' ? await startPinSetup(selectedName) : await requestPinReset(selectedName);
    setSaving(false);
    openCodeStep(codeMode ?? 'reset', res);
    if (res.ok) setCodeNote('We sent a new code. Use the newest one.');
  };

  const handleCodeContinue = () => {
    if (!/^\d{6}$/.test(code)) { setPinError('Enter the 6-digit code from the email.'); return; }
    setPinError('');
    setPin('');
    setStep('pin-setup');
  };

  const handleConfirmEmail = async () => {
    if (!selectedName) return;
    setSaving(true);
    // The email is saved right after the PIN is set (see handlePinConfirm):
    // only a logged-in player may change their own row.
    setSaving(false);
    // Go to PIN setup
    setPin('');
    setStep('pin-setup');
  };

  const handlePinLogin = async () => {
    const ok = await loginWithPin(selectedName, pin);
    if (ok) {
      setMyName(selectedName);
      if (shouldOfferFaceId(selectedName)) { setStep('faceid-offer'); return; }
      setShowNamePicker(false);
    } else {
      setPinError('Incorrect PIN. Please try again.');
      setPin('');
    }
  };

  const handlePinConfirm = async () => {
    if (confirmPin !== pin) {
      setPinError('PINs do not match. Please try again.');
      setConfirmPin('');
      return;
    }
    setSaving(true);
    if (codeMode) {
      const res = await confirmPinReset(selectedName, code, pin);
      setSaving(false);
      if (res !== 'ok') {
        setStep('code');
        setPin(''); setConfirmPin('');
        setPinError(res === 'bad_code'
          ? "That code isn't right, or it has expired. Check it, or send a new one."
          : 'Could not save your PIN. Check your connection and try again.');
        return;
      }
      setMyName(selectedName);
      setCodeMode(null); setCode('');
      if (shouldOfferFaceId(selectedName)) { setStep('faceid-offer'); return; }
      setShowNamePicker(false);
      return;
    }
    try {
      await setupPin(selectedName, pin);
      const trimmed = email.trim().toLowerCase();
      if (trimmed) {
        await supabase.from('players').update({ email: trimmed }).eq('name', selectedName);
        await loadPlayers();
      }
    } catch (e) {
      if ((e as Error).message === 'code_required') {
        // The server knows an email for this player: confirm with a code.
        setSaving(false);
        openCodeStep('setup', await startPinSetup(selectedName));
        return;
      }
      setPinError('Could not set PIN. Please try again.');
      setConfirmPin('');
      setSaving(false);
      return;
    }
    setMyName(selectedName);
    setSaving(false);
    if (shouldOfferFaceId(selectedName)) { setStep('faceid-offer'); return; }
    setShowNamePicker(false);
  };

  const shouldOfferFaceId = (name: string) =>
    bioAvailable && !hasPasskeyOnDevice(name) && !passkeyOfferDismissed(name);

  const handleFaceIdLogin = async () => {
    if (faceIdBusy || !prepared) return;
    setFaceIdBusy(true); setPinError('');
    const res = await loginWithFaceId(prepared);
    setFaceIdBusy(false);
    if (res === 'ok') { setMyName(selectedName); setShowNamePicker(false); return; }
    // A challenge is single-use; fetch a fresh one for the next try.
    prepareLoginPasskey(selectedName).then(setPrepared);
    if (res === 'none') setPinError(`${bioName} isn't set up for you anymore. Use your PIN.`);
    else if (res === 'failed') setPinError(`${bioName} didn't work. Use your PIN.`);
  };

  const handleEnableFaceId = async () => {
    if (faceIdBusy || !prepared) return;
    setFaceIdBusy(true); setPinError('');
    const res = await enablePasskey(prepared);
    setFaceIdBusy(false);
    if (res.ok || res.reason === 'cancelled') {
      if (!res.ok) dismissPasskeyOffer(selectedName);
      setShowNamePicker(false);
      return;
    }
    setPinError(`Couldn't turn on ${bioName}. You can try again later from your profile.`);
  };

  const skipFaceId = () => { dismissPasskeyOffer(selectedName); setShowNamePicker(false); };

  const selectedPlayer = players.find(p => p.name === selectedName);
  const emailValid = email.trim() === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  // Signed in by email but in no club yet: create one or join with an invite.
  if (isLoggedIn && memberships && memberships.length === 0) return <ClubStart />;

  return (
    <div style={{
      position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
      zIndex: 9999, background: 'var(--top-color)',
      display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'flex-start', overflowY: 'auto', padding: '0 0 40px 0',
    }}>
      {/* Header */}
      <div style={{
        width: '100%', padding: '60px 24px 24px', textAlign: 'center',
        background: 'linear-gradient(180deg, var(--top-color) 0%, transparent 100%)',
        position: 'sticky', top: 0, zIndex: 1,
      }}>
        <img src="/brand/mark.png" alt="" style={{ height: 44, width: 'auto', margin: '0 auto 12px', display: 'block' }} />

        {step === 'pick' && (
          <>
            <div style={{ fontSize: 24, fontWeight: 700, color: '#f0f0f5', marginBottom: 8 }}>Welcome to CourtCrew!</div>
            <div style={{ fontSize: 13, color: '#55556a', maxWidth: 300, margin: '0 auto' }}>
              {players.length
                ? 'Sign in, or tap your name below.'
                : 'Sign in with your email to start or join a group. Just looking? Try the demo.'}
            </div>
            {/* Two clear choices: sign in, or look around the demo. */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxWidth: 300, margin: '16px auto 0' }}>
              <button onClick={() => setStep('account')} style={{
                padding: '12px 16px', borderRadius: 12, cursor: 'pointer',
                background: 'var(--accent)', border: 'none', color: '#fff', fontSize: 15, fontWeight: 700,
              }}>
                Sign in
              </button>
              <button onClick={enterDemo} style={{
                padding: '12px 16px', borderRadius: 12, cursor: 'pointer',
                background: 'transparent', border: '1px solid var(--card-border)',
                color: '#cbd5e1', fontSize: 15, fontWeight: 600,
              }}>
                Try the demo
              </button>
            </div>
          </>
        )}
        {step === 'email' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>Hi, {selectedName}!</div>
            <div style={{ fontSize: 13, color: '#55556a', maxWidth: 280, margin: '0 auto' }}>
              Add your email to receive session stats and monthly summaries.
            </div>
          </>
        )}
        {step === 'pin-entry' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>
              Welcome back, {selectedName}!
            </div>
            <div style={{ fontSize: 13, color: '#55556a' }}>Enter your PIN to continue.</div>
          </>
        )}
        {step === 'forgot' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>Forgot your PIN?</div>
            <div style={{ fontSize: 13, color: '#55556a', maxWidth: 290, margin: '0 auto' }}>
              We'll email a 6-digit code to the address the club has for {selectedName}. Use it to set a new PIN.
            </div>
          </>
        )}
        {step === 'code' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>Check your email</div>
            <div style={{ fontSize: 13, color: '#55556a', maxWidth: 300, margin: '0 auto' }}>{codeNote}</div>
          </>
        )}
        {step === 'pin-setup' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>
              {codeMode === 'reset' ? 'Choose a new PIN' : 'Set your PIN'}
            </div>
            <div style={{ fontSize: 13, color: '#55556a' }}>Pick 4 or 6 digits. 6 is harder to guess.</div>
          </>
        )}
        {step === 'faceid-offer' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>Use {bioName} next time?</div>
            <div style={{ fontSize: 13, color: '#55556a', maxWidth: 290, margin: '0 auto' }}>
              Log in with a glance instead of typing your PIN. Your PIN still works as a backup.
            </div>
          </>
        )}
        {step === 'pin-confirm' && (
          <>
            <div style={{ fontSize: 22, fontWeight: 700, color: '#f0f0f5', marginBottom: 6 }}>Confirm your PIN</div>
            <div style={{ fontSize: 13, color: '#55556a' }}>Enter your PIN again to confirm.</div>
          </>
        )}
      </div>

      <div style={{ width: '100%', maxWidth: 430, padding: '8px 16px' }}>

        {step === 'account' && <EmailSignIn onBack={() => setStep('pick')} />}

        {/* STEP: Pick name */}
        {step === 'pick' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {players.map((p) => (
              <button key={p.name} onClick={() => handleSelect(p.name)} style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 14,
                padding: '14px 16px', background: 'var(--card-bg)', border: '1px solid var(--card-border)',
                borderRadius: 14, cursor: 'pointer', textAlign: 'left', transition: 'all 0.15s',
              }}
                onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.border = '1px solid var(--accent)'; }}
                onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.border = '1px solid var(--card-border)'; }}
              >
                <div style={{ flexShrink: 0 }} onClick={e => e.stopPropagation()}>
                  <PlayerAvatar player={p} size={44} enlargeable />
                </div>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#f0f0f5' }}>{p.name}</div>
                  <div style={{ fontSize: 11, color: '#55556a', marginTop: 2 }}>
                    {p.pin ? 'PIN set' : 'Tap to continue'}
                  </div>
                </div>
                <ChevronRight size={16} color="#33334a" />
              </button>
            ))}
          </div>
        )}

        {/* STEP: Email */}
        {step === 'email' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {selectedPlayer && (
              <div style={{
                display: 'flex', alignItems: 'center', gap: 14, padding: '14px 16px',
                background: 'var(--card-bg)', border: '1px solid var(--accent)', borderRadius: 14,
              }}>
                <div style={{
                  width: 44, height: 44, borderRadius: 12,
                  background: selectedPlayer.color.bg, color: selectedPlayer.color.fg,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 14, fontWeight: 700, flexShrink: 0,
                }}>{makeInitials(selectedPlayer.name)}</div>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 600, color: '#f0f0f5' }}>{selectedPlayer.name}</div>
                  <div style={{ fontSize: 11, color: '#3a7a3a' }}>Selected</div>
                </div>
              </div>
            )}
            <div>
              <label style={{ fontSize: 12, color: '#55556a', display: 'block', marginBottom: 8 }}>
                Email address (optional)
              </label>
              <div style={{ position: 'relative' }}>
                <Mail size={15} color="#55556a" style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)' }} />
                <input type="email" value={email} onChange={e => setEmail(e.target.value)}
                  placeholder="you@example.com" style={{
                    width: '100%', background: 'var(--card-bg)',
                    border: `1px solid ${!emailValid ? '#7f1d1d' : 'var(--card-border)'}`,
                    borderRadius: 12, padding: '12px 14px 12px 40px',
                    fontSize: 14, color: '#f0f0f5', outline: 'none', boxSizing: 'border-box',
                  }} />
              </div>
              {!emailValid && <div style={{ fontSize: 11, color: '#f87171', marginTop: 5 }}>Please enter a valid email.</div>}
            </div>
            <button onClick={handleConfirmEmail} disabled={saving || !emailValid} style={{
              width: '100%', padding: 14,
              background: saving || !emailValid ? 'var(--card-bg)' : 'var(--accent)',
              border: 'none', borderRadius: 14,
              color: saving || !emailValid ? '#55556a' : '#fff',
              fontSize: 15, fontWeight: 700, cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}>
              <Check size={16} />
              {saving ? 'Saving...' : 'Continue'}
            </button>
            <button onClick={() => setStep('pick')} style={{
              width: '100%', padding: 12, background: 'transparent',
              border: '1px solid #252538', borderRadius: 14, color: '#55556a',
              fontSize: 14, cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
            }}>
              <ArrowLeft size={14} /> Not me — go back
            </button>
          </div>
        )}

        {/* STEP: PIN Entry (returning user) */}
        {step === 'pin-entry' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center' }}>
            {pinError && (
              <div style={{
                width: '100%', padding: '10px 14px', background: '#1c0a0a',
                border: '1px solid #7f1d1d', borderRadius: 10,
                fontSize: 13, color: '#f87171', textAlign: 'center',
              }}>{pinError}</div>
            )}
            {bioAvailable && hasPasskeyOnDevice(selectedName) && (
              <>
                <button onClick={handleFaceIdLogin} disabled={faceIdBusy || !prepared} style={{
                  width: '100%', maxWidth: 260, padding: 14, background: 'var(--accent)',
                  border: 'none', borderRadius: 14, color: '#fff', fontSize: 15, fontWeight: 700,
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                  opacity: faceIdBusy || !prepared ? 0.6 : 1,
                }}>
                  <ScanFace size={18} /> {faceIdBusy ? 'Checking…' : `Log in with ${bioName}`}
                </button>
                <div style={{ fontSize: 11, color: '#55556a' }}>or enter your PIN</div>
              </>
            )}
            <PinPad pin={pin} onChange={p => { setPin(p); setPinError(''); }} length={selectedPinLength} />
            <button onClick={() => { setStep('pick'); setSelectedName(''); setPin(''); setPinError(''); }}
              style={{
                marginTop: 8, background: 'transparent', border: 'none',
                color: '#55556a', fontSize: 13, cursor: 'pointer',
              }}>
              Switch Player
            </button>
            <button onClick={() => { setPin(''); setPinError(''); setStep('forgot'); }}
              style={{
                background: 'transparent', border: 'none',
                color: 'var(--accent)', fontSize: 13, fontWeight: 600, cursor: 'pointer',
              }}>
              Forgot PIN?
            </button>
          </div>
        )}

        {/* STEP: Forgot PIN → send a code */}
        {step === 'forgot' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            <Mail size={44} color="#7c5cff" style={{ margin: '8px 0 4px' }} />
            <button onClick={handleSendResetCode} disabled={saving} style={{
              width: '100%', maxWidth: 260, padding: 14, background: 'var(--accent)',
              border: 'none', borderRadius: 14, color: '#fff', fontSize: 15, fontWeight: 700,
              cursor: 'pointer', opacity: saving ? 0.6 : 1,
            }}>
              {saving ? 'Sending…' : 'Email me a code'}
            </button>
            <button onClick={() => { setStep('pin-entry'); setPinError(''); }} style={{
              background: 'transparent', border: 'none', color: '#55556a', fontSize: 13, cursor: 'pointer',
            }}>
              ← Back
            </button>
            <div style={{ fontSize: 12, color: '#55556a', textAlign: 'center', maxWidth: 280 }}>
              No email saved, or no longer have access to it? Ask an admin to reset your PIN.
            </div>
          </div>
        )}

        {/* STEP: Enter the emailed code */}
        {step === 'code' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            {pinError && (
              <div style={{
                width: '100%', padding: '10px 14px', background: '#1c0a0a',
                border: '1px solid #7f1d1d', borderRadius: 10,
                fontSize: 13, color: '#f87171', textAlign: 'center',
              }}>{pinError}</div>
            )}
            <input
              value={code}
              onChange={e => { setCode(e.target.value.replace(/\D/g, '').slice(0, 6)); setPinError(''); }}
              onKeyDown={e => { if (e.key === 'Enter') handleCodeContinue(); }}
              inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" aria-label="6-digit code"
              autoFocus
              style={{
                width: '100%', maxWidth: 260, textAlign: 'center', letterSpacing: 10,
                fontSize: 26, fontWeight: 700, padding: '12px 14px', borderRadius: 14,
                background: 'var(--card-bg)', border: '1px solid var(--card-border)',
                color: '#f0f0f5', outline: 'none', boxSizing: 'border-box',
              }} />
            <button onClick={handleCodeContinue} disabled={code.length !== 6} style={{
              width: '100%', maxWidth: 260, padding: 14,
              background: code.length !== 6 ? 'var(--card-bg)' : 'var(--accent)',
              border: 'none', borderRadius: 14,
              color: code.length !== 6 ? '#55556a' : '#fff',
              fontSize: 15, fontWeight: 700, cursor: code.length !== 6 ? 'not-allowed' : 'pointer',
            }}>
              Continue
            </button>
            <button onClick={handleResendCode} disabled={saving} style={{
              background: 'transparent', border: 'none', color: 'var(--accent)',
              fontSize: 13, fontWeight: 600, cursor: 'pointer', opacity: saving ? 0.6 : 1,
            }}>
              {saving ? 'Sending…' : 'Send a new code'}
            </button>
            <button onClick={() => {
              setPinError(''); setCode('');
              if (codeMode === 'setup') { setCodeMode(null); setStep('pick'); setSelectedName(''); }
              else { setCodeMode(null); setStep('pin-entry'); }
            }} style={{
              background: 'transparent', border: 'none', color: '#55556a', fontSize: 13, cursor: 'pointer',
            }}>
              ← Back
            </button>
          </div>
        )}

        {/* STEP: PIN Setup */}
        {step === 'pin-setup' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center' }}>
            <PinLengthChoice value={newPinLength} onChange={n => { setNewPinLength(n); setPin(''); }} />
            <PinPad pin={pin} onChange={setPin} length={newPinLength} />
            <button
              onClick={() => { if (pin.length === newPinLength) { setPinError(''); setConfirmPin(''); setStep('pin-confirm'); } }}
              disabled={pin.length < newPinLength}
              style={{
                width: '100%', maxWidth: 260, padding: 14,
                background: pin.length < newPinLength ? 'var(--card-bg)' : 'var(--accent)',
                border: 'none', borderRadius: 14,
                color: pin.length < newPinLength ? '#55556a' : '#fff',
                fontSize: 15, fontWeight: 700, cursor: pin.length < newPinLength ? 'not-allowed' : 'pointer',
              }}>
              Continue
            </button>
          </div>
        )}

        {/* STEP: PIN Confirm */}
        {step === 'pin-confirm' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, alignItems: 'center' }}>
            {pinError && (
              <div style={{
                width: '100%', padding: '10px 14px', background: '#1c0a0a',
                border: '1px solid #7f1d1d', borderRadius: 10,
                fontSize: 13, color: '#f87171', textAlign: 'center',
              }}>{pinError}</div>
            )}
            <PinPad pin={confirmPin} onChange={p => { setConfirmPin(p); setPinError(''); }} length={pin.length} />
            <button onClick={() => { setStep('pin-setup'); setPin(''); setConfirmPin(''); setPinError(''); }}
              style={{
                background: 'transparent', border: 'none',
                color: '#55556a', fontSize: 13, cursor: 'pointer',
              }}>
              ← Change PIN
            </button>
          </div>
        )}

        {/* STEP: Offer Face ID after a PIN login */}
        {step === 'faceid-offer' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
            <ScanFace size={56} color="#7c5cff" style={{ margin: '8px 0 4px' }} />
            {pinError && (
              <div style={{
                width: '100%', padding: '10px 14px', background: '#1c0a0a',
                border: '1px solid #7f1d1d', borderRadius: 10,
                fontSize: 13, color: '#f87171', textAlign: 'center',
              }}>{pinError}</div>
            )}
            <button onClick={handleEnableFaceId} disabled={faceIdBusy || !prepared} style={{
              width: '100%', maxWidth: 260, padding: 14, background: 'var(--accent)',
              border: 'none', borderRadius: 14, color: '#fff', fontSize: 15, fontWeight: 700,
              cursor: 'pointer', opacity: faceIdBusy || !prepared ? 0.6 : 1,
            }}>
              {faceIdBusy ? 'Setting up…' : `Turn on ${bioName}`}
            </button>
            <button onClick={skipFaceId} style={{
              background: 'transparent', border: 'none', color: '#55556a', fontSize: 13, cursor: 'pointer',
            }}>
              Not now
            </button>
          </div>
        )}

        {/* Theme picker moved to Profile (Header → 🔥 Profile). */}
      </div>
    </div>
  );
}