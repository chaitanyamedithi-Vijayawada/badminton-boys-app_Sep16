import { Ticket } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';
import { readPaymentConfig } from '../../lib/payments';

// Admin: mark players as drop-ins. A drop-in pays on their own (for example
// at the venue), so the app never charges them, never asks them to top up or
// pay, and never blocks their RSVP over money. Their share still counts in the
// court split, so regulars pay the same as when drop-ins pay in the app.
// Saved as settings.dropin_players (a JSON list of player ids, per group).
export default function DropInPlayers() {
  const { players, settings, loadSettings, showToast, verifyAdminPin } = useApp();
  const payCfg = readPaymentConfig(settings);
  if (payCfg.mode === 'off') return null; // nobody is charged anyway

  const ids = payCfg.dropInIds;
  const active = players.filter(p => !p.archived && p.id).sort((a, b) => a.name.localeCompare(b.name));
  const count = active.filter(p => ids.includes(String(p.id))).length;

  const toggle = async (id: string, name: string) => {
    if (!verifyAdminPin()) return;
    const on = ids.includes(id);
    // Keep only ids of players that still exist, so the list never grows stale.
    const known = new Set(players.map(p => String(p.id)));
    const next = on ? ids.filter(x => x !== id) : [...ids, id];
    const value = JSON.stringify(next.filter(x => known.has(x)));
    const { error } = await supabase.from('settings').upsert({ key: 'dropin_players', value }, { onConflict: 'key' });
    if (error) { showToast(`Could not save: ${error.message}`); return; }
    await loadSettings();
    showToast(on ? `${name} is a regular again` : `${name} is now a drop-in`);
  };

  return (
    <div className="neon-card card-cyan mb-4">
      <div className="flex items-center gap-2 mb-1">
        <Ticket size={16} className="text-cyan-300" aria-hidden="true" />
        <span className="text-sm font-semibold text-slate-200">Drop-in players</span>
        {count > 0 && <span className="text-[11px] text-slate-500">({count})</span>}
      </div>
      <p className="text-[11px] text-slate-500 mb-3">
        Drop-ins pay on their own, for example at the venue. They RSVP and play as usual, but the app never charges them or asks them to pay. Tap a name to switch.
      </p>
      <div className="flex flex-wrap gap-1.5">
        {active.map(p => {
          const on = ids.includes(String(p.id));
          return (
            <button
              key={p.id}
              onClick={() => toggle(String(p.id), p.name)}
              role="switch"
              aria-checked={on}
              className={`text-xs font-medium rounded-full px-3 py-1 border transition-colors ${
                on ? 'bg-cyan-600/30 text-cyan-100 border-cyan-500/50' : 'bg-slate-800/60 text-slate-400 border-slate-700/40'
              }`}
            >
              {p.name}{on ? ' · Drop-in' : ''}
            </button>
          );
        })}
      </div>
    </div>
  );
}
