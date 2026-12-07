import { useEffect, useState } from 'react';
import { Copy, Share2, RefreshCw, UserPlus } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { inviteLink, MIN_PLAYERS } from '../../lib/invite';
import { currentInviteCode, replaceInviteCode } from '../../lib/clubsApi';
import { DEMO_MODE } from '../../lib/supabase';

// The club's invite link. Any member can share it; an unlocked admin can
// replace a leaked code. Until the club has MIN_PLAYERS active players it
// also says how many more are needed before RSVPs open.
// On Home (`compact`) it is the one "get your group going" card: it hides
// once MIN_PLAYERS have joined, and `onAddPlayers` adds a button for admins to
// add players by hand.
export default function InviteCard({ compact = false, onAddPlayers }: { compact?: boolean; onAddPlayers?: () => void }) {
  const { players, settings, showToast, pinVerified } = useApp();
  const [code, setCode] = useState<string | null>(null);
  const active = players.filter(p => !p.archived).length;
  const needed = Math.max(0, MIN_PLAYERS - active);

  useEffect(() => { if (!DEMO_MODE) currentInviteCode().then(setCode); }, []);
  if (!code || (compact && needed === 0)) return null;

  const link = inviteLink(code);
  const clubName = settings.club_name || 'our group';
  const share = async () => {
    const text = `Join ${clubName} on CourtCrew: ${link}`;
    try {
      // Text only: passing url too makes WhatsApp and others paste the link twice.
      if (navigator.share) await navigator.share({ title: clubName, text });
      else { await navigator.clipboard.writeText(text); showToast('Invite link copied'); }
    } catch { /* closed the share sheet */ }
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(link); showToast('Invite link copied'); } catch { showToast(link); }
  };
  const renew = async () => {
    if (!window.confirm('Make a new invite link? The old link stops working.')) return;
    const next = await replaceInviteCode();
    if (next) { setCode(next); showToast('New invite link ready'); } else showToast('Could not make a new link');
  };

  return (
    <div className="neon-card card-amber mb-4">
      <div className="flex items-center gap-2 font-bold text-slate-100">
        <UserPlus size={18} /> {needed > 0 ? `Invite ${needed} more to start playing` : 'Invite players'}
      </div>
      {needed > 0 && (
        <p className="text-xs text-slate-400 mt-1">Sessions open once {MIN_PLAYERS} players have joined ({active} so far).</p>
      )}
      <div className="mt-3 flex items-center gap-2">
        <code className="flex-1 min-w-0 truncate rounded-lg bg-black/30 px-3 py-2 text-sm text-slate-200">{link}</code>
        <button onClick={copy} aria-label="Copy link" className="p-2 rounded-lg bg-white/10"><Copy size={16} /></button>
      </div>
      <div className="mt-3 flex gap-2">
        <button onClick={share} className="flex-1 flex items-center justify-center gap-2 rounded-xl bg-orange-500 text-white font-bold py-2.5">
          <Share2 size={16} /> Share invite
        </button>
        {onAddPlayers && (
          <button onClick={onAddPlayers} className="flex items-center gap-2 rounded-xl bg-white/10 px-3 text-sm font-semibold"><UserPlus size={14} /> Add manually</button>
        )}
        {pinVerified && !compact && (
          <button onClick={renew} className="flex items-center gap-2 rounded-xl bg-white/10 px-3 text-sm"><RefreshCw size={14} /> New link</button>
        )}
      </div>
      <p className="text-[11px] text-slate-500 mt-2">Code: {code}. New players can also paste it in the app after installing.</p>
    </div>
  );
}
