import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin, getCaller } from "../_shared/security.ts";

// Account actions for the logged-in player (native app + web):
//
//  register-push  { token, platform: "ios" | "android", sandbox? }
//      Links this phone's native push token to the caller in OneSignal, with the
//      same player_name / is_admin tags the web SDK sets, so every existing push
//      (send-notification filters by those tags) also reaches the iOS/Android app.
//      The player name comes from the login session, never from the request.
//
//  delete-account { confirm: "DELETE" }
//      Apple/Google require in-app account deletion. Removes the login (auth
//      user, Face ID passkeys, PIN, reset codes), push subscriptions and
//      personal details (email, photo, shirt size, emoji), and archives the
//      player. The club's money records (transactions, payments) are kept, as
//      the club needs them for its accounts; the privacy policy says so.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const OS_APP_ID = (Deno.env.get("ONESIGNAL_APP_ID") ?? "").trim();
const OS_API_KEY = (Deno.env.get("ONESIGNAL_REST_API_KEY") ?? "").trim();
const OS_AUTH = `${OS_API_KEY.startsWith("os_v2_") ? "Key" : "Basic"} ${OS_API_KEY}`;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

async function registerPush(playerName: string, isAdmin: boolean, body: Record<string, unknown>) {
  const token = typeof body.token === "string" ? body.token.trim() : "";
  const platform = body.platform === "android" ? "android" : body.platform === "ios" ? "ios" : null;
  if (!token || token.length > 512 || !platform) return json({ error: "bad_request" }, 400);
  if (platform === "ios" && !/^[0-9a-f]{64,200}$/i.test(token)) return json({ error: "bad_token" }, 400);
  if (!OS_APP_ID || !OS_API_KEY) return json({ error: "push_not_configured" }, 503);

  const sub: Record<string, unknown> = {
    type: platform === "ios" ? "iOSPush" : "AndroidPush",
    token,
    enabled: true,
    notification_types: 1,
  };
  if (platform === "ios" && body.sandbox === true) sub.test_type = 1; // Xcode debug builds

  const res = await fetch(`https://api.onesignal.com/apps/${OS_APP_ID}/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: OS_AUTH },
    body: JSON.stringify({
      identity: { external_id: playerName },
      properties: { tags: { player_name: playerName, is_admin: isAdmin ? "true" : "false" } },
      subscriptions: [sub],
    }),
  });
  const text = await res.text();
  console.log("register-push", JSON.stringify({ status: res.status, platform }));
  if (!res.ok) return json({ error: "onesignal_failed", status: res.status, detail: text.slice(0, 300) }, 502);
  return json({ ok: true });
}

async function deleteAccount(caller: { userId: string; playerId: string; playerName: string }, body: Record<string, unknown>) {
  if (body.confirm !== "DELETE") return json({ error: "confirm_required" }, 400);
  const { playerId, playerName, userId } = caller;

  // Keep at least one admin: an admin must hand over first.
  const { data: admins } = await admin.from("admin_players").select("player_id");
  const adminIds = (admins ?? []).map((a: { player_id: string }) => a.player_id);
  if (adminIds.includes(playerId) && adminIds.length <= 1) {
    return json({ error: "last_admin" }, 409);
  }

  const steps: Record<string, string> = {};
  const run = async (label: string, fn: () => PromiseLike<{ error: unknown }>) => {
    try { const { error } = await fn(); steps[label] = error ? `error: ${String((error as { message?: string }).message ?? error)}` : "ok"; }
    catch (e) { steps[label] = `error: ${String(e)}`; }
  };

  if (adminIds.includes(playerId)) await run("admin_players", () => admin.from("admin_players").delete().eq("player_id", playerId));
  await run("passkeys", () => admin.from("player_passkeys").delete().eq("player_name", playerName));
  await run("reset_codes", () => admin.from("pin_reset_codes").delete().eq("player_id", playerId));
  await run("admin_unlocks", () => admin.from("admin_unlocks").delete().eq("user_id", userId));
  await run("photo", async () => {
    const safe = playerName.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
    const { error } = await admin.storage.from("avatars").remove([`${safe}.jpg`]);
    return { error };
  });
  await run("profile", () => admin.from("players").update({
    email: null, pin: null, pin_length: null, avatar_url: null, emoji: null, shirt_size: null, archived: true,
  }).eq("id", playerId));
  await run("player_auth", () => admin.from("player_auth").delete().eq("user_id", userId));
  await run("auth_user", async () => {
    const { error } = await admin.auth.admin.deleteUser(userId);
    return { error };
  });

  if (OS_APP_ID && OS_API_KEY) {
    try {
      const r = await fetch(
        `https://api.onesignal.com/apps/${OS_APP_ID}/users/by/external_id/${encodeURIComponent(playerName)}`,
        { method: "DELETE", headers: { Authorization: OS_AUTH } },
      );
      steps.push = r.ok || r.status === 404 ? "ok" : `status ${r.status}`;
    } catch (e) { steps.push = `error: ${String(e)}`; }
  }

  console.log("delete-account", JSON.stringify({ playerId, steps }));
  return json({ ok: true, steps });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  try {
    const caller = await getCaller(req);
    if (caller.kind !== "player") return json({ error: "login_required" }, 401);
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    switch (body.action) {
      case "register-push": return await registerPush(caller.playerName, caller.isAdmin, body);
      case "delete-account": return await deleteAccount(caller, body);
      default: return json({ error: "unknown_action" }, 400);
    }
  } catch (e) {
    console.error("account error", e);
    return json({ error: "internal" }, 500);
  }
});
