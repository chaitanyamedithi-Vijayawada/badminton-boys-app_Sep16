// Which push alerts a player wants. Stored on players.notify_prefs as JSON,
// e.g. {"reminder": false}. A missing key means ON, so new alerts reach
// everyone until they opt out, and a club with no saved prefs gets them all.
//
// Copied word for word to supabase/functions/_shared/alertPrefs.ts
// (a test checks they match). Keep both in step.

export const ALERT_KINDS = ['reminder', 'cancel_by', 'waitlist', 'low_balance', 'payment'] as const;
export type AlertKind = typeof ALERT_KINDS[number];
export type AlertPrefs = Partial<Record<AlertKind, boolean>>;

export function isAlertKind(v: unknown): v is AlertKind {
  return typeof v === 'string' && (ALERT_KINDS as readonly string[]).includes(v);
}

// Read whatever is stored (object, JSON text, null) into clean prefs.
export function readAlertPrefs(raw: unknown): AlertPrefs {
  let obj: unknown = raw;
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw); } catch { obj = null; }
  }
  const out: AlertPrefs = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of ALERT_KINDS) {
    const v = (obj as Record<string, unknown>)[k];
    if (v === false) out[k] = false;
  }
  return out;
}

export function wantsAlert(raw: unknown, kind: AlertKind): boolean {
  return readAlertPrefs(raw)[kind] !== false;
}
