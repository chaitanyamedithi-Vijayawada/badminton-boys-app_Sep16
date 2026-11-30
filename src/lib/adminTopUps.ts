// Which `top_up` transactions count as top-ups an admin added to a player.
// Left out so nothing is counted twice or wrongly:
//  - "Transfer Deposit…" rows: the credit for a confirmed player transfer,
//    which Transfer History already lists from `player_transfers`.
//  - Reversal credits: refunds when a player is removed from a played match,
//    not money a player sent in.
export function isAdminTopUpNote(note: string | null): boolean {
  const n = (note ?? '').trim().toLowerCase();
  return !n.startsWith('transfer deposit') && !n.includes('reversal');
}
