import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { courtsOpenFor, capacityFor, computeWaitlist, courtCapFor, courtsConfirmedKey, newlyPromoted, computeWaitlistFrom, guestsOfRow, friendsJson } from '../waitlist';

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

describe('booked courts cap', () => {
  const people = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `p${i}`, isGuest: false, votedAt: `2026-12-01T00:${String(i).padStart(2, '0')}` }));
  const [week, day] = ['2026-12-26', 'wednesday'];
  const booked = { courts_booked: '2' };
  const confirmed = { ...booked, [courtsConfirmedKey(week, day)]: '3' };

  it('no number saved: courts open by themselves as before', () => {
    expect(courtCapFor({}, week, day)).toBeUndefined();
    expect(courtCapFor({ courts_booked: '0' }, week, day)).toBeUndefined();
    expect(computeWaitlist(people(12), courtCapFor({}, week, day)).courtsOpen).toBe(3);
  });
  it('stops at the booked courts, and still starts with one', () => {
    const cap = courtCapFor(booked, week, day);
    expect(courtsOpenFor(3, cap)).toBe(1);
    const w = computeWaitlist(people(12), cap);
    expect(w.courtsOpen).toBe(2);
    expect(w.waitlisted.map(a => a.name)).toEqual(['p10', 'p11']);
  });
  it('confirming the court moves the waitlist up, for that session only', () => {
    const before = computeWaitlist(people(12), courtCapFor(booked, week, day));
    const after = computeWaitlist(people(12), courtCapFor(confirmed, week, day));
    expect(after.courtsOpen).toBe(3);
    expect(newlyPromoted(before, after)).toEqual(['p10', 'p11']);
    expect(courtCapFor(confirmed, '2027-01-02', day)?.max).toBe(2);
    expect(courtCapFor(confirmed, week, 'saturday')?.max).toBe(2);
  });
  it('a confirmed court stays open when someone drops out', () => {
    expect(computeWaitlist(people(11), courtCapFor(confirmed, week, day)).waitlisted).toHaveLength(0);
  });
  it('booking more later wins over an old confirmation; never above the maximum', () => {
    expect(courtCapFor({ ...confirmed, courts_booked: '3' }, week, day)).toEqual({ max: 3, min: 1 });
    expect(courtCapFor({ courts_booked: '9' }, week, day)?.max).toBe(4);
  });
  it('a play day can have its own number; blank falls back to the usual one', () => {
    const s = { courts_booked: '2', courts_booked_wednesday: '3', courts_booked_saturday: '' };
    expect(courtCapFor(s, week, 'wednesday')?.max).toBe(3);
    expect(courtCapFor(s, week, 'saturday')?.max).toBe(2);
    expect(courtCapFor({ ...s, courts_booked_saturday: '0' }, week, 'saturday')).toBeUndefined();
    expect(courtCapFor({ courts_booked_wednesday: '1' }, week, 'saturday')).toBeUndefined();
    expect(courtCapFor({ courts_booked_wednesday: '1' }, week, 'wednesday')?.max).toBe(1);
  });
  it('the server copy is identical', () => {
    const root = resolve(__dirname, '../../..');
    expect(readFileSync(resolve(root, 'supabase/functions/_shared/waitlist.ts'), 'utf8'))
      .toBe(readFileSync(resolve(root, 'src/lib/waitlist.ts'), 'utf8'));
  });
});

describe('guest order', () => {
  const votes: Record<string, string> = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`p${i}`, `2026-12-20T0${i}:00:00.000Z`]));
  const going = Object.fromEntries(Object.keys(votes).map(n => [n, 'going' as const]));
  const cap = { min: 1, max: 2 };

  it('a second guest queues from when they were added, not from the first guest', () => {
    const row = {
      brought_by: 'p0', created_at: '2026-12-20T05:30:00+00:00',
      friends: friendsJson([{ name: 'First' }, { name: 'Second', added_at: '2026-12-21T00:00:00.000Z' }]),
    };
    const w = computeWaitlistFrom(going, guestsOfRow(row), votes, cap);
    expect(w.waitlisted.map(a => a.name)).toEqual(['p9', 'Second']);
  });
  it('older rows with no time per guest still use the row time; bad rows are empty', () => {
    expect(guestsOfRow({ brought_by: 'a', friends: '[{"name":"X"}]', created_at: 't' })).toEqual([{ name: 'X', level: undefined, brought_by: 'a', added_at: 't' }]);
    expect(guestsOfRow({ brought_by: 'a', friends: '{oops' })).toEqual([]);
    expect(guestsOfRow({ brought_by: 'a', friends: null })).toEqual([]);
  });
});
