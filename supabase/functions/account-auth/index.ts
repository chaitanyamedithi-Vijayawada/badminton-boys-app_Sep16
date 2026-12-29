import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { admin as supabase, checkPin, clearFailures, createAccountUser, hashPin, lockedFor, recordFailure, sessionForUser } from "../_shared/security.ts";
import { inBackground, looksLikeEmail, sendAccountEmail } from "../_shared/mail.ts";

// Sign in by email code: one account per person, across every club they're in.
//
//   start   { email }        emails a 6-digit code (same reply whether or not
//                             the address is known, so it can't be used to
//                             find out who uses the app)
//   confirm { email, code }  right code -> a session for that person's account
//
// The first time an address is confirmed, the account takes over the login of
// any player row already carrying that email (so existing members keep their
// history and their PIN / Face ID), and links the person's other player rows
// with that email. A brand-new person gets a new account with no clubs yet;
// the app then offers "Create a club" or "Join with an invite".
// Codes: hashed, 15 minutes, 5 tries, 3 per hour per address (account_codes).

const CODE = { minutes: 15, maxSends: 3, windowMinutes: 60 };

// App Store / Play review login. Store reviewers can't read a code we email,
// so one review address (secret REVIEW_LOGIN_EMAIL) signs in with a fixed
// code (secret REVIEW_LOGIN_CODE, 6 digits). Both unset = turned off. The
// address only reaches the group in REVIEW_LOGIN_CLUB: sign-in is refused if
// that email is on a player in any other group. 5 wrong codes lock it for an hour.
const REVIEW_EMAIL = (Deno.env.get("REVIEW_LOGIN_EMAIL") ?? "").trim().toLowerCase();
const REVIEW_CODE = (Deno.env.get("REVIEW_LOGIN_CODE") ?? "").trim();
const REVIEW_CLUB = (Deno.env.get("REVIEW_LOGIN_CLUB") ?? "").trim();
const reviewLoginOn = REVIEW_EMAIL !== "" && REVIEW_CLUB !== "" && /^\d{6}$/.test(REVIEW_CODE);
const REVIEW_BUCKET = "account-review-login";
const REVIEW_LIMIT = { maxFails: 5, lockMinutes: 60, windowMinutes: 60 };

