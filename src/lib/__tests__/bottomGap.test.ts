import { describe, it, expect } from 'vitest';
import { frameShortfall } from '../bottomGap';

const iphone = { screenWidth: 393, screenHeight: 852, viewportWidth: 393 };

describe('frameShortfall', () => {
  it('is 0 when the frame reaches the screen bottom', () => {
    expect(frameShortfall({ ...iphone, standalone: true, viewportHeight: 852, frameBottom: 852 })).toBe(0);
  });
  it('measures the strip iOS 26 leaves under the frame', () => {
    expect(frameShortfall({ ...iphone, standalone: true, viewportHeight: 818, frameBottom: 818 })).toBe(34);
  });
  it('is 0 in a Safari tab (not standalone)', () => {
    expect(frameShortfall({ ...iphone, standalone: false, viewportHeight: 700, frameBottom: 700 })).toBe(0);
  });
  it('ignores big differences like an open keyboard', () => {
    expect(frameShortfall({ ...iphone, standalone: true, viewportHeight: 500, frameBottom: 500 })).toBe(0);
  });
  it('uses the short side of the screen in landscape', () => {
    expect(frameShortfall({ screenWidth: 393, screenHeight: 852, viewportWidth: 852, viewportHeight: 393, frameBottom: 393, standalone: true })).toBe(0);
  });
  it('handles missing sizes', () => {
    expect(frameShortfall({ standalone: true, screenWidth: 0, screenHeight: 0, viewportWidth: 0, viewportHeight: 0, frameBottom: 0 })).toBe(0);
  });
});
