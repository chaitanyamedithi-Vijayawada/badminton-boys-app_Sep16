import { useRef } from 'react';
import { Home, Swords, Wallet, Users, History, ShieldCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { TabId } from '../types';
import { tapFeedback, scrollAppToTop } from '../lib/native';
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
  const { activeTab, setActiveTab, hiddenTabs: clubHidden, currentUser } = useApp();
  // The Admin tab is only for admins; players never see it.
  const hiddenTabs: TabId[] = currentUser?.role === 'admin' ? clubHidden : [...clubHidden, 'admin'];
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
      }}
    >
      <div className="flex lg:flex-col lg:gap-1 lg:p-3">
        {groups.map(group => {
          const isActive = activeGroup.id === group.id;
          const Icon = ICONS[group.id];
          return (
            <button
              key={group.id}
              onClick={() => {
                tapFeedback();
                // Tapping the tab you're already on scrolls it back to the top.
                if (isActive) { scrollAppToTop(); return; }
                setActiveTab(tabForGroup(group, hiddenTabs, lastOpen.current[group.id]));
              }}
              aria-current={isActive ? 'page' : undefined}
              aria-label={group.label}
              className={`flex-1 lg:flex-none flex flex-col lg:flex-row items-center gap-1 lg:gap-3 pt-2.5 pb-3 px-0.5 lg:px-3 lg:py-2.5 lg:rounded-xl border-none bg-transparent cursor-pointer transition-colors duration-200 ${
                isActive ? 'lg:!bg-white/[0.06]' : 'text-slate-500 hover:text-slate-300 lg:hover:bg-white/[0.03]'
              }`}
              style={isActive ? { color: 'var(--accent)' } : undefined}
            >
              <Icon size={23} strokeWidth={isActive ? 2.2 : 1.8} />
              <span className="text-[11px] lg:text-sm font-semibold leading-tight">
                <span className="lg:hidden">{group.short ?? group.label}</span>
                <span className="hidden lg:inline">{group.label}</span>
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}

