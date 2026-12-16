/**
 * The last data the app loaded, saved on this device per group.
 *
 * On launch the app shows this copy at once, then swaps in fresh data when the
 * server answers. With no connection it is what the player sees (read-only).
 * Cleared on logout. Kept small: one group's current week, history and
 * money lists, well under the browser's storage limit.
 */

const PREFIX = 'cc-snap-';
const VERSION = 1;
/** Skip saving anything bigger than this (storage is ~5 MB per site). */
const MAX_BYTES = 1_500_000;

export interface Snapshot<T> {
  v: number;
  savedAt: string;
  data: T;
}

function keyFor(clubId: string): string {
  return PREFIX + clubId;
}

export function saveSnapshot<T>(clubId: string | null, data: T, now: Date = new Date()): boolean {
  if (!clubId) return false;
  try {
    const json = JSON.stringify({ v: VERSION, savedAt: now.toISOString(), data } satisfies Snapshot<T>);
    if (json.length > MAX_BYTES) return false;
    localStorage.setItem(keyFor(clubId), json);
    return true;
  } catch {
    return false; // full or private mode: the app just loads from the server
  }
}

export function loadSnapshot<T>(clubId: string | null): Snapshot<T> | null {
  if (!clubId) return null;
  try {
    const raw = localStorage.getItem(keyFor(clubId));
    if (!raw) return null;
    const snap = JSON.parse(raw) as Snapshot<T>;
    if (snap?.v !== VERSION || !snap.data || typeof snap.savedAt !== 'string') return null;
    return snap;
  } catch {
    return null;
  }
}

/** Remove every saved group (logout). */
export function clearSnapshots(): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) keys.push(k);
    }
    keys.forEach(k => localStorage.removeItem(k));
  } catch { /* ignore */ }
}

// ── Connection state ──────────────────────────────────────────────────────────

/** True when the device says it has no connection. */
export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let lastSync: string | null = null;

/** When the app last had fresh data from the server (ISO time), if known. */
export function getLastSync(): string | null { return lastSync; }
export function setLastSync(iso: string | null): void {
  lastSync = iso;
  listeners.forEach(l => l());
}
export function onLastSyncChange(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
