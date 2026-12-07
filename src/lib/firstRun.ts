// Small first-run flags, kept per device.
//  - The sign-in email, so a new player row can be given it without asking again.
//  - Whether this player has RSVP'd here yet: push permission is only asked
//    after the first RSVP (asking on the first screen gets "Don't allow").
//  - Whether the new-group walkthrough was finished or skipped, per group.

const EMAIL_KEY = 'cc-account-email';
const RSVP_KEY = 'cc-has-rsvped';
export const FIRST_RSVP_EVENT = 'cc:first-rsvp';

function get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }
function set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } }

export function rememberAccountEmail(email: string) { if (email.trim()) set(EMAIL_KEY, email.trim().toLowerCase()); }
export function accountEmail(): string | null { return get(EMAIL_KEY); }

export function hasRsvped(): boolean { return get(RSVP_KEY) === '1'; }
/** Marks the first RSVP on this device. True only the first time. */
export function markRsvped(): boolean {
  if (hasRsvped()) return false;
  set(RSVP_KEY, '1');
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(FIRST_RSVP_EVENT));
  return true;
}

const wizardKey = (clubId: string | null) => `cc-group-setup-${clubId ?? 'default'}`;
export function wizardDone(clubId: string | null): boolean { return get(wizardKey(clubId)) === '1'; }
export function markWizardDone(clubId: string | null) { set(wizardKey(clubId), '1'); }
