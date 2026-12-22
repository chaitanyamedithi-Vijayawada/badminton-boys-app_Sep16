// src/hooks/useWaitlist.ts
//
// React hook that computes the accepted/waitlisted split for a given day
// (a play-day session id). Pulls RSVPs, guests, and voted-at timestamps from
// AppContext and feeds them into `computeWaitlist`.
//
// Usage:
//   const { accepted, waitlisted, courtsOpen, capacity, isAccepted } = useWaitlist('saturday');
//   const myState = isAccepted(myName) ? 'in' : (isWaitlisted(myName) ? 'waiting' : 'not going');

import { useMemo } from 'react';
import { useApp } from '../context/AppContext';
import { computeWaitlistFrom, courtCapFor, type CourtCap, type WaitlistResult } from '../lib/waitlist';
import { getUpcomingSessionWeekKey } from '../lib/constants';
import type { Day } from '../types';

export interface UseWaitlistResult extends WaitlistResult {
  // True if this player name (as a member) is in the accepted list.
  isAccepted: (name: string) => boolean;
  // True if this player name (as a member) is in the waitlist.
  isWaitlisted: (name: string) => boolean;
  // Total attendee count (accepted + waitlisted) so callers can display
  // "12/20" style badges without recomputing.
  totalVoters: number;
  // The courts the venue has given this session; undefined = no cap set.
  cap: CourtCap | undefined;
}

export function useWaitlist(day: Day): UseWaitlistResult {
  const { rsvpData, guestData, rsvpTimestamps, settings } = useApp();
  const week = getUpcomingSessionWeekKey(day);
  const cap = useMemo(() => courtCapFor(settings, week, day), [settings, week, day]);

  const result = useMemo(() => {
    const rsvps = rsvpData[day] ?? {};
    const guests = guestData[day] ?? [];
    const timestamps = rsvpTimestamps[day] ?? {};
    // Shared builder: members who voted 'going' (ordered by voted_at) + guests
    // (which sort right after their host). See computeWaitlistFrom.
    return computeWaitlistFrom(rsvps, guests, timestamps, cap);
  }, [rsvpData, guestData, rsvpTimestamps, day, cap]);

  return {
    ...result,
    cap,
    isAccepted: (name: string) => result.accepted.some(a => !a.isGuest && a.name === name),
    isWaitlisted: (name: string) => result.waitlisted.some(a => !a.isGuest && a.name === name),
    totalVoters: result.accepted.length + result.waitlisted.length,
  };
}
