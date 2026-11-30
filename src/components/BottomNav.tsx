import { useRef } from 'react';
import { Home, Swords, Wallet, Users, History, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { TabId } from '../types';
import { groupOfTab, tabForGroup, visibleGroups, type NavGroupId } from '../lib/navGroups';

const ICONS: Record<NavGroupId, LucideIcon> = {
  home: Home,
  play: Swords,
  wallet: Wallet,
  club: Users,
  history: History,
  admin: ShieldCheck,
};

export default function BottomNav() {
  const { activeTab, setActiveTab, hiddenTabs } = useApp();
  // Remember the last screen opened in each group so tapping the group
  // again returns there (e.g. Play → Cup stays on Cup).
  const lastOpen = useRef<Partial<Record<NavGroupId, TabId>>>({});
  const activeGroup = groupOfTab(activeTab);
  lastOpen.current[activeGroup.id] = activeTab;

  const groups = visibleGroups(hiddenTabs);

  return (
    <nav
      className="bottom-nav"
      aria-label="Main"
      style={{
        background: 'var(--nav-bg)',
        backdropFilter: 'blur(16px)',
        borderTop: '1px solid var(--nav-border)',
      }}
    >
      <div className="flex">
        {groups.map(group => {
          const isActive = activeGroup.id === group.id;
          const Icon = ICONS[group.id];
          return (
            <button
              key={group.id}
              onClick={() => {
                if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
                  try { navigator.vibrate(8); } catch { /* not supported */ }
                }
                setActiveTab(tabForGroup(group, hiddenTabs, lastOpen.current[group.id]));
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`flex-1 flex flex-col items-center gap-1 pt-2.5 pb-3 px-0.5 border-none bg-transparent cursor-pointer transition-colors duration-200 ${
                isActive ? '' : 'text-slate-500 hover:text-slate-300'
              }`}
              style={isActive ? { color: 'var(--accent)' } : undefined}
            >
              <Icon size={23} strokeWidth={isActive ? 2.2 : 1.8} />
              <span className="text-[11px] font-semibold leading-tight">{group.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

