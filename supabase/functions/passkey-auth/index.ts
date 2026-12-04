import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "npm:@simplewebauthn/server@14";
import { isoBase64URL } from "npm:@simplewebauthn/server@14/helpers";
import {
  ADMIN_UNLOCK_HOURS, checkAdminPin, getCaller, issueSession, verifyPlayerPin,
} from "../_shared/security.ts";
import { getClub } from "../_shared/club.ts";

// Face ID / fingerprint login via passkeys (WebAuthn).
//
// Flow:
//   register-options  (name + PIN)  -> challenge for a new passkey on this device
//   register-verify   (name + resp) -> store the device's PUBLIC key
//   login-options     (name)        -> challenge for that player's passkeys
//   login-verify      (name + resp) -> verify signature, return a login session
//   remove            (name + PIN)  -> delete all of that player's passkeys
//
// Registering requires the player's PIN, so nobody can attach their own Face ID
// to someone else's name. Nothing secret is stored: only public keys.
//
// Face ID admin unlock (caller must be logged in, and an admin right now):
//   admin-enable-options  (admin PIN) -> challenge for the caller's passkeys
//   admin-enable-verify   (resp)      -> mark the passkey that signed as
//                                        allowed to unlock admin mode
//   admin-unlock-options              -> challenge for those marked passkeys
//   admin-unlock-verify   (resp)      -> verify, then unlock admin mode for
//                                        ADMIN_UNLOCK_HOURS (same as the PIN)
//   admin-disable                     -> unmark all of the caller's passkeys
// Changing the admin PIN unmarks every passkey (see pin-auth set-admin), and
// removing an admin stops it at once because admin status is checked on
// every call.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Club-Id",
};

const RP_NAME = "CourtCrew";  // the app, shown by the phone when saving a passkey
const CHALLENGE_TTL_MS = 5 * 60 * 1000;

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

// Which site is asking decides the passkey's "relying party". Passkeys made on
// the club's web address (settings.app_url) work on both the bare and www
// host. Preview builds whose host ends with settings.preview_host_suffix get
// their own (test-only) passkeys, because vercel.app is a public suffix.
// Changing app_url later would orphan everyone's passkeys.
async function rpFor(origin: string | null): Promise<{ rpID: string; origin: string } | null> {
  if (!origin) return null;
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  const host = u.hostname;
  const club = await getClub();
  if (u.protocol === "https:" && club.appHost && (host === club.appHost || host === `www.${club.appHost}`)) {
    return { rpID: club.appHost, origin };
  }
  if (u.protocol === "https:" && club.previewHostSuffix && host.endsWith(club.previewHostSuffix)) {
    return { rpID: host, origin };
  }
  if (host === "localhost") return { rpID: "localhost", origin };
  return null;
}

// Rate-limited and shared with pin-auth, so these PIN-gated actions can't be
// used to guess a player's PIN.
async function pinMatches(name: string, pin: string): Promise<boolean> {
  if (!pin || pin.length < 4) return false;
  return (await verifyPlayerPin(name, pin)).ok;
}

type ChallengeKind = "register" | "login" | "admin_enable" | "admin_unlock";

async function saveChallenge(name: string, kind: ChallengeKind, challenge: string) {
  await supabase.from("passkey_challenges").upsert(
    { player_name: name, kind, challenge, created_at: new Date().toISOString() },
    { onConflict: "player_name,kind" },
  );
}

// One-time use: read and delete in the same step, and reject stale ones.
async function takeChallenge(name: string, kind: ChallengeKind): Promise<string | null> {
  const { data } = await supabase
    .from("passkey_challenges")
    .delete()
    .eq("player_name", name).eq("kind", kind)
    .select("challenge, created_at")
    .maybeSingle();
  if (!data) return null;
  if (Date.now() - new Date(data.created_at).getTime() > CHALLENGE_TTL_MS) return null;
  return data.challenge;
}

type StoredPasskey = { id: string; public_key: string; counter: number | string; transports: string[] | null };

