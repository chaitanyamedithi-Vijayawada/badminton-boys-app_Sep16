// The Admin tab is split into a few sections so organisers find things fast.
// Anything that needs an admin right now (payments to confirm, sessions to
// finalize) sits above the sections, so it is never hidden behind a tap.

export type AdminSection = 'sessions' | 'money' | 'players' | 'club';

export const ADMIN_SECTIONS: { id: AdminSection; label: string }[] = [
  { id: 'sessions', label: 'Sessions' },
  { id: 'money', label: 'Money' },
  { id: 'players', label: 'Players' },
  { id: 'club', label: 'Group' },
];

const KEY = 'cc-admin-section';

function isSection(v: unknown): v is AdminSection {
  return ADMIN_SECTIONS.some(s => s.id === v);
}

// The last section an admin opened on this device (Sessions the first time).
export function readAdminSection(storage: Pick<Storage, 'getItem'> | null = safeStorage()): AdminSection {
  try {
    const v = storage?.getItem(KEY);
    return isSection(v) ? v : 'sessions';
  } catch {
    return 'sessions';
  }
}

export function saveAdminSection(section: AdminSection, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try { storage?.setItem(KEY, section); } catch { /* private mode: just don't remember */ }
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
