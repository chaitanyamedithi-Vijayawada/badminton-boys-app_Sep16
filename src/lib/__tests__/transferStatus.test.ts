import { describe, it, expect } from 'vitest';
import { transferToTrack, transferSteps, kindOfAmount, matchesFilter, TRACKER_KEEP_MS, type TransferLike } from '../transferStatus';

const NOW = Date.parse('2026-12-03T20:00:00Z');
const t = (over: Partial<TransferLike>): TransferLike => ({
  player_name: 'Ana', amount: 50, status: 'pending', confirmed_by: null, confirmed_at: null,
  created_at: '2026-12-03T10:00:00Z', ...over,
});

describe('transferToTrack', () => {
  it('shows a pending payment first', () => {
    const pending = t({ created_at: '2026-11-01T00:00:00Z' });
    const done = t({ status: 'confirmed', confirmed_at: '2026-12-03T12:00:00Z', created_at: '2026-12-03T11:00:00Z' });
    expect(transferToTrack([done, pending], 'Ana', NOW)).toBe(pending);
  });
  it('keeps a confirmed one for 3 days, then hides it', () => {
    const recent = t({ status: 'confirmed', confirmed_at: new Date(NOW - 1000).toISOString() });
    expect(transferToTrack([recent], 'Ana', NOW)).toBe(recent);
    const old = t({ status: 'confirmed', confirmed_at: new Date(NOW - TRACKER_KEEP_MS - 1).toISOString() });
    expect(transferToTrack([old], 'Ana', NOW)).toBeNull();
  });
  it('only looks at my own payments', () => {
    expect(transferToTrack([t({ player_name: 'Ben' })], 'Ana', NOW)).toBeNull();
    expect(transferToTrack([t({})], null, NOW)).toBeNull();
  });
});

describe('transferSteps', () => {
  it('pending: sent done, organiser current, balance todo', () => {
    expect(transferSteps(t({})).map(s => s.state)).toEqual(['done', 'current', 'todo']);
  });
  it('confirmed: all done, names who confirmed', () => {
    const steps = transferSteps(t({ status: 'confirmed', confirmed_by: 'Priya', confirmed_at: '2026-12-03T12:00:00Z' }));
    expect(steps.map(s => s.state)).toEqual(['done', 'done', 'done']);
    expect(steps[1].detail).toBe('by Priya');
    expect(steps[2].at).toBe('2026-12-03T12:00:00Z');
  });
  it('rejected: organiser step failed', () => {
    expect(transferSteps(t({ status: 'rejected', confirmed_by: 'Priya' })).map(s => s.state)).toEqual(['done', 'failed', 'todo']);
  });
});

describe('ledger filters', () => {
  it('splits money in and out', () => {
    expect(kindOfAmount(20)).toBe('topup');
    expect(kindOfAmount(-8)).toBe('charge');
  });
  it('All matches everything, others match their kind', () => {
    expect(matchesFilter('pending', 'all')).toBe(true);
    expect(matchesFilter('charge', 'topup')).toBe(false);
    expect(matchesFilter('pending', 'pending')).toBe(true);
  });
});
