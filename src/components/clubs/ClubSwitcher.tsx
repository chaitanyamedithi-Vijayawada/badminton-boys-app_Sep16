import { useEffect, useState } from 'react';
import { Check, PlusCircle } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getClubId } from '../../lib/clubScope';
import { myClubNames, switchClub } from '../../lib/clubsApi';
import ClubStart from './ClubStart';

// Profile → Clubs: the clubs this account is in, tap one to switch, or start
// or join another. Hidden until the database has clubs.
export default function ClubSwitcher() {
  const { memberships } = useApp();
  const [names, setNames] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const ids = (memberships ?? []).map(m => m.club_id).join(',');

  useEffect(() => { if (ids) myClubNames(ids.split(',')).then(setNames); }, [ids]);
  if (!memberships) return null;
  const current = getClubId();

  return (
    <div className="mt-3">
      <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-1.5">Your groups</div>
      {memberships.map(m => (
        <button key={m.club_id} onClick={() => switchClub(m.club_id)}
          className="w-full flex items-center justify-between rounded-xl px-3 py-2.5 mb-1.5 bg-white/5 border border-white/10 text-left">
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-slate-100 truncate">{names[m.club_id] ?? 'Group'}</span>
            <span className="block text-[11px] text-slate-500 truncate">as {m.player_name}</span>
          </span>
          {m.club_id === current && <Check size={16} className="text-emerald-400 flex-shrink-0" />}
        </button>
      ))}
      <button onClick={() => setAdding(true)}
        className="w-full flex items-center gap-2 rounded-xl px-3 py-2.5 bg-white/5 border border-dashed border-white/15 text-sm text-slate-300">
        <PlusCircle size={16} /> Create or join another group
      </button>
      {adding && <ClubStart onClose={() => setAdding(false)} />}
    </div>
  );
}
