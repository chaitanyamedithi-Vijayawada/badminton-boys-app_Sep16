// CourtCrew mascot ("Chunky Buddy"): which reaction to play, and when.
// The overlay (components/mascot/MascotOverlay) listens for MASCOT_EVENT.
// Each player can turn it off in Settings; the choice is saved per device.

export type MascotState = 'cheer' | 'win' | 'sad' | 'reminder';

export const MASCOT_EVENT = 'cc:mascot';
const OFF_KEY = 'cc_mascot_off';

/** How long each reaction stays on screen, in ms. */
export const MASCOT_DURATION: Record<MascotState, number> = {
  cheer: 1600,
  sad: 2200,
  win: 3000,
  reminder: 3000,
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
export function playMascot(state: MascotState): void {
  if (typeof window === 'undefined' || !isMascotEnabled()) return;
  window.dispatchEvent(new CustomEvent<MascotState>(MASCOT_EVENT, { detail: state }));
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

export function shouldRemindOnce(sessionKey: string, today: string): boolean {
  if (remindedThisLoad) return false;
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
