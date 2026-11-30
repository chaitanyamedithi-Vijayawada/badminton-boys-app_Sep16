import { describe, it, expect } from 'vitest';
import {
  DEFAULT_POINTS, parsePoints, standingsForYear, ranks, hallOfFame, yearsWithResults, formatOf,
  type ResultRow,
} from '../leaderboard';

const row = (p: Partial<ResultRow>): ResultRow => ({
  tournament_name: 'Cup', played_month: '2026-03', created_at: '2026-03-10T00:00:00Z',
  champions: [], runners_up: [], third_place: [], participants: null, format: null, ...p,
});

const doublesCup = row({
  tournament_name: 'Spring Cup', played_month: '2026-03',
  champions: ['Ana', 'Ben'], runners_up: ['Cal', 'Dev'], third_place: ['Eli', 'Fay', 'Gus', 'Hal'],
  participants: ['Ana', 'Ben', 'Cal', 'Dev', 'Eli', 'Fay', 'Gus', 'Hal', 'Ivy', 'Jo'],
});
const singlesCup = row({
  tournament_name: 'Singles Open', played_month: '2026-07',
  champions: ['Cal'], runners_up: ['Ana'], third_place: ['Ivy'],
  participants: ['Ana', 'Cal', 'Ivy', 'Jo'],
});

describe('parsePoints', () => {
  it('falls back to defaults', () => {
    expect(parsePoints(null)).toEqual(DEFAULT_POINTS);
    expect(parsePoints('not json')).toEqual(DEFAULT_POINTS);
    expect(parsePoints('{"champion":12,"played":-3}')).toEqual({ ...DEFAULT_POINTS, champion: 12 });
  });
});

describe('standingsForYear', () => {
  it('gives each player points by finish plus a point for playing', () => {
    const s = standingsForYear([doublesCup], 2026, DEFAULT_POINTS);
    const by = Object.fromEntries(s.map(x => [x.name, x.points]));
    expect(by).toMatchObject({ Ana: 11, Ben: 11, Cal: 8, Eli: 6, Ivy: 1, Jo: 1 });
    expect(s).toHaveLength(10);
  });

  it('adds singles and doubles together, and filters by format', () => {
    const rows = [doublesCup, singlesCup];
    const all = standingsForYear(rows, 2026, DEFAULT_POINTS);
    expect(all[0]).toMatchObject({ name: 'Ana', points: 19, titles: 1, runnerUps: 1, played: 2 });
    expect(all[1]).toMatchObject({ name: 'Cal', points: 19, titles: 1, runnerUps: 1 });
    const singles = standingsForYear(rows, 2026, DEFAULT_POINTS, 'singles');
    expect(singles.map(x => x.name)).toEqual(['Cal', 'Ana', 'Ivy', 'Jo']);
    expect(standingsForYear(rows, 2026, DEFAULT_POINTS, 'doubles')).toHaveLength(10);
  });

  it('starts again each year and ignores test entries', () => {
    const rows = [doublesCup, row({ tournament_name: 'TEST · Cup', champions: ['Zed'] }),
      row({ played_month: '2027-02', champions: ['Jo'] })];
    expect(standingsForYear(rows, 2026, DEFAULT_POINTS).some(x => x.name === 'Zed')).toBe(false);
    expect(standingsForYear(rows, 2027, DEFAULT_POINTS)).toEqual([
      { name: 'Jo', points: 11, titles: 1, runnerUps: 0, thirds: 0, played: 1 },
    ]);
    expect(yearsWithResults(rows)).toEqual([2027, 2026]);
  });

  it('counts podium players as played on older rows without a player list', () => {
    const s = standingsForYear([row({ champions: ['Ana', 'Ben'], runners_up: ['Cal', 'Dev'] })], 2026, DEFAULT_POINTS);
    expect(s.find(x => x.name === 'Cal')?.points).toBe(8);
  });
});

describe('ranks and hall of fame', () => {
  it('shares places on a full tie', () => {
    const s = standingsForYear([doublesCup], 2026, DEFAULT_POINTS);
    expect(ranks(s).slice(0, 4)).toEqual([1, 1, 3, 3]);
  });

  it('lists past years with their leaders and champions', () => {
    const hof = hallOfFame([doublesCup, singlesCup, row({ played_month: '2027-01', champions: ['Jo'] })], 2027, DEFAULT_POINTS);
    expect(hof).toEqual([{
      year: 2026, leaders: ['Ana', 'Cal'], points: 19,
      tournaments: [{ name: 'Spring Cup', champions: ['Ana', 'Ben'] }, { name: 'Singles Open', champions: ['Cal'] }],
    }]);
  });

  it('guesses the format of older rows', () => {
    expect(formatOf(row({ champions: ['Ana'] }))).toBe('singles');
    expect(formatOf(row({ champions: ['Ana', 'Ben'] }))).toBe('doubles');
    expect(formatOf(row({ champions: ['Ana', 'Ben'], format: 'singles' }))).toBe('singles');
  });
});
