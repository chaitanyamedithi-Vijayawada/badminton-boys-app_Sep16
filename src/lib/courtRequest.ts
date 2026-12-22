// Ask the venue for an extra court.
//
// A group books some courts with its venue (settings.courts_booked). When more
// players say Going than those courts hold, the app tells the admins and gives
// them a ready-made email or text to the venue. The admin always presses Send
// themselves: nothing goes to the venue automatically (a request can't be
// taken back, and people may still drop out).
//
// Settings (per group, Admin → Group → Venue): courts_booked (0 or missing =
// off; courts_booked_<day> is one play day's own number), venue_name, venue_email, venue_phone. waitlist-notify sends the admin
// push with the same rule (courts needed > courts booked), once per session
// and court count.

import { courtsBookedFor } from './waitlist';

export interface VenueInfo {
  courtsBooked: number;
  name: string;
  email: string;
  phone: string;
  /** The Gmail account requests go from ('' = whichever is signed in). */
  fromEmail: string;
}

export const VENUE_SETTING_KEYS = ['courts_booked', 'venue_name', 'venue_email', 'venue_phone', 'venue_from_email'] as const;

/** With a play day: that day's booked courts, else the usual number. */
export function readVenue(s: Record<string, string | undefined>, day?: string): VenueInfo {
  return {
    courtsBooked: courtsBookedFor(s, day),
    name: (s.venue_name ?? '').trim(),
    email: (s.venue_email ?? '').trim(),
    phone: (s.venue_phone ?? '').trim(),
    fromEmail: (s.venue_from_email ?? '').trim(),
  };
}

/** Courts to ask the venue for (0 = none): what the players need beyond what's booked. */
export function extraCourtsNeeded(venue: Pick<VenueInfo, 'courtsBooked'>, courtsNeeded: number): number {
  if (venue.courtsBooked <= 0) return 0;
  return Math.max(0, courtsNeeded - venue.courtsBooked);
}

export interface CourtRequestInput {
  venue: VenueInfo;
  courtsNeeded: number;
  players: number;
  /** "Saturday, Dec 19" */
  dateLabel: string;
  /** "7:00 AM – 9:00 AM" */
  timeLabel: string;
  /** Who signs it (the admin). */
  from?: string;
}

export function composeCourtRequest(i: CourtRequestInput): { subject: string; body: string; sms: string } {
  const extra = extraCourtsNeeded(i.venue, i.courtsNeeded);
  const courtWord = (n: number) => `${n} court${n === 1 ? '' : 's'}`;
  const ask = extra === 1 ? 'one more court' : `${extra} more courts`;
  const when = `${i.dateLabel}, ${i.timeLabel}`;
  const subject = `Extra court request: ${when}`;
  const hello = i.venue.name ? `Hi ${i.venue.name},` : 'Hi,';
  const lines = [
    hello,
    '',
    `Could we book ${ask} for ${when}? We have ${courtWord(i.venue.courtsBooked)} booked and ${i.players} players coming, so we need ${courtWord(i.courtsNeeded)} in total.`,
    '',
    'Please let us know if that works.',
    '',
    'Thanks,',
    ...(i.from ? [i.from] : []),
  ];
  const sms = `${hello} could we book ${ask} for ${when}? We have ${courtWord(i.venue.courtsBooked)} booked and need ${courtWord(i.courtsNeeded)} in total.${i.from ? ` Thanks, ${i.from}` : ' Thanks!'}`;
  return { subject, body: lines.join('\n'), sms };
}

export function mailtoHref(email: string, subject: string, body: string): string {
  return `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * Gmail's compose page, for computers with no mail app set up. With `from`,
 * Gmail opens on that account (it must be signed in there); a mailto: link has
 * no way to pick the sender.
 */
export function gmailHref(email: string, subject: string, body: string, from = ''): string {
  return `https://mail.google.com/mail/?${from ? `authuser=${encodeURIComponent(from)}&` : ''}view=cm&fs=1&to=${encodeURIComponent(email)}&su=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** sms: link with the text filled in. iPhones want "&body=", everyone else "?body=". */
export function smsHref(phone: string, text: string, ios = isIOS()): string {
  const number = phone.replace(/[^\d+]/g, '');
  return `sms:${number}${ios ? '&' : '?'}body=${encodeURIComponent(text)}`;
}

function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1);
}
