// Short confirmation sheet shown after an action that matters (an RSVP, an
// "I paid"). It slides up from the bottom for a few seconds and says what
// happened and what comes next, so a toast is not the only feedback.
// The sheet (components/ConfirmSheet) listens for CONFIRM_EVENT.

export type ConfirmTone = 'success' | 'waiting' | 'neutral';

export interface ConfirmDetail {
  title: string;
  /** One or two short lines under the title. */
  lines?: string[];
  tone?: ConfirmTone;
}

export const CONFIRM_EVENT = 'cc:confirm';

/** How long the sheet stays up, in ms. Tapping it closes it sooner. */
export const CONFIRM_DURATION = 4000;

export function showConfirmation(detail: ConfirmDetail): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ConfirmDetail>(CONFIRM_EVENT, { detail }));
}
