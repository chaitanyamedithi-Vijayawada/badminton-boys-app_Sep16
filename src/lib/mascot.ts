// CourtCrew mascot: which reaction to play, and when.
// The overlay (components/mascot/MascotOverlay) listens for MASCOT_EVENT.
// Each player can turn it off in Settings; the choice is saved per device.

export type MascotState = 'cheer' | 'win' | 'sad' | 'reminder' | 'welcome';

/** What the overlay receives: the reaction, plus an optional speech bubble. */
export interface MascotPlay {
  state: MascotState;
  message?: string;
}

export const MASCOT_EVENT = 'cc:mascot';
const OFF_KEY = 'cc_mascot_off';

/** How long each reaction stays on screen, in ms. */
export const MASCOT_DURATION: Record<MascotState, number> = {
  cheer: 1600,
  sad: 2200,
  win: 3000,
  reminder: 3000,
  welcome: 3800,
};

export function isMascotEnabled(): boolean {
  try { return localStorage.getItem(OFF_KEY) !== '1'; } catch { return true; }
}

export function setMascotEnabled(on: boolean): void {
  try {
    if (on) localStorage.removeItem(OFF_KEY);
    else localStorage.setItem(OFF_KEY, '1');
  } catch { /* storage blocked: nothing to remember */ }
}

/** Ask the overlay to play a reaction. Does nothing when the player turned it off. */
export function playMascot(state: MascotState, message?: string): void {
  if (typeof window === 'undefined' || !isMascotEnabled()) return;
  window.dispatchEvent(new CustomEvent<MascotPlay>(MASCOT_EVENT, { detail: { state, message } }));
}

/**
 * True when a badminton game score is finished: someone reached 21 with a
 * 2-point lead, or 30 (the cap).
 */
export function isGameOver(score1: number, score2: number): boolean {
  const hi = Math.max(score1, score2);
  const lo = Math.min(score1, score2);
  return hi >= 30 || (hi >= 21 && hi - lo >= 2);
}

/**
 * Which team won a finished game: 1, 2, or null if the game isn't over.
 */
export function gameWinner(score1: number, score2: number): 1 | 2 | null {
  if (!isGameOver(score1, score2)) return null;
  return score1 > score2 ? 1 : 2;
}

/**
 * Show the "time to vote" reminder at most once per session per day on this
 * device. Returns true when the caller should play it now (and records that).
 */
let remindedThisLoad = false;
let welcomedThisLoad = false;

export function shouldRemindOnce(sessionKey: string, today: string): boolean {
  // The welcome-back wave goes first; the reminder waits for the next open.
  if (remindedThisLoad || welcomedThisLoad) return false;
  const key = `cc_mascot_remind_${sessionKey}`;
  try {
    if (localStorage.getItem(key) === today) return false;
    localStorage.setItem(key, today);
    remindedThisLoad = true;
    return true;
  } catch {
    return false;
  }
}

// ── Welcome back ────────────────────────────────────────────────────────────
// When a player opens the app after 6+ hours away, the mascot waves and says
// "Welcome back, <first name>!". The 6-hour gap is the only limit.

export const WELCOME_AWAY_MS = 6 * 60 * 60 * 1000;
const SEEN_KEY = 'cc_last_seen';
const WELCOMED_KEY = 'cc_mascot_welcomed';

/** Pure rule: is a welcome due, given when the app was last seen and last greeted? */
export function isWelcomeDue(lastSeen: number | null, now: number, lastWelcomeDay: string | null, today: string): boolean {
  if (!lastSeen || !Number.isFinite(lastSeen)) return false; // first ever open: no "back"
  void lastWelcomeDay; void today; // kept for callers; no once-a-day cap any more
  return now - lastSeen >= WELCOME_AWAY_MS;
}

/** First word of the player's name, for a friendly greeting. */
export function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** Remember that the app was open just now. */
export function markSeen(now: number = Date.now()): void {
  try { localStorage.setItem(SEEN_KEY, String(now)); } catch { /* ignore */ }
}

/**
 * Check (and record) whether to greet the player now. Always updates the
 * last-seen time, so the 12-hour gap restarts from this open.
 */
export function takeWelcomeBack(now: number, today: string): boolean {
  try {
    const raw = localStorage.getItem(SEEN_KEY);
    const due = isWelcomeDue(raw ? Number(raw) : null, now, localStorage.getItem(WELCOMED_KEY), today);
    localStorage.setItem(SEEN_KEY, String(now));
    if (!due) return false;
    localStorage.setItem(WELCOMED_KEY, today);
    welcomedThisLoad = true;
    return true;
  } catch {
    return false;
  }
}
