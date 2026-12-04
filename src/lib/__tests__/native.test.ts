import { describe, it, expect } from 'vitest';
import { joinPathFrom } from '../native';

describe('joinPathFrom', () => {
  it('accepts invite links on the club site', () => {
    expect(joinPathFrom('https://badmintonboys.net/join/ABC123')).toBe('/join/ABC123');
    expect(joinPathFrom('https://www.badmintonboys.net/join/abc-123/')).toBe('/join/abc-123');
  });
  it('rejects other hosts, paths and bad codes', () => {
    expect(joinPathFrom('https://evil.example/join/ABC123')).toBeNull();
    expect(joinPathFrom('http://badmintonboys.net/join/ABC123')).toBeNull();
    expect(joinPathFrom('https://badmintonboys.net/admin')).toBeNull();
    expect(joinPathFrom('https://badmintonboys.net/join/a')).toBeNull();
    expect(joinPathFrom('not a url')).toBeNull();
  });
});
