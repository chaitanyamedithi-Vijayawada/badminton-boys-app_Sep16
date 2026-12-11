import { describe, it, expect } from 'vitest';
import { courtsOpenFor, capacityFor, computeWaitlist } from '../waitlist';

describe('courts open', () => {
  it('court 1 is open from the start', () => {
    expect(courtsOpenFor(0)).toBe(1);
    expect(courtsOpenFor(3)).toBe(1);
    expect(capacityFor(courtsOpenFor(1))).toBe(5);
  });
  it('another court opens at every 4th voter after that, up to 4', () => {
    expect(courtsOpenFor(7)).toBe(1);
    expect(courtsOpenFor(8)).toBe(2);
    expect(courtsOpenFor(12)).toBe(3);
    expect(courtsOpenFor(40)).toBe(4);
  });
  it('first players are in, not waiting', () => {
    const a = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, isGuest: false, votedAt: `2026-12-0${i % 9 + 1}` }));
    expect(computeWaitlist(a(3)).waitlisted).toHaveLength(0);
    const six = computeWaitlist(a(6));
    expect(six.accepted).toHaveLength(5);
    expect(six.waitlisted).toHaveLength(1);
  });
});
