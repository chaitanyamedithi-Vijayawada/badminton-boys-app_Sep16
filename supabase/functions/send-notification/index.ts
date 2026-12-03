import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getCaller, isTrustedAdmin, type Caller } from "../_shared/security.ts";
import { getClub } from "../_shared/club.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isAlertKind, wantsAlert } from "../_shared/alertPrefs.ts";

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// A push to ONE player that names its alert kind (body.kind) is skipped when
// that player turned the alert off in Profile → Notifications. Club-wide and
// admin pushes carry no kind and always go out. If the prefs can't be read
// (e.g. the column isn't there yet) the push goes out as before.
async function playerOptedOut(body: Record<string, unknown>): Promise<boolean> {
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
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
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
    if (!allowed(caller, body)) {
      return new Response(
        JSON.stringify({ ok: false, error: caller.kind === "none" ? "login_required" : "not_allowed" }),
        { status: caller.kind === "none" ? 401 : 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (await playerOptedOut(body)) {
      console.log("Push skipped (player turned this alert off):", JSON.stringify({ kind: body.kind, target: body.filters }));
      return new Response(JSON.stringify({ ok: true, skipped: "opted_out" }), {
        status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const club = await getClub();
    const payload: Record<string, unknown> = {
      app_id: OS_APP_ID,
      headings: body.headings || { en: club.name },
      contents: body.contents || { en: body.message || "" },
    };
    const url = resolveUrl(body.url, club.appUrl);
    if (url) payload.url = url;

    if (body.filters) {
      payload.filters = body.filters;
    } else {
      payload.included_segments = body.included_segments || ["All"];
    }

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
      target: body.filters ?? body.included_segments ?? "All",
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
