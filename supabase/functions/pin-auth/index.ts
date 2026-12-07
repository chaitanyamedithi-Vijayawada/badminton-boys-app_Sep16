import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  admin as supabase, ADMIN_HASH_KEY, ADMIN_UNLOCK_HOURS, checkAdminPin, checkPin, clearFailures,
  getCaller, hashPin, isTrustedAdmin, issueSession, loginClubId, pinBucket, verifyPlayerPin,
} from "../_shared/security.ts";
import { escapeHtml, inBackground, looksLikeEmail, sendAccountEmail } from "../_shared/mail.ts";
import { getClub } from "../_shared/club.ts";

// PIN login, PIN changes, "forgot PIN" codes and the admin PIN.
//
// A correct player PIN returns a real Supabase session ({ session }) that the
// app stores and sends with its calls. Admin actions need BOTH: the caller is
// logged in as one of the club admins (admin_players), AND they enter the
// admin PIN. Entering it unlocks admin mode for ADMIN_UNLOCK_HOURS.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Club-Id",
};

// ── Admin PIN ────────────────────────────────────────────────────────────────
// checkAdminPin / ADMIN_HASH_KEY live in _shared/security.ts, because
// passkey-auth also needs the admin PIN to turn on Face ID admin unlock.

// ── Player PINs: 4 or 6 digits ───────────────────────────────────────────────
const PLAYER_PIN = /^(\d{4}|\d{6})$/;

type PlayerRow = { id: string; name: string; pin: string | null; email: string | null; archived: boolean | null; club_id?: string | null };

// Names are unique per club, so a logged-out request names its club
// (body.club_id); older app versions mean the original club (loginClubId).
async function findPlayer(name: string, clubId: string | null): Promise<PlayerRow | null> {
  let q = supabase.from("players").select("*").eq("name", name);
  if (clubId) q = q.eq("club_id", clubId);
  const { data } = await q.maybeSingle();
  return data as PlayerRow | null;
}

async function savePin(playerId: string, pin: string) {
  return await supabase.from("players")
    .update({ pin: await hashPin(pin), pin_length: pin.length }).eq("id", playerId);
}

// ── Reset codes (emailed, 6 digits) ──────────────────────────────────────────
// Stored hashed in pin_reset_codes (server-only). A code lasts 15 minutes and
// allows 5 tries; a player can ask for 3 codes an hour. Requests are counted
// whether or not the player has an email, and the reply is the same either
// way, so the reset screen never reveals who has an email on file.
const RESET = { codeMinutes: 15, maxSends: 3, sendWindowMinutes: 60 };

function randomCode(): string {
  const buf = new Uint32Array(1);
  // Rejection sampling keeps every 6-digit code equally likely.
  do { crypto.getRandomValues(buf); } while (buf[0] >= 4_294_000_000);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

/** Emails a fresh code if the player has an email. Rate-limited per player. */
async function issueResetCode(
  player: PlayerRow | null,
  purpose: "pin" | "admin" = "pin",
): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
  const code = randomCode();
  const codeHash = await hashPin(code); // always hash, so timing is the same with or without an email
  if (!player) return { ok: true };

  const now = Date.now();
  const { data: row } = await supabase.from("pin_reset_codes")
    .select("send_count, window_start").eq("player_id", player.id).maybeSingle();
  const windowStart = row ? new Date(row.window_start).getTime() : now;
  const inWindow = !!row && now - windowStart < RESET.sendWindowMinutes * 60_000;
  const sent = inWindow ? row!.send_count : 0;
  if (sent >= RESET.maxSends) {
    return { ok: false, retryAfterSeconds: Math.ceil((windowStart + RESET.sendWindowMinutes * 60_000 - now) / 1000) };
  }

  const email = !player.archived && looksLikeEmail(player.email) ? player.email.trim() : null;
  await supabase.from("pin_reset_codes").upsert({
    player_id: player.id,
    code_hash: email ? codeHash : null,
    expires_at: email ? new Date(now + RESET.codeMinutes * 60_000).toISOString() : null,
    attempts: 0,
    send_count: sent + 1,
    window_start: new Date(inWindow ? windowStart : now).toISOString(),
  }, { onConflict: "player_id" });

  if (email) {
    inBackground((async () => {
      const club = await getClub(player.club_id ?? null);
      await sendAccountEmail(
        email,
        purpose === "admin" ? `${code} is your ${club.name} admin PIN code` : `${code} is your ${club.name} PIN code`,
        `<p style="margin:0 0 12px;">Hi ${escapeHtml(player.name)},</p>
  <p style="margin:0 0 16px;">Use this code in the app to set a new ${purpose === "admin" ? "admin PIN for the group" : "PIN"}:</p>
  <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#f8fafc;background:#1e293b;border-radius:12px;padding:16px;text-align:center;">${code}</div>
  <p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">It works for ${RESET.codeMinutes} minutes. If you didn't ask for this, you can ignore this email. Your PIN hasn't changed.</p>`,
      );
    })());
  }
  return { ok: true };
}

