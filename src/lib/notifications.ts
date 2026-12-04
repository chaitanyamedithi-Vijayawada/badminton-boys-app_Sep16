import { currentSession, functionHeaders } from './auth';
import { getClubId } from './clubScope';
import { getSessionLabel } from './cutoff';
import type { AlertKind } from './alertPrefs';
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string;

async function postNotification(body: Record<string, unknown>) {
  try {
    await fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
      method: 'POST',
      headers: await functionHeaders(),
      body: JSON.stringify(body),
    });
  } catch (e) {
    console.log('Push error:', e);
  }
}

async function sendPush(title: string, message: string, adminOnly = false) {
  const body: Record<string, unknown> = {
    headings: { en: title },
    contents: { en: message },
  };
  // The server sends it to this club only (club from the X-Club-Id header).
  // filters / included_segments: the same target for an older server.
  body.to = adminOnly ? { admins: true } : { club: true };
  if (adminOnly) body.filters = [{ field: 'tag', key: 'is_admin', relation: '=', value: 'true' }];
  else body.included_segments = ['All'];
  await postNotification(body);
}

// Targeted push to a single player in this club. The server finds their
// login and reaches the devices they signed in on.
// `kind` lets the server skip players who turned that alert off.
async function sendPushToPlayer(playerName: string, title: string, message: string, kind?: AlertKind) {
  await postNotification({
    headings: { en: title },
    contents: { en: message },
    ...(kind ? { kind } : {}),
    to: { player_name: playerName },
    filters: [{ field: 'tag', key: 'player_name', relation: '=', value: playerName }],
  });
}

// Notify a player who just moved off the waitlist into an accepted spot.
export async function notifyWaitlistPromoted(playerName: string, day: string) {
  const label = getSessionLabel(day);
  await sendPushToPlayer(
    playerName,
    "🏸 You're in!",
    `A spot opened up — you're off the waitlist for ${label}'s session.`,
    'waitlist',
  );
}

// Notify a player who got bumped from an accepted spot back onto the waitlist
// (e.g. a court closed when the lineup shrank).
export async function notifyWaitlistDemoted(playerName: string, day: string) {
  const label = getSessionLabel(day);
  await sendPushToPlayer(
    playerName,
    '📋 Moved to the waitlist',
    `${label}'s lineup changed and a court closed — you're back on the waitlist for now.`,
    'waitlist',
  );
}

export async function notifyRsvp(playerName: string, day: string, status: 'going' | 'skip', totalGoing: number) {
  const dayLabel = getSessionLabel(day);
  if (status === 'going') {
    await sendPush(
      `🏸 ${playerName} is joining ${dayLabel}!`,
      `${totalGoing} player${totalGoing !== 1 ? 's' : ''} going so far`,
      true
    );
  } else {
    await sendPush(
      `❌ ${playerName} cancelled for ${dayLabel}`,
      `${totalGoing} player${totalGoing !== 1 ? 's' : ''} still going`,
      true
    );
  }
}

// Tell everyone a tournament's winners are up on the Cup tab.
export async function notifyTournamentWinners(tournamentName: string, winners: string[]) {
  const names = winners.join(' & ');
  await sendPush(
    `🏆 ${tournamentName} winners`,
    `Congrats ${names}! See the results and the leaderboard in the Cup tab.`,
  );
}

export async function notifyBroadcast(message: string, sentBy: string) {
  await sendPush(`📢 ${sentBy}`, message);
}

