import { describe, it, expect } from 'vitest';
import { nudgeFor, NUDGE_SNOOZE_MS } from '../pushNudge';

const base = { isIos: false, standalone: false, dismissedAt: null, now: 1_000_000_000_000 };

describe('nudgeFor', () => {
  it('asks to enable when push is off', () => {
    expect(nudgeFor({ ...base, status: 'off' })).toBe('enable');
  });
  it('says nothing when on, blocked or still loading', () => {
    expect(nudgeFor({ ...base, status: 'on' })).toBe(null);
    expect(nudgeFor({ ...base, status: 'blocked' })).toBe(null);
    expect(nudgeFor({ ...base, status: 'loading' })).toBe(null);
  });
  it('tells iPhone Safari users to add to Home Screen', () => {
    expect(nudgeFor({ ...base, status: 'unavailable', isIos: true })).toBe('install-ios');
    expect(nudgeFor({ ...base, status: 'unavailable', isIos: true, standalone: true })).toBe(null);
    expect(nudgeFor({ ...base, status: 'unavailable' })).toBe(null);
  });
  it('stays hidden for two weeks after "Not now"', () => {
    expect(nudgeFor({ ...base, status: 'off', dismissedAt: base.now - 1000 })).toBe(null);
    expect(nudgeFor({ ...base, status: 'off', dismissedAt: base.now - NUDGE_SNOOZE_MS - 1 })).toBe('enable');
  });
});
