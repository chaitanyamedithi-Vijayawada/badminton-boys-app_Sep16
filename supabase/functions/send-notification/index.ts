import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin, getCaller, isTrustedAdmin, type Caller } from "../_shared/security.ts";
import { getClub } from "../_shared/club.ts";
import { isAlertKind, wantsAlert } from "../_shared/alertPrefs.ts";

// Who a push goes to. New callers send `to` (one of):
//   { player_id } / { player_name }  one player, in the call's club
//   { admins: true }                 that club's admins
//   { club: true }                   everyone in that club
// The club is the caller's (X-Club-Id) or, for server jobs, body.club_id.
// Players are reached by their login (OneSignal external id = auth user id),
// so names repeating across clubs can't cross wires. Club and admin pushes
// use per-club tags (club_<id>, admin_<id>) the app sets on each device.
//
// The old body.filters / included_segments form is only accepted while
// there is a single club: with several, "All" would reach other clubs.
type Target = { player_id?: unknown; player_name?: unknown; admins?: unknown; club?: unknown };
type OnePlayer = { id: string; name: string; club_id: string | null; notify_prefs?: unknown };

async function findPlayer(t: Target, clubId: string | null): Promise<OnePlayer | null> {
  let q = admin.from("players").select("id, name, club_id, notify_prefs");
  if (typeof t.player_id === "string" && t.player_id) q = q.eq("id", t.player_id);
  else if (typeof t.player_name === "string" && t.player_name.trim()) q = q.eq("name", t.player_name);
  else return null;
  if (clubId) q = q.eq("club_id", clubId);
  const { data, error } = await q.limit(2);
  if (error || !data || data.length !== 1) return null;
  return data[0] as OnePlayer;
}

async function loginIdsOf(playerId: string): Promise<string[]> {
  const { data } = await admin.from("player_auth").select("user_id").eq("player_id", playerId);
  return (data ?? []).map((r: { user_id: string }) => r.user_id);
}

async function clubCount(): Promise<number> {
  const { count, error } = await admin.from("clubs").select("id", { count: "exact", head: true });
  return error ? 1 : (count ?? 1);
}

// The old form's per-player opt-out check (player_name tag).
async function legacyOptedOut(body: Record<string, unknown>): Promise<boolean> {
  if (!isAlertKind(body.kind)) return false;
  const filters = body.filters as Filter[] | undefined;
  if (!Array.isArray(filters) || filters.length !== 1) return false;
  const f = filters[0];
  if (f.key !== "player_name" || typeof f.value !== "string") return false;
  try {
    const { data, error } = await admin.from("players").select("notify_prefs").eq("name", f.value).maybeSingle();
    if (error || !data) return false;
    return !wantsAlert((data as { notify_prefs?: unknown }).notify_prefs, body.kind);
  } catch {
    return false;
  }
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Club-Id",
};

const OS_APP_ID = (Deno.env.get("ONESIGNAL_APP_ID") ?? "").trim();
const OS_API_KEY = (Deno.env.get("ONESIGNAL_REST_API_KEY") ?? "").trim();
// New OneSignal keys (os_v2_...) use the "Key" scheme; legacy keys use "Basic".
const OS_AUTH = `${OS_API_KEY.startsWith("os_v2_") ? "Key" : "Basic"} ${OS_API_KEY}`;

// Where a tapped notification opens: the club's web address (app_url setting).
// Never send people to a *.netlify.app / *.vercel.app address — those can be
// renamed or deleted (that caused the "Site not found" taps). Keep the path.
function resolveUrl(raw: unknown, appUrl: string): string | undefined {
  if (!appUrl) return typeof raw === "string" && raw.trim() ? raw : undefined;
  if (typeof raw !== "string" || !raw.trim()) return appUrl;
  try {
    const u = new URL(raw, appUrl);
    if (u.hostname.endsWith("netlify.app") || u.hostname.endsWith("vercel.app")) {
      return appUrl + u.pathname + u.search + u.hash;
    }
    return u.toString();
  } catch {
    return appUrl;
  }
}

type Filter = { field?: string; key?: string; relation?: string; value?: unknown };