export async function notifySessionComplete(params: {
  day: string;
  week: string;
  perPerson: number;
  totalCost: number;
  courtsCount: number;
  players: { name: string; oldBalance: number; newBalance: number; guestCount?: number }[];
}) {
  const dayLabel = params.day.charAt(0).toUpperCase() + params.day.slice(1);
  const totalCount = params.players.length;
  const fmt = (n: number) => (n < 0 ? `-$${Math.abs(n).toFixed(2)}` : `$${n.toFixed(2)}`);

  const promises = params.players.map(async p => {
    const guestNote = p.guestCount ? ` +${p.guestCount} guest` : '';
    const deducted = p.oldBalance - p.newBalance;
    const body = `−$${deducted.toFixed(2)}${guestNote} | ${fmt(p.oldBalance)} → ${fmt(p.newBalance)} | ${totalCount} players, ${params.courtsCount} court${params.courtsCount !== 1 ? 's' : ''}`;
    return fetch(`${SUPABASE_URL}/functions/v1/send-notification`, {
      method: 'POST',
      headers: await functionHeaders(),
      body: JSON.stringify({
        headings: { en: `🏸 ${dayLabel} session done!` },
        contents: { en: body },
        kind: 'payment',
        to: { player_name: p.name },
        filters: [{ field: 'tag', key: 'player_name', relation: '=', value: p.name }],
      }),
    }).catch(() => {});
  });

  await Promise.all(promises);
}

export async function sendSessionEmail(params: {
  day: string;
  week: string;
  sessionDate: string;
  sessionTime: string;
  hoursPlayed: number;
  courtsCount: number;
  playersCount: number;
  perPerson: number;
  allPlayerNames: string[];
  players: { name: string; email: string; oldBalance: number; newBalance: number; guestCount: number }[];
}): Promise<{ sent: number; failed: number; eligible: number }> {
  const withEmail = params.players.filter(p => p.email);
  let sent = 0;
  let failed = 0;

  const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

  // Resend's free tier allows only 5 requests/second. Sending every email at
  // once (Promise.all) tripped that limit (429 "rate_limit_exceeded") and only
  // the first ~5 got through. Instead we send in small bursts with a pause
  // between them, and retry any that still come back rate-limited.
  const CHUNK_SIZE = 4;     // emails per burst (kept under the 5/sec cap)
  const GAP_MS = 1200;      // pause between bursts
  const MAX_PASSES = 3;     // retry rate-limited ones a few times

  type SessionPlayer = (typeof withEmail)[number];

  // Sends one email. Returns 'ok' | 'rate' (hit the rate limit) | 'fail'.
  const postOne = async (p: SessionPlayer): Promise<'ok' | 'rate' | 'fail'> => {
    const totalDeducted = (1 + p.guestCount) * params.perPerson;
    try {
      const res = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
        method: 'POST',
        headers: await functionHeaders(),
        body: JSON.stringify({
          type: 'session',
          to: p.email,
          playerName: p.name,
          day: params.day,
          week: params.week,
          sessionDate: params.sessionDate,
          sessionTime: params.sessionTime,
          hoursPlayed: params.hoursPlayed,
          courtsCount: params.courtsCount,
          playersCount: params.playersCount,
          perPerson: params.perPerson,
          guestCount: p.guestCount,
          totalDeducted,
          oldBalance: p.oldBalance,
          newBalance: p.newBalance,
          allPlayers: params.allPlayerNames,
        }),
      });
      if (res.ok) return 'ok';
      const err = await res.json().catch(() => ({})) as {
        name?: string; statusCode?: number;
        detail?: { name?: string; statusCode?: number };
      };
      // send-email surfaces a Resend 429 as a 502 with the detail attached.
      const isRate =
        res.status === 429 ||
        err?.statusCode === 429 || err?.name === 'rate_limit_exceeded' ||
        err?.detail?.statusCode === 429 || err?.detail?.name === 'rate_limit_exceeded';
      if (isRate) { console.warn('sendSessionEmail rate-limited for', p.name); return 'rate'; }
      console.warn('sendSessionEmail failed for', p.name, res.status, err);
      return 'fail';
    } catch (e) {
      console.warn('sendSessionEmail error for', p.name, e);
      return 'fail';
    }
  };

  // Sends a queue in throttled bursts; returns the ones that were rate-limited.
  const runQueue = async (queue: SessionPlayer[]): Promise<SessionPlayer[]> => {
    const rateLimited: SessionPlayer[] = [];
    for (let i = 0; i < queue.length; i += CHUNK_SIZE) {
      const batch = queue.slice(i, i + CHUNK_SIZE);
      const results = await Promise.all(batch.map(postOne));
      results.forEach((r, idx) => {
        if (r === 'ok') sent++;
        else if (r === 'fail') failed++;
        else rateLimited.push(batch[idx]);
      });
      if (i + CHUNK_SIZE < queue.length) await sleep(GAP_MS);
    }
    return rateLimited;
  };

  let queue = withEmail;
  for (let pass = 0; pass < MAX_PASSES && queue.length > 0; pass++) {
    if (pass > 0) await sleep(GAP_MS * 2); // back off before retrying
    queue = await runQueue(queue);
  }
  // Anything still rate-limited after all retries counts as failed.
  queue.forEach(p => console.warn('sendSessionEmail gave up (rate limit) for', p.name));
  failed += queue.length;

  return { sent, failed, eligible: withEmail.length };
}

