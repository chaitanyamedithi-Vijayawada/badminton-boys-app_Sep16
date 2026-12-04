import { useState } from 'react';
import { PlusCircle, Ticket } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { createClub, joinClub } from '../../lib/clubsApi';
import { normalizeInvite, pendingInvite } from '../../lib/invite';

// First run for a signed-in account with no club yet (and "add a club" from
// the club switcher): start a new club, or join one with an invite code.
// Either way it takes about a minute; the new club is ready to invite
// players straight away.
export default function ClubStart({ onClose }: { onClose?: () => void }) {
  const { logout } = useApp();
  const [mode, setMode] = useState<'pick' | 'create' | 'join'>(() => pendingInvite() ? 'join' : 'pick');
  const [clubName, setClubName] = useState('');
  const [yourName, setYourName] = useState('');
  const [code, setCode] = useState(() => pendingInvite() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const run = async (fn: () => Promise<string | null>) => {
    setBusy(true); setError('');
    const err = await fn();
    setBusy(false);
    if (err) setError(err);
  };
  const input = 'w-full rounded-xl bg-slate-800 border border-white/10 px-3 py-3 text-slate-100 text-base mt-2';
  const invite = normalizeInvite(code);

  return (
    <div className="fixed inset-0 z-[9999] overflow-y-auto" style={{ background: 'var(--top-color)' }}>
      <div className="w-full max-w-[420px] mx-auto px-6 pt-16 pb-10 text-slate-100">
        <img src="/brand/mark.png" alt="" className="h-11 w-auto mx-auto mb-3" />
        {mode === 'pick' && (
          <>
            <h1 className="text-2xl font-bold text-center">You're signed in</h1>
            <p className="text-sm text-slate-400 text-center mt-2">Start a club for your group, or join one with an invite.</p>
            <button onClick={() => setMode('create')} className="mt-6 w-full flex items-center gap-3 rounded-2xl bg-orange-500 px-4 py-4 font-bold">
              <PlusCircle size={22} /> Create a club
            </button>
            <button onClick={() => setMode('join')} className="mt-3 w-full flex items-center gap-3 rounded-2xl bg-white/10 px-4 py-4 font-bold">
              <Ticket size={22} /> I have an invite
            </button>
          </>
        )}
        {mode === 'create' && (
          <>
            <h1 className="text-xl font-bold">Create a club</h1>
            <label className="block mt-4 text-sm text-slate-400">Club name
              <input className={input} value={clubName} maxLength={60} placeholder="Sunday Smashers" onChange={e => setClubName(e.target.value)} />
            </label>
            <label className="block mt-4 text-sm text-slate-400">Your name in the club
              <input className={input} value={yourName} maxLength={40} autoComplete="name" onChange={e => setYourName(e.target.value)} />
            </label>
            <p className="text-xs text-slate-500 mt-3">You'll be the club's admin. Sessions open once 4 players have joined. The free plan has room for 8.</p>
            <button disabled={busy || clubName.trim().length < 2 || !yourName.trim()}
              onClick={() => run(() => createClub(clubName, yourName))}
              className="mt-5 w-full rounded-xl bg-orange-500 font-bold py-3 disabled:opacity-50">{busy ? 'Creating…' : 'Create club'}</button>
          </>
        )}
        {mode === 'join' && (
          <>
            <h1 className="text-xl font-bold">Join with an invite</h1>
            <label className="block mt-4 text-sm text-slate-400">Invite link or code
              <input className={input} value={code} placeholder="AB3DE7GH" autoCapitalize="characters" onChange={e => setCode(e.target.value)} />
            </label>
            <label className="block mt-4 text-sm text-slate-400">Your name in the club
              <input className={input} value={yourName} maxLength={40} autoComplete="name" onChange={e => setYourName(e.target.value)} />
            </label>
            <button disabled={busy || !invite || !yourName.trim()}
              onClick={() => run(() => joinClub(invite!, yourName))}
              className="mt-5 w-full rounded-xl bg-orange-500 font-bold py-3 disabled:opacity-50">{busy ? 'Joining…' : 'Join club'}</button>
          </>
        )}
        {error && <p className="mt-3 text-sm text-rose-300">{error}</p>}
        {mode !== 'pick' && <button onClick={() => { setMode('pick'); setError(''); }} className="mt-3 w-full text-sm text-slate-400 py-2">Back</button>}
        {onClose
          ? <button onClick={onClose} className="mt-4 w-full text-sm text-slate-500 py-2">Cancel</button>
          : <button onClick={logout} className="mt-6 w-full text-sm text-slate-500 py-2">Sign out</button>}
      </div>
    </div>
  );
}
