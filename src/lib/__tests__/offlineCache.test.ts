import { describe, it, expect, beforeEach } from 'vitest';
import { saveSnapshot, loadSnapshot, clearSnapshots, getLastSync, setLastSync, onLastSyncChange } from '../offlineCache';

class MemoryStorage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  getItem(k: string) { return this.m.get(k) ?? null; }
  setItem(k: string, v: string) { this.m.set(k, String(v)); }
  removeItem(k: string) { this.m.delete(k); }
  clear() { this.m.clear(); }
}

beforeEach(() => {
  (globalThis as { localStorage: unknown }).localStorage = new MemoryStorage();
});

describe('offline snapshot', () => {
  it('saves and loads per group', () => {
    const when = new Date('2026-12-16T10:00:00Z');
    expect(saveSnapshot('club-a', { players: [1, 2] }, when)).toBe(true);
    expect(loadSnapshot<{ players: number[] }>('club-a')).toEqual({ v: 1, savedAt: when.toISOString(), data: { players: [1, 2] } });
    expect(loadSnapshot('club-b')).toBeNull();
  });

  it('does nothing without a group', () => {
    expect(saveSnapshot(null, { a: 1 })).toBe(false);
    expect(loadSnapshot(null)).toBeNull();
  });

  it('ignores a broken or old-format copy', () => {
    localStorage.setItem('cc-snap-x', '{not json');
    expect(loadSnapshot('x')).toBeNull();
    localStorage.setItem('cc-snap-y', JSON.stringify({ v: 0, savedAt: 'now', data: {} }));
    expect(loadSnapshot('y')).toBeNull();
  });

  it('skips a copy that is too big', () => {
    expect(saveSnapshot('big', { s: 'x'.repeat(1_600_000) })).toBe(false);
    expect(loadSnapshot('big')).toBeNull();
  });

  it('clears every saved group on logout, and nothing else', () => {
    saveSnapshot('a', { x: 1 });
    saveSnapshot('b', { x: 2 });
    localStorage.setItem('cc-club', 'a');
    clearSnapshots();
    expect(loadSnapshot('a')).toBeNull();
    expect(loadSnapshot('b')).toBeNull();
    expect(localStorage.getItem('cc-club')).toBe('a');
  });

  it('tells listeners when the last sync time changes', () => {
    let calls = 0;
    const off = onLastSyncChange(() => { calls++; });
    setLastSync('2026-12-16T10:00:00.000Z');
    expect(getLastSync()).toBe('2026-12-16T10:00:00.000Z');
    off();
    setLastSync(null);
    expect(calls).toBe(1);
  });
});
