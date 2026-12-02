import { getClubTimeZone } from './cutoff';

// Month and date helpers for the money tables, all in the club's time zone.
// A bare "YYYY-MM-DD" is already the club's own day, so it is read as is
// (new Date() would treat it as UTC midnight and shift it back a day).

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM" bucket for a timestamp or a bare date, in the club's time zone. */
export const monthKeyOf = (d: string): string => {
  if (DATE_ONLY.test(d)) return d.slice(0, 7);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: getClubTimeZone(), year: 'numeric', month: '2-digit',
  }).formatToParts(new Date(d));
  const y = parts.find(p => p.type === 'year')?.value ?? '';
  const m = parts.find(p => p.type === 'month')?.value ?? '';
  return `${y}-${m}`;
};

/** "Dec 2026" for a "YYYY-MM" key. */
export const monthLabelOf = (mk: string): string => {
  const [y, m] = mk.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
};

/** Compact "Oct 3" date. */
export const fmtDateShort = (d: string): string => {
  const m = d.match(DATE_ONLY);
  const date = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(d);
  return date.toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', ...(m ? {} : { timeZone: getClubTimeZone() }),
  });
};

/** This month's key in the club's time zone. */
export const currentMonthKey = (): string => monthKeyOf(new Date().toISOString());
