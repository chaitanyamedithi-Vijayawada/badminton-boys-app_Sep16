import { describe, it, expect } from 'vitest';
import { buildSessionRecap, recapHighlights, recapText, joinNames, recapHistoryFromCompleted } from '../sessionRecap';

const row = (id: number, date: string, players: string[], guestsCount = 0) => ({ id, date, players, guestsCount });

const base = {
  id: 6, date: '2026-11-07', players: ['Ann', 'Ben', 'Cal', 'Dee'], guestsCount: 0,
  courtsCount: 2, hours: 2, perPerson: 9.5, totalCost: 38,
};

describe('joinNames', () => {
  it('joins short lists and summarises long ones', () => {
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames(['A', 'B'])).toBe('A and B');
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C');
    expect(joinNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more');
  });
});

describe('recapHighlights', () => {
  const history = [
    row(1, '2026-10-03', ['Ann', 'Ben', 'Cal', 'Dee', 'Eve']),
    row(2, '2026-10-10', ['Ann', 'Ben', 'Cal']),
    row(3, '2026-10-17', ['Ann', 'Cal', 'Eve']),
    row(4, '2026-10-24', ['Ann', 'Ben', 'Cal']),
    row(5, '2026-10-31', ['Ann', 'Ben', 'Cal']),
  ];

  it('finds the longest streak ending at this session', () => {
    const h = recapHighlights(base, [...history, row(6, '2026-11-07', base.players)]);
    expect(h.find(x => x.emoji === '🔥')?.text).toBe('Ann and Cal are on a 6-session streak');
  });

  it('welcomes first-timers once the club has history', () => {
    const s = { ...base, players: [...base.players, 'Zed'] };
    const h = recapHighlights(s, history); // session not in history yet: added
    expect(h.some(x => x.text.startsWith('Welcome Zed'))).toBe(true);
  });

  it('does not call everyone new in a brand-new club', () => {
    const h = recapHighlights({ ...base, id: 1 }, [row(1, '2026-10-03', base.players)]);
    expect(h.some(x => x.emoji === '👋')).toBe(false);
  });

  it('marks milestones and turnout records, ignoring later sessions', () => {
    const many = Array.from({ length: 9 }, (_, i) => row(i + 1, `2026-09-${String(i + 1).padStart(2, '0')}`, ['Ann', 'Ben']));
    const s = { ...base, id: 10, date: '2026-09-20', players: ['Ann', 'Ben', 'Cal'], guestsCount: 1 };
    const later = row(11, '2026-12-01', ['Ann', 'Ben', 'Cal', 'Dee', 'Eve', 'Fay']);
    const h = recapHighlights(s, [...many, row(10, '2026-09-20', s.players, 1), later]);
    expect(h.map(x => x.text)).toContain('Ann and Ben just played session #10');
    expect(h.map(x => x.text)).toContain('Biggest turnout in 10 sessions');
    expect(h.length).toBeLessThanOrEqual(4);
  });
});

describe('buildSessionRecap / recapText', () => {
  it('computes court-hours and leaves balances out of the text', () => {
    const r = buildSessionRecap({ session: { ...base, guestsCount: 2 }, history: [], title: 'Saturday 7–9 AM', dateLabel: 'Saturday, November 7, 2026', clubName: 'Test Club' });
    expect(r.turnout).toBe(6);
    expect(r.courtHours).toBe(4);
    const t = recapText(r, 'https://example.club');
    expect(t).toContain('Test Club · Saturday 7–9 AM wrapped!');
    expect(t).toContain('6 on court (2 guests)');
    expect(t).toContain('4 court-hours');
    expect(t).toContain('$9.50 a head');
    expect(t).not.toMatch(/balance/i);
    expect(t.endsWith('https://example.club')).toBe(true);
  });

  it('maps completed_sessions rows', () => {
    expect(recapHistoryFromCompleted([{ id: 3, week: '2026-11-07', session_date: null, players: null, guests: [{}] }]))
      .toEqual([{ id: 3, date: '2026-11-07', players: [], guestsCount: 1 }]);
  });
});
