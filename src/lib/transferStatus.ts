// "I paid" tracker: the three steps a player's payment goes through, and the
// Wallet History filter chips. Pure logic so it can be tested.

export interface TransferLike {
  player_name: string;
  amount: number;
  status: 'pending' | 'confirmed' | 'rejected';
  confirmed_by: string | null;
  confirmed_at: string | null;
  created_at: string;
}

export type StepState = 'done' | 'current' | 'todo' | 'failed';

export interface TransferStep {
  key: 'sent' | 'confirmed' | 'added';
  title: string;
  state: StepState;
  /** When it happened (ISO), if known. */
  at?: string | null;
  /** Small grey line under the title. */
  detail?: string;
}

/** How long a finished (confirmed / rejected) payment stays on the tracker. */
export const TRACKER_KEEP_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The payment to show on the tracker: a pending one first, otherwise the
 * latest one confirmed or rejected in the last 3 days. Null hides the tracker.
 */
export function transferToTrack<T extends TransferLike>(transfers: T[], myName: string | null | undefined, now = Date.now()): T | null {
  if (!myName) return null;
  const mine = transfers
    .filter(t => t.player_name === myName)
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const pending = mine.find(t => t.status === 'pending');
  if (pending) return pending;
  const latest = mine[0];
  if (!latest) return null;
  const finishedAt = new Date(latest.confirmed_at || latest.created_at).getTime();
  return now - finishedAt < TRACKER_KEEP_MS ? latest : null;
}

/** Sent → Organiser confirmed → Added to balance. */
export function transferSteps(t: TransferLike): TransferStep[] {
  const sent: TransferStep = { key: 'sent', title: 'You said you paid', state: 'done', at: t.created_at };
  if (t.status === 'confirmed') {
    return [
      sent,
      { key: 'confirmed', title: 'Organiser confirmed', state: 'done', at: t.confirmed_at, detail: t.confirmed_by ? `by ${t.confirmed_by}` : undefined },
      { key: 'added', title: 'Added to your balance', state: 'done', at: t.confirmed_at },
    ];
  }
  if (t.status === 'rejected') {
    return [
      sent,
      {
        key: 'confirmed', title: 'Organiser could not find it', state: 'failed',
        detail: `${t.confirmed_by ? `${t.confirmed_by} marked it not received. ` : ''}Check with the organiser, then tap I paid again.`,
      },
      { key: 'added', title: 'Not added to your balance', state: 'todo' },
    ];
  }
  return [
    sent,
    { key: 'confirmed', title: 'Waiting for the organiser', state: 'current', detail: 'They check the money arrived, usually within a day' },
    { key: 'added', title: 'Added to your balance', state: 'todo' },
  ];
}

// ── Wallet History filter chips ──────────────────────────────────────────────

export type LedgerKind = 'topup' | 'charge' | 'pending';
export type LedgerFilter = 'all' | LedgerKind;

export const LEDGER_FILTERS: { id: LedgerFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'topup', label: 'Top-ups' },
  { id: 'charge', label: 'Charges' },
  { id: 'pending', label: 'Pending' },
];

/** Money in is a top-up, money out is a charge. */
export function kindOfAmount(amount: number): LedgerKind {
  return amount < 0 ? 'charge' : 'topup';
}

export function matchesFilter(kind: LedgerKind | undefined, filter: LedgerFilter): boolean {
  return filter === 'all' || kind === filter;
}
