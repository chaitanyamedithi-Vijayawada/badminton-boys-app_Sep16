// Invite links and club creation (20261216000000_club_onboarding.sql).
//
// A link looks like https://badmintonboys.net/join/AB3DE7GH. Opening it (in
// the browser, the installed app, or after installing from the store and
// pasting the code) saves the code on this device until the person is signed
// in, then the join sheet asks for their name in that club. The database
// checks the code, the free-plan cap and duplicate names.

const KEY = 'cc-invite';
export const APP_ORIGIN = 'https://badmintonboys.net';
const CODE_RE = /^[A-Z0-9]{6,12}$/;

/** Clean a typed or pasted code (or a whole link) into a code, or null. */
export function normalizeInvite(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let s = raw.trim();
  const m = s.match(/\/join\/([A-Za-z0-9-]+)/);
  if (m) s = m[1];
  s = s.replace(/[\s-]/g, '').toUpperCase();
  return CODE_RE.test(s) ? s : null;
}

/** The code in a URL: /join/<code> or ?join=<code>. */
export function inviteFromUrl(url: string): string | null {
  try {
    const u = new URL(url, APP_ORIGIN);
    const m = u.pathname.match(/^\/join\/([^/]+)\/?$/);
    return normalizeInvite(m ? m[1] : u.searchParams.get('join'));
  } catch { return null; }
}

export function inviteLink(code: string): string {
  return `${APP_ORIGIN}/join/${code}`;
}

export function pendingInvite(): string | null {
  try { return normalizeInvite(localStorage.getItem(KEY)); } catch { return null; }
}

export function savePendingInvite(code: string | null) {
  try { if (code) localStorage.setItem(KEY, code); else localStorage.removeItem(KEY); } catch { /* private mode */ }
}

/** On start-up: keep a code from the address bar and tidy the address. */
export function captureInviteFromLocation() {
  if (typeof window === 'undefined') return;
  const code = inviteFromUrl(window.location.href);
  if (!code) return;
  savePendingInvite(code);
  try { window.history.replaceState(null, '', '/'); } catch { /* ignore */ }
}

/** Friendly text for the database's refusals. */
export function inviteError(message: string | undefined): string {
  const m = message ?? '';
  if (m.includes('club_full')) return 'This group is full on the free plan. Ask an admin to make room.';
  if (m.includes('name_taken')) return 'Someone in this group already uses that name. Try adding an initial.';
  if (m.includes('not found')) return 'That invite code didn\'t work. Check it with whoever sent it.';
  if (m.includes('too many')) return 'You\'ve made a few groups today already. Try again tomorrow.';
  if (m.includes('login_required')) return 'Sign in first.';
  if (m.includes('characters')) return m.replace(/^.*?:\s*/, '').replace(/\bclub\b/g, 'group');
  return 'Something went wrong. Please try again.';
}

/** Active players needed before RSVPs open (min_players_to_play()). */
export const MIN_PLAYERS = 4;
