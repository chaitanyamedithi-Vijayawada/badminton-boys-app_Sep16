import { describe, it, expect, vi, afterEach } from 'vitest';
import { sortPlayDaysByUpcoming, sortExtraSessionsByDate } from '../constants';
import { DEFAULT_PLAY_DAYS } from '../schedule';

afterEach(() => { vi.useRealTimers(); });

describe('nearest session first', () => {
  it('puts Wednesday before Saturday early in the week', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T20:00:00Z')); // Tue Dec 1, Vancouver
    expect(sortPlayDaysByUpcoming(DEFAULT_PLAY_DAYS).map(p => p.id)).toEqual(['wednesday', 'saturday']);
  });

  it('puts Saturday first once Wednesday has been played', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T20:00:00Z')); // Thu Dec 3, Vancouver
    expect(sortPlayDaysByUpcoming(DEFAULT_PLAY_DAYS).map(p => p.id)).toEqual(['saturday', 'wednesday']);
  });

  it('orders two sessions on the same weekday by start time', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T20:00:00Z'));
    const sat = DEFAULT_PLAY_DAYS[0];
    const days = [{ ...sat, id: 'saturday-2', start: '10:00', end: '12:00' }, sat];
    expect(sortPlayDaysByUpcoming(days).map(p => p.id)).toEqual(['saturday', 'saturday-2']);
  });

  it('orders extra sessions by date then start time', () => {
    const list = [
      { id: 1, session_date: '2026-12-12', start_time: '09:00' },
      { id: 2, session_date: '2026-12-06', start_time: '18:00:00' },
      { id: 3, session_date: '2026-12-06', start_time: '08:00:00' },
    ];
    expect(sortExtraSessionsByDate(list).map(s => s.id)).toEqual([3, 2, 1]);
  });
});

import { formatDeadline, timeZoneCityLabel } from '../cutoff';

describe('cancel-by label', () => {
  it('shows date, hour and the club time zone', () => {
    expect(formatDeadline(new Date(2026, 11, 3, 18, 0))).toBe('Thu Dec 3, 6 PM');
    expect(formatDeadline(new Date(2026, 11, 3, 9, 30))).toBe('Thu Dec 3, 9:30 AM');
    expect(timeZoneCityLabel('America/Vancouver')).toBe('Pacific Time');
    expect(timeZoneCityLabel('America/Cambridge_Bay')).toBe('Mountain Time');
    expect(timeZoneCityLabel('America/New_York')).toBe('Eastern Time');
    expect(timeZoneCityLabel('Etc/UTC')).toBe('UTC');
  });
});