async function passkeysFor(name: string, adminOnly = false): Promise<StoredPasskey[]> {
  let q = supabase
    .from("player_passkeys")
    .select("id, public_key, counter, transports")
    .eq("player_name", name);
  if (adminOnly) q = q.eq("admin_unlock", true);
  const { data } = await q;
  return (data ?? []) as StoredPasskey[];
}

// Checks a signed Face ID response against one of `creds`, using the one-time
// challenge saved under `kind`. Returns the passkey that signed, or an error.
async function checkAssertion(
  name: string, kind: ChallengeKind, creds: StoredPasskey[],
  rp: { rpID: string; origin: string }, response: unknown,
): Promise<{ ok: true; credId: string } | { ok: false; error: string; status: number }> {
  const expectedChallenge = await takeChallenge(name, kind);
  if (!expectedChallenge) return { ok: false, error: "challenge_expired", status: 400 };
  // deno-lint-ignore no-explicit-any
  const resp = response as any;
  const cred = creds.find((c) => c.id === resp?.id);
  if (!cred) return { ok: false, error: "unknown_passkey", status: 400 };
  const verification = await verifyAuthenticationResponse({
    response: resp,
    expectedChallenge,
    expectedOrigin: rp.origin,
    expectedRPID: rp.rpID,
    requireUserVerification: true,
    credential: {
      id: cred.id,
      publicKey: isoBase64URL.toBuffer(cred.public_key),
      counter: Number(cred.counter),
      // deno-lint-ignore no-explicit-any
      transports: (cred.transports ?? undefined) as any,
    },
  });
  if (!verification.verified) return { ok: false, error: "verification_failed", status: 401 };
  await supabase.from("player_passkeys").update({
    counter: verification.authenticationInfo.newCounter,
    last_used_at: new Date().toISOString(),
  }).eq("id", cred.id);
  return { ok: true, credId: cred.id };
}

async function assertionOptions(rpID: string, creds: StoredPasskey[]) {
  return await generateAuthenticationOptions({
    rpID,
    userVerification: "required",
    // deno-lint-ignore no-explicit-any
    allowCredentials: creds.map((c) => ({ id: c.id, transports: (c.transports ?? undefined) as any })),
  });
}

