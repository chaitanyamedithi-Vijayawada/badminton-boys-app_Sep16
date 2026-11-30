import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_PLAY_DAYS, readPlayDays, readTimeZone, cleanPlayDays, upcomingWeekKey,
  upcomingSessionDate, lastEndedSessionDate, weekKeyForDate, sessionDateStringForWeek,
  cutoffAt, cutoffLabel, isVotingWindowOpen, sessionHours, sessionLabel, ymd,
  wallToInstantMs, formatTimeRange, playDayFor, type PlayDay,
} from '../schedule';

const SAT = DEFAULT_PLAY_DAYS[0];
const WED = DEFAULT_PLAY_DAYS[1];
// Wall-clock helper: 2026-12-05 is a Saturday.
const at = (d: string, hm = '00:00') => {
  const [y, m, day] = d.split('-').map(Number);
  const [h, mi] = hm.split(':').map(Number);
  return new Date(y, m - 1, day, h, mi);
};

describe('defaults keep the original schedule', () => {
  it('Sat 7–9 AM and Wed 6–8 PM with the old cutoffs', () => {
    const days = readPlayDays({});
    expect(days.map(d => d.id)).toEqual(['saturday', 'wednesday']);
    expect(formatTimeRange(days[0])).toBe('7:00 AM – 9:00 AM');
    expect(formatTimeRange(days[1])).toBe('6:00 PM – 8:00 PM');
    expect(cutoffLabel(days[0])).toBe('Thursday 6:00 PM');
    expect(cutoffLabel(days[1])).toBe('Tuesday 5:00 PM');
    expect(sessionHours(days[0])).toBe(2);
    expect(readTimeZone({})).toBe('America/Vancouver');
  });

  it('honours the older wed_time setting until play days are saved', () => {
    const days = readPlayDays({ wed_time: JSON.stringify({ start: '6:30 PM', end: '8:30 PM' }) });
    expect(playDayFor(days, 'wednesday')).toMatchObject({ start: '18:30', end: '20:30' });
  });

  it('a saved play_days list wins, bad JSON falls back', () => {
    const saved = JSON.stringify([{ day: 'monday', start: '19:00', end: '21:00', cutoffDaysBefore: 1, cutoffTime: '12:00' }]);
    expect(readPlayDays({ play_days: saved }).map(d => d.id)).toEqual(['monday']);
    expect(readPlayDays({ play_days: '{oops' }).map(d => d.id)).toEqual(['saturday', 'wednesday']);
    expect(readTimeZone({ club_timezone: 'Not/AZone' })).toBe('America/Vancouver');
    expect(readTimeZone({ club_timezone: 'America/Toronto' })).toBe('America/Toronto');
  });
});

describe('week keys match the old Sat/Wed behaviour', () => {
  // Old rule: key = the coming Saturday; a day's tab rolls a week forward
  // 2 hours after that day's session ends.
  const cases: [string, string, string, string][] = [
    // now,                 time,    Sat key,      Wed key
    ['2026-11-30', '10:00', '2026-12-05', '2026-12-05'], // Monday
    ['2026-12-02', '19:00', '2026-12-05', '2026-12-05'], // Wed during session
    ['2026-12-02', '21:59', '2026-12-05', '2026-12-05'], // Wed, < 2h after end
    ['2026-12-02', '22:00', '2026-12-05', '2026-12-12'], // Wed, 2h after end
    ['2026-12-05', '10:59', '2026-12-05', '2026-12-12'], // Sat, < 2h after end
    ['2026-12-05', '11:00', '2026-12-12', '2026-12-12'], // Sat, 2h after end
    ['2026-12-06', '08:00', '2026-12-12', '2026-12-12'], // Sunday
  ];
  it.each(cases)('%s %s', (d, hm, satKey, wedKey) => {
    expect(upcomingWeekKey(SAT, at(d, hm))).toBe(satKey);
    expect(upcomingWeekKey(WED, at(d, hm))).toBe(wedKey);
  });

  it('session dates come from the week key', () => {
    expect(sessionDateStringForWeek('2026-12-05', 'saturday')).toBe('2026-12-05');
    expect(sessionDateStringForWeek('2026-12-05', 'wednesday')).toBe('2026-12-02');
    expect(sessionDateStringForWeek('2026-12-05', 'saturday-2')).toBe('2026-12-05');
    expect(sessionDateStringForWeek('2026-12-05', 'sunday')).toBe('2026-11-29');
    expect(weekKeyForDate(at('2026-11-29'))).toBe('2026-12-05');
  });

  it('cutoffs land on the same day and time as before', () => {
    expect(cutoffAt(at('2026-12-05'), SAT)).toEqual(at('2026-12-03', '18:00'));
    expect(cutoffAt(at('2026-12-02'), WED)).toEqual(at('2026-12-01', '17:00'));
  });

  it('voting window: closed on the session day and until 4 AM the day after', () => {
    expect(isVotingWindowOpen(SAT, at('2026-12-05', '06:00'))).toBe(false);
    expect(isVotingWindowOpen(SAT, at('2026-12-06', '03:59'))).toBe(false);
    expect(isVotingWindowOpen(SAT, at('2026-12-06', '04:00'))).toBe(true);
    expect(isVotingWindowOpen(WED, at('2026-12-02', '10:00'))).toBe(false);
    expect(isVotingWindowOpen(WED, at('2026-12-03', '03:00'))).toBe(false);
    expect(isVotingWindowOpen(WED, at('2026-12-04', '12:00'))).toBe(true);
  });
});