// Who this device is, for pushes: the login (auth user id, the same in every
// club the person joins) plus per-club tags for club-wide and admin pushes.
// player_name / is_admin stay for older server code during the switch.
async function applyPushIdentity(OneSignal: OneSignalInstance, playerName: string, adminNames: string[]) {
  const userId = (await currentSession())?.user?.id;
  await OneSignal.login(userId ?? playerName);
  const isAdmin = adminNames.includes(playerName);
  await OneSignal.User.addTag('player_name', playerName);
  await OneSignal.User.addTag('is_admin', isAdmin ? 'true' : 'false');
  const club = getClubId();
  if (club) {
    await OneSignal.User.addTag(`club_${club}`, '1');
    if (isAdmin) await OneSignal.User.addTag(`admin_${club}`, '1');
    else await OneSignal.User.removeTag?.(`admin_${club}`);
  }
}

export function registerPlayerForNotifications(playerName: string, adminNames: string[]) {
  const w = window as Window & { OneSignalDeferred?: ((os: OneSignalInstance) => Promise<void>)[] };
  if (!w.OneSignalDeferred) return;
  w.OneSignalDeferred.push(async (OneSignal: OneSignalInstance) => {
    try {
      await applyPushIdentity(OneSignal, playerName, adminNames);
    } catch (e) {
      console.log('OneSignal register error:', e);
    }
  });
}

interface OneSignalInstance {
  login(id: string): Promise<void>;
  User: {
    addTag(key: string, value: string): Promise<void>;
    removeTag?(key: string): Promise<void>;
    PushSubscription?: {
      optedIn?: boolean;
      optIn(): Promise<void>;
      addEventListener(event: 'change', cb: (ev: unknown) => void): void;
      removeEventListener(event: 'change', cb: (ev: unknown) => void): void;
    };
  };
  Notifications?: {
    permission: boolean;
    permissionNative?: NotificationPermission;
    isPushSupported?(): boolean;
    requestPermission(): Promise<void>;
    addEventListener(event: 'permissionChange', cb: (granted: boolean) => void): void;
    removeEventListener(event: 'permissionChange', cb: (granted: boolean) => void): void;
  };
}

// ── Per-device push status (for the Profile "Notifications" indicator) ────────
// 'on'          = permission granted AND opted in on this device
// 'off'         = can subscribe but hasn't (default permission / opted out)
// 'blocked'     = browser permission denied — can't re-prompt, must fix in settings
// 'unavailable' = push unsupported here (e.g. iOS Safari tab before Home-Screen install)
export type PushStatus = 'on' | 'off' | 'blocked' | 'unavailable';

// Run a function once OneSignal is ready, resolving null if the SDK never loads
// (push is strictly optional — the app must work without it).
function withOneSignal<T>(fn: (os: OneSignalInstance) => Promise<T> | T): Promise<T | null> {
  return new Promise((resolve) => {
    const w = window as Window & { OneSignalDeferred?: ((os: OneSignalInstance) => Promise<void> | void)[] };
    if (!w.OneSignalDeferred) { resolve(null); return; }
    let settled = false;
    const done = (v: T | null) => { if (!settled) { settled = true; resolve(v); } };
    w.OneSignalDeferred.push(async (OneSignal) => {
      try { done(await fn(OneSignal)); } catch { done(null); }
    });
    // Safety net: if OneSignal never initializes, don't hang the caller.
    setTimeout(() => done(null), 4000);
  });
}

