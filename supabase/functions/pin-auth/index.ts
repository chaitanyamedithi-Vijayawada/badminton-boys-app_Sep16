import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import {
  admin as supabase, ADMIN_UNLOCK_HOURS, checkPin, clearFailures, getCaller, hashPin,
  issueSession, lockedFor, recordFailure, verifyPlayerPin, type Caller,
} from "../_shared/security.ts";

// PIN login, PIN changes and the admin PIN.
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
      if (!name || !/^\d{4,8}$/.test(newPin)) return json({ ok: false, error: "invalid_input" }, 400);

      const { data: player } = await supabase
        .from("players").select("id, pin").eq("name", name).maybeSingle();
      if (!player) return json({ ok: false, error: "no_such_player" }, 404);

      // A player who already has a PIN must prove the current one to change it
      // (rate-limited, so this can't be used to guess PINs).
      if (player.pin) {
        const check = await verifyPlayerPin(name, currentPin);
        if (!check.ok) {
          return json({ ok: false, error: "current_pin_required", retryAfterSeconds: check.retryAfterSeconds });
        }
      }

      const { error } = await supabase
        .from("players").update({ pin: await hashPin(newPin) }).eq("id", player.id);
      if (error) return json({ ok: false, error: error.message }, 500);

      await clearFailures(name);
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
        .from("players").update({ pin: null }).eq("id", playerId);
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (err) {
    console.error("pin-auth error:", err);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
