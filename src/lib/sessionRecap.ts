// Post-session recap: the numbers and the fun lines for the shareable
// "Session wrapped" card. Pure logic, no DOM; the picture is drawn by
// recapImage.ts and the sheet lives in components/history/SessionRecapSheet.
//
// Everything comes from completed_sessions, so it works for any club with no
// new tables. Match scores are not saved on the server, so there is no
// "top performer" line.

export interface RecapSessionInput {
  /** completed_sessions.id (or any stable key). */
  id: string | number;
  /** YYYY-MM-DD the session was played. */
  date: string;
  players: string[];
  guestsCount: number;
  courtsCount: number;
  /** Length of the session in hours (court-hours = courts × hours). */
  hours: number;
  perPerson: number;
  totalCost: number;
}

/** One row of club history, used for streaks, first sessions and records. */
export interface RecapHistoryRow {
  id: string | number;
  date: string;
  players: string[];
  guestsCount: number;
}

export interface RecapHighlight {
  emoji: string;
  text: string;
}

export interface SessionRecap {
  title: string;
  dateLabel: string;
  clubName: string;
  players: string[];
  guestsCount: number;
  turnout: number;
  courtsCount: number;
  courtHours: number;
  perPerson: number;
  highlights: RecapHighlight[];
}

const MILESTONES = [10, 25, 50, 75, 100, 150, 200, 250, 300, 400, 500];
const MIN_STREAK = 3;
/** "First session" lines only once the club has some history, so a brand-new
 *  club's first night doesn't call everyone a newcomer. */
const MIN_HISTORY_FOR_FIRSTS = 4;
const RECORD_WINDOW = 10;
const MAX_HIGHLIGHTS = 4;

const fmtNum = (n: number) => String(Math.round(n * 100) / 100);

/** "Alex, Sam and Kim" / "Alex, Sam and 3 more". */
export function joinNames(names: string[], max = 3): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0];
  if (names.length <= max) return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

/** Oldest first; ties keep id order so the result is stable. */
function sortHistory(rows: RecapHistoryRow[]): RecapHistoryRow[] {
  return rows.slice().sort((a, b) =>
    a.date === b.date ? String(a.id).localeCompare(String(b.id), undefined, { numeric: true }) : a.date < b.date ? -1 : 1);
}

/**
 * Fun lines for one session, looking only at sessions up to and including it
 * (so an old recap reads the same later on).
 */