describe('any days, several per weekday', () => {
  const days = cleanPlayDays([
    { day: 'saturday', start: '07:00', end: '09:00', cutoffDaysBefore: 2, cutoffTime: '18:00' },
    { day: 'saturday', start: '18:00', end: '20:00', cutoffDaysBefore: 0, cutoffTime: '12:00' },
    { day: 'sunday', start: '22:00', end: '00:30', cutoffDaysBefore: 1, cutoffTime: '20:00' },
  ]);

  it('gives the second Saturday its own id and label', () => {
    expect(days.map(d => d.id)).toEqual(['saturday', 'saturday-2', 'sunday']);
    expect(sessionLabel(days[0], days)).toBe('Saturday 7:00 AM');
    expect(sessionLabel(days[1], days)).toBe('Saturday 6:00 PM');
    expect(sessionLabel(days[2], days)).toBe('Sunday');
  });

  it('keeps saved ids when the order changes', () => {
    const reordered = cleanPlayDays([days[1], days[0]]);
    expect(reordered.map(d => d.id)).toEqual(['saturday-2', 'saturday']);
  });

  it('drops an id that no longer matches its weekday', () => {
    const moved = cleanPlayDays([{ ...days[1], day: 'monday' }]);
    expect(moved[0].id).toBe('monday');
  });

  it('caps sessions per weekday at 3', () => {
    const many = cleanPlayDays(Array.from({ length: 5 }, () => ({ ...SAT })));
    expect(many.length).toBe(3);
  });

  it('handles a session that ends after midnight', () => {
    const sun = days[2];
    expect(sessionHours(sun)).toBe(2.5);
    // Monday 00:15 is still inside Sunday's session: not ended yet.
    expect(ymd(upcomingSessionDate(sun, at('2026-12-07', '00:15')))).toBe('2026-12-06');
    expect(ymd(lastEndedSessionDate(sun, at('2026-12-07', '00:45')))).toBe('2026-12-06');
  });

  it('rejects junk rows', () => {
    expect(cleanPlayDays([{ day: 'funday', start: '07:00', end: '09:00' }, null, 'x'])).toEqual([]);
    const pd = cleanPlayDays([{ day: 'friday', start: '7 PM', end: '9:30 pm', cutoffDaysBefore: 99 }])[0] as PlayDay;
    expect(pd).toMatchObject({ id: 'friday', start: '19:00', end: '21:30', cutoffDaysBefore: 6, cutoffTime: '19:00' });
  });
});

describe('time zones', () => {
  it('converts club wall time to the real instant across DST', () => {
    expect(new Date(wallToInstantMs(at('2026-07-04', '07:00'), 'America/Vancouver')).toISOString()).toBe('2026-07-04T14:00:00.000Z');
    expect(new Date(wallToInstantMs(at('2026-12-05', '07:00'), 'America/Los_Angeles')).toISOString()).toBe('2026-12-05T15:00:00.000Z');
    expect(new Date(wallToInstantMs(at('2026-12-05', '07:00'), 'Asia/Kolkata')).toISOString()).toBe('2026-12-05T01:30:00.000Z');
  });
});

describe('edge functions share the same code', () => {
  it('supabase/functions/_shared/schedule.ts is identical to src/lib/schedule.ts', () => {
    const root = resolve(__dirname, '../../..');
    const app = readFileSync(resolve(root, 'src/lib/schedule.ts'), 'utf8');
    const server = readFileSync(resolve(root, 'supabase/functions/_shared/schedule.ts'), 'utf8');
    expect(server).toBe(app);
  });
});
