import type { TabId } from '../types';

// The bottom bar shows six groups. Each group holds one or more of the
// app's screens; a group with several shows a segmented bar on top.
export type NavGroupId = 'home' | 'play' | 'wallet' | 'club' | 'history' | 'admin';

export interface NavGroup {
  id: NavGroupId;
  label: string;
  /** Shorter label for the phone bottom bar, where space is tight. */
  short?: string;
  tabs: TabId[];
}

// Screens switched off for the whole club. Their code stays, so bringing one
// back is a one-line change: remove it from this list.
export const RETIRED_TABS: TabId[] = ['exercises', 'match'];

export function isRetiredTab(tab: TabId): boolean {
  return RETIRED_TABS.includes(tab);
}

export const NAV_GROUPS: NavGroup[] = [
  { id: 'home',   label: 'Home',   tabs: ['sessions'] },
  { id: 'play',   label: 'Play',   tabs: ['tournament', 'match'] },
  { id: 'wallet', label: 'Wallet', tabs: ['fees'] },
  { id: 'club',    label: 'Players', tabs: ['players'] },
  { id: 'history', label: 'Session History', short: 'History', tabs: ['history'] },
  { id: 'admin',   label: 'Admin',   tabs: ['exercises', 'admin'] },
];

// Labels shown on the segmented bar inside a group.
export const SUB_TAB_LABELS: Record<TabId, string> = {
  sessions: 'Home',
  match: 'Matches',
  tournament: 'Cup',
  fees: 'Wallet',
  players: 'Players',
  history: 'Session History',
  exercises: 'Stretch',
  admin: 'Admin',
};

export function groupOfTab(tab: TabId): NavGroup {
  return NAV_GROUPS.find(g => g.tabs.includes(tab)) ?? NAV_GROUPS[0];
}

export function visibleTabsOf(group: NavGroup, hiddenTabs: TabId[]): TabId[] {
  return group.tabs.filter(t => !hiddenTabs.includes(t) && !isRetiredTab(t));
}

export function visibleGroups(hiddenTabs: TabId[]): NavGroup[] {
  return NAV_GROUPS.filter(g => visibleTabsOf(g, hiddenTabs).length > 0);
}

// Where tapping a group goes: the screen last open in that group if it is
// still visible, otherwise the group's first visible screen.
export function tabForGroup(group: NavGroup, hiddenTabs: TabId[], lastOpen?: TabId): TabId {
  const visible = visibleTabsOf(group, hiddenTabs);
  if (lastOpen && visible.includes(lastOpen)) return lastOpen;
  return visible[0] ?? group.tabs[0];
}