/** Uses one try on the player's code. True if the code is right. */
async function checkResetCode(playerId: string, code: string): Promise<boolean> {
  if (!/^\d{6}$/.test(code)) return false;
  const { data: hash, error } = await supabase.rpc("take_pin_reset_attempt", { p_player: playerId });
  if (error) { console.error("take_pin_reset_attempt failed:", error.message); return false; }
  if (!hash) return false;
  return (await checkPin(code, hash as string)).ok;
}

function notifyPinChanged(player: PlayerRow) {
  if (player.archived || !looksLikeEmail(player.email)) return;
  const to = player.email.trim();
  inBackground((async () => {
    const club = await getClub(player.club_id ?? null);
    await sendAccountEmail(
      to,
      `Your ${club.name} PIN was changed`,
      `<p style="margin:0 0 12px;">Hi ${escapeHtml(player.name)},</p>
  <p style="margin:0 0 12px;">Your PIN for the ${escapeHtml(club.name)} app was just changed.</p>
  <p style="margin:0;color:#94a3b8;font-size:13px;">If this wasn't you, tell a club admin straight away.</p>`,
    );
  })());
}

/** The caller's player row, with their sign-in email if the row has none. */
async function adminWithEmail(playerId: string, userId: string): Promise<PlayerRow | null> {
  const { data } = await supabase.from("players").select("*").eq("id", playerId).maybeSingle();
  const player = data as PlayerRow | null;
  if (!player) return null;
  if (!looksLikeEmail(player.email)) {
    const { data: acct } = await supabase.from("account_emails").select("email").eq("user_id", userId).maybeSingle();
    if (acct?.email) player.email = acct.email as string;
  }
  return player;
}

function maskEmail(email: string | null): string | null {
  if (!email || !looksLikeEmail(email)) return null;
  const [user, domain] = email.trim().split("@");
  return `${user.slice(0, 2)}${"•".repeat(Math.max(1, user.length - 2))}@${domain}`;
}

/** Saves a club's admin PIN and turns Face ID admin unlock off in that club. */
async function saveAdminPin(club: string | null, newPin: string): Promise<string | null> {
  const row: Record<string, unknown> = { key: ADMIN_HASH_KEY, value: await hashPin(newPin) };
  if (club) row.club_id = club;
  const { error } = await supabase.from("settings").upsert(row, { onConflict: club ? "club_id,key" : "key" });
  if (error) return error.message;
  let old = supabase.from("settings").delete().eq("key", "admin_pin");
  if (club) old = old.eq("club_id", club);
  await old;
  // A new admin PIN turns Face ID admin unlock off on every device in
  // this club; each admin turns it back on with the new PIN.
  let keys = supabase.from("player_passkeys").update({ admin_unlock: false }).eq("admin_unlock", true);
  if (club) {
    const { data: ids } = await supabase.from("players").select("id").eq("club_id", club);
    keys = keys.in("player_id", (ids ?? []).map((r: { id: string }) => r.id));
  }
  await keys;
  return null;
}

async function hasAdminPin(clubId: string | null): Promise<boolean> {
  let q = supabase.from("settings").select("value").in("key", [ADMIN_HASH_KEY, "admin_pin"]);
  if (clubId) q = q.eq("club_id", clubId);
  const { data } = await q;
  return (data ?? []).some((r: { value: string | null }) => !!r.value);
}