export function recapHighlights(session: RecapSessionInput, history: RecapHistoryRow[]): RecapHighlight[] {
  const out: RecapHighlight[] = [];
  const sorted = sortHistory(history);
  let idx = sorted.findIndex(r => String(r.id) === String(session.id));
  if (idx === -1) {
    sorted.push({ id: session.id, date: session.date, players: session.players, guestsCount: session.guestsCount });
    const resorted = sortHistory(sorted);
    sorted.length = 0;
    sorted.push(...resorted);
    idx = sorted.findIndex(r => String(r.id) === String(session.id));
  }
  const upTo = sorted.slice(0, idx + 1);
  const before = upTo.slice(0, -1);
  const players = Array.from(new Set(session.players));

  // Milestones: this was someone's 10th / 25th / 50th … session.
  const counts = new Map<string, number>();
  for (const r of upTo) for (const p of new Set(r.players)) counts.set(p, (counts.get(p) ?? 0) + 1);
  const milestones = players
    .map(p => ({ p, n: counts.get(p) ?? 0 }))
    .filter(x => MILESTONES.includes(x.n))
    .sort((a, b) => b.n - a.n);
  if (milestones.length) {
    const n = milestones[0].n;
    const who = milestones.filter(m => m.n === n).map(m => m.p);
    out.push({ emoji: '🎉', text: who.length > 2 ? `${who.length} players just hit session #${n}` : `${joinNames(who)} just played session #${n}` });
  }

  // Streak: most sessions in a row (counting every club session) ending here.
  let best = 0;
  let bestNames: string[] = [];
  for (const p of players) {
    let s = 0;
    for (let i = upTo.length - 1; i >= 0 && upTo[i].players.includes(p); i--) s++;
    if (s > best) { best = s; bestNames = [p]; } else if (s === best) bestNames.push(p);
  }
  if (best >= MIN_STREAK) {
    const who = bestNames.length > 2 ? `${bestNames.length} players` : joinNames(bestNames);
    out.push({ emoji: '🔥', text: `${who} ${bestNames.length === 1 ? 'is' : 'are'} on a ${best}-session streak` });
  }

  // First sessions with the club.
  if (before.length >= MIN_HISTORY_FOR_FIRSTS) {
    const seen = new Set(before.flatMap(r => r.players));
    const firsts = players.filter(p => !seen.has(p));
    if (firsts.length > 2) out.push({ emoji: '👋', text: `${firsts.length} new faces played their first session` });
    else if (firsts.length) out.push({ emoji: '👋', text: `Welcome ${joinNames(firsts)}: first session with the crew` });
  }

  // Turnout record over the recent window.
  const turnout = players.length + session.guestsCount;
  const recent = before.slice(-RECORD_WINDOW + 1);
  if (recent.length >= 3 && recent.every(r => new Set(r.players).size + r.guestsCount < turnout)) {
    out.push({ emoji: '📈', text: `Biggest turnout in ${recent.length + 1} sessions` });
  }

  return out.slice(0, MAX_HIGHLIGHTS);
}

export function buildSessionRecap(args: {
  session: RecapSessionInput;
  history: RecapHistoryRow[];
  title: string;
  dateLabel: string;
  clubName: string;
}): SessionRecap {
  const { session } = args;
  const players = Array.from(new Set(session.players));
  return {
    title: args.title,
    dateLabel: args.dateLabel,
    clubName: args.clubName,
    players,
    guestsCount: session.guestsCount,
    turnout: players.length + session.guestsCount,
    courtsCount: session.courtsCount,
    courtHours: Math.round(session.courtsCount * session.hours * 100) / 100,
    perPerson: session.perPerson,
    highlights: recapHighlights(session, args.history),
  };
}

/** Plain-text version for WhatsApp and the share sheet. No balances, ever:
 *  this goes to a group chat. */
export function recapText(r: SessionRecap, link?: string): string {
  const lines = [
    `🏸 ${r.clubName ? `${r.clubName} · ` : ''}${r.title} wrapped!`,
    r.dateLabel,
    '',
    `👥 ${r.turnout} on court${r.guestsCount ? ` (${r.guestsCount} guest${r.guestsCount === 1 ? '' : 's'})` : ''}`,
    `🏟️ ${r.courtsCount} court${r.courtsCount === 1 ? '' : 's'} · ${fmtNum(r.courtHours)} court-hours`,
  ];
  if (r.perPerson > 0) lines.push(`💸 $${r.perPerson.toFixed(2)} a head`);
  if (r.highlights.length) {
    lines.push('');
    for (const h of r.highlights) lines.push(`${h.emoji} ${h.text}`);
  }
  if (link) lines.push('', link);
  return lines.join('\n');
}

/** "2026-12-05" → "Saturday, December 5, 2026". Falls back to the input. */
export function longDateLabel(ymd: string): string {
  const d = new Date(`${ymd}T00:00:00`);
  if (isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

/** completed_sessions rows → history rows (regular and extra sessions). */
export function recapHistoryFromCompleted(
  rows: { id: string | number; session_date?: string | null; week: string; players?: string[] | null; guests?: unknown[] | null }[],
): RecapHistoryRow[] {
  return rows.map(r => ({
    id: r.id,
    date: r.session_date || r.week,
    players: r.players ?? [],
    guestsCount: r.guests?.length ?? 0,
  }));
}
