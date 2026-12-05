// Guest demo mode: a visitor can try CourtCrew with a made-up club. While it
// is on, the app never talks to Supabase (see ./client.ts) and push
// notifications are not set up (index.html), so a guest can't see or change
// any real club's data. Everything a guest changes lives in memory and is
// gone when they exit or reload.

const FLAG = 'cc-demo';
const PREV_NAME = 'cc-demo-prev-name';

/** The sample member a guest plays as. Fictional. */
export const DEMO_PLAYER = 'Sam Rivera';
export const DEMO_CLUB = 'Demo Shuttle Club';

export function isDemoMode(): boolean {
  try { return localStorage.getItem(FLAG) === '1'; } catch { return false; }
}

const SKIP_SPLASH = 'cc-skip-splash';

/** True once after entering/leaving the demo: that reload skips the splash. */
export function takeSkipSplash(): boolean {
  try {
    const skip = sessionStorage.getItem(SKIP_SPLASH) === '1';
    sessionStorage.removeItem(SKIP_SPLASH);
    return skip;
  } catch { return false; }
}

function reload() {
  try { sessionStorage.setItem(SKIP_SPLASH, '1'); } catch { /* storage blocked */ }
  try { window.location.reload(); } catch { /* not in a browser */ }
}

/** Turn demo mode on and restart the app inside the demo club. */
export function enterDemo(): void {
  try {
    const prev = localStorage.getItem('lb_name');
    if (prev) localStorage.setItem(PREV_NAME, prev);
    localStorage.setItem(FLAG, '1');
    localStorage.setItem('lb_name', DEMO_PLAYER);
  } catch { return; }
  reload();
}

/** Leave demo mode and go back to the real login screen. */
export function exitDemo(): void {
  try {
    localStorage.removeItem(FLAG);
    const prev = localStorage.getItem(PREV_NAME);
    if (prev) localStorage.setItem('lb_name', prev);
    else localStorage.removeItem('lb_name');
    localStorage.removeItem(PREV_NAME);
  } catch { /* ignore */ }
  reload();
}

export const DEMO_BLOCKED_EVENT = 'cc-demo-blocked';

/** Tell the demo banner that something was skipped because this is a demo. */
export function notifyDemoBlocked(what: string): void {
  try { window.dispatchEvent(new CustomEvent(DEMO_BLOCKED_EVENT, { detail: what })); } catch { /* ignore */ }
}
