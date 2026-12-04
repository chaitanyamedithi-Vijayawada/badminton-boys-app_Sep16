// Native (Capacitor) helpers. Every function here is a no-op in the browser /
// PWA, so the web app behaves exactly as before.
import { Capacitor } from '@capacitor/core';

export const isNative = (): boolean => {
  try { return Capacitor.isNativePlatform(); } catch { return false; }
};

export const nativePlatform = (): 'ios' | 'android' | 'web' => {
  try { return Capacitor.getPlatform() as 'ios' | 'android' | 'web'; } catch { return 'web'; }
};

/** Light tap feedback: native haptics in the app, navigator.vibrate on Android web. */
export function tapFeedback() {
  if (isNative()) {
    import('@capacitor/haptics')
      .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: ImpactStyle.Light }))
      .catch(() => { /* no haptics */ });
    return;
  }
  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try { navigator.vibrate(8); } catch { /* not supported */ }
  }
}

/** Scroll the app's content area back to the top (the page itself never scrolls). */
export function scrollAppToTop() {
  const el = document.querySelector<HTMLElement>('.app-scroll');
  if (!el || el.scrollTop === 0) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

/**
 * Called once at startup. In the native app:
 *  - tapping the iOS status bar scrolls the content to the top (Capacitor fires
 *    `statusTap` on window; the browser can't do this because content scrolls
 *    in an inner container),
 *  - the status bar text matches the dark theme and overlays the web view,
 *  - external links (mailto, payment links, other sites) open outside the app.
 */
export function installNativeShell() {
  if (!isNative()) return;
  document.documentElement.classList.add('is-native', `is-${nativePlatform()}`);
  window.addEventListener('statusTap', scrollAppToTop);

  // Invite links (https://badmintonboys.net/join/CODE) open the app via
  // Universal Links / App Links. The app shows the live site, so going to the
  // same path lets the web app's join screen take over.
  import('@capacitor/app').then(({ App }) => {
    App.addListener('appUrlOpen', ({ url }) => {
      const path = joinPathFrom(url);
      if (path && window.location.pathname !== path) window.location.assign(path);
    });
  }).catch(() => {});

  import('@capacitor/status-bar').then(({ StatusBar, Style }) => {
    StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
    if (nativePlatform() === 'android') StatusBar.setOverlaysWebView({ overlay: true }).catch(() => {});
  }).catch(() => {});

  // Open links to other sites in the system browser / in-app Safari sheet
  // rather than navigating the app away from CourtCrew.
  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a) return;
    const href = a.href;
    if (!/^https?:/i.test(href)) return; // mailto:, tel:, sms: are handled by iOS
    try {
      // Same-site links stay in the app, unless they ask for a new window
      // (privacy/terms pages), which the web view can't open on its own.
      if (new URL(href).host === window.location.host && a.target !== '_blank') return;
    } catch { return; }
    e.preventDefault();
    import('@capacitor/browser').then(({ Browser }) => Browser.open({ url: href })).catch(() => {
      window.open(href, '_blank');
    });
  }, true);
}

/** "/join/CODE" for an invite link on the club's own site, else null. */
export function joinPathFrom(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, '');
    if (u.protocol !== 'https:' || host !== 'badmintonboys.net') return null;
    const m = u.pathname.match(/^\/join\/([A-Za-z0-9_-]{4,32})\/?$/);
    return m ? `/join/${m[1]}` : null;
  } catch { return null; }
}
