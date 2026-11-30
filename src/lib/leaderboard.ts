// Yearly tournament leaderboard, worked out from the Winners board rows.
// Pure logic, no Supabase. Each player (not pair) earns points by finish in
// every tournament of a calendar year; the table starts again on Jan 1.
// Nothing extra is stored: the rows already hold the names.

export interface PointValues {
  champion: number;
  runnerUp: number;
  third: number;
  played: number; // every player who took part, podium included
}

export const DEFAULT_POINTS: PointValues = { champion: 10, runnerUp: 7, third: 5, played: 1 };

/** The `tournament_points` setting (JSON) → point values, with defaults for anything missing or bad. */
export function parsePoints(raw: string | null | undefined): PointValues {
  if (!raw) return { ...DEFAULT_POINTS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof PointValues, unknown>>;
    const pick = (k: keyof PointValues) => {
      const n = Number(v?.[k]);
      return Number.isFinite(n) && n >= 0 && n <= 1000 ? Math.round(n) : DEFAULT_POINTS[k];
    };
    return { champion: pick('champion'), runnerUp: pick('runnerUp'), third: pick('third'), played: pick('played') };
  } catch {
    return { ...DEFAULT_POINTS };
  }
}

export interface ResultRow {
  tournament_name: string;
  played_month: string | null; // 'YYYY-MM'
  created_at: string;
  champions: string[];
  runners_up: string[];
  third_place: string[] | null;
  participants?: string[] | null;
  format?: string | null; // 'singles' | 'doubles'; null on older rows
}

export type FormatFilter = 'all' | 'singles' | 'doubles';

/** Singles or doubles. Older rows without a saved format: one champion = singles. */
export function formatOf(r: ResultRow): 'singles' | 'doubles' {
  if (r.format === 'singles' || r.format === 'doubles') return r.format;
  return clean(r.champions).length === 1 ? 'singles' : 'doubles';
}

const matches = (r: ResultRow, year: number, f: FormatFilter) =>
  !isTestRow(r) && yearOf(r) === year && (f === 'all' || formatOf(r) === f);

export interface Standing {
  name: string;
  points: number;
  titles: number;   // tournaments won
  runnerUps: number;
  thirds: number;
  played: number;   // tournaments taken part in
}

function clean(names: string[] | null | undefined): string[] {
  return [...new Set((names ?? []).map(n => n.trim()).filter(Boolean))];
}

export const TEST_PREFIX = 'TEST · ';

export function isTestRow(r: ResultRow): boolean {
  return r.tournament_name.startsWith(TEST_PREFIX);
}

/** The calendar year a row counts towards. */
export function yearOf(r: ResultRow): number {
  const fromMonth = r.played_month ? Number(r.played_month.slice(0, 4)) : NaN;
  return Number.isFinite(fromMonth) && fromMonth > 1900 ? fromMonth : new Date(r.created_at).getFullYear();
}

/** Years that have real (non-test) tournaments, newest first. */
export function yearsWithResults(rows: ResultRow[]): number[] {
  return [...new Set(rows.filter(r => !isTestRow(r)).map(yearOf))].sort((a, b) => b - a);
}

/** Ranked standings for one year. Ties: more titles, then runner-ups, then 3rds, then name. */
export function standingsForYear(rows: ResultRow[], year: number, pts: PointValues, filter: FormatFilter = 'all'): Standing[] {
  const table = new Map<string, Standing>();
  const get = (name: string) => {
    let s = table.get(name);
    if (!s) { s = { name, points: 0, titles: 0, runnerUps: 0, thirds: 0, played: 0 }; table.set(name, s); }
    return s;
  };
  for (const r of rows) {
    if (!matches(r, year, filter)) continue;
    const champs = clean(r.champions);
    const runners = clean(r.runners_up).filter(n => !champs.includes(n));
    const thirds = clean(r.third_place).filter(n => !champs.includes(n) && !runners.includes(n));
    // Podium players always count as having played, even on older rows
    // saved before the player list was kept.
    const played = new Set([...clean(r.participants), ...champs, ...runners, ...thirds]);
    played.forEach(n => { const s = get(n); s.played++; s.points += pts.played; });
    champs.forEach(n => { const s = get(n); s.titles++; s.points += pts.champion; });
    runners.forEach(n => { const s = get(n); s.runnerUps++; s.points += pts.runnerUp; });
    thirds.forEach(n => { const s = get(n); s.thirds++; s.points += pts.third; });
  }
  return [...table.values()].sort((a, b) =>
    b.points - a.points || b.titles - a.titles || b.runnerUps - a.runnerUps || b.thirds - a.thirds
    || a.name.localeCompare(b.name));
}

/** Position for each standing, with ties sharing a place (1, 2, 2, 4). */
export function ranks(list: Standing[]): number[] {
  return list.map((s, i) => {
    let j = i;
    while (j > 0 && list[j - 1].points === s.points && list[j - 1].titles === s.titles
      && list[j - 1].runnerUps === s.runnerUps && list[j - 1].thirds === s.thirds) j--;
    return j + 1;
  });
}

export interface HallOfFameYear {
  year: number;
  leaders: string[];   // top player(s) of the year; several if tied
  points: number;
  tournaments: { name: string; champions: string[] }[];
}

/** Every finished year before `currentYear`, newest first. */
export function hallOfFame(rows: ResultRow[], currentYear: number, pts: PointValues): HallOfFameYear[] {
  return yearsWithResults(rows).filter(y => y < currentYear).map(year => {
    const list = standingsForYear(rows, year, pts);
    const r = ranks(list);
    const leaders = list.filter((_, i) => r[i] === 1).map(s => s.name);
    const tournaments = rows
      .filter(x => !isTestRow(x) && yearOf(x) === year)
      .sort((a, b) => (a.played_month ?? '').localeCompare(b.played_month ?? '') || a.created_at.localeCompare(b.created_at))
      .map(x => ({ name: x.tournament_name, champions: clean(x.champions) }));
    return { year, leaders, points: list[0]?.points ?? 0, tournaments };
  });
}
