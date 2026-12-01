// iOS 26 home-screen apps can end a `position: fixed; inset: 0` frame above
// the bottom of the screen (the home-indicator strip is left outside it), while
// env(safe-area-inset-bottom) still reports the full inset. The bottom bar then
// clears the home indicator twice and leaves a big empty gap under the tabs.
//
// We measure how far the frame stops short of the real screen bottom and hand
// that to CSS as --frame-short-bottom; .bottom-nav subtracts it from its
// safe-area padding. Where the frame already reaches the bottom (Android,
// Safari tabs, older iOS) the value is 0 and nothing changes. On Android the
// safe-area inset is 0, so the nav padding stays at its floor whatever this
// returns: the bar can never be pushed down there.

/** Most the frame can plausibly stop short; anything more is a keyboard or a
 *  split view, not the home-indicator strip, so it's ignored. */
export const MAX_SHORTFALL = 60;

/**
 * How many CSS px the app frame's bottom sits above the bottom of the screen.
 * Only meaningful in a full-screen (standalone) app; returns 0 otherwise.
 */
export function frameShortfall(opts: {
  standalone: boolean;
  screenWidth: number;
  screenHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  frameBottom: number;
}): number {
  const { standalone, screenWidth, screenHeight, viewportWidth, viewportHeight, frameBottom } = opts;
  if (!standalone) return 0;
  if (!(screenWidth > 0 && screenHeight > 0 && viewportHeight > 0)) return 0;
  // iOS reports screen size in portrait regardless of rotation.
  const portrait = viewportHeight >= viewportWidth;
  const fullHeight = portrait ? Math.max(screenWidth, screenHeight) : Math.min(screenWidth, screenHeight);
  const bottom = Math.min(viewportHeight, frameBottom > 0 ? frameBottom : viewportHeight);
  const short = Math.round(fullHeight - bottom);
  if (short <= 0 || short > MAX_SHORTFALL) return 0;
  return short;
}

function isStandalone(): boolean {
  try {
    if ((navigator as Navigator & { standalone?: boolean }).standalone) return true;
    return window.matchMedia?.('(display-mode: standalone)').matches ?? false;
  } catch {
    return false;
  }
}

function isIOS(): boolean {
  const ua = navigator.userAgent || '';
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

/** Keep --frame-short-bottom up to date. iPhone/iPad home-screen apps only. */
export function installBottomGapFix(): void {
  if (typeof window === 'undefined' || !isIOS()) return;
  const root = document.documentElement;
  const update = () => {
    const frame = document.querySelector('.app-frame');
    const short = frameShortfall({
      standalone: isStandalone(),
      screenWidth: window.screen.width,
      screenHeight: window.screen.height,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      frameBottom: frame ? frame.getBoundingClientRect().bottom : 0,
    });
    root.style.setProperty('--frame-short-bottom', `${short}px`);
  };
  update();
  window.addEventListener('resize', update);
  window.addEventListener('orientationchange', () => setTimeout(update, 250));
  window.addEventListener('pageshow', update);
  // The frame doesn't exist until React renders; measure again then.
  requestAnimationFrame(() => requestAnimationFrame(update));
  setTimeout(update, 1000);
}
