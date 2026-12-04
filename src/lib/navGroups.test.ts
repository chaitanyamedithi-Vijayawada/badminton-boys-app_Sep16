import { describe, it, expect } from 'vitest';
import { NAV_GROUPS, groupOfTab, visibleGroups, tabForGroup, visibleTabsOf } from './navGroups';
import type { TabId } from '../types';

describe('navGroups', () => {
  it('puts every screen in exactly one group', () => {
    const all: TabId[] = ['sessions', 'players', 'fees', 'admin', 'history', 'match', 'tournament', 'exercises'];
    for (const t of all) {
      expect(NAV_GROUPS.filter(g => g.tabs.includes(t))).toHaveLength(1);
    }
  });

  it('finds the group of a screen', () => {
    expect(groupOfTab('tournament').id).toBe('play');
    expect(groupOfTab('history').id).toBe('history');
    expect(groupOfTab('players').id).toBe('club');
  });

  it('hides a group only when all its screens are hidden', () => {
    expect(visibleGroups(['match']).map(g => g.id)).toContain('play');
    expect(visibleGroups(['match', 'tournament']).map(g => g.id)).not.toContain('play');
  });

  it('reopens the last screen in a group, skipping hidden ones', () => {
    const play = groupOfTab('match');
    expect(tabForGroup(play, [], 'tournament')).toBe('tournament');
    expect(tabForGroup(play, ['match'])).toBe('tournament');
    // Matches is retired, so Play always lands on the Cup.
    expect(tabForGroup(play, [], 'match')).toBe('tournament');
  });
});

describe('retired tabs', () => {
  it('keeps Stretch out of the Admin group', () => {
    const more = groupOfTab('admin');
    expect(visibleTabsOf(more, [])).toEqual(['admin']);
    expect(tabForGroup(more, [], 'exercises')).toBe('admin');
  });
  it('keeps Matches out of the Play group', () => {
    expect(visibleTabsOf(groupOfTab('tournament'), [])).toEqual(['tournament']);
  });
});
