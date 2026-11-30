import { describe, it, expect } from 'vitest';
import { isGameOver, gameWinner } from '../mascot';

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
