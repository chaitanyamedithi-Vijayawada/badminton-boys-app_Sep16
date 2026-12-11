import { Eye } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { supabase } from '../../lib/supabase';

// Admin switch: let every member see everyone's wallet balance on the
// Players list (settings.show_balances = 'on'). Off by default, so new groups
// keep balances private; the server (member_balances) follows the same switch.
export default function BalanceVisibility() {
  const { settings, loadSettings, loadPlayers, showToast, verifyAdminPin } = useApp();
  const on = settings.show_balances === 'on';

  const toggle = async () => {
    if (!verifyAdminPin()) return;
    const next = on ? 'off' : 'on';
    const { error } = await supabase.from('settings').upsert({ key: 'show_balances', value: next }, { onConflict: 'key' });
    if (error) { showToast(`Could not save: ${error.message}`); return; }
    await loadSettings();
    await loadPlayers();
    showToast(next === 'on' ? 'Members can now see all balances' : 'Balances are private again');
  };

  return (
    <div className="bg-white/[0.05] border border-amber-400/15 rounded-xl p-3 mt-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Eye size={15} className="text-amber-300" aria-hidden="true" />
          <div className="text-sm font-medium text-slate-200">Show balances to everyone</div>
        </div>
        <button
          onClick={toggle}
          role="switch"
          aria-checked={on}
          className={`text-xs font-semibold rounded-full px-3 py-1 border transition-colors ${
            on ? 'bg-emerald-600/30 text-emerald-200 border-emerald-500/40' : 'bg-slate-800/60 text-slate-400 border-slate-700/40'
          }`}
        >
          {on ? 'On' : 'Off'}
        </button>
      </div>
      <div className="text-[11px] text-slate-500 mt-1">
        On: every member sees each player's balance on the Players list. Off: members see only their own.
      </div>
    </div>
  );
}
