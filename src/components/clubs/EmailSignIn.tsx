import { useState } from 'react';
import { Mail } from 'lucide-react';
import { confirmEmailSignIn, startEmailSignIn } from '../../lib/auth';

// Sign in with a 6-digit code sent to your email. One account covers every
// club you're in; existing members are matched by the email on their player
// row, so they keep their history. After this, PIN or Face ID on the device.
export default function EmailSignIn({ onBack }: { onBack: () => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const send = async () => {
    setBusy(true); setError('');
    const res = await startEmailSignIn(email.trim());
    setBusy(false);
    if (res.ok) { setSent(true); return; }
    setError(res.retryAfterSeconds
      ? `Too many codes. Try again in ${Math.max(1, Math.ceil(res.retryAfterSeconds / 60))} min.`
      : 'Could not send a code. Check the address and try again.');
  };
  const confirm = async () => {
    setBusy(true); setError('');
    const res = await confirmEmailSignIn(email.trim(), code.trim());
    setBusy(false);
    if (res === 'bad_code') setError('That code didn\'t work. Check it, or send a new one.');
    else if (res === 'error') setError('Something went wrong. Please try again.');
  };

  const input = 'w-full rounded-xl bg-slate-800 border border-white/10 px-3 py-3 text-slate-100 text-base';
  return (
    <div className="w-full max-w-[420px] mx-auto px-6 text-left">
      <div className="flex items-center gap-2 text-slate-100 font-bold text-lg"><Mail size={20} /> Sign in with email</div>
      {!sent ? (
        <>
          <p className="text-sm text-slate-400 mt-2">We'll email you a 6-digit code. New here? This also makes your account.</p>
          <input className={`${input} mt-4`} type="email" inputMode="email" autoComplete="email" placeholder="you@example.com"
            value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && valid) void send(); }} />
          <button onClick={send} disabled={!valid || busy}
            className="mt-4 w-full rounded-xl bg-orange-500 text-white font-bold py-3 disabled:opacity-50">
            {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-400 mt-2">Enter the code we sent to <span className="text-slate-200">{email.trim()}</span>.</p>
          <p className="text-xs text-amber-300/90 mt-1">Not there after a minute? Check your Spam or Junk folder.</p>
          <input className={`${input} mt-4 tracking-[0.5em] text-center text-2xl`} inputMode="numeric" autoComplete="one-time-code"
            maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
          <button onClick={confirm} disabled={code.length !== 6 || busy}
            className="mt-4 w-full rounded-xl bg-orange-500 text-white font-bold py-3 disabled:opacity-50">
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <button onClick={() => { setSent(false); setCode(''); setError(''); }} className="mt-3 w-full text-sm text-slate-400 py-2">
            Use a different email or send again
          </button>
        </>
      )}
      {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
      <button onClick={onBack} className="mt-2 w-full text-sm text-slate-500 py-2">Back</button>
    </div>
  );
}
