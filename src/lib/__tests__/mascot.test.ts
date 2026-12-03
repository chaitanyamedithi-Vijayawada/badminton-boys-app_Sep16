import { describe, it, expect } from 'vitest';
import { isGameOver, gameWinner, isWelcomeDue, firstName, WELCOME_AWAY_MS } from '../mascot';

describe('mascot game-over rules', () => {
  it('needs 21 with a 2-point lead', () => {
    expect(isGameOver(21, 15)).toBe(true);
    expect(isGameOver(21, 20)).toBe(false);
    expect(isGameOver(22, 20)).toBe(true);
    expect(isGameOver(20, 18)).toBe(false);
  });
  it('ends at 30 regardless of lead', () => {
    expect(isGameOver(30, 29)).toBe(true);
  });
  it('names the winning team', () => {
    expect(gameWinner(21, 10)).toBe(1);
    expect(gameWinner(19, 21)).toBe(2);
    expect(gameWinner(21, 20)).toBe(null);
  });
});

describe('welcome back', () => {
  const now = 1_800_000_000_000;
  it('needs a previous visit', () => {
    expect(isWelcomeDue(null, now, null, '2026-12-3')).toBe(false);
  });
  it('needs 12 hours away', () => {
    expect(isWelcomeDue(now - WELCOME_AWAY_MS + 1, now, null, '2026-12-3')).toBe(false);
    expect(isWelcomeDue(now - WELCOME_AWAY_MS, now, null, '2026-12-3')).toBe(true);
  });
  it('greets at most once a day', () => {
    expect(isWelcomeDue(now - 2 * WELCOME_AWAY_MS, now, '2026-12-3', '2026-12-3')).toBe(false);
    expect(isWelcomeDue(now - 2 * WELCOME_AWAY_MS, now, '2026-12-2', '2026-12-3')).toBe(true);
  });
  it('uses the first name only', () => {
    expect(firstName('  Sam   Lee ')).toBe('Sam');
    expect(firstName('Sam')).toBe('Sam');
  });
});
