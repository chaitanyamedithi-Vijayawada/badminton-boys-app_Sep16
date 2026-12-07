import { useState } from 'react';
import { Mail, ArrowLeft } from 'lucide-react';
import { invokeFunction } from '../../lib/auth';
import { useApp } from '../../context/AppContext';
import { isDemoMode } from '../../lib/demo/mode';

type Res = { ok?: boolean; error?: string; to?: string; retryAfterSeconds?: number };

// "Forgot admin PIN?": emails a 6-digit code to the signed-in admin, then
// sets a new admin PIN for this group with it (pin-auth admin-reset-*).
export default function ForgotAdminPin({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { submitPin, showToast } = useApp();
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [newPin, setNewPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const send = async () => {
    if (isDemoMode()) { showToast('Admin tools are off in the demo.'); return; }
    setBusy(true); setMsg(null);
    const { data, error } = await invokeFunction<Res>('pin-auth', { action: 'admin-reset-request' });
    setBusy(false);
    if (data?.ok && data.to) { setSentTo(data.to); return; }
    if (data?.error === 'no_email') setMsg('Your account has no email yet. Add one in Profile, or ask another admin to set a new admin PIN.');
    else if (data?.error === 'too_many') setMsg(`Too many codes. Try again in ${Math.max(1, Math.ceil((data.retryAfterSeconds ?? 600) / 60))} min.`);
    else if (error) setMsg('Could not send the code. Check your connection.');
    else setMsg('Only group admins can do this.');
  };

  const confirm = async () => {
    if (!/^\d{6}$/.test(code)) { setMsg('Enter the 6-digit code from the email.'); return; }
    if (!/^\d{4,6}$/.test(newPin)) { setMsg('The new admin PIN needs 4 to 6 digits.'); return; }
    setBusy(true); setMsg(null);
    const { data } = await invokeFunction<Res>('pin-auth', { action: 'admin-reset-confirm', code, newPin });
    if (!data?.ok) {
      setBusy(false);
      setMsg(data?.error === 'bad_code' ? 'That code is wrong or expired.' : 'Could not save the new PIN. Please try again.');
      return;
    }
    await submitPin(newPin); // unlocks admin mode in this app session
    setBusy(false);
    showToast('New admin PIN saved');
    onDone();
  };

  const input = 'w-full rounded-xl bg-black/30 border border-white/10 px-3 py-2.5 text-center text-lg tracking-[0.3em] text-slate-100';

  return (
    <div className="w-full">
      <button onClick={onCancel} className="flex items-center gap-1 text-xs text-slate-400 mb-4"><ArrowLeft size={14} /> Back to PIN</button>
      {!sentTo ? (
        <>
          <p className="text-sm text-slate-300 mb-4 text-center">We'll email a 6-digit code to your sign-in email. Then you can choose a new admin PIN for this group.</p>
          <button
            onClick={send}
            disabled={busy}
            className="w-full flex items-center justify-center gap-2 font-semibold py-3 rounded-xl disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-text, #fff)' }}
          >
            <Mail size={16} /> {busy ? 'Sending…' : 'Email me a code'}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-300 mb-3 text-center">Code sent to <b>{sentTo}</b>. It works for 15 minutes.</p>
          <label className="text-[11px] text-slate-400">Code from the email</label>
          <input className={`${input} mb-3`} inputMode="numeric" autoComplete="one-time-code" maxLength={6}
            value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
          <label className="text-[11px] text-slate-400">New admin PIN (4 to 6 digits)</label>
          <input className={`${input} mb-4`} inputMode="numeric" type="password" maxLength={6}
            value={newPin} onChange={e => setNewPin(e.target.value.replace(/\D/g, ''))} />
          <button
            onClick={confirm}
            disabled={busy}
            className="w-full font-semibold py-3 rounded-xl disabled:opacity-50"
            style={{ background: 'var(--accent)', color: 'var(--accent-text, #fff)' }}
          >
            {busy ? 'Saving…' : 'Save new admin PIN'}
          </button>
          <button onClick={send} disabled={busy} className="w-full text-xs text-slate-400 mt-3">Send a new code</button>
        </>
      )}
      {msg && <p className="text-xs text-amber-300 mt-3 text-center">{msg}</p>}
    </div>
  );
}
