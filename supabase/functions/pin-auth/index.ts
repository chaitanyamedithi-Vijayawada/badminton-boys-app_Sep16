import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  admin as supabase, ADMIN_UNLOCK_HOURS, checkPin, clearFailures, getCaller, hashPin,
  issueSession, lockedFor, recordFailure, verifyPlayerPin, type Caller,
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
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

// ── Admin PIN ────────────────────────────────────────────────────────────────
// Stored hashed under settings.admin_pin_hash (not readable by the browser).
// Attempts are rate-limited per admin, so one person can't lock the others out.
const ADMIN_HASH_KEY = "admin_pin_hash";
const ADMIN_LIMIT = { maxFails: 10, lockMinutes: 10, windowMinutes: 15 };

type AdminCheck = { ok: boolean; locked?: boolean; retryAfterSeconds?: number; error?: string };

async function checkAdminPin(caller: Caller, pin: string): Promise<AdminCheck> {
  if (caller.kind !== "player") return { ok: false, error: "login_required" };
  if (!caller.isAdmin) return { ok: false, error: "not_admin" };
  const bucket = `__admin__:${caller.playerId}`;
  const locked = await lockedFor(bucket);
  if (locked) return { ok: false, locked: true, retryAfterSeconds: locked };
  if (!/^\d{4,8}$/.test(pin)) return { ok: false };

  const { data: row } = await supabase.from("settings").select("value").eq("key", ADMIN_HASH_KEY).maybeSingle();
  const res = await checkPin(pin, row?.value);
  if (res.ok) {
    await clearFailures(bucket);
    if (res.legacy) {
      await supabase.from("settings").update({ value: await hashPin(pin) }).eq("key", ADMIN_HASH_KEY);
    }
    return { ok: true };
  }
  const lock = await recordFailure(bucket, ADMIN_LIMIT);
  return lock ? { ok: false, locked: true, retryAfterSeconds: lock } : { ok: false };
}

// ── Player PINs: 4 or 6 digits ───────────────────────────────────────────────
const PLAYER_PIN = /^(\d{4}|\d{6})$/;

type PlayerRow = { id: string; name: string; pin: string | null; email: string | null; archived: boolean | null };

async function findPlayer(name: string): Promise<PlayerRow | null> {
  const { data } = await supabase
    .from("players").select("id, name, pin, email, archived").eq("name", name).maybeSingle();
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
async function issueResetCode(player: PlayerRow | null): Promise<{ ok: true } | { ok: false; retryAfterSeconds: number }> {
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
      const club = await getClub();
      await sendAccountEmail(
        email,
        `${code} is your ${club.name} PIN code`,
        `<p style="margin:0 0 12px;">Hi ${escapeHtml(player.name)},</p>
  <p style="margin:0 0 16px;">Use this code in the app to set a new PIN:</p>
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
    const club = await getClub();
    await sendAccountEmail(
      to,
      `Your ${club.name} PIN was changed`,
      `<p style="margin:0 0 12px;">Hi ${escapeHtml(player.name)},</p>
  <p style="margin:0 0 12px;">Your PIN for the ${escapeHtml(club.name)} app was just changed.</p>
  <p style="margin:0;color:#94a3b8;font-size:13px;">If this wasn't you, tell a club admin straight away.</p>`,
    );
  })());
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

    // ── LOGIN ────────────────────────────────────────────────────────────────
    if (action === "login") {
      const name = String(body.name ?? "").trim();
      const pin = String(body.pin ?? "");
      if (!name || pin.length < 4) return json({ ok: false, error: "invalid_input" }, 400);

      const res = await verifyPlayerPin(name, pin);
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

      const player = await findPlayer(name);
      if (!player) return json({ ok: false, error: "no_such_player" }, 404);

      if (player.pin) {
        // Changing a PIN needs the current one (rate-limited, so this can't
        // be used to guess PINs).
        const check = await verifyPlayerPin(name, currentPin);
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

      await clearFailures(name);
      if (player.pin) notifyPinChanged(player);
      const issued = await issueSession(player.id);
      return json({ ok: true, ...issued });
    }

    // ── FIRST PIN: does this player need an emailed code? ─────────────────────
    // Only answers for players with no PIN yet, so it can't be used to learn
    // who has an email on file among players who already log in.
    if (action === "setup-start") {
      const name = String(body.name ?? "").trim();
      const player = name ? await findPlayer(name) : null;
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
      const sent = await issueResetCode(await findPlayer(name));
      return sent.ok ? json({ ok: true }) : json({ ok: false, error: "too_many", retryAfterSeconds: sent.retryAfterSeconds });
    }

    // ── FORGOT PIN / FIRST PIN: code + new PIN → logged in ────────────────────
    if (action === "reset-confirm") {
      const name = String(body.name ?? "").trim();
      const code = String(body.code ?? "").trim();
      const newPin = String(body.newPin ?? "");
      if (!name || !PLAYER_PIN.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);

      const player = await findPlayer(name);
      if (!player || !(await checkResetCode(player.id, code))) return json({ ok: false, error: "bad_code" });

      const { error } = await savePin(player.id, newPin);
      if (error) return json({ ok: false, error: error.message }, 500);
      await supabase.from("pin_reset_codes")
        .update({ code_hash: null, expires_at: null }).eq("player_id", player.id);
      await clearFailures(name);
      if (player.pin) notifyPinChanged(player);
      const issued = await issueSession(player.id);
      return json({ ok: true, ...issued });
    }

    const caller = await getCaller(req);

    // ── ADMIN PIN: VERIFY (unlock admin mode) ─────────────────────────────────
    if (action === "verify-admin") {
      const result = await checkAdminPin(caller, String(body.pin ?? ""));
      if (result.ok && caller.kind === "player") {
        const expires_at = new Date(Date.now() + ADMIN_UNLOCK_HOURS * 3600_000).toISOString();
        await supabase.from("admin_unlocks").upsert({ user_id: caller.userId, expires_at }, { onConflict: "user_id" });
      }
      return json(result, result.error === "login_required" ? 401 : result.error === "not_admin" ? 403 : 200);
    }

    // ── ADMIN PIN: CHANGE ─────────────────────────────────────────────────────
    if (action === "set-admin") {
      const newPin = String(body.newPin ?? "");
      if (!/^\d{4,8}$/.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);
      const check = await checkAdminPin(caller, String(body.currentPin ?? ""));
      if (!check.ok) return json({ ...check, error: check.error ?? "admin_auth_failed" }, 403);

      const { error } = await supabase.from("settings").upsert(
        { key: ADMIN_HASH_KEY, value: await hashPin(newPin) },
        { onConflict: "key" },
      );
      if (error) return json({ ok: false, error: error.message }, 500);
      await supabase.from("settings").delete().eq("key", "admin_pin");
      return json({ ok: true });
    }

    // ── ADMIN RESET OF A PLAYER'S PIN ─────────────────────────────────────────
    if (action === "reset") {
      const playerId = String(body.playerId ?? "");
      if (!playerId) return json({ ok: false, error: "invalid_input" }, 400);

      const check = await checkAdminPin(caller, String(body.adminPin ?? ""));
      if (!check.ok) return json({ ...check, error: check.error ?? "admin_auth_failed" }, 403);

      const { error } = await supabase
        .from("players").update({ pin: null, pin_length: null }).eq("id", playerId);
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (err) {
    console.error("pin-auth error:", err);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
