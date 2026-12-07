// The made-up club a guest sees in demo mode. Every name here is fictional;
// no real member data is bundled. Dates are built from "now" so the demo
// always has an upcoming session, a waitlist and recent history.

import {
  DEFAULT_PLAY_DAYS, wallClockNow, ymd, weekKeyForDate, upcomingSessionDate,
  lastEndedSessionDate, sessionEndAt, cutoffAt, sessionHours, wallToInstantMs, isValidTimeZone,
  ROLL_FORWARD_MS, type PlayDay,
} from '../schedule';
import { DEMO_CLUB, DEMO_PLAYER } from './mode';
import type { Row, Tables } from './client';

/** Fictional members. The first one is the guest ("you"). */
export const DEMO_MEMBERS: { name: string; skill: string; emoji: string | null; admin?: boolean }[] = [
  { name: DEMO_PLAYER, skill: 'I', emoji: '🏸' },
  { name: 'Priya Nair', skill: 'E', emoji: '⚡', admin: true },
  { name: 'Jordan Lee', skill: 'E', emoji: null },
  { name: 'Mateo Garcia', skill: 'I', emoji: '🔥' },
  { name: 'Aisha Khan', skill: 'I', emoji: null },
  { name: 'Ben Okafor', skill: 'E', emoji: '💪' },
  { name: 'Chloe Tremblay', skill: 'B', emoji: null },
  { name: 'Dev Patel', skill: 'I', emoji: '🎯' },
  { name: 'Hana Sato', skill: 'I', emoji: null },
  { name: 'Liam Walsh', skill: 'B', emoji: '🌟' },
  { name: 'Maya Cohen', skill: 'I', emoji: null },
  { name: 'Noah Kim', skill: 'E', emoji: '🚀' },
  { name: 'Zara Ahmed', skill: 'B', emoji: null },
  { name: 'Leo Rossi', skill: 'I', emoji: null },
];

const COURT_RATE_PER_HOUR = 22.7; // per court
const DAY_MS = 24 * 60 * 60 * 1000;

const pid = (i: number) => `d0000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
const uid = (prefix: number, i: number) => `d${String(prefix).padStart(7, '0')}-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
const round2 = (n: number) => Math.round(n * 100) / 100;

function deviceTimeZone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return tz && isValidTimeZone(tz) ? tz : 'America/Vancouver';
  } catch { return 'America/Vancouver'; }
}

