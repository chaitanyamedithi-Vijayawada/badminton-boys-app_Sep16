import { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { DEMO_MODE } from '../lib/supabase';
import { getPushStatus, enablePush, onPushStatusChange, type PushStatus } from '../lib/notifications';
import { nudgeFor } from '../lib/pushNudge';
import { isNative } from '../lib/native';
import { FIRST_RSVP_EVENT, hasRsvped } from '../lib/firstRun';

const DISMISS_KEY = 'cc-push-nudge-dismissed';

function readDismissed(): number | null {
  try {
    const v = Number(localStorage.getItem(DISMISS_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch { return null; }
}

function isIosDevice(): boolean {
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches
    || !!(navigator as Navigator & { standalone?: boolean }).standalone;
}

// Home card that asks players to turn on notifications on this device, or
// (iPhone Safari) to add the app to the Home Screen first. "Not now" hides it
// for two weeks. Nothing shows once push is on.
export default function PushNudge() {
  const { myName, isLoggedIn, adminNames } = useApp();
  const [status, setStatus] = useState<PushStatus | 'loading'>('loading');
  const [dismissedAt, setDismissedAt] = useState<number | null>(readDismissed);
  const [busy, setBusy] = useState(false);
  // Only ask after the first RSVP: alerts mean something by then.
  const [rsvped, setRsvped] = useState(hasRsvped);
  useEffect(() => {
    const on = () => setRsvped(true);
    window.addEventListener(FIRST_RSVP_EVENT, on);
    return () => window.removeEventListener(FIRST_RSVP_EVENT, on);
  }, []);

  useEffect(() => {
    if (DEMO_MODE || !myName || !isLoggedIn) return;
    let active = true;
    const refresh = () => getPushStatus().then(s => { if (active) setStatus(s); });
    refresh();
    const unsub = onPushStatusChange(refresh);
    return () => { active = false; unsub(); };
  }, [myName, isLoggedIn]);

  // The native app asks for push permission itself at login (nativePush.ts).
  if (DEMO_MODE || isNative() || !myName || !isLoggedIn || !rsvped) return null;
  const kind = nudgeFor({ status, isIos: isIosDevice(), standalone: isStandalone(), dismissedAt, now: Date.now() });
  if (!kind) return null;

  const dismiss = () => {
    const now = Date.now();
    try { localStorage.setItem(DISMISS_KEY, String(now)); } catch { /* private mode */ }
    setDismissedAt(now);
  };

  const enable = async () => {
    setBusy(true);
    try { setStatus(await enablePush(myName, adminNames)); } finally { setBusy(false); }
  };

  return (
    <div className="neon-card !rounded-2xl mb-3 flex items-start gap-3">
      <Bell size={18} className="mt-0.5 flex-shrink-0" style={{ color: 'var(--accent)' }} />
      <div className="min-w-0 flex-1">
        <div className="text-sm font-semibold text-slate-100">Get session alerts on your phone</div>
        {kind === 'enable' ? (
          <>
            <div className="text-xs text-slate-400 mt-0.5">
              Reminders the day before, cancel-by warnings, waitlist spots and payment updates,
              even when the app is closed. Pick which ones in your profile.
            </div>
            <button
              onClick={enable}
              disabled={busy}
              className="btn-gradient text-white text-xs font-semibold px-3 py-1.5 rounded-lg mt-2"
            >{busy ? 'Turning on…' : 'Turn on notifications'}</button>
          </>
        ) : (
          <div className="text-xs text-slate-400 mt-0.5">
            On iPhone, tap the Share button, then “Add to Home Screen”. Open CourtCrew from the
            new icon and turn notifications on there.
          </div>
        )}
      </div>
      <button onClick={dismiss} aria-label="Not now" className="text-slate-500 hover:text-slate-300 flex-shrink-0">
        <X size={16} />
      </button>
    </div>
  );
}
