import GroupSetupWizard, { useEnsureEmailSaved } from '../components/onboarding/GroupSetupWizard';
import { markRsvped } from '../lib/firstRun';
import { registerNativePush } from '../lib/nativePush';
import { useState, useCallback, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, UserPlus, X, CheckCircle, Clock, AlertCircle, Lock, Share2, CalendarDays, ShieldCheck, XCircle } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { supabase } from '../lib/supabase';
import { getCutoffInfo, getRsvpClosesDeadline, isVotingClosed, isSessionEndPassed, fetchServerTimeOffset, isDayVotingOpen, getPlayDay, getSessionLabel, getClubTimeZone, defaultSessionHours } from '../lib/cutoff';
import { formatTimeRange, votingOpensDayShort, dayLabel, WEEKDAYS, weekdayIndex, sessionDateStringForWeek, hasSavedPlayDays, ymd } from '../lib/schedule';
import SessionRecapSheet from '../components/history/SessionRecapSheet';
import { buildSessionRecap, longDateLabel, recapHistoryFromCompleted, type SessionRecap } from '../lib/sessionRecap';
import type { Day, RsvpStatus, GuestLevel } from '../types';
import { notifyRsvp } from '../lib/notifications';
import ExtraSessionCard from '../components/ExtraSessionCard';
import BroadcastBanner from '../components/BroadcastBanner';
import PushNudge from '../components/PushNudge';
import QuickSignInOffer from '../components/clubs/QuickSignInOffer';
import PlayerAvatar from '../components/PlayerAvatar';
import EmptyState from '../components/EmptyState';
import PlayDaysConfig from '../components/admin/PlayDaysConfig';
import BalanceCard from '../components/home/BalanceCard';
import SetupGuide from '../components/home/SetupGuide';
import { homeAdmins } from '../lib/homeAdmins';
import { getUpcomingSessionDate, sortPlayDaysByUpcoming, sortExtraSessionsByDate, formatDate, getUpcomingSessionWeekKey, makeInitials, parseCourtSplit, courtSplitCourtHours } from '../lib/constants';
import { useWaitlist } from '../hooks/useWaitlist';
import { usePlayerLedger } from '../hooks/usePlayerLedger';
import { sessionBalanceChange } from '../lib/ledger';
import { MAX_COURTS, BASE_PER_COURT, capacityFor, courtsOpenFor, courtsConfirmedKey, friendsJson } from '../lib/waitlist';
import { fetchCourtHoursLeft, fmtHoursLeft } from '../lib/courtHours';
import { playMascot, shouldRemindOnce } from '../lib/mascot';
import { showConfirmation } from '../lib/confirm';
import InviteCard from '../components/clubs/InviteCard';
import { readPaymentConfig, canRsvp, formatMoney, isDropIn } from '../lib/payments';
import { readVenue, extraCourtsNeeded, composeCourtRequest, mailtoHref, gmailHref, smsHref } from '../lib/courtRequest';

// LEVEL_LABELS is only used inside the guest modal — colocated with LEVEL_COLORS for clarity
const LEVEL_LABELS: Record<GuestLevel, string> = { E: 'Experienced', I: 'Intermediate', B: 'Beginner' };
const LEVEL_COLORS: Record<GuestLevel, string> = {
  E: 'bg-emerald-900/50 text-emerald-400 border-emerald-700/40',
  I: 'bg-violet-900/50 text-violet-400 border-violet-700/40',
  B: 'bg-amber-900/50 text-amber-400 border-amber-700/40',
};


// Module-level set guards against duplicate finalization across component instances

interface AttendeeItem {
  name: string;
  isGuest: boolean;
  broughtBy?: string;
  level?: GuestLevel;
  added_at?: string;   // guest's own add-time
}