export function buildDemoTables(nowMs: number = Date.now()): Tables {
  const tz = deviceTimeZone();
  const now = wallClockNow(tz, nowMs);
  const iso = (wall: Date) => new Date(wallToInstantMs(wall, tz)).toISOString();
  const names = DEMO_MEMBERS.map(m => m.name);
  const idOf = (name: string) => pid(names.indexOf(name));
  const playDays: PlayDay[] = DEFAULT_PLAY_DAYS.map(d => ({ ...d }));
  const courtsFor: Record<string, number[]> = { saturday: [1, 2, 3], wednesday: [1, 2] };

  // ── Members ──
  const players: Row[] = DEMO_MEMBERS.map((m, i) => ({
    id: pid(i),
    name: m.name,
    skill: m.skill,
    email: null,
    role: m.admin ? 'admin' : 'player',
    has_pin: true,
    pin_length: 4,
    emoji: m.emoji,
    archived: false,
    shirt_size: null,
    avatar_url: null,
    created_at: new Date(nowMs - 120 * DAY_MS).toISOString(),
  }));

  // ── Settings ──
  const settings: Row[] = Object.entries({
    club_name: DEMO_CLUB,
    club_location: 'Your city',
    club_timezone: tz,
    // Saved play days, so the demo shows sessions (a group without them shows
    // the "being set up" card).
    play_days: JSON.stringify(DEFAULT_PLAY_DAYS),
    court_rate: String(COURT_RATE_PER_HOUR),
    courts_saturday: JSON.stringify(courtsFor.saturday),
    courts_wednesday: JSON.stringify(courtsFor.wednesday),
    fund_manager: 'Priya Nair',
    payment_recipient_name: 'Priya Nair',
    payment_methods: JSON.stringify([
      { type: 'interac', handle: 'fund@demo-shuttle.example', payee: 'Priya Nair' },
      { type: 'paypal', handle: 'demoshuttleclub', payee: 'Priya Nair' },
      { type: 'cash', handle: 'At the court', payee: 'Priya Nair' },
    ]),
    treasurer: 'Treasurer',
    low_balance_threshold: '20',
    min_vote_balance: '0',
  }).map(([key, value], i) => ({ id: uid(1, i), key, value, updated_at: new Date(nowMs).toISOString() }));

  // ── Upcoming sessions: RSVPs, a waitlist and a guest ──
  const rsvps: Row[] = [];
  const guests: Row[] = [];
  const lineups: Record<string, { going: string[]; skip: string[] }> = {
    // Sam hasn't answered Saturday yet, so a guest can try "I'm in".
    saturday: { going: names.filter(n => n !== DEMO_PLAYER).slice(0, 10), skip: ['Leo Rossi'] },
    // Two courts (8 spots) and 10 going: the last two are on the waitlist.
    // Sam hasn't answered either, so a guest always has a vote to try.
    wednesday: {
      going: ['Jordan Lee', 'Priya Nair', 'Ben Okafor', 'Noah Kim', 'Hana Sato', 'Dev Patel', 'Aisha Khan', 'Maya Cohen', 'Zara Ahmed', 'Liam Walsh'],
      skip: ['Chloe Tremblay'],
    },
  };
  playDays.forEach(pd => {
    const date = upcomingSessionDate(pd, now, ROLL_FORWARD_MS);
    const week = weekKeyForDate(date);
    const lineup = lineups[pd.id] ?? { going: [], skip: [] };
    const opened = new Date(cutoffAt(date, pd).getTime() - 4 * DAY_MS);
    // Votes trickle in during the day (9 AM to 9 PM), a few each day.
    const voteAt = (i: number) => {
      const day = new Date(opened.getFullYear(), opened.getMonth(), opened.getDate() + Math.floor(i / 4));
      const t = new Date(day.getFullYear(), day.getMonth(), day.getDate(), 9 + (i % 4) * 3, (i * 17) % 60);
      return iso(new Date(Math.min(t.getTime(), now.getTime() - (20 - i) * 60 * 1000)));
    };
    [...lineup.going.map(n => [n, 'going']), ...lineup.skip.map(n => [n, 'skip'])].forEach(([name, status], i) => {
      rsvps.push({
        id: uid(2, rsvps.length), week, day: pd.id, player_name: name, status,
        hours: null, voted_at: voteAt(i), created_at: voteAt(i),
      });
    });
    if (pd.id === 'saturday') {
      guests.push({
        id: uid(3, guests.length), week, day: pd.id, brought_by: 'Jordan Lee',
        friends: JSON.stringify([{ name: 'Ravi', level: 'I' }]), created_at: voteAt(12),
      });
    }
  });

  // ── History: the last three weeks of each play day ──
  const completed: Row[] = [];
  const attendance: Row[] = [];
  const transactions: Row[] = [];
  let txn = 0;
  const addTxn = (name: string, type: string, amount: number, note: string, at: string, sessionId: string | null = null) => {
    transactions.push({
      id: uid(4, txn++), player_id: idOf(name), type, amount: round2(amount),
      session_id: sessionId, misc_charge_id: null, note, created_at: at,
    });
  };

  // Everyone topped up when they joined; a few topped up again later.
  names.forEach((n, i) => {
    const amount = [100, 80, 120, 60, 100, 80, 60, 100, 80, 60, 100, 120, 40, 80][i] ?? 80;
    addTxn(n, 'top_up', amount, 'Payment Deposit Confirmed by Admin', new Date(nowMs - (40 - i) * DAY_MS).toISOString());
  });
  ['Priya Nair', 'Noah Kim', 'Hana Sato'].forEach((n, i) =>
    addTxn(n, 'top_up', 50, 'Payment Deposit Confirmed by Admin', new Date(nowMs - (10 + i) * DAY_MS).toISOString()));

  let sessionId = 1;
  const rotation = (seed: number, count: number) => {
    const list = [...names];
    for (let i = list.length - 1; i > 0; i--) {
      const j = (seed * 7 + i * 13) % (i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    // The guest always played, so their wallet shows charges.
    const picked = list.filter(n => n !== DEMO_PLAYER).slice(0, count - 1);
    return [DEMO_PLAYER, ...picked];
  };
  playDays.forEach((pd, dayIdx) => {
    const last = lastEndedSessionDate(pd, now);
    for (let w = 2; w >= 0; w--) {
      const date = new Date(last.getFullYear(), last.getMonth(), last.getDate() - 7 * w);
      const week = weekKeyForDate(date);
      const sessionDate = ymd(date);
      const courts = courtsFor[pd.id] ?? [1, 2];
      const count = courts.length * 4 - (w % 2);
      const played = rotation(dayIdx * 10 + w, count);
      const hours = sessionHours(pd);
      const ratePerCourt = COURT_RATE_PER_HOUR * hours;
      const total = round2(courts.length * ratePerCourt);
      const perPerson = round2(total / played.length);
      const endedAt = iso(sessionEndAt(date, pd));
      const id = sessionId++;
      completed.push({
        id, week, day: pd.id, session_date: sessionDate, players: played, guests: [],
        courts, courts_count: courts.length, rate_per_court: ratePerCourt, session_hours: hours,
        player_hours: null, total_cost: total, players_count: played.length, per_person: perPerson,
        auto_deducted: true, is_extra: false, hours: null, created_at: endedAt,
      });
      played.forEach(n => {
        attendance.push({ id: uid(5, attendance.length), week, day: pd.id, player_name: n, created_at: endedAt });
        addTxn(n, 'match_charge', -perPerson, `Match — ${sessionDate} · ${pd.id} (${week})`, endedAt, String(id));
      });
    }
  });

  // ── Birdies bought by the fund holder, shared by everyone ──
  const birdieTotal = 84;
  const birdieAt = new Date(nowMs - 16 * DAY_MS).toISOString();
  const miscCharges: Row[] = [{
    id: uid(9, 0), total_amount: birdieTotal, per_player_amount: round2(birdieTotal / names.length),
    note: 'Birdies: 6 tubes', category: 'birdies', paid_by: null, created_by: idOf('Priya Nair'), created_at: birdieAt,
  }];
  names.forEach(n => {
    transactions.push({
      id: uid(4, txn++), player_id: idOf(n), type: 'misc_charge', amount: -round2(birdieTotal / names.length),
      session_id: null, misc_charge_id: uid(9, 0), note: 'Birdies: 6 tubes', created_at: birdieAt,
    });
  });

  // ── An extra session next Friday ──
  const friday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + ((5 - now.getDay() + 7) % 7 || 7));
  const extraCutoff = `${ymd(new Date(friday.getFullYear(), friday.getMonth(), friday.getDate() - 1))}T18:00`;
  const extraSessions: Row[] = [{
    id: 1, title: 'Friday Night Smash', session_date: ymd(friday), start_time: '19:00', end_time: '21:00',
    courts: [1, 2], cutoff_time: extraCutoff, cancelled: false, created_by: 'Priya Nair',
    created_at: new Date(nowMs - 2 * DAY_MS).toISOString(), auto_deducted: false, locked: false,
    per_person: null, total_cost: null, players_count: null,
  }];
  const extraRsvps: Row[] = ['Priya Nair', 'Noah Kim', 'Mateo Garcia', 'Aisha Khan', 'Ben Okafor'].map((n, i) => ({
    id: i + 1, session_id: 1, player_name: n, status: 'going', guests: null,
    created_at: new Date(nowMs - (30 - i) * 60 * 60 * 1000).toISOString(),
  }));

  // ── Money the club has paid and received ──
  const courtPayments: Row[] = [
    { id: uid(6, 0), amount: 908, hours_purchased: 40, paid_by: null, paid_at: ymd(new Date(now.getTime() - 45 * DAY_MS)), note: 'Court booking: 40 hours', session_id: null, created_at: new Date(nowMs - 45 * DAY_MS).toISOString() },
    { id: uid(6, 1), amount: 454, hours_purchased: 20, paid_by: null, paid_at: ymd(new Date(now.getTime() - 8 * DAY_MS)), note: 'Court booking: 20 hours', session_id: null, created_at: new Date(nowMs - 8 * DAY_MS).toISOString() },
  ];
  const payments: Row[] = [
    { id: uid(7, 0), player_name: 'Mateo Garcia', amount: 50, status: 'pending', confirmed_by: null, confirmed_at: null, created_at: new Date(nowMs - 5 * 60 * 60 * 1000).toISOString() },
    { id: uid(7, 1), player_name: 'Noah Kim', amount: 50, status: 'confirmed', confirmed_by: 'Priya Nair', confirmed_at: new Date(nowMs - 10 * DAY_MS).toISOString(), created_at: new Date(nowMs - 11 * DAY_MS).toISOString() },
  ];

  // ── Cup winners board ──
  const month = (back: number) => {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  };
  const winners: Row[] = [
    {
      id: uid(8, 0), tournament_name: 'Autumn Doubles Cup', played_month: month(1), played_on: null, format: 'doubles',
      champions: ['Ben Okafor', 'Hana Sato'], runners_up: ['Priya Nair', 'Dev Patel'], third_place: ['Noah Kim', DEMO_PLAYER],
      final_score: '21-17, 19-21, 21-15', participants: names.slice(0, 12), added_by: 'Priya Nair',
      champions_photo: null, runners_up_photo: null, third_place_photo: null, group_photo: null,
      created_at: new Date(nowMs - 25 * DAY_MS).toISOString(),
    },
    {
      id: uid(8, 1), tournament_name: 'Summer Singles Open', played_month: month(4), played_on: null, format: 'singles',
      champions: ['Jordan Lee'], runners_up: ['Noah Kim'], third_place: ['Aisha Khan'],
      final_score: '21-18, 21-19', participants: names.slice(1, 11), added_by: 'Priya Nair',
      champions_photo: null, runners_up_photo: null, third_place_photo: null, group_photo: null,
      created_at: new Date(nowMs - 110 * DAY_MS).toISOString(),
    },
  ];

  const broadcasts: Row[] = [{
    id: 1,
    content: `👋 Welcome to ${DEMO_CLUB}! You're Sam, a sample member. Tap "I'm coming" on an open session, check your balance in Wallet, and see past winners under Play.`,
    sent_by: 'Priya Nair',
    created_at: new Date(nowMs - 60 * 1000).toISOString(),
  }];

  return {
    players,
    settings,
    rsvps,
    guests,
    attendance,
    completed_sessions: completed,
    transactions,
    payments,
    player_transfers: [],
    court_payments: courtPayments,
    misc_charges: miscCharges,
    extra_sessions: extraSessions,
    extra_session_rsvps: extraRsvps,
    extra_session_guests: [],
    tournaments: [],
    tournament_teams: [],
    tournament_matches: [],
    tournament_winners: winners,
    broadcast_messages: broadcasts,
    warmup_exercises: WARMUPS.map(([name, body_part, gif], i) => ({
      id: uid(9, i), sort_order: i + 1, name, body_part, duration_sec: 30, gif_path: gif,
    })),
  };
}

// Generic warm-up routine (exercise names and the public GIF file names).
const WARMUPS: [string, string, string][] = [
  ['Arm Circles', 'shoulder', '01-arm-circles.gif'],
  ['Wrist Rotations', 'hand', '02-wrist-rotations.gif'],
  ['Forward Lunge', 'leg', '03-forward-lunge.gif'],
  ['Side Shuffles', 'feet', '04-side-shuffles.gif'],
  ['Split-Step Hops', 'feet', '05-split-step-hops.gif'],
  ['Calf Raises', 'leg', '06-calf-raises.gif'],
  ['Leg Swings', 'leg', '07-leg-swings.gif'],
  ['High Knees', 'cardio', '08-high-knees.gif'],
  ['Shadow Footwork', 'feet', '09-shadow-footwork.gif'],
  ['Torso Twists', 'core', '10-torso-twists.gif'],
  ['Skipping', 'cardio', '11-skipping.gif'],
  ['Shoulder Stretch', 'shoulder', '12-shoulder-stretch.gif'],
  ['Hip Circles', 'hip', '16-hip-circles.gif'],
  ['Bodyweight Squats', 'leg', '19-bodyweight-squats.gif'],
  ['Hamstring Stretch', 'leg', '20-hamstring-stretch.gif'],
  ['Quad Stretch', 'leg', '21-quad-stretch.gif'],
  ['Ankle Circles', 'feet', '28-ankle-circles.gif'],
  ['Glute Bridges', 'hip', '32-glute-bridges.gif'],
];
