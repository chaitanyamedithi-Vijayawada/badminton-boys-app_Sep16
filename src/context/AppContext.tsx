// @refresh reset
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { useLiveTables } from '../lib/realtime';
import { registerNativePush } from '../lib/nativePush';
import { loginWithPasskey, prepareEnableAdminPasskey, unlockAdminWithPasskey, type PreparedPasskey } from '../lib/passkeys';
import { loadBalanceMap } from '../lib/balances';
import { fetchAllRows } from '../lib/fetchAll';
import { supabase, DEMO_MODE } from '../lib/supabase';
import { exitDemo } from '../lib/demo/mode';
import type { Session } from '@supabase/supabase-js';
import { adoptSession, authClient, currentSession, hasStoredSession, invokeFunction, resolveClub, signOut } from '../lib/auth';
import { getClubId, preferredClubId, setClubId, type Membership } from '../lib/clubScope';
import { saveSnapshot, loadSnapshot, clearSnapshots, isOffline, setLastSync } from '../lib/offlineCache';
import { COLORS, makeInitials, getUpcomingSessionWeekKey, getCompletedWeekKey, parseCourtSplit } from '../lib/constants';
import { getPacificNow, isExtraSessionEnded, applyClubSchedule, getPlayDays, getPlayDay, defaultSessionHours } from '../lib/cutoff';
import { sessionEndAt, sessionDateForWeek, sessionDateStringForWeek, formatTimeRange, type PlayDay } from '../lib/schedule';
import { computeSessionCost, computePerPerson, computeFinalizeCharges, computeAdjustedCharges } from '../lib/sessionMath';
import { readPaymentConfig, applyPaymentRules, splitEqually, skipDropIns, dropInNamesOf, isDropIn } from '../lib/payments';
import { notifySessionComplete, sendSessionEmail, registerPlayerForNotifications } from '../lib/notifications';
import { computeWaitlist, BASE_PER_COURT, type Attendee } from '../lib/waitlist';
import { readAlertPrefs } from '../lib/alertPrefs';
import { loadEmailMap, loadEmailMapByName } from '../lib/emails';
import type {
  Player, Day, RsvpData, GuestData, GuestEntry, CourtData, AttendanceRecord,
  CompletedSession, Payment, PlayerTransfer, CourtPayment, MiscExpense,
  FinanceHistoryEntry, ExtraSession, ExtraSessionRsvp, ExtraSessionGuest, TabId,
} from '../types';

interface AppContextValue {
  // Auth / identity
  myName: string;
  setMyName: (name: string) => void;
  currentUser: { id?: string; name?: string; role?: string } | null;
  /** Current admins, from the server's admin list (mirrored in players.role). */
  adminNames: string[];

  // UI
  activeTab: TabId;
  setActiveTab: (tab: TabId) => void;
  hiddenTabs: TabId[];
  toggleTabVisibility: (tab: TabId) => void;
  showNamePicker: boolean;
  setShowNamePicker: (v: boolean) => void;
  dataReady: boolean;
  fontSize: number;
  toast: { visible: boolean; message: string };
  showToast: (msg: string) => void;
  refreshTab: () => Promise<void>;

  // Admin PIN
  pinVerified: boolean;
  verifyAdminPin: () => boolean;
  /**
   * Run an admin write on someone else's rows. Asks for the admin PIN when
   * admin mode is locked; if the server still matches no rows (its 12 h
   * unlock ran out), asks again and retries once. True when a row changed.
   */
  adminWrite: (run: () => PromiseLike<{ data: unknown[] | null; error: unknown }>) => Promise<boolean>;
  submitPin: (pin: string) => Promise<boolean>;
  changeAdminPin: (newPin: string) => Promise<boolean>;
  /** Unlock admin mode with Face ID (call from a tap, after prepareAdminUnlock). */
  unlockAdminWithFaceId: (prep: PreparedPasskey) => Promise<'ok' | 'cancelled' | 'failed' | 'none'>;
  /** True when the admin PIN was typed in this app session (needed to turn on Face ID unlock). */
  adminPinKnown: () => boolean;
  /** Challenge to turn on Face ID admin unlock, using the admin PIN typed this session. */
  prepareAdminFaceIdSetup: () => Promise<PreparedPasskey | null>;

  // Player PIN login
  isLoggedIn: boolean;
  /** Clubs this login belongs to (null: logged out, demo, or no clubs yet). */
  memberships: Membership[] | null;
  loginWithPin: (name: string, pin: string) => Promise<boolean>;
  loginWithFaceId: (prep: PreparedPasskey) => Promise<'ok' | 'cancelled' | 'failed' | 'none'>;
  setupPin: (name: string, pin: string, currentPin?: string) => Promise<void>;
  resetPlayerPin: (playerId: string) => Promise<void>;
  /** Forgot PIN: emails a code if the player has an email on file. */
  requestPinReset: (name: string) => Promise<PinCodeResult>;
  /** First PIN: emails a code when the player has an email on file. */
  startPinSetup: (name: string) => Promise<PinCodeResult & { codeRequired?: boolean }>;
  /** Emailed code + new PIN → PIN saved and logged in. */
  confirmPinReset: (name: string, code: string, newPin: string) => Promise<'ok' | 'bad_code' | 'error'>;
  logout: () => void;

  // Players & wallets
  players: Player[];
  setPlayers: React.Dispatch<React.SetStateAction<Player[]>>;
  loadPlayers: () => Promise<void>;
  handleSettleAndArchive: (playerName: string) => Promise<void>;
  handleUnarchivePlayer: (playerName: string) => Promise<void>;
  loadWallets: () => Promise<void>;

  // Settings
  settings: Record<string, string>;
  loadSettings: () => Promise<void>;

  // RSVP / sessions
  rsvpData: RsvpData;
  guestData: GuestData;
  setGuestData: React.Dispatch<React.SetStateAction<GuestData>>;
  courtData: CourtData;
  setCourtData: React.Dispatch<React.SetStateAction<CourtData>>;
  ratePerCourt: number;
  setRatePerCourt: (rate: number) => void;
  loadRSVPs: () => Promise<void>;
  rsvpTimestamps: Partial<Record<Day, Record<string, string>>>;
  rsvpHours: Partial<Record<Day, Record<string, number>>>;
  /** The club's weekly play days, in display order (from the play_days setting). */
  playDays: PlayDay[];
  handleSetRsvpHours: (day: Day, playerName: string, hours: number) => Promise<void>;

  // Attendance & history
  attendanceData: AttendanceRecord[];
  loadAttendance: () => Promise<void>;

  // Completed sessions
  completedSessions: CompletedSession[];
  loadCompletedSessions: () => Promise<void>;
  completeSession: (day: Day, totalCostOverride?: number) => Promise<void>;
  handleUpdateSessionPlayerHours: (
    completedSessionId: string | number,
    playerHours: Record<string, number>,
    sessionData: {
      players: string[];
      guests: { name: string; brought_by?: string }[];
      totalCost: number;
      sessionHours: number;
      sortDate: string;
      day: string;
    }
  ) => Promise<void>;
  handleUpdateSessionCourts: (
    completedSessionId: string | number,
    newCourtCount: number,
    sessionData: {
      players: string[];
      guests: { name: string; brought_by?: string }[];
      sessionHours: number;
      ratePerCourt: number;
      playerHours?: Record<string, number>;
      currentCourts?: number[];
      sortDate: string;
      day: string;
    }
  ) => Promise<void>;
  handleSendSessionEmails: (day: Day) => Promise<void>;
  handleSendExtraSessionEmails: (sessionId: number) => Promise<void>;
  handleToggleExtraSessionLock: (id: number, locked: boolean) => Promise<void>;
  completeExtraSession: (sessionId: number, totalCostOverride?: number) => Promise<void>;

  // Payments
  pendingPayments: Payment[];
  loadPendingPayments: () => Promise<void>;
  confirmedPayments: Payment[];

  // Player transfers
  playerTransfers: PlayerTransfer[];
  loadPlayerTransfers: () => Promise<void>;

  // Finance
  courtPayments: CourtPayment[];
  miscExpenses: MiscExpense[];
  loadMiscExpenses: () => Promise<void>;
  financeHistory: FinanceHistoryEntry[];
  loadFinanceHistory: () => Promise<void>;
  remainingFunds: number;
  remainingHours: number;
  activePlayerCount: number;

  // Extra sessions
  extraSessions: ExtraSession[];
  loadExtraSessions: () => Promise<void>;
  extraSessionRsvps: ExtraSessionRsvp[];
  loadExtraSessionRsvps: () => Promise<void>;
  extraSessionGuests: ExtraSessionGuest[];
  loadExtraSessionGuests: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}

export type PinCodeResult = { ok: boolean; retryAfterSeconds?: number; error?: string };