// ---------------------------------------------------------------------------
// SessionCard
// FIX: auto-finalize logic removed — RegularSessionAutoFinalizer is the sole
//      owner of that responsibility. SessionCard only renders UI.
// ---------------------------------------------------------------------------
function SessionCard({ day }: { day: Day }) {
  const {
    myName, rsvpData, guestData, setGuestData, courtData, settings, players,
    showToast, loadRSVPs, ratePerCourt, completedSessions, loadSettings,
    verifyAdminPin, adminWrite, currentUser, isLoggedIn, setShowNamePicker, completeSession,
    handleSendSessionEmails, rsvpTimestamps, rsvpHours, handleSetRsvpHours, setActiveTab,
  } = useApp();

  const [guestModal, setGuestModal] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [guestLevel, setGuestLevel] = useState<GuestLevel>('I');
  // Admin "Add guest for another player" mode. When set, the modal saves the
  // guest under this host instead of the admin, auto-RSVPs the host Going if
  // they haven't already, and counts against the host's 2-guest cap.
  const [guestHost, setGuestHost] = useState<string | null>(null);

  const isCancelled = settings[`cancelled_${day}`] === 'true';
  const votingLocked = settings[`voting_locked_${day}`] === 'true';
  const courts = courtData[day] ?? [];
  const rsvps = rsvpData[day] ?? {};
  const guests = guestData[day] ?? [];

  // FIX: admin detection based on currentUser.role (currentUser is an object, not a name string)
  const isAdmin = currentUser?.role === 'admin';
  const [costOverride, setCostOverride] = useState<string>('');
  const [recap, setRecap] = useState<SessionRecap | null>(null);
  const [showAdminTools, setShowAdminTools] = useState(false);

  const goingPlayers = Object.entries(rsvps).filter(([, s]) => s === 'going').map(([n]) => n);
  const notComingPlayers = Object.entries(rsvps).filter(([, s]) => s === 'skip').map(([n]) => n);
  const goingCount = goingPlayers.length + guests.length;

  // Waitlist system — court 1 is open from the start, another opens at every 4th voter, each court accepts 5
  // (4 base + 1 extra), max 4 courts total. Everyone beyond capacity waits.
  const waitlist = useWaitlist(day);
  const acceptedCount = waitlist.accepted.length;
  const autoCourtsOpen = waitlist.courtsOpen;
  const autoCapacity = waitlist.capacity;
  // Courts the venue has given this session (undefined = group set no number).
  const courtCap = waitlist.cap;
  const maxOpen = courtCap?.max ?? MAX_COURTS;
  // What the players would fill; more than are open = ask the venue.
  const courtsNeeded = courtsOpenFor(waitlist.totalVoters);
  // Spots follow the courts open now (accepted players only), not the venue maximum.
  const courtCapacity = autoCapacity > 0 ? autoCapacity : acceptedCount;
  // Every open spot taken: a new "I'm coming" lands on the waitlist unless it
  // is the vote that opens the next court. Say so on the button.
  const sessionFull = autoCapacity > 0 && acceptedCount >= autoCapacity;
  const joinAs = waitlist.totalVoters + 1;
  const joinWaitlisted = sessionFull && joinAs > capacityFor(courtsOpenFor(joinAs, courtCap));
  const nextCourt = courtsOpenFor(joinAs, courtCap) + 1;
  const moreToOpen = nextCourt <= maxOpen ? nextCourt * BASE_PER_COURT - joinAs : 0;
  const myStatus = myName ? rsvps[myName] : undefined;
  // Derived state for the current player: are they in, waiting, or out?
  const myWaitState: 'accepted' | 'waitlisted' | 'none' = myName
    ? waitlist.isAccepted(myName) ? 'accepted'
    : waitlist.isWaitlisted(myName) ? 'waitlisted'
    : 'none'
    : 'none';
  const { passed: cutoffPassed, label: cutoffLabel, deadline: cutoffDeadline } = getCutoffInfo(day);
  const myGuests = guests.filter(g => g.brought_by === myName);
  const myGuestCount = myGuests.length;

  // Minimum-balance-to-vote gate. Non-admins must hold at least the configured
  // minimum (settings.min_vote_balance, default $30) to vote Going or add a
  // guest. Admins are exempt; a minimum of 0 disables the gate. Already-"going"
  // players keep their spot even if a later charge dips them below it.
  const myBalance = players.find(p => p.name === myName)?.balance ?? 0;
  const minVoteBalance = Math.max(0, Number(settings['min_vote_balance'] ?? 30) || 0);
  // The rule depends on Admin → Payments: wallet = minimum balance, pay per
  // session = how much they may owe, no payments = never blocked.
  const payCfg = readPaymentConfig(settings);
  // Drop-in players pay on their own, so their balance never blocks them.
  const meetsVoteMinimum = isAdmin || isDropIn(payCfg, players.find(p => p.name === myName)?.id) || canRsvp(payCfg, myBalance, minVoteBalance);
  const blockedFromGoing = !meetsVoteMinimum && myStatus !== 'going';
  const gateMsg = payCfg.mode === 'per_session'
    ? `You owe ${formatMoney(-myBalance, payCfg.currency)}. Please pay before voting.`
    : `You need ${formatMoney(minVoteBalance, payCfg.currency)} in your balance to vote. Yours is ${formatMoney(myBalance, payCfg.currency)}.`;

  // getNextWeekday always returns a future date so sessionDatePast will
  // normally be false — kept for correctness on edge-case date boundaries.
  const playDay = getPlayDay(day);
  const sessionName = getSessionLabel(day);
  const date = getUpcomingSessionDate(day);
  const dateStr = formatDate(date);
  const sessionDatePast = date < new Date(new Date().setHours(0, 0, 0, 0));
  const isToday = date.toDateString() === new Date().toDateString();

  const timeStr = formatTimeRange(playDay);
  const votingClosed = isVotingClosed(day);
  const dayVotingOpen = isDayVotingOpen(day);

  // Under one court's worth of players nobody gets a court, so it's off.
  const autoCancel = cutoffPassed && goingPlayers.length < BASE_PER_COURT;
  const sessionEnded = isSessionEndPassed(day);
  // Use the roll-forward week key so RSVPs, guests, and displayed date all
  // point to NEXT week's session immediately after this week's session ends.
  const week = getUpcomingSessionWeekKey(day);
  const alreadyCompleted = completedSessions.some(s => s.week === week && s.day === day && !s.is_extra);
  // Only load my ledger once this session is wrapped (for its balance-change box).
  const meRow = players.find(p => p.name === myName);
  const myLedger = usePlayerLedger(alreadyCompleted ? meRow?.id : undefined, meRow?.balance);
  const isInReviewWindow = sessionEnded && !alreadyCompleted && !isCancelled && !autoCancel;
  const progressPercent = courtCapacity > 0 ? Math.min(100, (acceptedCount / courtCapacity) * 100) : 0;

  // Admin-set session length (hours per court) for this week+day, default 2.
  const sessionHours = Number(settings[`session_hours_${week}_${day}`]) || defaultSessionHours(day);

  // Split-court: if enabled for this day, the cost is the sum of court-hours
  // across segments (e.g. 3 courts×1h + 4×1h = 7) instead of flat courts × hours.
  const courtSplit = parseCourtSplit(settings[`court_split_${day}`]);
  // Auto-open courts drive cost estimate: only opened courts are billed, and
  // only accepted attendees pay their share. Waitlisted people don't play.
  const effectiveCourtHours = courtSplit?.enabled
    ? courtSplitCourtHours(courtSplit)
    : autoCourtsOpen * sessionHours;
  const autoTotalCost = effectiveCourtHours * (ratePerCourt / 2);

  // Live per-person estimate — divided only across accepted attendees.
  const perPersonCost = acceptedCount > 0 ? autoTotalCost / acceptedCount : 0;

  const allAttendees: AttendeeItem[] = [
    ...goingPlayers
      .map(n => ({ name: n, isGuest: false }))
      .sort((a, b) => {
        const ta = rsvpTimestamps[day]?.[a.name];
        const tb = rsvpTimestamps[day]?.[b.name];
        if (!ta && !tb) return 0;
        if (!ta) return 1;
        if (!tb) return -1;
        return new Date(ta).getTime() - new Date(tb).getTime();
      }),
    ...guests.map(g => ({
      name: g.name,
      isGuest: true,
      broughtBy: g.brought_by,
      level: g.level as GuestLevel | undefined,
      added_at: g.added_at,
    })),
  ];

  // Split for rendering: accepted attendees go in the main "Attendance" list,
  // waitlisted attendees go in a separate "Waitlist" section below.
  const acceptedNameSet = new Set(waitlist.accepted.map(a => `${a.isGuest ? 'g:' : 'p:'}${a.name}`));
  const acceptedAttendees = allAttendees.filter(a =>
    acceptedNameSet.has(`${a.isGuest ? 'g:' : 'p:'}${a.name}`)
  );
  const waitlistedAttendees = allAttendees.filter(a =>
    !acceptedNameSet.has(`${a.isGuest ? 'g:' : 'p:'}${a.name}`)
  );

  const formatVotedAt = (ts: string) => {
    // Always render in Pacific time — the club's home timezone — so every
    // player (any device, any location) sees the same "you voted at 7pm".
    // Otherwise a viewer in India would see the vote 12.5 hrs later than
    // it happened locally, which is confusing.
    const d = new Date(ts);
    const day = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: getClubTimeZone() });
    const time = d.toLocaleTimeString('en-US', {
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: getClubTimeZone(),
    });
    return `${day} ${time}`;
  };

  const notGoingNames = players
    .filter(p => !p.archived && !goingPlayers.includes(p.name))
    .map(p => p.name).sort();

  // -------------------------------------------------------------------------
  // RSVP
  // -------------------------------------------------------------------------
  const targetDayRsvps = rsvpData[day] ?? {};

  // Court hours left in the group's bank (same number as Wallet > Court Hours).
  // Hidden for groups that have never bought court hours.
  const [hoursLeft, setHoursLeft] = useState<number | null>(null);
  useEffect(() => {
    if (!isLoggedIn) return;
    let live = true;
    fetchCourtHoursLeft().then(t => { if (live) setHoursLeft(t ? t.remaining : null); }).catch(() => {});
    return () => { live = false; };
  }, [isLoggedIn, completedSessions, settings.hours_override]);
  const hoursLow = hoursLeft !== null && hoursLeft < (Number(settings.court_hours_threshold) || 10);

  // Mascot reminder: if you haven't voted for this session yet and voting is
  // still open, the mascot points at the calendar once a day on this device.
  useEffect(() => {
    if (!isLoggedIn || !myName || myStatus || cutoffPassed) return;
    const t = window.setTimeout(() => {
      const today = new Date().toISOString().slice(0, 10);
      if (shouldRemindOnce(`${getUpcomingSessionWeekKey(day)}_${day}`, today)) playMascot('reminder');
    }, 900);
    return () => window.clearTimeout(t);
  }, [isLoggedIn, myName, myStatus, cutoffPassed, day]);

  // Accept/waitlist change notifications are sent SERVER-SIDE (the
  // `waitlist-notify` edge function + cron) so they fire reliably regardless of
  // who is online. The client intentionally no longer pushes them here — it
  // only shows the on-screen toasts below.

  const handleRsvp = useCallback(async (status: RsvpStatus) => {
    if (!myName) { showToast('Please select your name first'); return; }
    if (cutoffPassed && status === 'skip') { showToast('The cancel-by time has passed'); return; }
    // The server enforces the same rules (rsvps_enforce_window); checking here
    // gives a clear message on a screen that was left open.
    if (!isAdmin && (isVotingClosed(day) || votingLocked)) {
      showToast(votingLocked ? 'Voting is locked by an admin' : 'Voting closed: changes close 24 hours before the session');
      return;
    }
    if (status === 'going' && blockedFromGoing) {
      showToast(gateMsg);
      return;
    }
    const week = getUpcomingSessionWeekKey(day);
    const { error: rsvpErr } = await supabase.from('rsvps').upsert(
      { week, day, player_name: myName, status, voted_at: new Date().toISOString() },
      { onConflict: 'week,day,player_name' }
    );
    if (rsvpErr) {
      // A rule the server refused (voting closed, cancel-by passed) comes back as P0001.
      showToast(rsvpErr.code === 'P0001' ? rsvpErr.message : 'Failed to save — please try again');
      return;
    }
    if (status === 'going' && markRsvped()) void registerNativePush(myName, true);
    if (status === 'going') {
      const { error: attErr } = await supabase.from('attendance').upsert(
        { week, day, player_name: myName },
        { onConflict: 'week,day,player_name' }
      );
      if (attErr) { showToast('Vote saved but attendance sync failed — try again'); return; }
    } else if (status === 'skip') {
      await supabase.from('attendance').delete()
        .eq('week', week).eq('day', day).eq('player_name', myName);
    }
    await loadRSVPs();

    // Waitlist-aware toast: if a "going" vote lands them beyond capacity,
    // let them know they're on the waitlist. This uses the projected count
    // (voters after this vote) to guess status without waiting for React
    // to re-render — server-truth arrives on the next render anyway.
    if (status === 'going') {
      const currentGuestCount = (guestData[day] ?? []).length;
      const currentGoingBefore = Object.values(targetDayRsvps ?? {}).filter(v => v === 'going').length;
      const wasAlreadyGoing = (targetDayRsvps ?? {})[myName] === 'going';
      const projectedTotal = currentGoingBefore + currentGuestCount + (wasAlreadyGoing ? 0 : 1);
      const projectedCapacity = capacityFor(courtsOpenFor(projectedTotal, courtCap));
      const when = `${sessionName}, ${dateStr} · ${timeStr}`;
      const cancelLine = cutoffPassed ? 'The cancel deadline has passed.' : `Cancel by ${cutoffDeadline} if plans change.`;
      if (projectedTotal > projectedCapacity) {
        showConfirmation({
          tone: 'waiting',
          title: `You're on the waitlist (#${projectedTotal - projectedCapacity})`,
          lines: [when, "You'll move in automatically if a spot opens."],
        });
      } else {
        showConfirmation({ tone: 'success', title: "You're in!", lines: [when, cancelLine] });
      }
      playMascot('cheer');
    } else {
      showConfirmation({ tone: 'neutral', title: 'Got it, you can’t make it', lines: [`${sessionName}, ${dateStr}`, 'Tap “Actually, I’m coming” if that changes.'] });
      playMascot('sad');
    }

    const currentRsvps = targetDayRsvps ?? {};
    const nextRsvps = { ...currentRsvps, [myName]: status };
    const nextGoingPlayers = Object.values(nextRsvps).filter(v => v === 'going').length;
    const guestsCount = (guestData[day] ?? []).length;
    notifyRsvp(myName, day, status, nextGoingPlayers + guestsCount);

  }, [myName, day, cutoffPassed, cutoffDeadline, sessionName, dateStr, timeStr, showToast, loadRSVPs, targetDayRsvps, guestData, blockedFromGoing, gateMsg, isAdmin, votingLocked, courtCap]);

  // -------------------------------------------------------------------------
  // Guest management
  // -------------------------------------------------------------------------
  const handleAddGuest = useCallback(() => {
    if (!myName || myGuestCount >= 2) return;
    if (!meetsVoteMinimum) {
      showToast(gateMsg);
      return;
    }
    setGuestHost(null);              // self mode
    setGuestName('');
    setGuestLevel('I');
    setGuestModal(true);
  }, [myName, myGuestCount, meetsVoteMinimum, gateMsg, showToast]);

  // Admin-only: open the guest modal in "on behalf of <player>" mode. The host
  // picker inside the modal lets admin choose which player the guest belongs to.
  const handleAddGuestForOther = useCallback(() => {
    if (!myName) return;
    setGuestHost('');                // marker for on-behalf mode, host TBD
    setGuestName('');
    setGuestLevel('I');
    setGuestModal(true);
  }, [myName]);

  const handleConfirmAddGuest = useCallback(async () => {
    if (!myName) return;

    // On-behalf mode (admin): host is the picked player, not the admin.
    const onBehalf = guestHost !== null;
    const host = onBehalf ? guestHost!.trim() : myName;
    if (onBehalf && !host) {
      showToast('Pick a player to add the guest for');
      return;
    }

    // Enforce the per-host 2-guest cap on both flows.
    const hostExistingGuests = (guestData[day] ?? []).filter(g => g.brought_by === host);
    if (hostExistingGuests.length >= 2) {
      showToast(`${host} already has ${hostExistingGuests.length} guests (max 2)`);
      return;
    }

    const name = guestName.trim() || `${host}'s guest`;
    // Each guest queues from when they were added, not from the host's first guest.
    const newGuest = { name, level: guestLevel, added_at: new Date().toISOString() };
    const updatedHostGuests = [
      ...hostExistingGuests.map(g => ({ name: g.name, level: g.level, added_at: g.added_at })),
      newGuest,
    ];
    setGuestModal(false);

    setGuestData(prev => ({
      ...prev,
      [day]: [
        ...(prev[day] ?? []).filter(g => g.brought_by !== host),
        ...updatedHostGuests.map(f => ({ ...f, brought_by: host })),
      ],
    }));

    const week = getUpcomingSessionWeekKey(day);
    const saveGuests = () => supabase.from('guests').upsert(
      { week, day, brought_by: host, friends: friendsJson(updatedHostGuests) },
      { onConflict: 'week,day,brought_by' }
    ).select('brought_by');
    if (onBehalf) {
      // Someone else's row: needs an unlocked admin on the server.
      if (!(await adminWrite(saveGuests))) { await loadRSVPs(); return; }
    } else {
      const { error } = await saveGuests();
      if (error) { showToast("Couldn't add the guest. Try again."); await loadRSVPs(); return; }
    }

    // On-behalf mode: auto-RSVP the host as Going if they aren't already.
    // (Admin picked this player as host → they're showing up, charge them
    // for both their seat and the guest, per the agreed rule.)
    if (onBehalf) {
      const hostRsvpStatus = targetDayRsvps[host];
      if (hostRsvpStatus !== 'going' && hostRsvpStatus !== 'skip') {
        await supabase.from('rsvps').upsert(
          { week, day, player_name: host, status: 'going', voted_at: new Date().toISOString() },
          { onConflict: 'week,day,player_name' }
        );
        await supabase.from('attendance').upsert(
          { week, day, player_name: host },
          { onConflict: 'week,day,player_name' }
        );
        showToast(`Added guest for ${host} · auto-RSVP'd them Going`);
      } else {
        showToast(`Added guest for ${host}`);
      }
    }

       await loadRSVPs();

  }, [myName, guestHost, guestName, guestLevel, guestData, day, targetDayRsvps, setGuestData, loadRSVPs, showToast, adminWrite]);
  const handleRemoveGuest = useCallback(async (index: number) => {
    if (!myName) return;
    if (cutoffPassed) { showToast('Guests can’t be removed after the cancel-by time'); return; }
    const updated = myGuests.filter((_, i) => i !== index);
    const week = getUpcomingSessionWeekKey(day);

    setGuestData(prev => ({
      ...prev,
      [day]: [
        ...(prev[day] ?? []).filter(g => g.brought_by !== myName),
        ...updated.map(g => ({ name: g.name, level: g.level, added_at: g.added_at, brought_by: myName })),
      ],
    }));

    if (updated.length === 0) {
      await supabase.from('guests').delete()
        .eq('week', week).eq('day', day).eq('brought_by', myName);
    } else {
      await supabase.from('guests').upsert(
        { week, day, brought_by: myName, friends: friendsJson(updated) },
        { onConflict: 'week,day,brought_by' }
      );
    }
    await loadRSVPs();
  }, [myName, day, myGuests, cutoffPassed, showToast, setGuestData, loadRSVPs]);

  // -------------------------------------------------------------------------
  // Admin remove — FIX: buttons rendered only for admins, not all users
  // -------------------------------------------------------------------------
  const handleAdminRemovePlayer = useCallback(async (playerName: string) => {
    if (!window.confirm(`Remove ${playerName} from ${sessionName} session?`)) return;
    const week = getUpcomingSessionWeekKey(day);
    const removed = await adminWrite(() => supabase.from('rsvps').delete()
      .eq('week', week).eq('day', day).eq('player_name', playerName).select('player_name'));
    if (!removed) { await loadRSVPs(); return; }
    await supabase.from('attendance').delete()
      .eq('week', week).eq('day', day).eq('player_name', playerName);
    await loadRSVPs();
    showToast(`${playerName} removed ✓`);
  }, [day, showToast, loadRSVPs, adminWrite]);

  // The venue said yes to an extra court (or the admin undoes that). Saved for
  // this session only; the waitlist moves up by itself, and waitlist-notify
  // tells the players within a few minutes.
  const [savingCourt, setSavingCourt] = useState(false);
  const saveCourtsConfirmed = async (courts: number) => {
    if (savingCourt) return;
    setSavingCourt(true);
    const opening = courts > (courtCap?.max ?? 0);
    try {
      const ok = await adminWrite(() => supabase.from('settings').upsert(
        { key: courtsConfirmedKey(week, day), value: String(courts) }, { onConflict: 'key' },
      ).select('key'));
      if (!ok) return;
      await loadSettings();
      showToast(opening ? `Court ${courts} is open. The waitlist moved up.` : `Court ${courts + 1} removed for this session`);
    } finally {
      setSavingCourt(false);
    }
  };

  const handleAdminAddPlayer = useCallback(async (playerName: string) => {
    const week = getUpcomingSessionWeekKey(day);
    const added = await adminWrite(() => supabase.from('rsvps').upsert(
      { week, day, player_name: playerName, status: 'going', voted_at: new Date().toISOString() },
      { onConflict: 'week,day,player_name' }
    ).select('player_name'));
    if (!added) return;
    await supabase.from('attendance').upsert(
      { week, day, player_name: playerName },
      { onConflict: 'week,day,player_name' }
    );
        await loadRSVPs();
    showToast(`${playerName} added ✓`);
  }, [day, showToast, loadRSVPs, adminWrite]);

  const handleAdminRemoveGuest = useCallback(async (broughtBy: string, index: number) => {
    if (!window.confirm(`Remove guest of ${broughtBy}?`)) return;
    const week = getUpcomingSessionWeekKey(day);
    const hostGuests = guests.filter(g => g.brought_by === broughtBy);
    const updated = hostGuests.filter((_, i) => i !== index);
    const ok = await adminWrite(() => updated.length === 0
      ? supabase.from('guests').delete()
        .eq('week', week).eq('day', day).eq('brought_by', broughtBy).select('brought_by')
      : supabase.from('guests').upsert(
        { week, day, brought_by: broughtBy, friends: friendsJson(updated) },
        { onConflict: 'week,day,brought_by' }
      ).select('brought_by'));
    await loadRSVPs();
    if (ok) showToast('Guest removed ✓');
  }, [day, guests, showToast, loadRSVPs, adminWrite]);

  // -------------------------------------------------------------------------
  // Status badge
  // -------------------------------------------------------------------------
  const statusColor = isCancelled || autoCancel
    ? 'bg-red-900/40 text-red-400'
    : alreadyCompleted
    ? 'bg-emerald-900/40 text-emerald-400'
    : sessionDatePast
    ? 'bg-slate-700/60 text-slate-500'
    : isToday && sessionEnded
    ? 'bg-slate-700/60 text-slate-500'
    : isToday && !sessionEnded
    ? 'bg-green-900/40 text-green-400'
    : !dayVotingOpen
    ? 'bg-slate-700/60 text-slate-400'
    : votingLocked
    ? 'bg-amber-900/40 text-amber-400'
    : cutoffPassed
    ? 'bg-amber-900/40 text-amber-400'
    : 'bg-violet-900/40 text-violet-400';

  const statusLabel = isCancelled || autoCancel
    ? 'Cancelled'
    : alreadyCompleted
    ? 'Completed'
    : sessionDatePast
    ? 'Past'
    : isToday && sessionEnded
    ? 'Ended'
    : isToday && !sessionEnded
    ? 'Ongoing'
    : !dayVotingOpen
    ? `Opens ${votingOpensDayShort(playDay)}`
    : votingLocked
    ? 'Locked'
    : cutoffPassed
    ? 'Upcoming'
    : sessionFull
    ? 'Full · waitlist open'
    : 'Booking open';

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------
  return (
    <div className={`neon-card mb-3 ${votingLocked ? '!border-amber-600/40' : ''}`}>

      {/* Header */}
      <div className="flex items-start justify-between mb-3">
        <div>
          <div className="text-base font-semibold text-slate-100 capitalize">{day}</div>
          <div className="text-xs text-slate-400">{dateStr}</div>
          <div className="text-xs text-slate-400">{timeStr}</div>
        </div>
        <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${statusColor}`}>{statusLabel}</span>
      </div>

      {/* Review window — session ended, admin must manually finalize */}
      {isInReviewWindow && (
        <div className="rounded-xl px-4 py-3 mb-3 border border-violet-400/30"
          style={{ background: 'var(--card-bg)' }}>
          <div className="flex items-center gap-2 mb-2">
            <Clock size={14} className="text-violet-400 flex-shrink-0" />
            <span className="text-xs font-semibold text-violet-300">Session ended — review before finalizing</span>
          </div>
          <div className="text-xs text-slate-400 mb-3">
            Check attendance is complete.
            <span className="text-violet-300 font-medium"> {goingCount} player{goingCount !== 1 ? 's' : ''} going.</span>
          </div>
          {isAdmin && (
            <>
              {/* Optional total cost override — for split-court sessions */}
              <div className="mb-3">
                <label className="text-[10px] text-slate-500 font-medium uppercase tracking-wide block mb-1">
                  Total cost override <span className="text-slate-600 normal-case">(leave blank to auto-calculate)</span>
                </label>
                <div className="flex items-center gap-2">
                  <span className="text-slate-400 text-xs">$</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder={`Auto: $${autoTotalCost.toFixed(2)}`}
                    value={costOverride}
                    onChange={e => setCostOverride(e.target.value)}
                    className="flex-1 bg-white/[0.06] border border-slate-600/40 rounded-lg px-3 py-1.5 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-violet-500/50"
                  />
                </div>
              </div>
              <button
                onClick={async () => {
                  if (!verifyAdminPin()) return;
                  const override = costOverride.trim() !== '' ? parseFloat(costOverride) : undefined;
                  await completeSession(day, override);
                  setCostOverride('');
                }}
                className="w-full py-2 rounded-xl btn-gradient hover:brightness-110 text-white text-xs font-semibold transition-all"
              >
                ✓ Finalize session & apply charges
              </button>
            </>
          )}
        </div>
      )}

      {/* Completed summary */}
      {alreadyCompleted && (() => {
        const completedSession = completedSessions.find(s => s.week === week && s.day === day && !s.is_extra);
        const myPlayer = players.find(p => p.name === myName);
        const wasGoing = completedSession?.players?.includes(myName ?? '');

        // FIX: only use the stored per_person value; never fall back to the
        //      live estimate which may reflect a different player count.
        const pp = completedSession?.per_person ?? null;

        const myGuestsInSession = completedSession?.guests?.filter(g => g.brought_by === myName) ?? [];
        // Read this session's own ledger rows, so a later charge or top-up
        // doesn't change what this card says.
        const change = wasGoing && completedSession
          ? sessionBalanceChange(myLedger, { completedId: completedSession.id })
          : null;
        const totalDeducted = change?.charge ?? null;
        const newBal = change?.after ?? 0;
        const oldBal = change?.before ?? null;

        return (
          <div
            className="relative overflow-hidden rounded-2xl mb-3 border border-violet-400/20"
            style={{ background: 'var(--card-bg)' }}
          >
            <div className="flex items-center gap-2 px-4 pt-3 pb-2">
              <span className="text-xs font-bold tracking-[0.15em] uppercase text-slate-400">
                Session wrapped
              </span>
              <CheckCircle size={13} className="text-emerald-400 flex-shrink-0 ml-auto" />
            </div>
            <div className="px-4 pb-3">
              <div className="flex items-center gap-2 text-xs text-slate-300 mb-1">
                <span>{completedSession?.players_count ?? goingCount} players</span>
                <span className="text-slate-600">·</span>
                <span>
                  {completedSession?.courts_count ?? courts.length} court
                  {(completedSession?.courts_count ?? courts.length) !== 1 ? 's' : ''}
                </span>
                <span className="text-slate-600">·</span>
                {pp !== null
                  ? <span className="text-violet-300 font-medium">${pp.toFixed(2)}/person</span>
                  : <span className="text-slate-500">—/person</span>
                }
              </div>
              {myName && wasGoing && oldBal !== null && totalDeducted !== null && myPlayer && (
                <div className="mt-2 pt-2 border-t border-white/10">
                  <div className="text-xs text-slate-400 mb-1.5">Your balance change</div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-300">${oldBal.toFixed(2)}</span>
                    <span className="text-xs text-slate-600">→</span>
                    <span className="text-xs text-red-400 font-medium">−${totalDeducted.toFixed(2)}</span>
                    {myGuestsInSession.length > 0 && (
                      <span className="text-xs text-slate-500">(+{myGuestsInSession.length} guest)</span>
                    )}
                    <span className="text-xs text-slate-600">→</span>
                    <span className={`text-sm font-bold ${newBal < 0 ? 'text-red-400' : newBal < 15 ? 'text-amber-400' : 'text-emerald-400'}`}>
                      ${newBal.toFixed(2)}
                    </span>
                  </div>
                </div>
              )}
              {myName && !wasGoing && (
                <div className="text-xs text-slate-500 mt-1">You were not in this session</div>
              )}
              {completedSession && (completedSession.players?.length ?? 0) > 0 && (
                <button
                  onClick={() => {
                    const cs = completedSession;
                    const date = cs.session_date || sessionDateStringForWeek(cs.week, cs.day);
                    setRecap(buildSessionRecap({
                      session: {
                        id: cs.id,
                        date,
                        players: cs.players ?? [],
                        guestsCount: cs.guests?.length ?? 0,
                        courtsCount: cs.courts_count ?? cs.courts?.length ?? 0,
                        hours: cs.session_hours ?? 2,
                        perPerson: cs.per_person ?? 0,
                        totalCost: cs.total_cost ?? 0,
                      },
                      history: recapHistoryFromCompleted(completedSessions),
                      title: getSessionLabel(day),
                      dateLabel: longDateLabel(date),
                      clubName: settings.club_name || '',
                    }));
                  }}
                  className="mt-3 w-full py-2 rounded-xl btn-gradient hover:brightness-110 text-white text-xs font-semibold transition-all flex items-center justify-center gap-1.5"
                >
                  <Share2 size={12} /> Share session recap
                </button>
              )}
              {recap && (
                <SessionRecapSheet
                  recap={recap}
                  link={settings.app_url || undefined}
                  onClose={() => setRecap(null)}
                  showToast={showToast}
                />
              )}
              {isAdmin && (
                <button
                  onClick={async () => {
                    await handleSendSessionEmails(day);
                  }}
                  className="mt-3 w-full py-2 rounded-xl bg-white/[0.06] border border-violet-400/20 hover:border-violet-400/40 text-violet-300 text-xs font-semibold transition-all flex items-center justify-center gap-1.5"
                >
                  Send session emails
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {/* Cancelled notice */}
      {(isCancelled || autoCancel) && (
        <div className="bg-red-900/20 border border-red-700/30 rounded-lg px-3 py-2 mb-3 text-xs text-red-400">
          {isCancelled ? 'Session cancelled by admin' : `Session auto-cancelled (fewer than ${BASE_PER_COURT} players said they were coming)`}
        </div>
      )}

      {/* RSVP controls — kept near the top so the answer button is on the
          first screen. */}
      <div id={`rsvp-${day}`} className="scroll-mt-24">
      {!isCancelled && !autoCancel && !alreadyCompleted && (
        <>
          {!dayVotingOpen ? (
            <div className="rounded-xl px-4 py-3 mb-3 flex items-center gap-2 border bg-violet-400/8 border-violet-400/30">
              <Clock size={16} className="flex-shrink-0 text-violet-400" />
              <div>
                <div className="text-sm font-semibold text-violet-400">
                  {`Voting opens ${dayLabel(WEEKDAYS[(weekdayIndex(playDay.day) + 1) % 7])} 4:00 AM`}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {`${sessionName} RSVP resumes the morning after this week's session`}
                </div>
              </div>
            </div>
          ) : !isLoggedIn ? (
            <button
              onClick={() => setShowNamePicker(true)}
              className="w-full mb-3 py-3 px-4 bg-violet-400/6 border border-violet-400/20 hover:border-violet-400/50 rounded-xl text-violet-400 text-sm font-semibold transition-all text-center"
            >
              <Lock size={14} className="inline-block align-[-2px] mr-1.5" />Login to vote
            </button>
          ) : ((votingLocked || votingClosed) && !isAdmin) ? (
            <div className={`rounded-xl px-4 py-3 mb-3 flex items-center gap-2 border ${
              votingClosed
                ? 'bg-red-500/8 border-red-500/30'
                : 'bg-amber-400/8 border-amber-400/30'
            }`}>
              <AlertCircle
                size={16}
                className={`flex-shrink-0 ${votingClosed ? 'text-red-400' : 'text-amber-400'}`}
              />
              <div>
                <div className={`text-sm font-semibold ${votingClosed ? 'text-red-400' : 'text-amber-400'}`}>
                  {votingClosed ? 'Voting closed' : 'Voting locked'}
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* One clear answer per state: a big primary button for the
                  thing you most likely want, the other choice as a quieter
                  secondary button underneath. */}
              {blockedFromGoing ? (
                <div className="mb-3 rounded-xl px-4 py-3 bg-amber-400/10 border border-amber-400/25">
                  <div className="flex items-start gap-1.5 text-xs text-amber-300">
                    <AlertCircle size={13} className="flex-shrink-0 mt-0.5" />
                    <span>{gateMsg}</span>
                  </div>
                  <button
                    onClick={() => setActiveTab('fees')}
                    className="mt-3 w-full py-3 rounded-xl btn-gradient text-white text-sm font-bold active:scale-[0.98] transition-transform"
                  >
                    {payCfg.mode === 'per_session' ? 'Pay to vote' : 'Top up to vote'}
                  </button>
                  {!cutoffPassed && myStatus !== 'skip' && (
                    <button
                      onClick={() => handleRsvp('skip')}
                      className="mt-2 w-full py-2 text-xs font-semibold text-slate-400 hover:text-slate-200"
                    >
                      Can't make it
                    </button>
                  )}
                </div>
              ) : myStatus === 'going' ? (
                <div className="mb-3">
                  {myWaitState === 'waitlisted' ? (
                    <div className="flex items-start gap-2 text-sm text-amber-300 bg-amber-400/10 border border-amber-400/30 rounded-xl px-4 py-3">
                      <Clock size={16} className="flex-shrink-0 mt-0.5" />
                      <div>
                        <span className="font-bold">Waitlist #{waitlist.waitlisted.findIndex(a => !a.isGuest && a.name === myName) + 1}</span>
                        <span className="text-amber-300/80"> · you'll move in automatically</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-sm font-bold text-emerald-300 bg-emerald-400/10 border border-emerald-400/30 rounded-xl px-4 py-3">
                      <CheckCircle size={16} className="flex-shrink-0" />
                      <span>You're in</span>
                    </div>
                  )}
                  {!cutoffPassed ? (
                    <button
                      onClick={() => handleRsvp('skip')}
                      className="mt-2 w-full py-2.5 rounded-xl text-sm font-semibold border border-slate-500/60 text-slate-100 bg-slate-700/40 hover:bg-slate-700/70 active:scale-[0.98] transition flex items-center justify-center gap-2 shadow-sm"
                    >
                      <XCircle size={15} className="text-red-400" />
                      {myWaitState === 'waitlisted' ? 'Leave the waitlist' : 'Not joining'}
                    </button>
                  ) : (
                    <div className="flex items-start gap-1.5 mt-2 text-xs text-amber-400/80">
                      <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />
                      <span>Cancel-by passed · message an admin if you can't come</span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="mb-3">
                  {myStatus === 'skip' && (
                    <div className="flex items-center gap-2 text-xs text-slate-400 mb-2">
                      <X size={13} className="flex-shrink-0" />
                      <span>You're out</span>
                    </div>
                  )}
                  <button
                    onClick={() => handleRsvp('going')}
                    className="w-full py-3.5 rounded-xl btn-gradient text-white text-base font-bold shadow-lg shadow-[#7c5cff]/25 active:scale-[0.98] transition-transform"
                  >
                    {joinWaitlisted
                      ? `Join waitlist${moreToOpen > 0 ? ` · ${moreToOpen} more opens Court ${nextCourt}` : ''}`
                      : `${myStatus === 'skip' ? "Actually, I'm coming" : "I'm coming"}${
                          sessionFull && courtsOpenFor(joinAs, courtCap) > autoCourtsOpen ? ` · opens Court ${courtsOpenFor(joinAs, courtCap)}` : ''}`}
                  </button>
                  {!cutoffPassed && myStatus !== 'skip' && (
                    <button
                      onClick={() => handleRsvp('skip')}
                      className="mt-2 w-full py-2.5 rounded-xl text-sm font-semibold border border-slate-700 text-slate-300 hover:border-slate-500 transition-colors"
                    >
                      Can't make it
                    </button>
                  )}
                </div>
              )}
              {cutoffPassed && myStatus !== 'going' && (
                <div className="flex items-start gap-1.5 mb-3 text-xs text-amber-400/80">
                  <AlertCircle size={12} className="flex-shrink-0 mt-0.5" />
                  <span>You can still join, but the cancel-by time has passed.</span>
                </div>
              )}
            </>
          )}
        </>
      )}
      {/* Cancel-by: one quiet line under the answer buttons. */}
      {!isCancelled && !autoCancel && !alreadyCompleted && !cutoffPassed && dayVotingOpen && (
        <div className="text-xs text-slate-400 text-center -mt-1 mb-3">
          {!votingClosed && <>RSVP closes {getRsvpClosesDeadline(day)} · </>}{cutoffLabel}
        </div>
      )}
      </div>

      {/* Courts — auto-opened by voter count under the waitlist system.
          Shows how many courts are currently active for this session. */}
      {(autoCourtsOpen > 0 || hoursLeft !== null) && (
        <div className="flex gap-1.5 mb-3 flex-wrap items-center">
          {Array.from({ length: autoCourtsOpen }, (_, i) => i + 1).map(c => (
            <span key={c} className="bg-violet-900/30 text-violet-400 text-xs font-semibold px-2 py-1 rounded-full border border-violet-700/30">
              Court {c}
            </span>
          ))}
          {hoursLeft !== null && (
            <span
              className={`ml-auto text-xs font-semibold px-2 py-1 rounded-full border ${hoursLow
                ? 'bg-orange-950/60 text-orange-400 border-orange-700/50'
                : 'bg-white/[0.05] text-slate-300 border-white/10'}`}
              title="Prepaid court hours left (Wallet > Court Hours)"
            >
              {fmtHoursLeft(hoursLeft)} {Math.abs(hoursLeft) === 1 ? 'hour' : 'hours'} left
            </span>
          )}
        </div>
      )}

      {/* Admins: more players than the booked courts hold. A ready-made email
          or text asks the venue for another court; the admin presses Send. */}
      {isAdmin && !isCancelled && !alreadyCompleted && !sessionEnded && (() => {
        const saved = readVenue(settings, day);
        if (!courtCap || saved.courtsBooked <= 0) return null;
        const confirmedExtra = courtCap.max > saved.courtsBooked;
        // What the group has for this session, including confirmed extras.
        const venue = { ...saved, courtsBooked: courtCap.max };
        const extra = extraCourtsNeeded(venue, courtsNeeded);
        const undo = confirmedExtra && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-emerald-300/90">
            <span>Court {courtCap.max} approved for this session</span>
            <button onClick={() => saveCourtsConfirmed(courtCap.max - 1)} disabled={savingCourt} className="underline text-slate-400 py-1 px-1">Undo</button>
          </div>
        );
        if (extra <= 0) return undo ? <div className="mb-3">{undo}</div> : null;
        const req = composeCourtRequest({
          venue, courtsNeeded, players: waitlist.totalVoters,
          dateLabel: date.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' }),
          timeLabel: timeStr, from: myName || undefined,
        });
        const btn = 'flex-1 text-center text-xs font-semibold rounded-lg py-2 border transition-colors';
        return (
          <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-950/30 p-3">
            <div className="text-sm font-semibold text-amber-200">
              {waitlist.totalVoters} going: you need {extra === 1 ? `Court ${courtsNeeded}` : `${extra} more courts`}
            </div>
            <div className="text-[11px] text-amber-200/70 mt-0.5 mb-2">
              You have {venue.courtsBooked}. Ask the venue for {extra === 1 ? 'one more' : `${extra} more`}. Extra players wait until you approve it here.
            </div>
            {venue.email || venue.phone ? (
              <div className="grid grid-cols-2 gap-2">
                {venue.email && <a href={mailtoHref(venue.email, req.subject, req.body)} className={`${btn} bg-amber-600/30 text-amber-100 border-amber-500/40`}>Email venue</a>}
                {venue.phone && <a href={smsHref(venue.phone, req.sms)} className={`${btn} bg-slate-800/60 text-slate-100 border-slate-700/40`}>Text venue</a>}
                {venue.email && <a href={gmailHref(venue.email, req.subject, req.body, venue.fromEmail)} target="_blank" rel="noopener noreferrer" className={`${btn} bg-slate-800/60 text-slate-100 border-slate-700/40`}>Open in Gmail</a>}
                <button
                  onClick={async () => {
                    try { await navigator.clipboard.writeText(venue.email ? req.body : req.sms); showToast('Message copied'); }
                    catch { showToast("Couldn't copy. Try Email or Gmail instead."); }
                  }}
                  className={`${btn} bg-slate-800/60 text-slate-100 border-slate-700/40`}
                >
                  Copy message
                </button>
                {venue.email && venue.fromEmail && (
                  <div className="col-span-2 text-[11px] text-amber-200/70 break-words">
                    To send from {venue.fromEmail}, use Open in Gmail. Email venue uses your mail app's own account.
                  </div>
                )}
              </div>
            ) : (
              <button onClick={() => setActiveTab('admin')} className={`${btn} w-full bg-slate-800/60 text-slate-100 border-slate-700/40`}>Add the venue's email or phone</button>
            )}
            <button
              onClick={() => saveCourtsConfirmed(courtCap.max + 1)}
              disabled={savingCourt}
              className={`${btn} w-full mt-2 bg-emerald-600/30 text-emerald-100 border-emerald-500/40 disabled:opacity-50`}
            >
              Approve Court {courtCap.max + 1} (venue said yes)
            </button>
            {undo && <div className="mt-2">{undo}</div>}
          </div>
        );
      })()}

      {/* Progress bar */}
      <div className="mb-3" style={{ overflow: 'visible', position: 'relative' }}>
        <div className="flex justify-between text-xs text-slate-400 mb-5">
          {/* Accepted players only; anyone beyond capacity is shown as waiting. */}
          <span>
            {autoCourtsOpen > 0 ? `${acceptedCount} of ${courtCapacity} spots filled` : `${acceptedCount} confirmed`}
            {waitlist.waitlisted.length > 0 && <span className="text-amber-400"> · {waitlist.waitlisted.length} waiting</span>}
          </span>
          <span>{waitlist.totalVoters < BASE_PER_COURT
            ? `${BASE_PER_COURT - waitlist.totalVoters} more needed to play`
            : `${autoCourtsOpen} court${autoCourtsOpen === 1 ? '' : 's'}`}</span>
        </div>
        <div className="progress-bar-wrap" style={{ position: 'relative', overflow: 'visible' }}>
          <div
            className="progress-fill"
            style={{
              width: `${progressPercent}%`,
              transition: 'width 0.6s cubic-bezier(0.34, 1.56, 0.64, 1)',
              position: 'relative',
            }}
          />
          {acceptedCount > 0 && (
            <span className="rally-shuttle" aria-hidden="true" style={{
              position: 'absolute',
              left: `${Math.min(93, progressPercent)}%`,
              top: '-10px',
              fontSize: '15px',
              pointerEvents: 'none',
              lineHeight: 1,
              zIndex: 10,
            }}>
              🏸
            </span>
          )}
        </div>
      </div>

      {/* Estimated cost */}
      {!alreadyCompleted && (perPersonCost > 0 || ratePerCourt > 0) && (
        <div className="text-xs text-slate-400 mb-3">
          {perPersonCost > 0 && <>Est. cost: <span className="text-violet-400 font-semibold">${perPersonCost.toFixed(2)}/person</span></>}
          {perPersonCost > 0 && ratePerCourt > 0 && <span className="text-slate-600"> · </span>}
          {ratePerCourt > 0 && <span>Court ${(ratePerCourt / 2).toFixed(2)}/hr</span>}
        </div>
      )}

      {/* Admin tools (session length, add a guest for someone), folded into
          one row so Home stays clean for admins too. */}
      {isAdmin && !isCancelled && !alreadyCompleted && (
        <div className="mb-3">
          <button
            type="button"
            onClick={() => setShowAdminTools(v => !v)}
            aria-expanded={showAdminTools}
            className="w-full flex items-center justify-between rounded-xl px-3 py-2 text-xs font-semibold text-slate-400 bg-white/[0.03] border border-white/10"
          >
            Admin tools
            <ChevronRight size={14} className={`transition-transform ${showAdminTools ? 'rotate-90' : ''}`} aria-hidden="true" />
          </button>
          {showAdminTools && (
            <div className="mt-2">
              {/* Session length (hours per court). Default 2. Applies to this
                  session only and is read when the session is finalized. */}
        <div className="flex items-center gap-2 mb-3 text-xs">
          <span className="text-slate-400">Session length:</span>
          <input
            type="number"
            min="0.5"
            max="6"
            step="0.5"
            defaultValue={sessionHours}
            onBlur={async (e) => {
              const v = Math.max(0.5, Math.min(6, Number(e.target.value) || 2));
              e.target.value = String(v);
              await supabase.from('settings').upsert(
                { key: `session_hours_${week}_${day}`, value: String(v) },
                { onConflict: 'key' }
              );
              await loadSettings();
              showToast(`Session length set to ${v} hr${v === 1 ? '' : 's'}`);
            }}
            className="w-16 bg-slate-800 border border-slate-600 rounded px-2 py-1 text-violet-300 text-center"
          />
          <span className="text-slate-500">hrs/court (default 2)</span>
        </div>
              {/* Add a guest on behalf of another player, for walk-ins. */}
              {!autoCancel && dayVotingOpen && (
        <div className="bg-amber-900/15 border border-amber-700/30 rounded-xl px-4 py-3 mb-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <UserPlus size={14} className="text-amber-400" />
              <span className="text-xs text-amber-300">Add guest for another player <span className="text-amber-500/70">· admin</span></span>
            </div>
            <button
              onClick={handleAddGuestForOther}
              className="flex items-center gap-1 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors"
            >
              <UserPlus size={12} /> Add for player
            </button>
          </div>
        </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Guest panel — shown for both 'going' and 'skip' (host pays either way).
          Admin override: when voting is locked or closed, normal players can't
          add guests, but admins still can (e.g. someone shows up day-of). */}
      {!isCancelled && !autoCancel && !alreadyCompleted &&
        (!votingLocked || isAdmin) && (!votingClosed || isAdmin) &&
        dayVotingOpen &&
        isLoggedIn && (myStatus === 'going' || myStatus === 'skip') && (
        <div className="bg-slate-800/60 rounded-xl px-4 py-3 mb-3">
          <div className="flex items-center justify-between mb-1">
            <div className="flex items-center gap-2">
              <UserPlus size={14} className="text-slate-400" />
              <span className="text-xs text-slate-400">
                Guests ({myGuestCount}/2)
                {myStatus === 'skip' && (
                  <span className="text-amber-400 ml-1">· charged to you</span>
                )}
              </span>
            </div>
            {myGuestCount < 2 && (
              <button
                onClick={handleAddGuest}
                disabled={!meetsVoteMinimum}
                title={!meetsVoteMinimum ? gateMsg : undefined}
                className={`flex items-center gap-1 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors ${
                  meetsVoteMinimum ? 'bg-violet-600 hover:bg-violet-500' : 'bg-slate-700/60 text-slate-500 cursor-not-allowed'
                }`}
              >
                <UserPlus size={12} /> Add guest
              </button>
            )}
          </div>
          {myGuests.map((g, i) => (
            <div key={i} className="flex items-center gap-2 mt-1.5">
              <div className="w-6 h-6 rounded-full bg-pink-900/40 text-pink-400 flex items-center justify-center text-xs font-semibold flex-shrink-0">G</div>
              <span className="text-sm text-slate-200 flex-1">{g.name}</span>
              {g.level && (
                <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${LEVEL_COLORS[g.level as GuestLevel]}`}>
                  {g.level}
                </span>
              )}
              {!cutoffPassed && (
                <button
                  onClick={() => handleRemoveGuest(i)}
                  className="w-6 h-6 rounded-full bg-slate-700 hover:bg-red-900/60 text-slate-400 hover:text-red-400 flex items-center justify-center transition-colors"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Attendance list */}
      {(allAttendees.length > 0 || notComingPlayers.length > 0) && (
        <div>
          {acceptedAttendees.length > 0 && (
            <>
              <div className="text-xs font-medium text-slate-500 mb-2 flex items-center justify-between">
                <span>Accepted ({acceptedAttendees.length}/{autoCapacity})</span>
                <span className="text-[10px] text-violet-400/70">
                  {autoCourtsOpen} court{autoCourtsOpen !== 1 ? 's' : ''} in use
                </span>
              </div>
              <div className="flex flex-col gap-1.5 mb-3">
                {acceptedAttendees.map((a, i) => {
                  const player = players.find(p => p.name === a.name);
                  const initials = a.isGuest ? 'G' : makeInitials(a.name);
                  const bg = a.isGuest ? 'rgba(255,111,145,0.18)' : (player?.color.bg ?? 'rgba(100,100,100,0.2)');
                  const fg = a.isGuest ? '#ff6f91' : (player?.color.fg ?? '#aaa');
                  const guestIndex = a.isGuest && a.broughtBy
                    ? guests.filter(g => g.brought_by === a.broughtBy).findIndex(g => g.name === a.name)
                    : -1;

                  const is1h = !a.isGuest && (rsvpHours[day]?.[a.name] ?? 2) === 1;
                  return (
                    <div key={i} className={`flex items-center gap-2 px-1.5 py-0.5 rounded-lg transition-all ${is1h ? 'bg-amber-900/15 border border-amber-700/20' : ''}`}>
                      <span className="text-xs w-4 text-white">{i + 1}.</span>
                      {a.isGuest ? (
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0"
                          style={{ background: bg, color: fg }}
                        >
                          {initials}
                        </div>
                      ) : (
                        <PlayerAvatar player={player} size={28} />
                      )}
                      <span className="text-sm text-slate-300 flex-1 uppercase">{a.name}</span>
                      {!a.isGuest && rsvpTimestamps[day]?.[a.name] && (
                        <span className="text-[10px] text-slate-500">
                          {formatVotedAt(rsvpTimestamps[day][a.name])}
                        </span>
                      )}
                      {a.isGuest && a.added_at && (
                        <span className="text-[10px] text-slate-500">
                          {formatVotedAt(a.added_at)}
                        </span>
                      )}
                      {/* "Only 1h" pay-half toggle makes sense only for 2-hour sessions; other lengths split equally. */}
                      {!a.isGuest && !alreadyCompleted && sessionHours === 2 && (
                        <button
                          onClick={async () => {
                            if (cutoffPassed && a.name !== myName && !isAdmin) return;
                            if (a.name !== myName && !isAdmin) return;
                            const current = rsvpHours[day]?.[a.name] ?? 2;
                            await handleSetRsvpHours(day, a.name, current === 2 ? 1 : 2);
                          }}
                          className={`text-[10px] px-2 py-0.5 rounded-full font-semibold border transition-all ${
                            (rsvpHours[day]?.[a.name] ?? 2) === 1
                              ? 'bg-amber-900/40 text-amber-400 border-amber-700/30'
                              : 'bg-white/[0.03] text-slate-600 border-slate-700/20'
                          }`}
                        >
                          {(rsvpHours[day]?.[a.name] ?? 2) === 1 ? '1h' : '2h'}
                        </button>
                      )}
                      {a.isGuest && a.broughtBy && (
                        <span className="text-xs text-slate-500">
                          by <span className="uppercase">{a.broughtBy}</span>
                        </span>
                      )}
                      {a.isGuest && a.level && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded border ${LEVEL_COLORS[a.level]}`}>
                          {a.level}
                        </span>
                      )}
                      {/* FIX: admin remove buttons only visible to admins */}
                      {isAdmin && !a.isGuest && (
                        <button
                          onClick={() => handleAdminRemovePlayer(a.name)}
                          className="w-6 h-6 rounded-full bg-red-900/20 hover:bg-red-900/50 text-red-400/50 hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <X size={10} />
                        </button>
                      )}
                      {isAdmin && a.isGuest && a.broughtBy && guestIndex >= 0 && (
                        <button
                          onClick={() => handleAdminRemoveGuest(a.broughtBy!, guestIndex)}
                          className="w-6 h-6 rounded-full bg-red-900/20 hover:bg-red-900/50 text-red-400/50 hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <X size={10} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* Waitlist section — attendees beyond the current court capacity.
              They keep their spot in line; if someone accepted drops or a new
              court opens (voter #8/12/16, or the venue confirms), the top of the waitlist promotes
              up automatically. */}
          {waitlistedAttendees.length > 0 && (
            <div className="mt-1 mb-3">
              <div className="text-xs font-medium text-amber-400/80 mb-2 flex items-center justify-between">
                <span>Waitlist ({waitlistedAttendees.length})</span>
                <span className="text-[10px] text-slate-500">
                  {courtCap && courtsNeeded > courtCap.max
                    ? `Waiting for the venue to confirm court ${courtCap.max + 1}`
                    : autoCourtsOpen < maxOpen
                    ? `${(autoCourtsOpen + 1) * 4 - waitlist.totalVoters} more to open court ${autoCourtsOpen + 1}`
                    : maxOpen < MAX_COURTS ? 'Booked courts are full' : `Max ${MAX_COURTS} courts reached`}
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                {waitlistedAttendees.map((a, i) => {
                  const player = players.find(p => p.name === a.name);
                  const initials = a.isGuest ? 'G' : makeInitials(a.name);
                  const bg = a.isGuest ? 'rgba(255,111,145,0.10)' : (player?.color.bg ?? 'rgba(100,100,100,0.12)');
                  const fg = a.isGuest ? '#ff6f91' : (player?.color.fg ?? '#aaa');
                  return (
                    <div
                      key={`w-${a.isGuest ? 'g' : 'p'}-${a.name}`}
                      className="flex items-center gap-2 opacity-70"
                    >
                      <span className="text-xs w-4 text-amber-400/60">{i + 1}.</span>
                      {a.isGuest ? (
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold flex-shrink-0"
                          style={{ background: bg, color: fg }}
                        >
                          {initials}
                        </div>
                      ) : (
                        <PlayerAvatar player={player} size={28} />
                      )}
                      <div className="flex-1 flex items-center gap-1.5 min-w-0">
                        <span className="text-sm text-slate-300 truncate">{a.name}</span>
                        {a.isGuest && a.broughtBy && (
                          <span className="text-[10px] text-slate-500 truncate">
                            (guest of {a.broughtBy})
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-amber-400/70 uppercase tracking-wide">Waiting</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Admin: add player to session */}
          {isAdmin && !alreadyCompleted && !isCancelled && notGoingNames.length > 0 && (
            <div className="mt-2 mb-2">
              <select
                defaultValue=""
                onChange={async e => {
                  const name = e.target.value;
                  if (!name) return;
                  e.target.value = '';
                  await handleAdminAddPlayer(name);
                }}
                className="w-full bg-white/[0.04] border border-violet-400/20 rounded-xl px-3 py-2 text-xs text-slate-400 focus:outline-none focus:border-violet-400/40"
              >
                <option value="">+ Add player to session...</option>
                {notGoingNames.map(n => (
                  <option key={n} value={n}>{n}</option>
                ))}
              </select>
            </div>
          )}

          {notComingPlayers.length > 0 && (
            <div className="mt-1">
              <div className="text-xs font-medium text-red-400/70 mb-2">
                Not coming ({notComingPlayers.length})
              </div>
              <div className="flex flex-col gap-1.5">
                {notComingPlayers.map((name, i) => {
                  const player = players.find(p => p.name === name);
                  return (
                    <div key={name} className="flex items-center gap-2 opacity-50">
                      <span className="text-xs w-4 text-slate-600">{i + 1}.</span>
                      <PlayerAvatar player={player} size={28} />
                      <span className="text-sm text-slate-500 flex-1 line-through uppercase">{name}</span>
                      {/* FIX: admin remove buttons only visible to admins */}
                      {isAdmin && (
                        <button
                          onClick={() => handleAdminRemovePlayer(name)}
                          className="w-6 h-6 rounded-full bg-red-900/20 hover:bg-red-900/50 text-red-400/50 hover:text-red-400 flex items-center justify-center transition-colors"
                        >
                          <X size={10} />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Guest modal */}
      {guestModal && createPortal(
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center px-5"
          style={{ background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(4px)' }}
        >
          <div
            className="w-full max-w-xs rounded-2xl overflow-hidden border border-slate-700"
            style={{ background: 'rgba(15,20,30,0.98)' }}
          >
            <div className="px-4 pt-4 pb-3 border-b border-slate-700/50 flex items-center justify-between">
              <span className="text-sm font-semibold text-slate-100">
                {guestHost !== null ? 'Add Guest for Player' : 'Add Guest'}
              </span>
              <button
                onClick={() => setGuestModal(false)}
                className="w-7 h-7 rounded-full hover:bg-white/10 flex items-center justify-center text-slate-400 hover:text-white transition-colors"
              >
                <X size={14} />
              </button>
            </div>
            <div className="px-4 py-4 flex flex-col gap-4">
              {guestHost !== null && (
                <div>
                  <label className="text-xs text-slate-400 mb-1.5 block">Host (the player this guest belongs to)</label>
                  <select
                    value={guestHost}
                    onChange={e => setGuestHost(e.target.value)}
                    className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-amber-500/60"
                  >
                    <option value="">— Pick a player —</option>
                    {players
                      .filter(p => !p.archived && p.name !== myName)
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map(p => {
                        const hostGuests = (guestData[day] ?? []).filter(g => g.brought_by === p.name);
                        const atCap = hostGuests.length >= 2;
                        const status = targetDayRsvps[p.name];
                        const tag = atCap ? ' (max 2 guests)' : status === 'going' ? ' (going)' : status === 'skip' ? ' (skip)' : ' (not RSVP\'d)';
                        return (
                          <option key={p.name} value={p.name} disabled={atCap}>
                            {p.name}{tag}
                          </option>
                        );
                      })}
                  </select>
                  {guestHost && targetDayRsvps[guestHost] !== 'going' && targetDayRsvps[guestHost] !== 'skip' && (
                    <div className="mt-1.5 text-[11px] text-amber-400/90">
                      <AlertCircle size={14} className="inline-block align-[-2px] mr-1.5" />{guestHost} hasn't RSVP'd — they'll be auto-marked Going (charged for their seat + the guest).
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className="text-xs text-slate-400 mb-1.5 block">Guest name (optional)</label>
                <input
                  type="text"
                  value={guestName}
                  onChange={e => setGuestName(e.target.value)}
                  placeholder={`${guestHost || myName}'s guest`}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder-slate-600 focus:outline-none focus:border-violet-500/60"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 mb-2 block">Skill level</label>
                <div className="flex gap-2">
                  {(['E', 'I', 'B'] as GuestLevel[]).map(lvl => (
                    <button
                      key={lvl}
                      onClick={() => setGuestLevel(lvl)}
                      className={`flex-1 py-2.5 rounded-xl text-sm font-bold border transition-all ${
                        guestLevel === lvl
                          ? LEVEL_COLORS[lvl] + ' shadow-sm'
                          : 'bg-transparent border-slate-700 text-slate-500 hover:border-slate-500'
                      }`}
                    >
                      <div>{lvl}</div>
                      <div className="text-xs font-normal mt-0.5 opacity-75">{LEVEL_LABELS[lvl]}</div>
                    </button>
                  ))}
                </div>
              </div>
              <button
                onClick={handleConfirmAddGuest}
                disabled={guestHost !== null && !guestHost}
                className="w-full py-2.5 rounded-xl btn-gradient hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed text-white text-sm font-semibold transition-all shadow-lg shadow-[#7c5cff]/20"
              >
                {guestHost !== null ? (guestHost ? `Add Guest for ${guestHost}` : 'Pick a player above') : 'Add Guest'}
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// HomeTab
// ---------------------------------------------------------------------------
export default function HomeTab() {
  const {
    myName, setActiveTab,
    extraSessions, isLoggedIn, currentUser, playDays: savedPlayDays, settings, adminNames,
  } = useApp();
  // Who runs this group, in one quiet line (names come from admin_players).
  const shownAdmins = homeAdmins(adminNames, settings);
  const otherAdmins = shownAdmins.filter(n => n !== myName);
  const adminLine = !isLoggedIn ? null
    : currentUser?.role === 'admin'
      ? (otherAdmins.length ? `You're an admin, with ${otherAdmins.join(', ')}` : "You're the admin of this group")
      : (shownAdmins.length ? `Admin${shownAdmins.length === 1 ? '' : 's'}: ${shownAdmins.join(', ')}` : null);
  // A new group shows a setup card until its admin saves the play days.
  const scheduleReady = hasSavedPlayDays(settings);
  // Nearest session first, so the default tab is the next one coming up.
  const playDays = sortPlayDaysByUpcoming(savedPlayDays);

  const [pickedDay, setActiveDay] = useState<Day | null>(null);
  // Fall back to the first play day if none was picked or it was removed.
  const activeDay: Day = playDays.some(p => p.id === pickedDay) ? pickedDay! : (playDays[0]?.id ?? 'saturday');
  const [activeExtraSession, setActiveExtraSession] = useState<number | null>(null);

  const activeExtraSessions = sortExtraSessionsByDate(extraSessions.filter(s => {
    const [hours, minutes] = s.end_time.split(':').map(Number);
    const [year, month, day] = s.session_date.split('-').map(Number);
    const end = new Date(year, month - 1, day, hours, minutes, 0, 0);
    return !s.cancelled && new Date() < end;
  }));

  useEffect(() => { fetchServerTimeOffset(); }, []);

  const isAdmin = currentUser?.role === 'admin';
  useEnsureEmailSaved();
  return (
    <div className="px-4 pt-4">
      <GroupSetupWizard />


      <BroadcastBanner />
      <QuickSignInOffer />
      <PushNudge />
      {isLoggedIn && isAdmin && <SetupGuide onOpenAdmin={() => setActiveTab('admin')} />}
      {isLoggedIn && <div id="invite-card" className="scroll-mt-24"><InviteCard compact onAddPlayers={isAdmin ? () => setActiveTab('players') : undefined} /></div>}


      {!scheduleReady && (isAdmin ? <div id="setup-playdays" className="scroll-mt-24"><PlayDaysConfig setup /></div> : (
        <div className="neon-card !rounded-2xl mb-3">
          <EmptyState
            icon={CalendarDays}
            className="!py-6"
            title="Sessions are being set up"
            text="Your organiser is choosing the play days. Check back soon."
          />
        </div>
      ))}

      <BalanceCard />
      {adminLine && (
        <div className="flex items-center gap-1.5 text-xs text-slate-400 -mt-1 mb-3 px-1">
          <ShieldCheck size={13} className="text-violet-400 flex-shrink-0" aria-hidden="true" />
          <span className="truncate">{adminLine}</span>
        </div>
      )}

      {/* Session tabs: play days and extra sessions together, in date order. */}
      {(() => {
        const tabs = [
          ...(scheduleReady ? playDays.map(p => ({
            key: `${ymd(getUpcomingSessionDate(p.id))} ${(p.start ?? '').padStart(5, '0')}`, day: p.id as Day, extra: null as null | typeof activeExtraSessions[number],
          })) : []),
          ...activeExtraSessions.map(x => ({
            key: `${x.session_date} ${x.start_time.slice(0, 5).padStart(5, '0')}`, day: null as Day | null, extra: x,
          })),
        ].sort((a, b) => a.key.localeCompare(b.key));
        if (!tabs.length) return <div className="mb-4" />;
        const crowded = tabs.length > 3;
        return (
          <div className={`flex gap-2 mb-4 ${crowded ? 'overflow-x-auto no-scrollbar' : ''}`}>
            {tabs.map(t => {
              const size = `flex-1 min-w-0 ${crowded ? 'min-w-[30%] shrink-0' : ''} py-2 px-2 rounded-xl border transition-all text-center leading-tight`;
              if (t.extra) {
                const x = t.extra;
                const on = activeExtraSession === x.id;
                return (
                  <button key={`x${x.id}`} onClick={() => setActiveExtraSession(x.id)} className={size}
                    style={on
                      ? { background: '#1fb5c4', borderColor: '#1fb5c4', color: '#04191c' }
                      : { background: 'rgba(31,181,196,0.12)', borderColor: 'rgba(45,212,226,0.55)', color: '#67e8f9' }}
                  >
                    <div className="text-sm font-bold truncate">★ {x.title}</div>
                    <div className="text-[10px] font-semibold opacity-80 mt-0.5">
                      {new Date(x.session_date + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
                    </div>
                  </button>
                );
              }
              const d = t.day!;
              const on = activeDay === d && activeExtraSession === null;
              const short = getUpcomingSessionDate(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
              // Full weekday when there's room, short ("Sat") when crowded.
              const label = tabs.length > 2 ? getSessionLabel(d).replace(/^(\w{3})\w*/, '$1') : getSessionLabel(d);
              return (
                <button key={d} onClick={() => { setActiveDay(d); setActiveExtraSession(null); }}
                  className={`${size} ${on
                    ? 'btn-gradient border-transparent text-white shadow-lg shadow-[#7c5cff]/20'
                    : 'bg-white/[0.05] border-violet-400/20 text-slate-400 hover:border-violet-400/40'}`}
                >
                  <div className="text-sm font-semibold truncate">{label}</div>
                  <div className="text-[10px] opacity-70 mt-0.5">{short}</div>
                </button>
              );
            })}
          </div>
        );
      })()}

      {/* Show regular session or extra session */}
      {activeExtraSession === null ? (
        scheduleReady ? <SessionCard day={activeDay} /> : null
      ) : (
        <ExtraSessionCard
          session={activeExtraSessions.find(s => s.id === activeExtraSession)!}
        />
      )}

      <div className="h-6" />

      <div className="h-6" />
    </div>
  );
}
