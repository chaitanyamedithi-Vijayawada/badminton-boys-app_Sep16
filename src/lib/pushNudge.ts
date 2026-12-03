// When to show the "Turn on notifications" card on Home. Pure so it's testable.
import type { PushStatus } from './notifications';

export const NUDGE_SNOOZE_MS = 14 * 24 * 60 * 60 * 1000; // "Not now" hides it for 2 weeks

export type NudgeKind = 'enable' | 'install-ios' | null;

export function nudgeFor(opts: {
  status: PushStatus | 'loading';
  isIos: boolean;
  standalone: boolean;
  dismissedAt: number | null;
  now: number;
}): NudgeKind {
  if (opts.dismissedAt && opts.now - opts.dismissedAt < NUDGE_SNOOZE_MS) return null;
  if (opts.status === 'off') return 'enable';
  // iPhone Safari can only get pushes from the Home Screen app (iOS 16.4+).
  if (opts.status === 'unavailable' && opts.isIos && !opts.standalone) return 'install-ios';
  return null;
}
