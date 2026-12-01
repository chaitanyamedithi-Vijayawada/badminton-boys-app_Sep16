// Pure helpers for reading a player's wallet ledger (the `transactions` table).
// No React and no Supabase here, so the maths is easy to test.

export interface LedgerRow {
  type: string;
  amount: number;
  session_id: string | null;
  created_at: string;
  note: string;
}

export interface PlayerLedger {
  /** Net charge per completed regular session (match_charge + adjustments). */
  chargeBySession: Record<string, number>;
  /** Running balance right after the last ledger row of each regular session. */
  sessionMeta: Record<string, { balanceAfter: number; time: number }>;
  /** Extra sessions have no session_id; keyed by the date at the end of the note. */
  extraChargeByDate: Record<string, { charge: number; balanceAfter: number; time: number }>;
  totalTopUps: number;
  totalCharged: number;
  topUps: { date: string; amount: number; balanceAfter: number }[];
  miscCharges: { date: string; amount: number; note: string; balanceAfter: number }[];
  /** Sum of every row: the player's real balance. */
  balance: number;
}

/** Turn raw rows (any order) into per-session charges and running balances. */
export function buildPlayerLedger(input: LedgerRow[]): PlayerLedger {
  const rows = input.map(t => ({
    type: t.type,
    amount: Number(t.amount),
    session_id: t.session_id ?? null,
    created_at: t.created_at ?? '',
    note: t.note ?? '',
  }));

  const chargeBySession: Record<string, number> = {};
  rows.forEach(t => {
    if ((t.type === 'match_charge' || t.type === 'adjustment') && t.session_id) {
      const k = String(t.session_id);
      chargeBySession[k] = (chargeBySession[k] ?? 0) + t.amount;
    }
  });

  // Walk the whole ledger in time order so every balance comes from the real
  // rows, never from today's balance.
  const chron = [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  let running = 0;
  let totalTopUps = 0;
  let totalCharged = 0;
  const sessionMeta: PlayerLedger['sessionMeta'] = {};
  const extraChargeByDate: PlayerLedger['extraChargeByDate'] = {};
  const topUps: PlayerLedger['topUps'] = [];
  const miscCharges: PlayerLedger['miscCharges'] = [];
  chron.forEach(t => {
    running += t.amount;
    const time = Date.parse(t.created_at) || 0;
    if (t.type === 'top_up') {
      totalTopUps += t.amount;
      if (t.created_at) topUps.push({ date: t.created_at, amount: t.amount, balanceAfter: running });
    } else {
      totalCharged += -t.amount;
      if (t.type === 'misc_charge' && t.created_at) {
        miscCharges.push({ date: t.created_at, amount: t.amount, note: t.note, balanceAfter: running });
      }
    }
    if (t.session_id) sessionMeta[String(t.session_id)] = { balanceAfter: running, time };
    // Extra-session charges ("Extra Session — … · <date>") and guest shares
    // billed for them ("Guest Charge — … Extra Session … · <date>") both end
    // with the session date; add them up so the card shows the full charge.
    const isExtraCharge =
      t.type === 'match_charge' &&
      (t.note.startsWith('Extra Session —') ||
        (t.note.startsWith('Guest Charge —') && t.note.includes('Extra Session')));
    if (isExtraCharge) {
      const dm = t.note.match(/(\d{4}-\d{2}-\d{2})\s*$/);
      if (dm) {
        const prev = extraChargeByDate[dm[1]];
        extraChargeByDate[dm[1]] = {
          charge: (prev?.charge ?? 0) + Math.abs(t.amount),
          balanceAfter: running,
          time,
        };
      }
    }
  });

  return { chargeBySession, sessionMeta, extraChargeByDate, totalTopUps, totalCharged, topUps, miscCharges, balance: running };
}

/**
 * Before/after balances for one session card, from the ledger rows of that
 * session. Returns null when the ledger has no row for it (not loaded yet, or
 * the player wasn't charged), so the card shows nothing rather than a guess.
 */
export function sessionBalanceChange(
  ledger: PlayerLedger | null | undefined,
  session: { completedId?: string | number | null; isExtra?: boolean; sessionDate?: string },
): { before: number; charge: number; after: number } | null {
  if (!ledger) return null;
  if (session.isExtra) {
    const em = session.sessionDate ? ledger.extraChargeByDate[session.sessionDate] : undefined;
    if (!em) return null;
    return { before: em.balanceAfter + em.charge, charge: em.charge, after: em.balanceAfter };
  }
  if (session.completedId == null) return null;
  const k = String(session.completedId);
  const meta = ledger.sessionMeta[k];
  const net = ledger.chargeBySession[k];
  if (!meta || net == null) return null;
  // net is negative for a charge; before = after − net.
  return { before: meta.balanceAfter - net, charge: -net, after: meta.balanceAfter };
}