function buildPlayerFromRow(
  row: {
    id?: string;
    name: string;
    skill: string | null;
    email?: string | null;
    role?: string;
    has_pin?: boolean | null;
    pin_length?: number | null;
    emoji?: string | null;
    archived?: boolean | null;
    shirt_size?: string | null;
    avatar_url?: string | null;
    notify_prefs?: unknown;
  },
  index: number,
  balanceMap: Record<string, number>
): Player {
  const color = COLORS[index % COLORS.length];
  const initials = makeInitials(row.name);
  const balance = balanceMap[row.id ?? ''] ?? balanceMap[row.name] ?? 0;
  return {
    id: row.id,
    name: row.name,
    skill: row.skill,
    balance,
    color,
    initials,
    email: row.email ?? null,
    role: row.role ?? 'player',
    pin: row.has_pin ? 'set' : null,
    pinLength: row.pin_length === 6 ? 6 : 4,
    emoji: row.emoji ?? null,
    archived: row.archived ?? false,
    shirt_size: row.shirt_size ?? null,
    avatar_url: row.avatar_url ?? null,
    notifyPrefs: readAlertPrefs(row.notify_prefs),
  };
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  // ── Identity ─────────────────────────────────────────────────────────────────
  const [myName, setMyNameState] = useState<string>(() => localStorage.getItem('lb_name') || '');
  const setMyName = useCallback((name: string) => {
    setMyNameState(name);
    if (name) localStorage.setItem('lb_name', name);
    else localStorage.removeItem('lb_name');
  }, []);

  // ── UI ───────────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TabId>('sessions');
  const [hiddenTabs, setHiddenTabs] = useState<TabId[]>(() => {
    try {
      const stored = localStorage.getItem('lb_hidden_tabs');
      if (stored) return JSON.parse(stored) as TabId[];
    } catch { /* ignore */ }
    // Match tab is hidden by default since it's rarely used
    return ['match'];
  });
  const toggleTabVisibility = useCallback((tab: TabId) => {
    setHiddenTabs(prev => {
      const next = prev.includes(tab)
        ? prev.filter(t => t !== tab)
        : [...prev, tab];
      localStorage.setItem('lb_hidden_tabs', JSON.stringify(next));
      return next;
    });
  }, []);
  const [showNamePicker, setShowNamePicker] = useState(false);
  const [dataReady, setDataReady] = useState(false);
  const [fontSize] = useState(100);
  const [toast, setToast] = useState<{ visible: boolean; message: string }>({ visible: false, message: '' });
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast({ visible: true, message: msg });
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast({ visible: false, message: '' }), 3000);
  }, []);

  // ── Admin PIN ────────────────────────────────────────────────────────────────
  const [pinVerified, setPinVerified] = useState(false);
  const adminPinRef = useRef('');

  // ── Player PIN login ──────────────────────────────────────────────────────────
  // Logged in = holds a real session from pin-auth / passkey-auth. The old
  // localStorage flag on its own no longer counts, so everyone signs in once
  // after this update.
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(() => hasStoredSession());
  const [memberships, setMemberships] = useState<Membership[] | null>(null);
  // Set by the bootstrap effect below; reloads every table the app shows.
  const reloadAllRef = useRef<(() => Promise<void>) | null>(null);
  // Admin status comes from the server (admin_players), carried in the session.
  const [sessionAdminName, setSessionAdminName] = useState<string | null>(null);
  useEffect(() => {
    localStorage.removeItem('lb_logged_in');
    const apply = (session: Session | null) => {
      setIsLoggedIn(!!session);
      const meta = session?.user?.app_metadata;
      setSessionAdminName(meta?.is_admin === true ? String(meta.player_name ?? '') : null);
    };
    void currentSession().then(apply);
    const { data } = authClient.auth.onAuthStateChange((event, session) => {
      apply(session);
      // Logged-out visitors can only read the name list, so load everything
      // once a player signs in (or out). Deferred: auth callbacks must not
      // await other Supabase calls.
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        setTimeout(() => { void reloadAllRef.current?.(); }, 0);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const loginWithPin = useCallback(async (name: string, pin: string): Promise<boolean> => {
    const { data, error } = await supabase.functions.invoke('pin-auth', {
      body: { action: 'login', name, pin },
    });
    if (error) return false;
    if (data?.locked) {
      const mins = Math.max(1, Math.ceil((data.retryAfterSeconds ?? 900) / 60));
      showToast(`Too many attempts. Try again in ${mins} min.`);
      return false;
    }
    if (data?.ok && await adoptSession(data.session)) {
      setIsLoggedIn(true);
      return true;
    }
    return false;
  }, [showToast]);

  // Face ID / fingerprint login (passkey verified by the passkey-auth function).
  const loginWithFaceId = useCallback(async (prep: PreparedPasskey) => {
    const res = await loginWithPasskey(prep);
    if (res.ok) {
      setIsLoggedIn(true);
      return 'ok' as const;
    }
    return res.reason;
  }, []);

  const setupPin = useCallback(async (name: string, pin: string, currentPin?: string): Promise<void> => {
    const { data, error } = await supabase.functions.invoke('pin-auth', {
      body: { action: 'set', name, newPin: pin, currentPin: currentPin ?? null },
    });
    if (error || !data?.ok) {
      throw new Error(data?.error || 'setup_failed');
    }
    if (!(await adoptSession(data.session))) throw new Error('setup_failed');
    setIsLoggedIn(true);
    await loadPlayers();
  }, []);

  const requestPinReset = useCallback(async (name: string): Promise<PinCodeResult> => {
    const { data, error } = await supabase.functions.invoke('pin-auth', { body: { action: 'reset-request', name } });
    if (error) return { ok: false, error: 'network' };
    return { ok: !!data?.ok, retryAfterSeconds: data?.retryAfterSeconds, error: data?.error };
  }, []);

  const startPinSetup = useCallback(async (name: string) => {
    const { data, error } = await supabase.functions.invoke('pin-auth', { body: { action: 'setup-start', name } });
    // An older server without this step: carry on with the plain setup.
    if (error) return { ok: true, codeRequired: false };
    return { ok: !!data?.ok, codeRequired: !!data?.codeRequired, retryAfterSeconds: data?.retryAfterSeconds, error: data?.error };
  }, []);

  const confirmPinReset = useCallback(async (name: string, code: string, newPin: string) => {
    const { data, error } = await supabase.functions.invoke('pin-auth', {
      body: { action: 'reset-confirm', name, code, newPin },
    });
    if (error) return 'error' as const;
    if (data?.error === 'bad_code') return 'bad_code' as const;
    if (!data?.ok || !(await adoptSession(data.session))) return 'error' as const;
    setIsLoggedIn(true);
    await loadPlayers();
    return 'ok' as const;
  }, []);

  const resetPlayerPin = useCallback(async (playerId: string): Promise<void> => {
    // The server accepts an admin who already unlocked admin mode (PIN or
    // Face ID); the PIN is sent too when it was typed this session.
    const { data, error } = await invokeFunction<{ ok?: boolean }>('pin-auth', {
      action: 'reset', playerId, adminPin: adminPinRef.current || undefined,
    });
    if (error || !data?.ok) {
      showToast('Could not reset PIN. Please try again.');
      return;
    }
    await loadPlayers();
  }, [showToast]);

  const logout = useCallback(() => {
    if (DEMO_MODE) { exitDemo(); return; }
    setMyName('');
    setIsLoggedIn(false);
    setMemberships(null);
    setPinVerified(false);
    adminPinRef.current = '';
    localStorage.removeItem('lb_name');
    localStorage.removeItem('lb_logged_in');
    clearSnapshots();
    setLastSync(null);
    void signOut();
  }, [setMyName]);

  // ── Players & Ledger Realignment ──────────────────────────────────────────────
  const [players, setPlayers] = useState<Player[]>([]);
  const playerRowsRef = useRef<{ id?: string; name: string; skill: string | null; email?: string | null; role?: string; has_pin?: boolean | null; pin_length?: number | null; emoji?: string | null }[]>([]);

  const loadWallets = useCallback(async () => {
    const balanceMap = await loadBalanceMap();
    setPlayers(
      playerRowsRef.current.map((row, i) => buildPlayerFromRow(row, i, balanceMap))
    );
  }, []);

  const loadPlayers = useCallback(async () => {
    type PlayerRow = typeof playerRowsRef.current[number];
    // pin_length and notify_prefs are newer; if the database (or this login)
    // can't read them, read without them (4-digit PINs, every alert on).
    const readPlayers = async (cols: string) => {
      const withPrefs = await supabase.from('players').select(`${cols}, pin_length, notify_prefs`).order('name');
      if (!withPrefs.error) return withPrefs;
      const res = await supabase.from('players').select(`${cols}, pin_length`).order('name');
      return res.error ? await supabase.from('players').select(cols).order('name') : res;
    };
    const full = await readPlayers('id, name, skill, role, has_pin, emoji, archived, shirt_size, avatar_url');
    let playerRows = full.data as unknown as PlayerRow[] | null;
    if (!full.error && playerRows) {
      // Emails come separately: your own, or your club's as an admin.
      const emails = await loadEmailMap();
      playerRows = playerRows.map(r => ({ ...r, email: emails[(r as { id: string }).id] ?? null }));
    }
    if (full.error) {
      // Logged out: the names of the club this device used last (login_names),
      // or none on a new device (it signs in by email). Before that function
      // existed, anon could read the login-screen columns directly.
      const club = preferredClubId();
      const named = club ? await supabase.rpc('login_names', { p_club: club }) : null;
      if (named && !named.error) {
        playerRows = ((named.data ?? []) as unknown as PlayerRow[]).map(r => ({ ...r, skill: null }));
      } else if (!club || named?.error) {
        const basic = await readPlayers('id, name, has_pin, emoji, archived, avatar_url');
        playerRows = ((basic.data ?? []) as unknown as PlayerRow[]).map(r => ({ ...r, skill: null }));
      }
    }
    const balanceMap = await loadBalanceMap();
    const rows = playerRows ?? [];
    playerRowsRef.current = rows;
    setPlayers(rows.map((row, i) => buildPlayerFromRow(row, i, balanceMap)));
  }, []);

  // ── Settings ─────────────────────────────────────────────────────────────────
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [ratePerCourt, setRatePerCourt] = useState(45.40);
  const [courtData, setCourtData] = useState<CourtData>({});
  const [playDays, setPlayDays] = useState<PlayDay[]>(() => getPlayDays());

  const loadSettings = useCallback(async () => {
    const { data } = await supabase.from('settings').select('key, value');
    const map: Record<string, string> = {};
    (data ?? []).forEach((s: { key: string; value: string }) => { map[s.key] = s.value; });
    applySettingsMap(map);
  }, []);

  // Shared by loadSettings and the saved copy shown at launch.
  const applySettingsMap = useCallback((map: Record<string, string>) => {
    // Apply the club schedule (play days + time zone) before anything reads
    // the clock or week keys with the new settings.
    applyClubSchedule(map);
    setPlayDays(getPlayDays());
    setSettings(map);
    if (map.court_rate) setRatePerCourt(parseFloat(map.court_rate) * 2);
    const courts: CourtData = {};
    getPlayDays().forEach(({ day }) => {
      courts[day] = [1, 2];
      const raw = map[`courts_${day}`];
      if (raw) { try { courts[day] = JSON.parse(raw); } catch { /* ignore */ } }
    });
    setCourtData(courts);
  }, []);

  // ── Admin PIN verification ───────────────────────────────────────────────────
  // The PIN is checked by the pin-auth server function; the browser never
  // receives the real PIN. The PIN the admin typed is kept in memory (not
  // storage) for this app session so admin-only server calls can send it.
  const submitPin = useCallback(async (pin: string): Promise<boolean> => {
    if (!pin) return false;
    if (DEMO_MODE) { showToast('Admin tools are off in the demo.'); return false; }
    const { data, error } = await invokeFunction<{ ok?: boolean; locked?: boolean; retryAfterSeconds?: number }>('pin-auth', {
      action: 'verify-admin', pin,
    });
    if (error) {
      const status = (error as { context?: Response }).context?.status;
      if (status === 401) showToast('Please log in again, then unlock admin mode.');
      else if (status === 403) showToast('Only group admins can unlock admin mode.');
      else showToast('Could not check the PIN. Check your connection.');
      return false;
    }
    if (data?.locked) {
      const mins = Math.max(1, Math.ceil((data.retryAfterSeconds ?? 600) / 60));
      showToast(`Too many wrong PINs. Try again in ${mins} min.`);
      return false;
    }
    if (data?.ok) {
      adminPinRef.current = pin;
      setPinVerified(true);
      return true;
    }
    // A new group has no admin PIN yet: let its admin choose one now.
    if ((data as { error?: string } | null)?.error === 'no_admin_pin') {
      const chosen = (window.prompt('This group has no admin PIN yet. Choose one (4 to 8 digits):') ?? '').trim();
      if (!/^\d{4,8}$/.test(chosen)) { showToast('Admin PIN not set. It needs 4 to 8 digits.'); return false; }
      const set = await invokeFunction<{ ok?: boolean }>('pin-auth', { action: 'set-admin', newPin: chosen });
      if (set.error || !set.data?.ok) { showToast('Could not save the admin PIN. Please try again.'); return false; }
      return submitPinRef.current(chosen);
    }
    return false;
  }, [showToast]);
  const submitPinRef = useRef(submitPin);
  submitPinRef.current = submitPin;

  // Synchronous gate used by admin buttons across the app. When admin mode
  // isn't unlocked yet it asks for the PIN, checks it with the server in the
  // background, and the admin taps the button again once it's unlocked.
  const verifyAdminPin = useCallback((): boolean => {
    if (pinVerified) return true;
    if (DEMO_MODE) { showToast('Admin tools are off in the demo.'); return false; }
    const pin = window.prompt('Enter admin PIN:');
    if (pin) {
      void submitPin(pin.trim()).then(ok => {
        showToast(ok ? 'Admin unlocked. Tap the button again.' : 'Wrong admin PIN.');
      });
    }
    return false;
  }, [pinVerified, submitPin, showToast]);

  // Like verifyAdminPin, but waits for the PIN check so the caller can carry
  // on in the same tap. force: ask even if the app thinks it's unlocked.
  const ensureAdminUnlocked = useCallback(async (force = false): Promise<boolean> => {
    if (pinVerified && !force) return true;
    if (DEMO_MODE) { showToast('Admin tools are off in the demo.'); return false; }
    const pin = window.prompt(force
      ? 'Admin mode has timed out. Enter the admin PIN to save this change:'
      : 'Admin is locked. Enter the admin PIN to change this:');
    if (!pin) return false;
    const ok = await submitPin(pin.trim());
    if (!ok) showToast('Wrong admin PIN.');
    return ok;
  }, [pinVerified, submitPin, showToast]);

  // Table rules only let an unlocked admin change other players' rows; a
  // locked admin's write matches 0 rows with no error, so check what came back.
  const adminWrite = useCallback(async (run: () => PromiseLike<{ data: unknown[] | null; error: unknown }>): Promise<boolean> => {
    if (!(await ensureAdminUnlocked())) return false;
    let res = await run();
    if (res.error || !res.data?.length) {
      setPinVerified(false);
      if (!(await ensureAdminUnlocked(true))) return false;
      res = await run();
    }
    const ok = !res.error && !!res.data?.length;
    if (!ok) showToast("Couldn't save. Unlock Admin (PIN or Face ID) in the Admin tab and try again.");
    return ok;
  }, [ensureAdminUnlocked, showToast]);

  const changeAdminPin = useCallback(async (newPin: string): Promise<boolean> => {
    // Unlocked with Face ID: the current PIN is still needed to change it.
    // A new group's first admin PIN needs no current PIN, so try without
    // asking first when admin mode is already unlocked.
    let currentPin = adminPinRef.current;
    if (!currentPin && !pinVerified) currentPin = (window.prompt('Enter the current admin PIN:') ?? '').trim();
    if (!currentPin && !pinVerified) return false;
    let { data, error } = await invokeFunction<{ ok?: boolean; locked?: boolean }>('pin-auth', {
      action: 'set-admin', currentPin, newPin,
    });
    if (!currentPin && (error || !data?.ok)) {
      currentPin = (window.prompt('Enter the current admin PIN:') ?? '').trim();
      if (!currentPin) return false;
      ({ data, error } = await invokeFunction<{ ok?: boolean; locked?: boolean }>('pin-auth', {
        action: 'set-admin', currentPin, newPin,
      }));
    }
    if (error || !data?.ok) {
      showToast(data?.locked ? 'Too many wrong PINs. Try again later.' : 'Could not change the admin PIN.');
      return false;
    }
    adminPinRef.current = newPin;
    return true;
  }, [showToast, pinVerified]);

  const unlockAdminWithFaceId = useCallback(async (prep: PreparedPasskey) => {
    const res = await unlockAdminWithPasskey(prep);
    if (res.ok) {
      setPinVerified(true);
      return 'ok' as const;
    }
    return res.reason;
  }, []);

  const adminPinKnown = useCallback(() => !!adminPinRef.current, []);

  const prepareAdminFaceIdSetup = useCallback(async () => {
    if (!adminPinRef.current) return null;
    return prepareEnableAdminPasskey(myName, adminPinRef.current);
  }, [myName]);

  // ── RSVPs / Guests ───────────────────────────────────────────────────────────
  const [rsvpData, setRsvpData] = useState<RsvpData>({});
  const [guestData, setGuestData] = useState<GuestData>({});

  const [rsvpTimestamps, setRsvpTimestamps] = useState<Partial<Record<Day, Record<string, string>>>>({});
  const [rsvpHours, setRsvpHours] = useState<Partial<Record<Day, Record<string, number>>>>({});

  const loadRSVPs = useCallback(async () => {
    // Roll-forward semantics: each day-tab advances to the NEXT week's session
    // once this week's session ends. So different play days can live in
    // DIFFERENT week keys (e.g. after Wed ends but before Sat plays: Wed =
    // next week, Sat = this week). Load the small set of weeks involved and
    // pick per-day so every tab sees fresh data.
    const weekFor: Partial<Record<Day, string>> = {};
    getPlayDays().forEach(({ day }) => { weekFor[day] = getUpcomingSessionWeekKey(day); });
    const days = Object.keys(weekFor) as Day[];
    const uniqueWeeks = Array.from(new Set(Object.values(weekFor) as string[]));
    const isCurrent = (r: { week: string; day: string }) => weekFor[r.day as Day] === r.week;

    const { data: rsvps } = await supabase
      .from('rsvps')
      .select('week, day, player_name, status, hours')
      .in('week', uniqueWeeks);
    const newRsvpData: RsvpData = {};
    const newHours: Partial<Record<Day, Record<string, number>>> = {};
    days.forEach(d => { newRsvpData[d] = {}; newHours[d] = {}; });
    (rsvps ?? []).forEach((r: { week: string; day: Day; player_name: string; status: 'going' | 'skip'; hours?: number | null }) => {
      if (!isCurrent(r)) return;
      newRsvpData[r.day]![r.player_name] = r.status;
      if (r.hours != null) newHours[r.day]![r.player_name] = r.hours;
    });
    setRsvpData(newRsvpData);
    setRsvpHours(newHours);

    // Timestamps are optional — fetch separately so a missing column never
    // breaks the core RSVP data above.
    const newTimestamps: Partial<Record<Day, Record<string, string>>> = {};
    days.forEach(d => { newTimestamps[d] = {}; });
    try {
      const { data: tsRows } = await supabase
        .from('rsvps')
        .select('week, day, player_name, voted_at')
        .in('week', uniqueWeeks);
      (tsRows ?? []).forEach((r: { week: string; day: Day; player_name: string; voted_at?: string | null }) => {
        if (!isCurrent(r) || !r.voted_at) return;
        newTimestamps[r.day]![r.player_name] = r.voted_at;
      });
    } catch { /* voted_at column may not exist yet — timestamps won't show */ }
    setRsvpTimestamps(newTimestamps);

    const { data: guests } = await supabase
      .from('guests')
      .select('week, day, brought_by, friends, created_at')
      .in('week', uniqueWeeks);
    const newGuestData: GuestData = {};
    days.forEach(d => { newGuestData[d] = []; });
    (guests ?? []).forEach((g: { week: string; day: Day; brought_by: string; friends: string; created_at: string }) => {
      if (!isCurrent(g)) return;
      let friends: { name: string; level?: string }[] = [];
      try { friends = JSON.parse(g.friends); } catch { /* ignore */ }
      friends.forEach(f => {
        newGuestData[g.day]!.push({ name: f.name, brought_by: g.brought_by, level: f.level as GuestEntry['level'], added_at: g.created_at });
      });
    });
    setGuestData(newGuestData);
  }, []);

  const handleSettleAndArchive = useCallback(async (playerName: string) => {
    const player = players.find(p => p.name === playerName);
    if (!player?.id) return;
    const balance = player.balance;
    if (Math.abs(balance) >= 0.01) {
      const type = balance > 0 ? 'misc_charge' : 'top_up';
      const amount = balance > 0 ? -Math.round(balance * 100) / 100 : Math.round(Math.abs(balance) * 100) / 100;
      await supabase.from('transactions').insert({
        player_id: player.id, type, amount,
        note: 'Settlement — player archived',
        created_at: new Date().toISOString(),
      });
    }
    await supabase.from('players').update({ archived: true }).eq('id', player.id);
    await loadPlayers();
    await loadWallets();
    showToast(`${playerName} settled & archived ✓`);
  }, [players, loadPlayers, loadWallets, showToast]);

  const handleUnarchivePlayer = useCallback(async (playerName: string) => {
    const player = players.find(p => p.name === playerName);
    if (!player?.id) return;
    await supabase.from('players').update({ archived: false }).eq('id', player.id);
    await loadPlayers();
    showToast(`${playerName} unarchived ✓`);
  }, [players, loadPlayers, showToast]);

  const handleSetRsvpHours = useCallback(async (day: Day, playerName: string, hours: number) => {
    const week = getUpcomingSessionWeekKey(day);
    const run = () => supabase.from('rsvps')
      .update({ hours })
      .eq('week', week)
      .eq('day', day)
      .eq('player_name', playerName)
      .select('player_name');
    if (playerName === myName) {
      const { error } = await run();
      if (error) showToast("Couldn't change your hours. Try again.");
    } else {
      await adminWrite(run);
    }
    await loadRSVPs();
  }, [loadRSVPs, myName, adminWrite, showToast]);

  // ── Attendance ───────────────────────────────────────────────────────────────
  const [attendanceData, setAttendanceData] = useState<AttendanceRecord[]>([]);

  const loadAttendance = useCallback(async () => {
    // Paged: one request returns at most 1,000 rows.
    const { data } = await fetchAllRows<AttendanceRecord>(
      (from, to) => supabase
        .from('attendance')
        .select('id, week, day, player_name, created_at')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to) as unknown as PromiseLike<{ data: AttendanceRecord[] | null; error: unknown }>,
    );
    setAttendanceData(data);
  }, []);

  // ── Completed Sessions ───────────────────────────────────────────────────────
  const [completedSessions, setCompletedSessions] = useState<CompletedSession[]>([]);

  const loadCompletedSessions = useCallback(async () => {
    const { data } = await supabase
      .from('completed_sessions')
      .select('*')
      .order('created_at', { ascending: false });
    setCompletedSessions(data ?? []);
  }, []);

  // ── Complete Session Logic ───────────────────────────────────────────────────
  const completeSession = useCallback(async (day: Day, totalCostOverride?: number) => {
    // Use the completed-week key so a session finalized on Sunday/Monday is
    // recorded against the week that just ended, not the upcoming week. This
    // prevents charges from being applied to the wrong (future) session.
    const week = getCompletedWeekKey(day);

    // Guard: never finalize before the session has actually ended. Without
    // this, an admin could finalize before the session date and deduct money
    // from balances before the session was played.
    //
    // Derive the just-ended session's end time from `week` (the completed-week
    // key this finalize records under), NOT from cutoff.ts's getCurrentSessionDate
    // — that now rolls forward to the UPCOMING session for the display gates, so
    // using it here would wrongly block finalizing the session that just ended.
    // Mirrors the end-time math in RegularSessionAutoFinalizer.
    const sessionEnd = sessionEndAt(sessionDateForWeek(week, day), getPlayDay(day));
    if (getPacificNow().getTime() < sessionEnd.getTime()) {
      showToast('Session has not ended yet — cannot finalize');
      return;
    }

    const existing = completedSessions.find(s => s.week === week && s.day === day);
    if (existing) return;

    // Authoritative guard: never re-finalize a session that already exists in the
    // database, even if local state is stale (e.g. a fresh load where the
    // auto-finalizer fires before completedSessions has loaded). Without this, a
    // re-run would overwrite the row via the onConflict upsert — wiping out late
    // edits like added players — and could re-insert charge transactions.
    const { data: existingRows } = await supabase
      .from('completed_sessions')
      .select('id')
      .eq('week', week)
      .eq('day', day)
      .limit(1);
    if (existingRows && existingRows.length > 0) return;

    // Query RSVPs and guests directly from the DB using the this-week key.
    // Don't rely on context state (rsvpData/guestData): those may have already
    // rolled forward to the next session week (via getUpcomingSessionWeekKey),
    // so on Sat morning after 9 AM the context state points to Sep 19 while
    // this finalize path is trying to close out Sep 12. Reading from DB by
    // the this-week key `week` avoids the mismatch entirely.
    const { data: dbRsvps } = await supabase
      .from('rsvps')
      .select('player_name, status')
      .eq('week', week).eq('day', day);
    const rsvps: Record<string, 'going' | 'skip'> = {};
    (dbRsvps ?? []).forEach((r: { player_name: string; status: 'going' | 'skip' }) => {
      rsvps[r.player_name] = r.status;
    });

    const { data: dbGuests } = await supabase
      .from('guests')
      .select('brought_by, friends')
      .eq('week', week).eq('day', day);
    const guestsAll: GuestEntry[] = [];
    (dbGuests ?? []).forEach((g: { brought_by: string; friends: string }) => {
      let friends: { name: string; level?: string }[] = [];
      try { friends = JSON.parse(g.friends); } catch { /* ignore */ }
      friends.forEach(f => {
        guestsAll.push({
          name: f.name,
          brought_by: g.brought_by,
          level: f.level as GuestEntry['level'],
        });
      });
    });

    const courts = courtData[day] ?? [];
    const goingAll = Object.entries(rsvps).filter(([, s]) => s === 'going').map(([n]) => n);

    if (goingAll.length < BASE_PER_COURT) return; // no court opens below this

    // Waitlist-aware finalization: only accepted players/guests are charged.
    // Compute accepted vs waitlisted using voted_at ordering — this mirrors
    // what the Home tab shows. Waitlisted people don't play so they don't pay.
    const { data: tsRowsForFinalize } = await supabase
      .from('rsvps')
      .select('player_name, voted_at')
      .eq('week', week).eq('day', day).eq('status', 'going');
    const votedAtMap: Record<string, string> = {};
    (tsRowsForFinalize ?? []).forEach((r: { player_name: string; voted_at?: string | null }) => {
      if (r.voted_at) votedAtMap[r.player_name] = r.voted_at;
    });
    const attendeeInput: Attendee[] = [
      ...goingAll.map(n => ({ name: n, isGuest: false, votedAt: votedAtMap[n] || '' })),
      ...guestsAll.map((g: GuestEntry) => ({
        name: g.name, isGuest: true, broughtBy: g.brought_by,
        votedAt: (g.brought_by ? (votedAtMap[g.brought_by] || '') : '') + '~guest',
      })),
    ];
    const wait = computeWaitlist(attendeeInput);
    const goingPlayers = wait.accepted.filter(a => !a.isGuest).map(a => a.name);
    const guests = wait.accepted
      .filter(a => a.isGuest)
      .map(a => guestsAll.find(g => g.name === a.name && g.brought_by === a.broughtBy))
      .filter((g): g is GuestEntry => !!g);
    // Courts to bill = the number that auto-opened for this session, not the
    // admin's manual court list (which is now moot per the waitlist system).
    const autoCourtsCount = wait.courtsOpen;
    const autoCourtsList = Array.from({ length: autoCourtsCount }, (_, i) => i + 1);
    void courts; // manual court list retained in code but not billed against

    const totalPeople = goingPlayers.length + guests.length;
    // Admin-set session length (hours per court), default 2. Stored per week+day
    // so it never carries over to the next session.
    const sessionHours = Number(settings[`session_hours_${week}_${day}`]) || defaultSessionHours(day);

    // Split-court support: when the admin enables "split court" for this day, the
    // cost is the sum of court-hours across segments (e.g. 3 courts×1h + 4×1h = 7
    // court-hours) rather than a flat courts × hours. A manually-typed cost
    // override still takes precedence over everything.
    const split = parseCourtSplit(settings[`court_split_${day}`]);
    const { totalCost, effectiveCourtsCount, effectiveSessionHours } = computeSessionCost({
      totalCostOverride, split, courtsCount: autoCourtsCount, sessionHours, ratePerCourt,
    });
    const perPerson = computePerPerson(totalCost, totalPeople);
    // Session date must be the actual play date, NOT "today in UTC" (which
    // can already be tomorrow in the evening). Derive it from the week key.
    const sessionDate = sessionDateStringForWeek(week, day);

    const { data: newSession, error: sessionErr } = await supabase.from('completed_sessions').upsert({
      week,
      day,
      session_date: sessionDate,
      players: goingPlayers,
      guests: guests.map((g: GuestEntry) => ({ name: g.name, brought_by: g.brought_by })),
      courts: autoCourtsList,
      courts_count: effectiveCourtsCount,
      rate_per_court: ratePerCourt,
      session_hours: effectiveSessionHours,
      total_cost: totalCost,
      players_count: totalPeople,
      per_person: perPerson,
      auto_deducted: true,
      is_extra: false,
    }, { onConflict: 'week,day' }).select().single();

    if (sessionErr || !newSession) {
      showToast('Error completing session metadata');
      return;
    }

    try {
      const uniqueNamesToLookup = Array.from(new Set([
        ...goingPlayers,
        ...guests.map((g: GuestEntry) => g.brought_by).filter(Boolean),
      ])) as string[];

      const { data: matchedPlayers, error: playerLookupErr } = await supabase
        .from('players')
        .select('id, name')
        .in('name', uniqueNamesToLookup);

      if (playerLookupErr || !matchedPlayers) throw new Error('Could not resolve player UUID profiles');

      const nameToIdMap: Record<string, string> = {};
      matchedPlayers.forEach((p: { id: string; name: string }) => { nameToIdMap[p.name] = p.id; });

      // Fetch per-player hours (default 2 if not set)
      const { data: hoursRows } = await supabase
        .from('rsvps')
        .select('player_name, hours')
        .eq('week', week).eq('day', day).eq('status', 'going');
      const hoursMap: Record<string, number> = {};
      (hoursRows ?? []).forEach((r: { player_name: string; hours?: number | null }) => {
        hoursMap[r.player_name] = r.hours ?? 2;
      });

      // Player-hours model — pure math lives in lib/sessionMath (unit-tested).
      // Club payment rules (Admin → Payments): off / fixed price / guests in person.
      // Drop-in players pay on their own: never charged here.
      const payCfg = readPaymentConfig(settings);
      const { playerCharges, guestCharges } = skipDropIns(
        applyPaymentRules(payCfg, computeFinalizeCharges({ goingPlayers, guests, hoursMap, totalCost })),
        dropInNamesOf(payCfg, players),
      );

      const ledgerTxns: Record<string, unknown>[] = [];

      playerCharges.forEach(({ name, amount }) => {
        const playerId = nameToIdMap[name];
        if (playerId) {
          ledgerTxns.push({
            player_id: playerId,
            type: 'match_charge',
            amount: -amount,
            session_id: String(newSession.id),
            note: `Match — ${sessionDate} · ${day} (${week})`,
          });
        }
      });

      guestCharges.forEach(({ host, guest, amount }) => {
        const hostId = nameToIdMap[host];
        if (hostId) {
          ledgerTxns.push({
            player_id: hostId,
            type: 'match_charge',
            amount: -amount,
            session_id: String(newSession.id),
            note: `Guest Charge — ${guest} hosted by ${host} · ${sessionDate}`,
          });
        }
      });

      if (ledgerTxns.length > 0) {
        const { error: txPostErr } = await supabase.from('transactions').insert(ledgerTxns);
        if (txPostErr) throw txPostErr;
      }

      showToast('Session finalized — use "Send emails" to notify players.');

    } catch (txnError: unknown) {
      await supabase.from('completed_sessions').update({ auto_deducted: false }).eq('id', Number(newSession.id));
      const msg = txnError instanceof Error ? txnError.message : String(txnError);
      showToast(`Ledger distribution failed: ${msg}`);
    }

    await loadCompletedSessions();
    await loadWallets();
  }, [completedSessions, rsvpData, guestData, courtData, ratePerCourt, settings, players, loadCompletedSessions, loadWallets, showToast]);

  // ── Per-player hour adjustments ───────────────────────────────────────────
  // Recalculates all charges for a completed session using a player-hours model.
  // Only overrides are stored in playerHours; absent names default to sessionHours.
  // Deletes all existing match_charge transactions and re-inserts one clean
  // transaction per named player (which includes their guests' hours).
  // Build one match_charge row per player. Refuses (returns an error) if any
  // name has no player profile, so nobody is silently left uncharged.
  const buildSessionChargeRows = useCallback((
    sid: string,
    names: string[],
    chargeByName: Record<string, number>,
    note: string,
  ): { rows: Record<string, unknown>[] } | { error: string } => {
    const missing = names.filter(name => !players.some(p => p.name === name));
    if (missing.length) return { error: `Not changed: no player profile for ${missing.join(', ')}` };
    const now = new Date().toISOString();
    // Drop-in players pay on their own: no charge row for them.
    const payCfg = readPaymentConfig(settings);
    return {
      rows: names.filter(name => !isDropIn(payCfg, players.find(p => p.name === name)!.id)).map(name => ({
        player_id: players.find(p => p.name === name)!.id,
        type: 'match_charge',
        amount: -(chargeByName[name] ?? 0),
        session_id: sid,
        note,
        created_at: now,
      })),
    };
  }, [players, settings]);

  // Swap a session's match charges with no window where they're missing:
  // insert the new rows first, then remove the old ones by id. If the insert
  // fails nothing has changed; if removing the old rows fails, the new rows
  // are taken out again so nobody is charged twice. Returns an error or null.
  const replaceSessionCharges = async (
    sid: string,
    newRows: Record<string, unknown>[],
  ): Promise<string | null> => {
    const { data: oldRows, error: selErr } = await supabase
      .from('transactions').select('id')
      .eq('session_id', sid).eq('type', 'match_charge');
    if (selErr) return `Not changed: ${selErr.message}`;
    const oldIds = (oldRows ?? []).map((r: { id: string }) => r.id);

    const { data: inserted, error: insErr } = await supabase
      .from('transactions').insert(newRows).select('id');
    if (insErr) return `Not changed: ${insErr.message}`;

    if (oldIds.length) {
      const { error: rmErr } = await supabase.from('transactions').delete().in('id', oldIds);
      if (rmErr) {
        const newIds = (inserted ?? []).map((r: { id: string }) => r.id);
        if (newIds.length) await supabase.from('transactions').delete().in('id', newIds);
        return `Not changed: ${rmErr.message}`;
      }
    }
    return null;
  };

  const handleUpdateSessionPlayerHours = useCallback(async (
    completedSessionId: string | number,
    playerHours: Record<string, number>,
    sessionData: {
      players: string[];
      guests: { name: string; brought_by?: string }[];
      totalCost: number;
      sessionHours: number;
      sortDate: string;
      day: string;
    }
  ) => {
    const adjusted = computeAdjustedCharges({
      players: sessionData.players,
      guests: sessionData.guests,
      playerHours,
      sessionHours: sessionData.sessionHours,
      totalCost: sessionData.totalCost,
    });
    if (!adjusted) { showToast('Cannot apply — total hours is 0'); return; }
    const chargeByName: Record<string, number> = {};
    adjusted.playerCharges.forEach(c => { chargeByName[c.name] = c.amount; });

    const sid = String(completedSessionId);
    const built = buildSessionChargeRows(sid, sessionData.players, chargeByName, `Match — ${sessionData.sortDate} · ${sessionData.day}`);
    if ('error' in built) { showToast(built.error); return; }
    const swapErr = await replaceSessionCharges(sid, built.rows);
    if (swapErr) { showToast(swapErr); return; }

    await supabase.from('completed_sessions')
      .update({ player_hours: playerHours })
      .eq('id', Number(completedSessionId));

    await loadCompletedSessions();
    await loadWallets();
    showToast('Hours updated — charges recalculated ✓');
  }, [buildSessionChargeRows, loadCompletedSessions, loadWallets, showToast]);

  // ── Edit court count on an already-logged session ─────────────────────────────
  // For the "forgot to switch off a court" case: recomputes total cost from the
  // new court count (courts × rate/2 × hours), redistributes charges across
  // players (respecting any per-player hours already set), and rewrites both the
  // ledger rows and the completed_sessions row. Uses the same computeSessionCost
  // / computeAdjustedCharges math as finalize, so it stays consistent.
  const handleUpdateSessionCourts = useCallback(async (
    completedSessionId: string | number,
    newCourtCount: number,
    sessionData: {
      players: string[];
      guests: { name: string; brought_by?: string }[];
      sessionHours: number;
      ratePerCourt: number;
      playerHours?: Record<string, number>;
      currentCourts?: number[];
      sortDate: string;
      day: string;
    }
  ) => {
    if (newCourtCount < 1) { showToast('Court count must be at least 1'); return; }

    // New total cost from the corrected court count (no split, no override —
    // this is the flat recompute appropriate for a manual court fix).
    const { totalCost } = computeSessionCost({
      totalCostOverride: null,
      split: null,
      courtsCount: newCourtCount,
      sessionHours: sessionData.sessionHours,
      ratePerCourt: sessionData.ratePerCourt,
    });

    // Redistribute across players using existing per-player hours if present,
    // otherwise everyone at the session's default hours.
    const adjusted = computeAdjustedCharges({
      players: sessionData.players,
      guests: sessionData.guests,
      playerHours: sessionData.playerHours ?? {},
      sessionHours: sessionData.sessionHours,
      totalCost,
    });
    if (!adjusted) { showToast('Cannot apply — total hours is 0'); return; }
    const chargeByName: Record<string, number> = {};
    adjusted.playerCharges.forEach(c => { chargeByName[c.name] = c.amount; });

    const sid = String(completedSessionId);
    const built = buildSessionChargeRows(sid, sessionData.players, chargeByName, `Match — ${sessionData.sortDate} · ${sessionData.day}`);
    if ('error' in built) { showToast(built.error); return; }
    const swapErr = await replaceSessionCharges(sid, built.rows);
    if (swapErr) { showToast(swapErr); return; }

    const totalPeople = sessionData.players.length + sessionData.guests.length;
    // Trim the stored court-name list to match the new count so the UI chips
    // reflect reality (e.g. [6,7] → [6] when reducing 2 courts to 1). Falls back
    // to a simple numbered list if we weren't given the current names.
    const trimmedCourts = (sessionData.currentCourts && sessionData.currentCourts.length >= newCourtCount)
      ? sessionData.currentCourts.slice(0, newCourtCount)
      : Array.from({ length: newCourtCount }, (_, i) => i + 1);
    await supabase.from('completed_sessions')
      .update({
        courts: trimmedCourts,
        courts_count: newCourtCount,
        total_cost: totalCost,
        per_person: computePerPerson(totalCost, totalPeople),
      })
      .eq('id', Number(completedSessionId));

    await loadCompletedSessions();
    await loadWallets();
    showToast(`Courts updated to ${newCourtCount} — charges recalculated ✓`);
  }, [buildSessionChargeRows, loadCompletedSessions, loadWallets, showToast]);

  // ── Send session emails (manual — admin triggers after confirming everything) ─
  const handleSendSessionEmails = useCallback(async (day: Day) => {
    // Find the most recently completed session for this day — don't rely on
    // the live getWeekKey(), since that always points to the upcoming Saturday
    // and goes stale if admin sends emails even a day after finalizing.
    const candidates = completedSessions
      .filter(s => s.day === day && !s.is_extra)
      .sort((a, b) => new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime());
    const cs = candidates[0];
    if (!cs) { showToast('No completed session found for ' + day); return; }

    const { data: txns } = await supabase
      .from('transactions').select('player_id, amount')
      .eq('session_id', String(cs.id)).eq('type', 'match_charge');

    const chargeMap: Record<string, number> = {};
    (txns ?? []).forEach((t: { player_id: number | null; amount: number }) => {
      if (t.player_id != null) chargeMap[String(t.player_id)] = Math.abs(t.amount);
    });

    const emailMap = await loadEmailMapByName(players);

    const sessionPlayers: string[] = cs.players ?? [];
    const sessionGuests: { name: string; brought_by?: string }[] = cs.guests ?? [];
    const perPerson = cs.per_person;
    const sessionDate = cs.session_date ?? '';

    const sessionTime = formatTimeRange(getPlayDay(day));

    const notifyPlayers = sessionPlayers.map(name => {
      const playerObj = players.find(p => p.name === name);
      const guestCount = sessionGuests.filter(g => g.brought_by === name).length;
      // Use the amount actually charged in the ledger (it differs from
      // perPerson when hours were adjusted); fall back to perPerson math.
      const totalDeducted = playerObj ? (chargeMap[String(playerObj.id)] ?? perPerson * (1 + guestCount)) : perPerson * (1 + guestCount);
      const newBalance = playerObj?.balance ?? 0;
      const oldBalance = newBalance + totalDeducted;
      return { name, oldBalance, newBalance, guestCount: guestCount || undefined };
    });

    notifySessionComplete({
      day, week: cs.week, perPerson, totalCost: cs.total_cost,
      courtsCount: cs.courts_count, players: notifyPlayers,
    });

    const result = await sendSessionEmail({
      day, week: cs.week, sessionDate, sessionTime,
      hoursPlayed: cs.courts_count * (cs.session_hours ?? 2),
      courtsCount: cs.courts_count, playersCount: cs.players_count, perPerson,
      allPlayerNames: [...sessionPlayers, ...sessionGuests.map(g => g.name)],
      players: notifyPlayers.map(p => ({
        ...p, email: emailMap[p.name] ?? '', guestCount: p.guestCount ?? 0,
      })),
    });

    if (result.eligible === 0) {
      showToast('No players have an email saved — nothing to send.');
    } else if (result.failed === 0) {
      showToast(`Emails sent to ${result.sent} player${result.sent !== 1 ? 's' : ''} ✓`);
    } else if (result.sent === 0) {
      showToast(`Email send failed for all ${result.failed} — check Resend setup.`);
    } else {
      showToast(`Sent ${result.sent}, failed ${result.failed} — check Resend setup.`);
    }
  }, [completedSessions, players, settings, showToast]);

  // ── Payments ─────────────────────────────────────────────────────────────────
  const [pendingPayments, setPendingPayments] = useState<Payment[]>([]);
  const [confirmedPayments, setConfirmedPayments] = useState<Payment[]>([]);

  const loadPendingPayments = useCallback(async () => {
    const { data } = await supabase
      .from('payments')
      .select('*')
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    setPendingPayments(data ?? []);

    const { data: confirmed } = await supabase
      .from('payments')
      .select('*')
      .eq('status', 'confirmed')
      .order('confirmed_at', { ascending: false });
    setConfirmedPayments(confirmed ?? []);
  }, []);

  // ── Player Transfers ─────────────────────────────────────────────────────────
  const [playerTransfers, setPlayerTransfers] = useState<PlayerTransfer[]>([]);

  const loadPlayerTransfers = useCallback(async () => {
    const { data } = await supabase
      .from('player_transfers')
      .select('*')
      .order('created_at', { ascending: false });
    setPlayerTransfers(data ?? []);
  }, []);

  // ── Finance ───────────────────────────────────────────────────────────────────
  const [courtPayments, setCourtPayments] = useState<CourtPayment[]>([]);
  const [miscExpenses, setMiscExpenses] = useState<MiscExpense[]>([]);
  const [financeHistory, setFinanceHistory] = useState<FinanceHistoryEntry[]>([]);

  const loadCourtPayments = useCallback(async () => {
    const { data } = await supabase
      .from('court_payments')
      .select('*')
      .order('paid_at', { ascending: false });
    setCourtPayments(data ?? []);
  }, []);

  const loadMiscExpenses = useCallback(async () => {
    setMiscExpenses([]);
  }, []);

  const loadFinanceHistory = useCallback(async () => {
    setFinanceHistory([]);
  }, []);

  const remainingFunds = React.useMemo(() => {
    return players.reduce((sum, p) => sum + p.balance, 0);
  }, [players]);

  const remainingHours = React.useMemo(() => {
    const purchased = courtPayments.reduce((sum, p: { hours_purchased?: number | string }) => sum + Number(p.hours_purchased || 0), 0);
    const used = completedSessions.reduce((sum, s) => sum + s.courts_count * (s.session_hours ?? 2), 0);
    return purchased - used;
  }, [courtPayments, completedSessions]);

  const activePlayerCount = React.useMemo(() => {
    const active = Math.max(0, ...Object.values(rsvpData).map(r => Object.values(r ?? {}).filter(s => s === 'going').length));
    return active > 0 ? active : players.length;
  }, [rsvpData, players]);

  // ── Extra Sessions ────────────────────────────────────────────────────────────
  const [extraSessions, setExtraSessions] = useState<ExtraSession[]>([]);
  const [extraSessionRsvps, setExtraSessionRsvps] = useState<ExtraSessionRsvp[]>([]);
  const [extraSessionGuests, setExtraSessionGuests] = useState<ExtraSessionGuest[]>([]);

  const loadExtraSessions = useCallback(async () => {
    const { data } = await supabase
      .from('extra_sessions')
      .select('*')
      .order('session_date', { ascending: false });
    setExtraSessions(data ?? []);
  }, []);

  const loadExtraSessionRsvps = useCallback(async () => {
    const { data } = await supabase
      .from('extra_session_rsvps')
      .select('*')
      .order('created_at', { ascending: false });
    setExtraSessionRsvps(data ?? []);
  }, []);

  const loadExtraSessionGuests = useCallback(async () => {
    const { data } = await supabase
      .from('extra_session_guests')
      .select('*')
      .order('created_at', { ascending: false });
    setExtraSessionGuests(data ?? []);
  }, []);

  const handleSendExtraSessionEmails = useCallback(async (sessionId: number) => {
    const session = extraSessions.find(s => s.id === sessionId);
    if (!session) { showToast('Session not found'); return; }

    // Find completed_sessions row. Try the full week key first, then fall
    // back to the plain-date format used by older finalisation code.
    const extraWeekKey = `extra-${sessionId}-${session.session_date}`;
    const { data: csRows } = await supabase
      .from('completed_sessions')
      .select('id, per_person, total_cost, courts_count, session_hours, players_count, guests')
      .eq('week', extraWeekKey)
      .limit(1);

    let cs = csRows?.[0];
    if (!cs) {
      const { data: fallbackRows } = await supabase
        .from('completed_sessions')
        .select('id, per_person, total_cost, courts_count, session_hours, players_count, guests')
        .eq('session_date', session.session_date)
        .eq('is_extra', true)
        .limit(1);
      cs = fallbackRows?.[0];
    }
    if (!cs) { showToast('Session not finalised yet'); return; }

    // Get each player's actual charge
    const { data: txns } = await supabase
      .from('transactions').select('player_id, amount')
      .eq('session_id', String(cs.id)).eq('type', 'match_charge');
    const chargeMap: Record<string, number> = {};
    (txns ?? []).forEach((t: { player_id: number | null; amount: number }) => {
      if (t.player_id != null) chargeMap[String(t.player_id)] = Math.abs(t.amount);
    });

    // Get emails
    const emailMap = await loadEmailMapByName(players);

    // Get going players from extra_session_rsvps
    const { data: rsvpRows } = await supabase
      .from('extra_session_rsvps')
      .select('player_name').eq('session_id', sessionId).eq('status', 'going');
    const goingNames = (rsvpRows ?? []).map((r: { player_name: string }) => r.player_name);

    const perPerson = cs.per_person ?? 0;
    const notifyPlayers = goingNames.map(name => {
      const playerObj = players.find(p => p.name === name);
      // Count guests this player brought, so "before" adds back the full amount
      // (their own share + each guest's share), not just one share.
      const guestCount = (cs.guests ?? []).filter((g: { brought_by: string }) => g.brought_by === name).length;
      const totalDeducted = perPerson * (1 + guestCount);
      const newBalance = playerObj?.balance ?? 0;
      const oldBalance = newBalance + totalDeducted;
      return { name, oldBalance, newBalance, guestCount };
    });

    const sessionDayName = new Date(session.session_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();

    notifySessionComplete({
      day: sessionDayName, week: extraWeekKey,
      perPerson, totalCost: cs.total_cost ?? 0,
      courtsCount: cs.courts_count ?? 1, players: notifyPlayers,
    });

    const result = await sendSessionEmail({
      day: sessionDayName, week: extraWeekKey,
      sessionDate: session.session_date,
      sessionTime: `${session.start_time} – ${session.end_time}`,
      hoursPlayed: (cs.courts_count ?? 1) * (cs.session_hours ?? 2),
      courtsCount: cs.courts_count ?? 1,
      playersCount: cs.players_count ?? goingNames.length,
      perPerson, allPlayerNames: goingNames,
      players: notifyPlayers.map(p => ({
        ...p, email: emailMap[p.name] ?? '', guestCount: p.guestCount ?? 0,
      })),
    });

    if (result.eligible === 0) {
      showToast('No players have an email saved — nothing to send.');
    } else if (result.failed === 0) {
      showToast(`Emails sent to ${result.sent} player${result.sent !== 1 ? 's' : ''} ✓`);
    } else if (result.sent === 0) {
      showToast(`Email send failed for all ${result.failed} — check Resend setup.`);
    } else {
      showToast(`Sent ${result.sent}, failed ${result.failed} — check Resend setup.`);
    }
  }, [extraSessions, players, showToast]);

  const handleToggleExtraSessionLock = useCallback(async (id: number, locked: boolean) => {
    await supabase.from('extra_sessions').update({ locked }).eq('id', id);
    await loadExtraSessions();
    showToast(locked ? 'Session locked 🔒' : 'Session unlocked 🔓');
  }, [loadExtraSessions, showToast]);

  // ── Complete Extra Session Logic ──────────────────────────────────────────────
  const completeExtraSession = useCallback(async (sessionId: number, totalCostOverride?: number) => {
    const session = extraSessions.find(s => s.id === sessionId);
    if (!session || session.auto_deducted || session.cancelled) return;

    // Guard: never finalize before the session has actually ended. Without
    // this, an admin could finalize before the session starts and deduct
    // money from balances before the session is played.
    if (!isExtraSessionEnded(session.session_date, session.end_time)) {
      showToast('Session has not ended yet — cannot finalize');
      return;
    }

    // Fetch fresh session data from DB to avoid stale state courts/times
    const { data: freshSession } = await supabase
      .from('extra_sessions')
      .select('courts, start_time, end_time')
      .eq('id', sessionId)
      .single();
    const courts = freshSession?.courts ?? session.courts ?? [];
    const startTime = freshSession?.start_time ?? session.start_time;
    const endTime = freshSession?.end_time ?? session.end_time;

    const { data: freshRsvps } = await supabase
      .from('extra_session_rsvps')
      .select('player_name, status')
      .eq('session_id', sessionId)
      .eq('status', 'going');

    const goingNames = (freshRsvps ?? []).map((r: { player_name: string }) => r.player_name);

    if (goingNames.length === 0) { showToast('No players going — cannot finalize'); return; }

    const { data: guestRows } = await supabase
      .from('extra_session_guests')
      .select('*')
      .eq('session_id', sessionId);

    const guests: GuestEntry[] = (guestRows ?? []).flatMap((row: { brought_by: string; friends: string }) => {
      try {
        const friends: { name: string; level?: string }[] = JSON.parse(row.friends);
        return friends.map(f => ({ name: f.name, brought_by: row.brought_by, level: f.level as GuestEntry['level'] }));
      } catch { return []; }
    });

    const totalPeople = goingNames.length + guests.length;
    // Calculate actual hours from session start/end time
    const [startH, startM] = startTime.split(':').map(Number);
    const [endH, endM] = endTime.split(':').map(Number);
    const hours = ((endH * 60 + endM) - (startH * 60 + startM)) / 60;

    // Safety guard: if no courts assigned, abort instead of charging $0
    if (!courts || courts.length === 0) {
      showToast('Error: No courts assigned to this session — please add courts before finalizing');
      return;
    }

    const totalCost = totalCostOverride ?? courts.length * (ratePerCourt / 2) * hours;
    // Display value only; charges are whole cents adding up to totalCost.
    const perPerson = totalPeople > 0 ? Math.round(totalCost / totalPeople * 100) / 100 : 0;
    const sessionDate = session.session_date;

    // Mark extra_sessions as completed
    await supabase.from('extra_sessions').update({
      auto_deducted: true,
      per_person: perPerson,
      total_cost: totalCost,
      players_count: totalPeople,
    }).eq('id', sessionId);

    // Use a unique week key per extra session so multiple sessions on the
    // same date don't overwrite each other via the onConflict: 'week,day' constraint.
    const extraWeekKey = `extra-${sessionId}-${sessionDate}`;

    // Insert into completed_sessions for court hours + history tracking
    await supabase.from('completed_sessions').upsert({
      week: extraWeekKey,
      day: 'saturday' as Day,
      session_date: sessionDate,
      players: goingNames,
      guests: guests.map(g => ({ name: g.name, brought_by: g.brought_by })),
      courts: session.courts,
      courts_count: session.courts.length,
      rate_per_court: ratePerCourt,
      total_cost: totalCost,
      players_count: totalPeople,
      per_person: perPerson,
      auto_deducted: true,
      is_extra: true,
      hours,
      session_hours: hours,
    }, { onConflict: 'week,day' });

    // Resolve player IDs
    const uniqueNames = Array.from(new Set([
      ...goingNames,
      ...guests.map(g => g.brought_by).filter(Boolean),
    ])) as string[];

    const { data: matchedPlayers } = await supabase
      .from('players')
      .select('id, name')
      .in('name', uniqueNames);

    if (!matchedPlayers?.length) return;

    const nameToId: Record<string, string> = {};
    matchedPlayers.forEach((p: { id: string; name: string }) => { nameToId[p.name] = p.id; });

    const txns: Record<string, unknown>[] = [];

    // Club payment rules (Admin → Payments): off / fixed price / guests in person.
    const extraPayCfg = readPaymentConfig(settings);
    const extraCharges = skipDropIns(
      applyPaymentRules(extraPayCfg, splitEqually(totalCost, goingNames, guests)),
      dropInNamesOf(extraPayCfg, players),
    );

    extraCharges.playerCharges.forEach(({ name, amount }) => {
      const playerId = nameToId[name];
      if (playerId) txns.push({
        player_id: playerId,
        type: 'match_charge',
        amount: -amount,
        note: `Extra Session — ${session.title} · ${sessionDate}`,
      });
    });

    extraCharges.guestCharges.forEach(({ host, guest, amount }) => {
      const hostId = nameToId[host];
      if (hostId) txns.push({
        player_id: hostId,
        type: 'match_charge',
        amount: -amount,
        note: `Guest Charge — ${guest} hosted by ${host} · Extra Session ${session.title} · ${sessionDate}`,
      });
    });

    if (txns.length > 0) {
      await supabase.from('transactions').insert(txns);
    }

    await loadExtraSessions();
    await loadWallets();
    showToast(`"${session.title}" finalized — use "Send emails" to notify players.`);
  }, [extraSessions, extraSessionRsvps, ratePerCourt, players, settings, loadExtraSessions, loadWallets, showToast]);

  // ── Bootstrap ────────────────────────────────────────────────────────────────
  const bootstrapped = useRef(false);

  // The last data, saved on this device (src/lib/offlineCache.ts). Shown at
  // launch so tabs appear at once, and read-only while offline.
  const snapshotData = {
    myName, memberships, playerRows: playerRowsRef.current, players, settings,
    rsvpData, guestData, rsvpTimestamps, rsvpHours, attendanceData, completedSessions,
    pendingPayments, confirmedPayments, playerTransfers, courtPayments, miscExpenses,
    extraSessions, extraSessionRsvps, extraSessionGuests,
  };
  type SnapshotData = typeof snapshotData;
  // Saved only after a full load from the server, never from the saved copy.
  const freshLoad = useRef(false);

  const hydrateFromSnapshot = useCallback((): boolean => {
    if (DEMO_MODE || !hasStoredSession()) return false;
    const club = preferredClubId();
    const snap = loadSnapshot<SnapshotData>(club);
    if (!snap) return false;
    const d = snap.data;
    // Keep writes inside the saved group until the server confirms it.
    if (!getClubId()) setClubId(club);
    if (d.myName) setMyName(d.myName);
    if (d.memberships) setMemberships(d.memberships);
    playerRowsRef.current = d.playerRows ?? [];
    setPlayers(d.players ?? []);
    applySettingsMap(d.settings ?? {});
    setRsvpData(d.rsvpData ?? {});
    setGuestData(d.guestData ?? {});
    setRsvpTimestamps(d.rsvpTimestamps ?? {});
    setRsvpHours(d.rsvpHours ?? {});
    setAttendanceData(d.attendanceData ?? []);
    setCompletedSessions(d.completedSessions ?? []);
    setPendingPayments(d.pendingPayments ?? []);
    setConfirmedPayments(d.confirmedPayments ?? []);
    setPlayerTransfers(d.playerTransfers ?? []);
    setCourtPayments(d.courtPayments ?? []);
    setMiscExpenses(d.miscExpenses ?? []);
    setExtraSessions(d.extraSessions ?? []);
    setExtraSessionRsvps(d.extraSessionRsvps ?? []);
    setExtraSessionGuests(d.extraSessionGuests ?? []);
    setLastSync(snap.savedAt);
    return true;
  }, [setMyName, applySettingsMap]);

  // Save a fresh copy a moment after the data settles (realtime updates too).
  const snapshotRef = useRef(snapshotData);
  snapshotRef.current = snapshotData;
  useEffect(() => {
    if (!dataReady || !freshLoad.current || DEMO_MODE || !isLoggedIn) return;
    const t = setTimeout(() => {
      const d = snapshotRef.current;
      // A list that came back empty usually means a request failed; keep the
      // last good copy rather than saving a blank one.
      if (!d.myName || d.players.length === 0) return;
      const now = new Date();
      if (saveSnapshot(getClubId(), d, now)) setLastSync(now.toISOString());
    }, 1000);
    return () => clearTimeout(t);
  }, [
    dataReady, isLoggedIn, myName, players, settings, rsvpData, guestData, rsvpHours, attendanceData,
    completedSessions, pendingPayments, playerTransfers, courtPayments, miscExpenses,
    extraSessions, extraSessionRsvps, extraSessionGuests,
  ]);

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;

    // Show the saved copy straight away; fresh data replaces it below.
    if (hydrateFromSnapshot()) setDataReady(true);

    const loadAll = async () => {
      // No connection: keep showing the saved copy. Loading now would only
      // blank the screen; it runs again when the phone is back online.
      if (isOffline()) return;
      // Pick the club first: every query below is kept inside it.
      // Your name in this club comes from your membership, not the device.
      const ms = await resolveClub();
      setMemberships(ms);
      const mine = ms?.find(m => m.club_id === getClubId());
      if (mine) setMyName(mine.player_name);
      // Already unlocked on the server (a new group's creator is, for 12 h, and
      // so is an admin who unlocked earlier): no need to ask for the PIN again.
      if (!DEMO_MODE && mine && getClubId()) {
        const { data: unlocked } = await supabase.rpc('is_unlocked_admin', { p_club: getClubId() });
        if (unlocked === true) setPinVerified(true);
      }
      await Promise.all([
        loadPlayers(),
        loadSettings(),
        loadRSVPs(),
        loadAttendance(),
        loadCompletedSessions(),
        loadPendingPayments(),
        loadPlayerTransfers(),
        loadCourtPayments(),
        loadMiscExpenses(),
        loadFinanceHistory(),
        loadExtraSessions(),
        loadExtraSessionRsvps(),
        loadExtraSessionGuests(),
      ]);
    };
    reloadAllRef.current = async () => {
      await loadAll();
      if (!isOffline()) freshLoad.current = true;
    };
    void reloadAllRef.current().then(() => setDataReady(true));
  }, [
    loadPlayers, loadSettings, loadRSVPs, loadAttendance, loadCompletedSessions,
    loadPendingPayments, loadPlayerTransfers, loadCourtPayments, loadMiscExpenses,
    loadFinanceHistory, loadExtraSessions, loadExtraSessionRsvps, loadExtraSessionGuests,
  ]);

  // ── Live updates ─────────────────────────────────────────────────────────────
  // Paused while the app sits in the background (saves battery), bursts are
  // coalesced, and everything reloads once when the player comes back.
  useLiveTables('app_realtime', [
    { table: 'transactions', onChange: () => loadWallets() },
    { table: 'players', onChange: () => loadPlayers() },
    { table: 'rsvps', group: 'rsvps', onChange: () => loadRSVPs() },
    { table: 'guests', group: 'rsvps', onChange: () => loadRSVPs() },
    { table: 'settings', onChange: () => loadSettings() },
    { table: 'completed_sessions', onChange: () => loadCompletedSessions() },
    { table: 'player_transfers', onChange: () => loadPlayerTransfers() },
    { table: 'attendance', onChange: () => loadAttendance() },
    { table: 'extra_sessions', onChange: () => loadExtraSessions() },
    { table: 'extra_session_rsvps', onChange: () => loadExtraSessionRsvps() },
    { table: 'extra_session_guests', onChange: () => loadExtraSessionGuests() },
    { table: 'payments', onChange: () => loadPendingPayments() },
    { table: 'court_payments', onChange: () => loadCourtPayments() },
  ], {
    onResume: () => { if (isOffline()) return; void reloadAllRef.current?.(); void loadWallets(); },
  });

  // Back online after a gap: load everything fresh.
  useEffect(() => {
    const onOnline = () => { void reloadAllRef.current?.(); void loadWallets(); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [loadWallets]);

  // ── Name picker trigger ───────────────────────────────────────────────────────
  useEffect(() => {
    if (!myName) setShowNamePicker(true);
  }, [dataReady, myName]);

  // ── Admin list ────────────────────────────────────────────────────────────────
  // Admins are managed in the Admin tab (set_player_admin), never hardcoded.
  const adminNames = React.useMemo(
    () => players.filter(p => p.role === 'admin' && !p.archived).map(p => p.name),
    [players],
  );
  const adminKey = adminNames.join('|');

  // ── OneSignal registration ────────────────────────────────────────────────────
  useEffect(() => {
    if (!myName || !dataReady) return;
    registerPlayerForNotifications(myName, adminNames);
    registerNativePush(myName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myName, dataReady, adminKey]);

  // ── Refresh tab ───────────────────────────────────────────────────────────────
  const refreshTab = useCallback(async () => {
    await Promise.all([
      loadPlayers(),
      loadRSVPs(),
      loadCompletedSessions(),
      loadAttendance(),
      loadExtraSessions(),
      loadExtraSessionRsvps(),
    ]);
  }, [loadPlayers, loadRSVPs, loadCompletedSessions, loadAttendance, loadExtraSessions, loadExtraSessionRsvps]);

  // ── currentUser Dynamic Role Resolution ───────────────────────────────────────
  const currentUser = React.useMemo(() => {
    if (!myName) return null;
    const player = players.find(p => p.name.toUpperCase() === myName.toUpperCase());
    const treasurerName = (settings.treasurer || 'Treasurer').toUpperCase();
    const normalizedName = myName.toUpperCase();
    // Anyone on the admin list, or with a server-confirmed admin session, gets
    // the admin screens. Every admin action is still checked on the server.
    const isNamedAdmin = player?.role === 'admin'
      || (!!sessionAdminName && sessionAdminName.toUpperCase() === normalizedName);
    return {
      name: myName,
      id: player?.id,
      role: isNamedAdmin ? 'admin' : normalizedName === treasurerName ? 'treasurer' : 'player',
    };
  }, [myName, players, settings, sessionAdminName]);

  const value: AppContextValue = {
    myName, setMyName, currentUser, adminNames, memberships,
    activeTab, setActiveTab,
    hiddenTabs, toggleTabVisibility,
    showNamePicker, setShowNamePicker,
    dataReady, fontSize, toast, showToast, refreshTab,
    pinVerified, verifyAdminPin, adminWrite, submitPin, changeAdminPin,
    unlockAdminWithFaceId, adminPinKnown, prepareAdminFaceIdSetup,
    isLoggedIn, loginWithPin, loginWithFaceId, setupPin, resetPlayerPin, requestPinReset, startPinSetup, confirmPinReset, logout,
    players, setPlayers, loadPlayers, loadWallets,
    handleSettleAndArchive, handleUnarchivePlayer,
    settings, loadSettings,
    rsvpData, guestData, setGuestData, courtData, setCourtData,
    ratePerCourt, setRatePerCourt, loadRSVPs, rsvpTimestamps, rsvpHours, playDays, handleSetRsvpHours,
    attendanceData, loadAttendance,
    completedSessions, loadCompletedSessions, completeSession, completeExtraSession,
    handleUpdateSessionPlayerHours, handleUpdateSessionCourts, handleSendSessionEmails, handleSendExtraSessionEmails, handleToggleExtraSessionLock,
    pendingPayments, loadPendingPayments, confirmedPayments,
    playerTransfers, loadPlayerTransfers,
    courtPayments, miscExpenses, loadMiscExpenses,
    financeHistory, loadFinanceHistory,
    remainingFunds, remainingHours, activePlayerCount,
    extraSessions, loadExtraSessions,
    extraSessionRsvps, loadExtraSessionRsvps,
    extraSessionGuests, loadExtraSessionGuests,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
