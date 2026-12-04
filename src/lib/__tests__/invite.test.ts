import { describe, it, expect } from 'vitest';
import { normalizeInvite, inviteFromUrl, inviteLink, inviteError } from '../invite';

describe('invite links', () => {
  it('reads a code from a link, a path or a typed code', () => {
    expect(inviteFromUrl('https://badmintonboys.net/join/AB3DE7GH')).toBe('AB3DE7GH');
    expect(inviteFromUrl('https://badmintonboys.net/join/ab3de7gh/')).toBe('AB3DE7GH');
    expect(inviteFromUrl('https://badmintonboys.net/?join=ab3de7gh')).toBe('AB3DE7GH');
    expect(inviteFromUrl('https://badmintonboys.net/')).toBeNull();
    expect(normalizeInvite(' ab3d-e7gh ')).toBe('AB3DE7GH');
    expect(normalizeInvite('Join us: https://badmintonboys.net/join/AB3DE7GH')).toBe('AB3DE7GH');
    expect(normalizeInvite('hi')).toBeNull();
    expect(normalizeInvite('<script>')).toBeNull();
  });
  it('builds links on the real domain', () => {
    expect(inviteLink('AB3DE7GH')).toBe('https://badmintonboys.net/join/AB3DE7GH');
  });
  it('turns database refusals into plain words', () => {
    expect(inviteError('club_full: the free plan allows 12 active players')).toMatch(/full/);
    expect(inviteError('name_taken: someone')).toMatch(/already uses/);
    expect(inviteError('invite code not found')).toMatch(/didn't work/);
  });
});