async function reviewSignIn(email: string, code: string): Promise<Response> {
  if (await lockedFor(REVIEW_BUCKET) > 0) return json({ ok: false, error: "bad_code" });
  if (!(await checkPin(code, await hashPin(REVIEW_CODE))).ok) {
    await recordFailure(REVIEW_BUCKET, REVIEW_LIMIT);
    return json({ ok: false, error: "bad_code" });
  }
  const { data: rows } = await supabase.from("players").select("club_id, email").ilike("email", email);
  const mine = (rows ?? []).filter((r: { email: string | null }) => (r.email ?? "").trim().toLowerCase() === email);
  if (mine.length === 0 || mine.some((r: { club_id: string }) => r.club_id !== REVIEW_CLUB)) {
    console.error("review login refused: review email is on a player outside the review group");
    return json({ ok: false, error: "bad_code" });
  }
  await clearFailures(REVIEW_BUCKET);
  return await signIn(email);
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Club-Id",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

function randomCode(): string {
  const buf = new Uint32Array(1);
  do { crypto.getRandomValues(buf); } while (buf[0] >= 4_294_000_000);
  return String(buf[0] % 1_000_000).padStart(6, "0");
}

function cleanEmail(raw: unknown): string | null {
  const e = String(raw ?? "").trim().toLowerCase();
  return looksLikeEmail(e) ? e : null;
}

async function start(email: string): Promise<Response> {
  // Review address: nothing to send, and its fixed code must not be replaced.
  if (reviewLoginOn && email === REVIEW_EMAIL) return json({ ok: true });
  const code = randomCode();
  const codeHash = await hashPin(code);
  const now = Date.now();
  const { data: row } = await supabase.from("account_codes")
    .select("send_count, window_start").eq("email", email).maybeSingle();
  const windowStart = row ? new Date(row.window_start).getTime() : now;
  const inWindow = !!row && now - windowStart < CODE.windowMinutes * 60_000;
  const sent = inWindow ? row!.send_count : 0;
  if (sent >= CODE.maxSends) {
    const retryAfterSeconds = Math.ceil((windowStart + CODE.windowMinutes * 60_000 - now) / 1000);
    return json({ ok: false, error: "too_many", retryAfterSeconds });
  }
  const { error } = await supabase.from("account_codes").upsert({
    email,
    code_hash: codeHash,
    expires_at: new Date(now + CODE.minutes * 60_000).toISOString(),
    attempts: 0,
    send_count: sent + 1,
    window_start: new Date(inWindow ? windowStart : now).toISOString(),
  }, { onConflict: "email" });
  if (error) return json({ ok: false, error: "server_error" }, 500);

  inBackground(sendAccountEmail(
    email,
    `${code} is your CourtCrew sign-in code`,
    `<p style="margin:0 0 16px;">Use this code to sign in to CourtCrew:</p>
  <div style="font-size:32px;font-weight:800;letter-spacing:8px;color:#f8fafc;background:#1e293b;border-radius:12px;padding:16px;text-align:center;">${code}</div>
  <p style="margin:16px 0 0;color:#94a3b8;font-size:13px;">It works for ${CODE.minutes} minutes. If you didn't ask for it, you can ignore this email.</p>`,
    null,
    "CourtCrew",
  ));
  return json({ ok: true });
}

/** The account for a confirmed address: existing, adopted from a player row, or new. */
async function accountFor(email: string): Promise<string> {
  // Player rows (any club) that already carry this email.
  const { data: rows } = await supabase.from("players").select("id, email").ilike("email", email);
  const playerIds = (rows ?? [])
    .filter((r: { email: string | null }) => (r.email ?? "").trim().toLowerCase() === email)
    .map((r: { id: string }) => r.id);

  // Existing account: still link rows added since (e.g. an admin added this
  // person to another group by hand), so every group shows in the switcher.
  const { data: acct } = await supabase.from("account_emails").select("user_id").eq("email", email).maybeSingle();
  if (acct) {
    await linkPlayers(acct.user_id, playerIds);
    return acct.user_id;
  }

  let userId: string | null = null;
  if (playerIds.length) {
    const { data: links } = await supabase.from("player_auth").select("user_id, created_at")
      .in("player_id", playerIds).order("created_at");
    userId = links?.[0]?.user_id ?? null;
  }
  if (!userId) userId = await createAccountUser(`account-${crypto.randomUUID()}`);

  const { error } = await supabase.from("account_emails").insert({ email, user_id: userId });
  if (error) {
    // Two confirms at once: use whichever won.
    const { data: again } = await supabase.from("account_emails").select("user_id").eq("email", email).maybeSingle();
    if (again) return again.user_id;
    throw new Error(`account_emails insert failed: ${error.message}`);
  }
  await linkPlayers(userId, playerIds);
  return userId;
}

/** Link the person's unlinked player rows, one per club. */
async function linkPlayers(userId: string, playerIds: string[]) {
  if (!playerIds.length) return;
  const { data: players } = await supabase.from("players").select("id, club_id").in("id", playerIds);
  const { data: linked } = await supabase.from("player_auth").select("player_id, club_id, user_id")
    .or(`user_id.eq.${userId},player_id.in.(${playerIds.join(",")})`);
  const takenPlayers = new Set((linked ?? []).map((l: { player_id: string }) => l.player_id));
  const myClubs = new Set((linked ?? []).filter((l: { user_id: string }) => l.user_id === userId)
    .map((l: { club_id: string }) => l.club_id));
  for (const p of (players ?? []) as { id: string; club_id: string }[]) {
    if (takenPlayers.has(p.id) || myClubs.has(p.club_id)) continue;
    const { error } = await supabase.from("player_auth").insert({ player_id: p.id, user_id: userId, club_id: p.club_id });
    if (!error) myClubs.add(p.club_id);
  }
}

async function confirm(email: string, code: string): Promise<Response> {
  if (!/^\d{6}$/.test(code)) return json({ ok: false, error: "bad_code" });
  if (reviewLoginOn && email === REVIEW_EMAIL) return await reviewSignIn(email, code);
  const { data: hash, error } = await supabase.rpc("take_account_code_attempt", { p_email: email });
  if (error) { console.error("take_account_code_attempt failed:", error.message); return json({ ok: false, error: "server_error" }, 500); }
  if (!hash || !(await checkPin(code, hash as string)).ok) return json({ ok: false, error: "bad_code" });
  await supabase.from("account_codes").update({ code_hash: null, expires_at: null }).eq("email", email);
  return await signIn(email);
}

async function signIn(email: string): Promise<Response> {
  const userId = await accountFor(email);
  const { count } = await supabase.from("player_auth").select("player_id", { count: "exact", head: true }).eq("user_id", userId);
  return json({ ok: true, session: await sessionForUser(userId), clubs: count ?? 0 });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>;
    const email = cleanEmail(body.email);
    if (!email) return json({ ok: false, error: "invalid_email" }, 400);
    if (body.action === "start") return await start(email);
    if (body.action === "confirm") return await confirm(email, String(body.code ?? "").trim());
    return json({ ok: false, error: "unknown_action" }, 400);
  } catch (err) {
    console.error("account-auth error:", err);
    return json({ ok: false, error: "server_error" }, 500);
  }
});