export async function getPushStatus(): Promise<PushStatus> {
  const status = await withOneSignal<PushStatus>((OneSignal) => {
    const N = OneSignal.Notifications;
    if (N?.isPushSupported && !N.isPushSupported()) return 'unavailable';
    if (N?.permissionNative === 'denied') return 'blocked';
    const optedIn = OneSignal.User?.PushSubscription?.optedIn;
    if (optedIn === true && N?.permission === true) return 'on';
    return 'off';
  });
  return status ?? 'unavailable';
}

// Prompt + opt in, then re-apply the identity tags so the new subscription is
// immediately targetable by player_name (same tags registerPlayerForNotifications sets).
export async function enablePush(playerName: string, adminNames: string[]): Promise<PushStatus> {
  await withOneSignal(async (OneSignal) => {
    await OneSignal.Notifications?.requestPermission();
    await OneSignal.User?.PushSubscription?.optIn();
    await applyPushIdentity(OneSignal, playerName, adminNames);
  });
  return getPushStatus();
}

// Fire `cb` whenever permission or subscription state changes. Returns an
// unsubscribe function.
export function onPushStatusChange(cb: () => void): () => void {
  let unsub = () => {};
  const w = window as Window & { OneSignalDeferred?: ((os: OneSignalInstance) => Promise<void> | void)[] };
  if (!w.OneSignalDeferred) return unsub;
  w.OneSignalDeferred.push((OneSignal) => {
    try {
      const h = () => cb();
      OneSignal.Notifications?.addEventListener?.('permissionChange', h);
      OneSignal.User?.PushSubscription?.addEventListener?.('change', h);
      unsub = () => {
        try {
          OneSignal.Notifications?.removeEventListener?.('permissionChange', h);
          OneSignal.User?.PushSubscription?.removeEventListener?.('change', h);
        } catch { /* ignore */ }
      };
    } catch { /* ignore */ }
  });
  return () => unsub();
}

export async function notifyTransferSubmitted(playerName: string, amount: number) {
  await sendPush(
    '💸 Payment Notification',
    `${playerName} sent $${amount.toFixed(2)} via Interac — please confirm`,
    true
  );
}

// Push to the player when an admin confirms their payment or transfer.
export async function notifyPaymentConfirmedPush(playerName: string, amount: number, newBalance: number) {
  const bal = newBalance < 0 ? `-$${Math.abs(newBalance).toFixed(2)}` : `$${newBalance.toFixed(2)}`;
  await sendPushToPlayer(
    playerName,
    '✅ Payment confirmed',
    `$${amount.toFixed(2)} added to your wallet. New balance: ${bal}.`,
    'payment',
  );
}

export async function notifyTopUpConfirmed(params: {
  to: string;
  playerName: string;
  amount: number;
  oldBalance: number;
  newBalance: number;
  confirmedBy: string;
  note?: string;
}): Promise<boolean> {
  console.log('notifyTopUpConfirmed called for:', params.playerName, params.to);
  if (!params.to) {
    console.warn('notifyTopUpConfirmed: no email address, skipping');
    return false;
  }
  try {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/send-email`, {
      method: 'POST',
      headers: await functionHeaders(),
      body: JSON.stringify({
        type: 'topup',
        to: params.to,
        playerName: params.playerName,
        amount: params.amount,
        oldBalance: params.oldBalance,
        newBalance: params.newBalance,
        confirmedBy: params.confirmedBy,
        note: params.note,
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      console.warn('notifyTopUpConfirmed failed:', res.status, err);
      return false;
    }
    return true;
  } catch (e) {
    console.warn('notifyTopUpConfirmed error:', e);
    return false;
  }
}
