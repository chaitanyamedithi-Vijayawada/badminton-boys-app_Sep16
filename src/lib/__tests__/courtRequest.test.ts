import { describe, it, expect } from 'vitest';
import { readVenue, extraCourtsNeeded, composeCourtRequest, mailtoHref, gmailHref, smsHref } from '../courtRequest';

describe('court request', () => {
  it('is off until courts_booked is set', () => {
    expect(readVenue({}).courtsBooked).toBe(0);
    expect(extraCourtsNeeded(readVenue({}), 4)).toBe(0);
    expect(readVenue({ courts_booked: 'x' }).courtsBooked).toBe(0);
  });

  it('asks only for courts beyond what is booked', () => {
    const v = readVenue({ courts_booked: '2' });
    expect(extraCourtsNeeded(v, 2)).toBe(0);
    expect(extraCourtsNeeded(v, 3)).toBe(1);
    expect(extraCourtsNeeded(v, 4)).toBe(2);
  });

  it('writes a clear request', () => {
    const venue = readVenue({ courts_booked: '2', venue_name: 'Front desk', venue_email: 'desk@example.com', venue_phone: '+1 (604) 555-0100' });
    const r = composeCourtRequest({ venue, courtsNeeded: 3, players: 12, dateLabel: 'Saturday, Dec 19', timeLabel: '7:00 AM – 9:00 AM', from: 'Sam' });
    expect(r.subject).toBe('Extra court request: Saturday, Dec 19, 7:00 AM – 9:00 AM');
    expect(r.body).toContain('Hi Front desk,');
    expect(r.body).toContain('Could we book one more court for Saturday, Dec 19, 7:00 AM – 9:00 AM? We have 2 courts booked and 12 players coming, so we need 3 courts in total.');
    expect(r.body.trim().endsWith('Sam')).toBe(true);
    expect(r.sms).toContain('one more court');
    expect(mailtoHref(venue.email, r.subject, r.body)).toMatch(/^mailto:desk@example\.com\?subject=Extra%20court/);
    const g = new URL(gmailHref(venue.email, r.subject, r.body));
    expect([g.host, g.searchParams.get('to'), g.searchParams.get('su'), g.searchParams.get('body')]).toEqual(['mail.google.com', venue.email, r.subject, r.body]);
    expect(g.searchParams.has('authuser')).toBe(false);
    expect(new URL(gmailHref(venue.email, 's', 'b', 'club+1@example.com')).searchParams.get('authuser')).toBe('club+1@example.com');
    expect(smsHref(venue.phone, 'hi there', false)).toBe('sms:+16045550100?body=hi%20there');
    expect(smsHref(venue.phone, 'hi', true)).toBe('sms:+16045550100&body=hi');
  });
});
