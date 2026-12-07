// Shared security helpers for the edge functions:
//   - PIN hashing (salted PBKDF2, with transparent upgrade from the old
//     unsalted SHA-256 hashes)
//   - per-name PIN attempt limiting
//   - issuing a real Supabase Auth session for a player after they prove
//     who they are (PIN or passkey)
//   - working out who is calling a function (a player, an admin, or another
//     server-side job)
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
export const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
export const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
// pg_cron jobs send `x-cron-secret`, read from Supabase Vault (name
// 'cron_secret'); the database function is_cron_secret() checks it, so the
// value never has to be copied anywhere by hand.

export const admin: SupabaseClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// How long an admin stays unlocked after entering the admin PIN.
export const ADMIN_UNLOCK_HOURS = 12;

// ── PIN hashing ──────────────────────────────────────────────────────────────
// New format: pbkdf2$<iterations>$<salt b64>$<hash b64>. Old rows hold a bare
// 64-char SHA-256 hex digest; they still verify, and callers re-hash them in
// the new format on the next successful login.
const PBKDF2_ITERATIONS = 210_000;

function b64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

async function pbkdf2(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return new Uint8Array(bits);
}

async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function hashPin(pin: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(pin, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(hash)}`;
}

/** Checks a PIN against a stored hash. `legacy` is true for old SHA-256 rows. */
export async function checkPin(pin: string, stored: string | null | undefined): Promise<{ ok: boolean; legacy: boolean }> {
  if (!pin || !stored) return { ok: false, legacy: false };
  if (stored.startsWith("pbkdf2$")) {
    const [, iter, salt, hash] = stored.split("$");
    const got = await pbkdf2(pin, unb64(salt), Number(iter));
    return { ok: timingSafeEqual(got, unb64(hash)), legacy: false };
  }
  const enc = new TextEncoder();
  return { ok: timingSafeEqual(enc.encode(await sha256Hex(pin)), enc.encode(stored)), legacy: true };
}

// ── Attempt limiting (pin_login_attempts table, keyed by name/bucket) ────────
export type Limit = { maxFails: number; lockMinutes: number; windowMinutes: number };
export const PLAYER_LIMIT: Limit = { maxFails: 5, lockMinutes: 15, windowMinutes: 15 };

export async function lockedFor(bucket: string): Promise<number> {
  const { data } = await admin.from("pin_login_attempts")
    .select("locked_until").eq("name", bucket).maybeSingle();
  if (data?.locked_until && new Date(data.locked_until) > new Date()) {
    return Math.ceil((new Date(data.locked_until).getTime() - Date.now()) / 1000);
  }
  return 0;
}

/** Records a failure; returns seconds locked (0 if not locked yet). */
export async function recordFailure(bucket: string, limit: Limit): Promise<number> {
  const { data: attempt } = await admin.from("pin_login_attempts")
    .select("fail_count, window_start").eq("name", bucket).maybeSingle();
  const nowMs = Date.now();
  const withinWindow = !!attempt?.window_start &&
    (nowMs - new Date(attempt.window_start).getTime()) < limit.windowMinutes * 60_000;
  const fail_count = withinWindow ? ((attempt?.fail_count ?? 0) + 1) : 1;
  const locked_until = fail_count >= limit.maxFails
    ? new Date(nowMs + limit.lockMinutes * 60_000).toISOString()
    : null;
  await admin.from("pin_login_attempts").upsert({
    name: bucket,
    fail_count,
    window_start: withinWindow ? attempt!.window_start : new Date(nowMs).toISOString(),
    locked_until,
    updated_at: new Date(nowMs).toISOString(),
  }, { onConflict: "name" });
  return locked_until ? limit.lockMinutes * 60 : 0;
}

export async function clearFailures(bucket: string) {
  await admin.from("pin_login_attempts").delete().eq("name", bucket);
}

/**
 * Rate-limited check of a player's PIN, upgrading an old hash on success.
 * Shared by pin-auth and passkey-auth so neither can be used to guess PINs.
 */
export async function verifyPlayerPin(name: string, pin: string, clubId: string | null = null):
  Promise<{ ok: true; playerId: string } | { ok: false; retryAfterSeconds?: number }> {
  const bucket = pinBucket(name, clubId);
  const locked = await lockedFor(bucket);
  if (locked) return { ok: false, retryAfterSeconds: locked };

  let q = admin.from("players").select("id, pin").eq("name", name);
  if (clubId) q = q.eq("club_id", clubId);
  const { data: player } = await q.maybeSingle();
  const res = await checkPin(pin, player?.pin);
  if (!player || !res.ok) {
    const lock = await recordFailure(bucket, PLAYER_LIMIT);
    return lock ? { ok: false, retryAfterSeconds: lock } : { ok: false };
  }
  await clearFailures(bucket);
  if (res.legacy) {
    await admin.from("players").update({ pin: await hashPin(pin) }).eq("id", player.id);
  }
  return { ok: true, playerId: player.id };
}

/** Rate-limit bucket for one player's PIN: the name, per club once there are clubs. */
export function pinBucket(name: string, clubId: string | null): string {
  return clubId ? `${clubId}:${name}` : name;
}

/**
 * The club a logged-out login is for: the one the app names (checked to
 * exist), else the first club ever made (the original club, so app versions
 * that don't send a club keep working). Null before the clubs migration.
 */
export async function loginClubId(requested: unknown): Promise<string | null> {
  if (typeof requested === "string" && /^[0-9a-f-]{36}$/i.test(requested)) {
    const { data, error } = await admin.from("clubs").select("id").eq("id", requested).maybeSingle();
    if (!error && data) return data.id;
  }
  const { data, error } = await admin.from("clubs").select("id").order("created_at").limit(1).maybeSingle();
  return error || !data ? null : data.id;
}

// ── Sessions ─────────────────────────────────────────────────────────────────
export async function isAdminPlayer(playerId: string): Promise<boolean> {
  const { data } = await admin.from("admin_players").select("player_id").eq("player_id", playerId).maybeSingle();
  return !!data;
}

// The club's web address host (settings.app_url), without "www.". Read here
// directly rather than via club.ts, which imports this module.
async function clubHost(): Promise<string> {
  const { data } = await admin.from("settings").select("value").eq("key", "app_url").limit(1).maybeSingle();
  try { return data?.value ? new URL(data.value).hostname.replace(/^www\./, "") : ""; } catch { return ""; }
}

// Each person has one Supabase Auth user (their account), linked to a player
// row per club in player_auth. Its email is synthetic and never receives mail;
// the real address lives in account_emails. A player who logs in by name +
// PIN joins the account that owns their email, if there is one, so the same
// person in two clubs ends up with one account.
async function ensureAuthUser(playerId: string): Promise<string> {
  const { data: link } = await admin.from("player_auth").select("user_id").eq("player_id", playerId).maybeSingle();
  if (link?.user_id) return link.user_id;

  const { data: p } = await admin.from("players").select("email, club_id").eq("id", playerId).maybeSingle();
  const email = typeof p?.email === "string" ? p.email.trim().toLowerCase() : "";
  let userId: string | null = null;
  if (email) {
    const { data: acct, error } = await admin.from("account_emails").select("user_id").eq("email", email).maybeSingle();
    if (!error && acct) userId = acct.user_id;
  }
  const linkTo = async (uid: string) => {
    const row: Record<string, unknown> = { player_id: playerId, user_id: uid };
    if (p?.club_id) row.club_id = p.club_id;
    return (await admin.from("player_auth").insert(row)).error;
  };
  if (userId) {
    // The email's account already has a player in this club (two rows with
    // one email in one group): fall back to an account of this row's own.
    if (!(await linkTo(userId))) return userId;
  }
  userId = await createAccountUser(`player-${playerId}`);
  const linkErr = await linkTo(userId);
  if (linkErr) throw new Error(`link user failed: ${linkErr.message}`);
  return userId;
}

/** A new account (auth user) with a synthetic, never-mailed email. */
export async function createAccountUser(label: string): Promise<string> {
  const email = `${label}@players.${(await clubHost()) || "invalid"}`;
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (error || !data.user) throw new Error(`create user failed: ${error?.message}`);
  return data.user.id;
}

export type IssuedSession = { access_token: string; refresh_token: string; expires_at?: number };

/** Mints a normal Supabase session for a player who has already proven who they are. */
export async function issueSession(playerId: string): Promise<{ session: IssuedSession; isAdmin: boolean; playerName: string; clubId: string | null }> {
  const { data: player } = await admin.from("players").select("*").eq("id", playerId).single();
  const isAdmin = await isAdminPlayer(playerId);
  const userId = await ensureAuthUser(playerId);
  return { session: await sessionForUser(userId), isAdmin, playerName: player!.name, clubId: player!.club_id ?? null };
}

/** A session for an account that has already proven who it is. */
export async function sessionForUser(userId: string): Promise<IssuedSession> {
  const { data: u, error: uErr } = await admin.auth.admin.getUserById(userId);
  if (uErr || !u.user?.email) throw new Error(`load user failed: ${uErr?.message ?? "no email"}`);
  // generateLink does not send an email; it hands back a one-time token that
  // we redeem straight away for a session.
  const { data: link, error } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email });
  if (error || !link?.properties?.hashed_token) throw new Error(`link failed: ${error?.message}`);
  const anon = createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: v, error: vErr } = await anon.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token });
  if (vErr || !v.session) throw new Error(`session failed: ${vErr?.message}`);
  return { access_token: v.session.access_token, refresh_token: v.session.refresh_token, expires_at: v.session.expires_at };
}

// ── Who is calling? ──────────────────────────────────────────────────────────
export type Caller =
  | { kind: "service" }
  // clubId: the club this call is for (null before the clubs migration).
  | { kind: "player"; userId: string; playerId: string; playerName: string; clubId: string | null; isAdmin: boolean; adminUnlocked: boolean }
  | { kind: "none" };

function bearer(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  return h.toLowerCase().startsWith("bearer ") ? h.slice(7).trim() : "";
}

/** Another edge function (service role key) or a cron job (x-cron-secret). */
export async function isServiceCall(req: Request): Promise<boolean> {
  const token = bearer(req);
  if (SERVICE_ROLE_KEY && token && token === SERVICE_ROLE_KEY) return true;
  const cron = req.headers.get("x-cron-secret") ?? "";
  if (!cron) return false;
  const { data, error } = await admin.rpc("is_cron_secret", { s: cron });
  if (error) console.error("is_cron_secret failed:", error.message);
  return data === true;
}

export async function getCaller(req: Request): Promise<Caller> {
  if (await isServiceCall(req)) return { kind: "service" };
  const token = bearer(req);
  if (!token || token === ANON_KEY) return { kind: "none" };
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data.user) return { kind: "none" };
  // One login can be in several clubs: the app names the club it's showing
  // in the X-Club-Id header. With a single club the header isn't needed.
  const link = await clubLink(data.user.id, req.headers.get("x-club-id"));
  if (!link) return { kind: "none" };
  const { data: player } = await admin.from("players").select("name").eq("id", link.player_id).maybeSingle();
  if (!player) return { kind: "none" };
  const isAdmin = await isAdminPlayer(link.player_id);
  let adminUnlocked = false;
  if (isAdmin) {
    let q = admin.from("admin_unlocks").select("expires_at").eq("user_id", data.user.id);
    if (link.club_id) q = q.eq("club_id", link.club_id);
    const { data: unlock } = await q.maybeSingle();
    adminUnlocked = !!unlock && new Date(unlock.expires_at) > new Date();
  }
  return {
    kind: "player", userId: data.user.id, playerId: link.player_id, playerName: player.name,
    clubId: link.club_id, isAdmin, adminUnlocked,
  };
}

/** The caller's player row for the requested club (or their only club). */
async function clubLink(userId: string, requested: string | null): Promise<{ player_id: string; club_id: string | null } | null> {
  const { data, error } = await admin.from("player_auth").select("player_id, club_id").eq("user_id", userId);
  if (error) {
    // Before the clubs migration: one link per login, no club_id column.
    const { data: one } = await admin.from("player_auth").select("player_id").eq("user_id", userId).maybeSingle();
    return one ? { player_id: one.player_id, club_id: null } : null;
  }
  const rows = (data ?? []) as { player_id: string; club_id: string }[];
  if (requested) return rows.find((r) => r.club_id === requested) ?? null;
  return rows.length === 1 ? rows[0] : null;
}

// ── Admin PIN ────────────────────────────────────────────────────────────────
// Stored hashed under settings.admin_pin_hash (not readable by the browser).
// Attempts are rate-limited per admin, so one person can't lock the others out.
export const ADMIN_HASH_KEY = "admin_pin_hash";
const ADMIN_LIMIT: Limit = { maxFails: 10, lockMinutes: 10, windowMinutes: 15 };

export type AdminCheck = { ok: boolean; locked?: boolean; retryAfterSeconds?: number; error?: string };

export async function checkAdminPin(caller: Caller, pin: string): Promise<AdminCheck> {
  if (caller.kind !== "player") return { ok: false, error: "login_required" };
  if (!caller.isAdmin) return { ok: false, error: "not_admin" };
  const bucket = `__admin__:${caller.playerId}`;
  const locked = await lockedFor(bucket);
  if (locked) return { ok: false, locked: true, retryAfterSeconds: locked };
  if (!/^\d{4,8}$/.test(pin)) return { ok: false };

  // Each club has its own admin PIN.
  let q = admin.from("settings").select("value").eq("key", ADMIN_HASH_KEY);
  if (caller.clubId) q = q.eq("club_id", caller.clubId);
  const { data: row } = await q.maybeSingle();
  const res = await checkPin(pin, row?.value);
  if (res.ok) {
    await clearFailures(bucket);
    if (res.legacy) {
      let u = admin.from("settings").update({ value: await hashPin(pin) }).eq("key", ADMIN_HASH_KEY);
      if (caller.clubId) u = u.eq("club_id", caller.clubId);
      await u;
    }
    return { ok: true };
  }
  const lock = await recordFailure(bucket, ADMIN_LIMIT);
  return lock ? { ok: false, locked: true, retryAfterSeconds: lock } : { ok: false };
}

/** Server jobs, or an admin who has unlocked admin mode with the admin PIN. */
export function isTrustedAdmin(c: Caller): boolean {
  return c.kind === "service" || (c.kind === "player" && c.isAdmin && c.adminUnlocked);
}

/**
 * Gate for scheduled jobs: lets through cron (x-cron-secret), other functions
 * (service role) and unlocked admins. Returns a 401/403 response otherwise.
 */
export async function refuseUnlessTrusted(req: Request, headers: Record<string, string> = {}): Promise<Response | null> {
  const caller = await getCaller(req);
  if (isTrustedAdmin(caller)) return null;
  const none = caller.kind === "none";
  return new Response(JSON.stringify({ ok: false, error: none ? "login_required" : "not_allowed" }), {
    status: none ? 401 : 403,
    headers: { ...headers, "Content-Type": "application/json" },
  });
}