/** Admin mode stays unlocked for this login in this club only. */
async function saveUnlock(userId: string, clubId: string | null, expires_at: string) {
  const row: Record<string, unknown> = { user_id: userId, expires_at };
  if (clubId) row.club_id = clubId;
  const { error } = await supabase.from("admin_unlocks").upsert(row, { onConflict: clubId ? "user_id,club_id" : "user_id" });
  // Before 20261217000000 the key is user_id alone.
  if (error && clubId) await supabase.from("admin_unlocks").upsert(row, { onConflict: "user_id" });
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "login");
    const clubId = await loginClubId(body.club_id ?? req.headers.get("x-club-id"));

    // ── LOGIN ────────────────────────────────────────────────────────────────
    if (action === "login") {
      const name = String(body.name ?? "").trim();
      const pin = String(body.pin ?? "");
      if (!name || pin.length < 4) return json({ ok: false, error: "invalid_input" }, 400);

      const res = await verifyPlayerPin(name, pin, clubId);
      if (!res.ok) {
        return res.retryAfterSeconds
          ? json({ ok: false, locked: true, retryAfterSeconds: res.retryAfterSeconds })
          : json({ ok: false });
      }
      const issued = await issueSession(res.playerId);
      return json({ ok: true, ...issued });
    }

    // ── SET / CHANGE PIN ──────────────────────────────────────────────────────
    if (action === "set") {
      const name = String(body.name ?? "").trim();
      const newPin = String(body.newPin ?? body.pin ?? "");
      const currentPin = body.currentPin != null ? String(body.currentPin) : "";
      if (!name || !PLAYER_PIN.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);

      const player = await findPlayer(name, clubId);
      if (!player) return json({ ok: false, error: "no_such_player" }, 404);

      if (player.pin) {
        // Changing a PIN needs the current one (rate-limited, so this can't
        // be used to guess PINs).
        const check = await verifyPlayerPin(name, currentPin, clubId);
        if (!check.ok) {
          return json({ ok: false, error: "current_pin_required", retryAfterSeconds: check.retryAfterSeconds });
        }
      } else if (looksLikeEmail(player.email)) {
        // First PIN for a player whose email we know: they prove it's them
        // with an emailed code instead (see setup-start / reset-confirm).
        return json({ ok: false, error: "code_required" });
      }

      const { error } = await savePin(player.id, newPin);
      if (error) return json({ ok: false, error: error.message }, 500);

      await clearFailures(pinBucket(name, clubId));
      if (player.pin) notifyPinChanged(player);
      const issued = await issueSession(player.id);
      return json({ ok: true, ...issued });
    }

    // ── FIRST PIN AFTER EMAIL SIGN-IN ─────────────────────────────────────────
    // A player who signed in with an emailed code has already proved who they
    // are, so they can set their first PIN for this group without another
    // code. Never changes an existing PIN (that needs the current one: "set").
    if (action === "set-own") {
      const caller = await getCaller(req);
      if (caller.kind !== "player") return json({ ok: false, error: "login_required" }, 401);
      const newPin = String(body.newPin ?? "");
      if (!PLAYER_PIN.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);
      const { data: me } = await supabase.from("players").select("id, pin").eq("id", caller.playerId).maybeSingle();
      if (!me) return json({ ok: false, error: "no_such_player" }, 404);
      if (me.pin) return json({ ok: false, error: "has_pin" }, 409);
      const { error } = await savePin(me.id, newPin);
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true });
    }

    // ── FIRST PIN: does this player need an emailed code? ─────────────────────
    // Only answers for players with no PIN yet, so it can't be used to learn
    // who has an email on file among players who already log in.
    if (action === "setup-start") {
      const name = String(body.name ?? "").trim();
      const player = name ? await findPlayer(name, clubId) : null;
      if (!player || player.pin || player.archived || !looksLikeEmail(player.email)) {
        return json({ ok: true, codeRequired: false });
      }
      const sent = await issueResetCode(player);
      return sent.ok
        ? json({ ok: true, codeRequired: true })
        : json({ ok: false, codeRequired: true, error: "too_many", retryAfterSeconds: sent.retryAfterSeconds });
    }

    // ── FORGOT PIN: email a code ──────────────────────────────────────────────
    // Same reply whether or not the name exists or has an email.
    if (action === "reset-request") {
      const name = String(body.name ?? "").trim();
      if (!name) return json({ ok: false, error: "invalid_input" }, 400);
      const sent = await issueResetCode(await findPlayer(name, clubId));
      return sent.ok ? json({ ok: true }) : json({ ok: false, error: "too_many", retryAfterSeconds: sent.retryAfterSeconds });
    }

    // ── FORGOT PIN / FIRST PIN: code + new PIN → logged in ────────────────────
    if (action === "reset-confirm") {
      const name = String(body.name ?? "").trim();
      const code = String(body.code ?? "").trim();
      const newPin = String(body.newPin ?? "");
      if (!name || !PLAYER_PIN.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);

      const player = await findPlayer(name, clubId);
      if (!player || !(await checkResetCode(player.id, code))) return json({ ok: false, error: "bad_code" });

      const { error } = await savePin(player.id, newPin);
      if (error) return json({ ok: false, error: error.message }, 500);
      await supabase.from("pin_reset_codes")
        .update({ code_hash: null, expires_at: null }).eq("player_id", player.id);
      await clearFailures(pinBucket(name, clubId));
      if (player.pin) notifyPinChanged(player);
      const issued = await issueSession(player.id);
      return json({ ok: true, ...issued });
    }

    const caller = await getCaller(req);

    // ── ADMIN PIN: VERIFY (unlock admin mode) ─────────────────────────────────
    if (action === "verify-admin") {
      if (caller.kind === "player" && caller.isAdmin && !(await hasAdminPin(caller.clubId))) {
        return json({ ok: false, error: "no_admin_pin" });
      }
      const result = await checkAdminPin(caller, String(body.pin ?? ""));
      if (result.ok && caller.kind === "player") {
        const expires_at = new Date(Date.now() + ADMIN_UNLOCK_HOURS * 3600_000).toISOString();
        await saveUnlock(caller.userId, caller.clubId, expires_at);
      }
      return json(result, result.error === "login_required" ? 401 : result.error === "not_admin" ? 403 : 200);
    }

    // ── ADMIN PIN: CHANGE ─────────────────────────────────────────────────────
    if (action === "set-admin") {
      const newPin = String(body.newPin ?? "");
      if (!/^\d{4,8}$/.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);
      if (caller.kind !== "player") return json({ ok: false, error: "login_required" }, 401);
      // A new club has no admin PIN yet: any of its admins sets the first one
      // without a current PIN (also after the creator's 12 h unlock ends).
      const firstPin = (isTrustedAdmin(caller) || caller.isAdmin) && !(await hasAdminPin(caller.clubId));
      if (!firstPin) {
        const check = await checkAdminPin(caller, String(body.currentPin ?? ""));
        if (!check.ok) return json({ ...check, error: check.error ?? "admin_auth_failed" }, 403);
      }

      const err = await saveAdminPin(caller.clubId, newPin);
      if (err) return json({ ok: false, error: err }, 500);
      return json({ ok: true });
    }

    // ── ADMIN PIN: is one set for this group? (Home setup checklist) ──────────
    if (action === "admin-pin-status") {
      if (caller.kind !== "player" || !caller.isAdmin) return json({ ok: false, error: "not_admin" }, 403);
      return json({ ok: true, set: await hasAdminPin(caller.clubId) });
    }

    // ── FORGOT ADMIN PIN: email a code to the signed-in admin ────────────────
    if (action === "admin-reset-request") {
      if (caller.kind !== "player") return json({ ok: false, error: "login_required" }, 401);
      if (!caller.isAdmin) return json({ ok: false, error: "not_admin" }, 403);
      const me = await adminWithEmail(caller.playerId, caller.userId);
      const to = me && !me.archived ? maskEmail(me.email) : null;
      if (!to) return json({ ok: false, error: "no_email" });
      const sent = await issueResetCode(me, "admin");
      return sent.ok ? json({ ok: true, to }) : json({ ok: false, error: "too_many", retryAfterSeconds: sent.retryAfterSeconds });
    }

    // ── FORGOT ADMIN PIN: code + new admin PIN → saved and unlocked ──────────
    if (action === "admin-reset-confirm") {
      if (caller.kind !== "player") return json({ ok: false, error: "login_required" }, 401);
      if (!caller.isAdmin) return json({ ok: false, error: "not_admin" }, 403);
      const code = String(body.code ?? "").trim();
      const newPin = String(body.newPin ?? "");
      if (!/^\d{4,8}$/.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);
      if (!(await checkResetCode(caller.playerId, code))) return json({ ok: false, error: "bad_code" });
      const err = await saveAdminPin(caller.clubId, newPin);
      if (err) return json({ ok: false, error: err }, 500);
      await supabase.from("pin_reset_codes")
        .update({ code_hash: null, expires_at: null }).eq("player_id", caller.playerId);
      await clearFailures(`__admin__:${caller.playerId}`);
      const expires_at = new Date(Date.now() + ADMIN_UNLOCK_HOURS * 3600_000).toISOString();
      await saveUnlock(caller.userId, caller.clubId, expires_at);
      return json({ ok: true });
    }

    // ── ADMIN RESET OF A PLAYER'S PIN ─────────────────────────────────────────
    if (action === "reset") {
      const playerId = String(body.playerId ?? "");
      if (!playerId) return json({ ok: false, error: "invalid_input" }, 400);

      // An admin who already unlocked admin mode (PIN or Face ID) needn't type
      // the admin PIN again; anyone else must send it.
      if (!isTrustedAdmin(caller)) {
        const check = await checkAdminPin(caller, String(body.adminPin ?? ""));
        if (!check.ok) return json({ ...check, error: check.error ?? "admin_auth_failed" }, 403);
      }

      // Only a player in the admin's own club.
      let upd = supabase.from("players").update({ pin: null, pin_length: null }).eq("id", playerId);
      if (caller.kind === "player" && caller.clubId) upd = upd.eq("club_id", caller.clubId);
      const { error } = await upd;
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (err) {
    console.error("pin-auth error:", err);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