// Who may send what:
//  - server jobs and unlocked admins: anything (club-wide broadcasts etc.)
//  - any logged-in player: a push to the admins (is_admin tag) or to ONE
//    named player (waitlist moves). Never to the whole club.
//  - anyone else: nothing.
function allowed(caller: Caller, body: Record<string, unknown>): boolean {
  if (isTrustedAdmin(caller)) return true;
  if (caller.kind !== "player") return false;
  const filters = body.filters as Filter[] | undefined;
  if (!Array.isArray(filters) || filters.length !== 1) return false;
  const f = filters[0];
  if (f.field !== "tag" || f.relation !== "=") return false;
  if (f.key === "is_admin" && f.value === "true") return true;
  return f.key === "player_name" && typeof f.value === "string" && f.value.trim() !== "";
}

function reply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    if (!OS_API_KEY || !OS_APP_ID) {
      return new Response(
        JSON.stringify({ ok: false, error: "push not set up: ONESIGNAL_APP_ID and ONESIGNAL_REST_API_KEY are required" }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const body = await req.json();
    const caller = await getCaller(req);
    const target = body.to as Target | undefined;
    const clubId: string | null = caller.kind === "player" ? caller.clubId
      : (typeof body.club_id === "string" ? body.club_id : null);

    const payload: Record<string, unknown> = { app_id: OS_APP_ID };
    if (target && typeof target === "object") {
      if (caller.kind === "none") return reply({ ok: false, error: "login_required" }, 401);
      if (caller.kind === "player" && !clubId) return reply({ ok: false, error: "not_allowed" }, 403);
      if (target.club === true) {
        // Whole club: server jobs and that club's unlocked admins.
        if (!isTrustedAdmin(caller)) return reply({ ok: false, error: "not_allowed" }, 403);
        if (clubId) payload.filters = [{ field: "tag", key: `club_${clubId}`, relation: "=", value: "1" }];
        else payload.included_segments = ["All"];
      } else if (target.admins === true) {
        // Any member may ping their own club's admins.
        payload.filters = clubId
          ? [{ field: "tag", key: `admin_${clubId}`, relation: "=", value: "1" }]
          : [{ field: "tag", key: "is_admin", relation: "=", value: "true" }];
      } else {
        // One player in this club (any member may, e.g. waitlist moves).
        const player = await findPlayer(target, clubId);
        if (!player) return reply({ ok: true, skipped: "no_such_player" });
        if (isAlertKind(body.kind) && !wantsAlert(player.notify_prefs, body.kind)) {
          return reply({ ok: true, skipped: "opted_out" });
        }
        const logins = await loginIdsOf(player.id);
        // Devices not yet on the new app still use the name as their push id.
        // Safe only while one club exists (names can't repeat yet).
        if (await clubCount() <= 1) logins.push(player.name);
        if (!logins.length) return reply({ ok: true, skipped: "not_signed_in" });
        payload.include_aliases = { external_id: logins };
        payload.target_channel = "push";
      }
    } else {
      // Old form, single-club installs only.
      if (!allowed(caller, body)) {
        return reply({ ok: false, error: caller.kind === "none" ? "login_required" : "not_allowed" },
          caller.kind === "none" ? 401 : 403);
      }
      if (await clubCount() > 1) return reply({ ok: false, error: "use_to" }, 400);
      if (await legacyOptedOut(body)) return reply({ ok: true, skipped: "opted_out" });
      if (body.filters) payload.filters = body.filters;
      else payload.included_segments = body.included_segments || ["All"];
    }

    const club = await getClub(clubId);
    payload.headings = body.headings || { en: club.name };
    payload.contents = body.contents || { en: body.message || "" };
    const url = resolveUrl(body.url, club.appUrl);
    if (url) payload.url = url;

    const response = await fetch("https://api.onesignal.com/notifications", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": OS_AUTH,
      },
      body: JSON.stringify(payload),
    });

    const result = await response.json();

    // Log OneSignal's actual outcome so delivery is debuggable from Supabase logs.
    // A 200 can still mean 0 recipients (e.g. "All included players are not subscribed").
    console.log("OneSignal result:", JSON.stringify({
      http_status: response.status,
      id: result.id,
      recipients: result.recipients,
      errors: result.errors,
      url: payload.url,
      target: body.to ?? body.filters ?? body.included_segments ?? "All",
    }));

    // Report OneSignal's refusal as a failure, so callers (e.g. low-balance
    // reminders) don't record a push that never went out.
    return new Response(JSON.stringify({ ok: response.ok, result }), {
      status: response.ok ? 200 : 502,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ ok: false, error: String(e) }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
