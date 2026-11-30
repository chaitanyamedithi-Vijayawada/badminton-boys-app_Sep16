import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { getCaller, isTrustedAdmin, type Caller } from "../_shared/security.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const OS_APP_ID = "d4b596d7-2437-46e4-b883-cf06b43bc590";
const OS_API_KEY = (Deno.env.get("ONESIGNAL_REST_API_KEY") ?? "").trim();
// New OneSignal keys (os_v2_...) use the "Key" scheme; legacy keys use "Basic".
const OS_AUTH = `${OS_API_KEY.startsWith("os_v2_") ? "Key" : "Basic"} ${OS_API_KEY}`;

// Where a tapped notification opens. The custom domain works regardless of
// which host (Netlify/Vercel) serves the app.
const APP_URL = "https://badmintonboys.net";

// Never send people to an old *.netlify.app / *.vercel.app address — those can
// be renamed or deleted (that caused the "Site not found" taps). Keep the path.
function resolveUrl(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim()) return APP_URL;
  try {
    const u = new URL(raw, APP_URL);
    if (u.hostname.endsWith("netlify.app") || u.hostname.endsWith("vercel.app")) {
      return APP_URL + u.pathname + u.search + u.hash;
    }
    return u.toString();
  } catch {
    return APP_URL;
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
    if (!OS_API_KEY) {
      return new Response(
        JSON.stringify({ ok: false, error: "ONESIGNAL_REST_API_KEY not configured" }),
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

    const payload: Record<string, unknown> = {
      app_id: OS_APP_ID,
      headings: body.headings || { en: "CourtCrew" },
      contents: body.contents || { en: body.message || "" },
      url: resolveUrl(body.url),
    };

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
