import { useEffect, useState } from 'react';
import { Users, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { pendingInvite, savePendingInvite } from '../../lib/invite';
import { joinClub, previewInvite, switchClub, type InvitePreview } from '../../lib/clubsApi';
import { getClubId } from '../../lib/clubScope';
import { DEMO_MODE } from '../../lib/supabase';

// Shown when this device holds an invite code (from a /join/<code> link or a
// pasted code). Signed in: pick your name in that club and join. Signed out:
// a reminder to sign in first; the code waits on the device.
export default function ClubJoinSheet() {
  const { isLoggedIn, myName, dataReady, memberships } = useApp();
  const [code, setCode] = useState<string | null>(() => pendingInvite());
  const [club, setClub] = useState<InvitePreview | null | undefined>(undefined);
  const [name, setName] = useState(myName || '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (myName && !name) setName(myName); }, [myName, name]);
  useEffect(() => {
    if (!code || DEMO_MODE) return;
    let live = true;
    previewInvite(code).then(c => { if (live) setClub(c); });
    return () => { live = false; };
  }, [code]);

  if (!code || DEMO_MODE || !dataReady || club === undefined) return null;

  const dismiss = () => { savePendingInvite(null); setCode(null); };
  // Someone opening an invite to a group they're already in (often their own
  // link): say so, and offer to open that group instead of a Join button.
  const alreadyIn = isLoggedIn && !!club && !!memberships?.some(m => m.club_id === club.club_id);
  const openGroup = () => { if (!club) return; const id = club.club_id; dismiss(); switchClub(id); };
  const join = async () => {
    setBusy(true); setError('');
    const err = await joinClub(code, name);
    setBusy(false);
    if (err) setError(err);
  };

  return (
    <div className="fixed inset-0 z-[997] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-[420px] rounded-3xl bg-slate-900 border border-white/10 p-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-full bg-orange-500/20 text-orange-300 flex items-center justify-center"><Users size={20} /></span>
            <div>
              <div className="text-xs text-slate-400">{alreadyIn ? "You're already in" : "You're invited to"}</div>
              <div className="text-lg font-bold text-slate-100">{club ? club.name : 'a group'}</div>
            </div>
          </div>
          <button onClick={dismiss} aria-label="Not now" className="p-2 text-slate-400"><X size={18} /></button>
        </div>

        {alreadyIn && club ? (
          <>
            <p className="mt-4 text-sm text-slate-300">
              {club.club_id === getClubId() ? 'This is the group you have open now.' : 'You are already a member of this group.'} Share the link with friends you want to invite.
            </p>
            <button
              onClick={club.club_id === getClubId() ? dismiss : openGroup}
              className="mt-4 w-full rounded-xl bg-orange-500 text-white font-bold py-3"
            >{club.club_id === getClubId() ? 'Got it' : `Open ${club.name}`}</button>
          </>
        ) : !club ? (
          <p className="mt-4 text-sm text-slate-300">That invite code ({code}) didn't work. Ask whoever sent it for a new link.</p>
        ) : club.is_full ? (
          <p className="mt-4 text-sm text-slate-300">This group is full on the free plan. Ask an admin to make room, then open the link again.</p>
        ) : !isLoggedIn ? (
          <p className="mt-4 text-sm text-slate-300">Sign in first, then come back here to join. We'll keep your invite on this device.</p>
        ) : (
          <>
            <p className="mt-4 text-sm text-slate-300">{club.players} {club.players === 1 ? 'player has' : 'players have'} joined. Your name in this group:</p>
            <input
              value={name}
              onChange={e => setName(e.target.value)}
              maxLength={40}
              className="mt-2 w-full rounded-xl bg-slate-800 border border-white/10 px-3 py-2.5 text-slate-100"
              placeholder="Your name"
              autoComplete="name"
            />
            {error && <p className="mt-2 text-sm text-rose-300">{error}</p>}
            <button
              onClick={join}
              disabled={busy || !name.trim()}
              className="mt-4 w-full rounded-xl bg-orange-500 text-white font-bold py-3 disabled:opacity-50"
            >{busy ? 'Joining…' : `Join ${club.name}`}</button>
          </>
        )}
      </div>
    </div>
  );
}