// ── Face ID admin unlock ─────────────────────────────────────────────────────
// Identity comes from the caller's login session, never from the request body.
async function handleAdmin(
  req: Request, action: string, body: Record<string, unknown>, rp: { rpID: string; origin: string },
): Promise<Response> {
  const caller = await getCaller(req);
  if (caller.kind !== "player") return json({ ok: false, error: "login_required" }, 401);
  if (!caller.isAdmin) return json({ ok: false, error: "not_admin" }, 403);
  const name = caller.playerName;

  if (action === "admin-enable-options") {
    const check = await checkAdminPin(caller, String(body.adminPin ?? ""));
    if (!check.ok) return json({ ...check, error: check.error ?? "admin_pin_wrong" }, 403);
    const creds = await passkeysFor(name);
    if (!creds.length) return json({ ok: false, error: "no_passkeys" });
    const options = await assertionOptions(rp.rpID, creds);
    await saveChallenge(name, "admin_enable", options.challenge);
    return json({ ok: true, options });
  }

  if (action === "admin-enable-verify") {
    const res = await checkAssertion(name, "admin_enable", await passkeysFor(name), rp, body.response);
    if (!res.ok) return json({ ok: false, error: res.error }, res.status);
    await supabase.from("player_passkeys").update({ admin_unlock: true }).eq("id", res.credId);
    return json({ ok: true });
  }

  if (action === "admin-unlock-options") {
    const creds = await passkeysFor(name, true);
    if (!creds.length) return json({ ok: false, error: "no_passkeys" });
    const options = await assertionOptions(rp.rpID, creds);
    await saveChallenge(name, "admin_unlock", options.challenge);
    return json({ ok: true, options });
  }

  if (action === "admin-unlock-verify") {
    const res = await checkAssertion(name, "admin_unlock", await passkeysFor(name, true), rp, body.response);
    if (!res.ok) return json({ ok: false, error: res.error }, res.status);
    const expires_at = new Date(Date.now() + ADMIN_UNLOCK_HOURS * 3600_000).toISOString();
    await supabase.from("admin_unlocks").upsert({ user_id: caller.userId, expires_at }, { onConflict: "user_id" });
    return json({ ok: true });
  }

  if (action === "admin-disable") {
    await supabase.from("player_passkeys").update({ admin_unlock: false }).eq("player_name", name);
    return json({ ok: true });
  }

  return json({ ok: false, error: "unknown_action" }, 400);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    const rp = await rpFor(req.headers.get("origin"));
    if (!rp) return json({ ok: false, error: "origin_not_allowed" }, 403);

    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const action = String(body.action ?? "");
    if (action.startsWith("admin-")) return await handleAdmin(req, action, body, rp);

    const name = String(body.name ?? "").trim();
    if (!name) return json({ ok: false, error: "invalid_input" }, 400);

    const { data: player } = await supabase
      .from("players").select("id, name").eq("name", name).maybeSingle();
    if (!player) return json({ ok: false, error: "no_such_player" }, 404);

    // ── Register a new passkey (needs PIN) ─────────────────────────────────
    if (action === "register-options") {
      if (!(await pinMatches(name, String(body.pin ?? "")))) {
        return json({ ok: false, error: "pin_required" }, 403);
      }
      const existing = await passkeysFor(name);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME,
        rpID: rp.rpID,
        userName: name,
        userDisplayName: name,
        userID: new TextEncoder().encode(player.id),
        attestationType: "none",
        // deno-lint-ignore no-explicit-any
        excludeCredentials: existing.map((c) => ({ id: c.id, transports: (c.transports ?? undefined) as any })),
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",          // forces Face ID / fingerprint
          authenticatorAttachment: "platform",   // this phone, not a USB key
        },
      });
      await saveChallenge(name, "register", options.challenge);
      return json({ ok: true, options });
    }

    if (action === "register-verify") {
      const expectedChallenge = await takeChallenge(name, "register");
      if (!expectedChallenge) return json({ ok: false, error: "challenge_expired" }, 400);
      const verification = await verifyRegistrationResponse({
        // deno-lint-ignore no-explicit-any
        response: body.response as any,
        expectedChallenge,
        expectedOrigin: rp.origin,
        expectedRPID: rp.rpID,
        requireUserVerification: true,
      });
      if (!verification.verified || !verification.registrationInfo) {
        return json({ ok: false, error: "verification_failed" }, 400);
      }
      const { credential } = verification.registrationInfo;
      const { error } = await supabase.from("player_passkeys").upsert({
        id: credential.id,
        player_name: name,
        public_key: isoBase64URL.fromBuffer(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports ?? [],
        device_label: String(body.deviceLabel ?? "").slice(0, 80) || null,
      });
      if (error) return json({ ok: false, error: error.message }, 500);
      return json({ ok: true });
    }

    // ── Log in with a passkey ──────────────────────────────────────────────
    if (action === "login-options") {
      const creds = await passkeysFor(name);
      if (!creds.length) return json({ ok: false, error: "no_passkeys" });
      const options = await assertionOptions(rp.rpID, creds);
      await saveChallenge(name, "login", options.challenge);
      return json({ ok: true, options });
    }

    if (action === "login-verify") {
      const res = await checkAssertion(name, "login", await passkeysFor(name), rp, body.response);
      if (!res.ok) return json({ ok: false, error: res.error }, res.status);
      const issued = await issueSession(player.id);
      return json({ ok: true, ...issued });
    }

    // ── Turn Face ID off for this player (needs PIN) ───────────────────────
    if (action === "remove") {
      if (!(await pinMatches(name, String(body.pin ?? "")))) {
        return json({ ok: false, error: "pin_required" }, 403);
      }
      await supabase.from("player_passkeys").delete().eq("player_name", name);
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (err) {
    console.error("passkey-auth error:", err);
    return json({ ok: false, error: String(err instanceof Error ? err.message : err) }, 500);
  }
});
