// The club this install serves. Nothing club-specific is written in code:
// admins fill these in the Admin tab ("Club details"), stored in `settings`:
//   club_name        e.g. "Riverside Badminton"
//   club_location    e.g. "Springfield"
//   app_url          the web address players open, e.g. "https://example.club"
//   email_from       sender for club email, e.g. "Club <notifications@example.club>"
//   preview_host_suffix  optional, e.g. "-myteam.vercel.app": preview builds whose
//                        host ends with this get their own test-only passkeys
//
// Group admins only edit name and town. app_url, email_from and
// preview_host_suffix are app-wide: a group that has none saved uses the
// app's own (env APP_URL / EMAIL_FROM / PREVIEW_HOST_SUFFIX, else the values
// saved for the app's home group), with the group's name as the email
// sender name. So a new group's emails and links work with no setup.
import { admin } from "./security.ts";

export type Club = {
  name: string;
  location: string;
  appUrl: string;       // no trailing slash; "" when not set yet
  appHost: string;      // host of appUrl without "www.", "" when not set
  emailFrom: string;
  previewHostSuffix: string;
};

const KEYS = ["club_name", "club_location", "app_url", "email_from", "preview_host_suffix"];
const cache = new Map<string, { at: number; club: Club }>();

// The app's home group (club #1). Its saved values are the app-wide defaults.
const HOME_CLUB_ID = "00000000-0000-0000-0000-000000000001";
let appDefaults: { at: number; m: Record<string, string> } | null = null;

async function appWide(): Promise<Record<string, string>> {
  if (appDefaults && Date.now() - appDefaults.at < 60_000) return appDefaults.m;
  const m: Record<string, string> = {};
  const { data } = await admin.from("settings").select("key, value")
    .in("key", ["app_url", "email_from", "preview_host_suffix"]).eq("club_id", HOME_CLUB_ID);
  (data ?? []).forEach((r: { key: string; value: string }) => { m[r.key] = (r.value ?? "").trim(); });
  const env = (k: string) => (Deno.env.get(k) ?? "").trim();
  if (env("APP_URL")) m.app_url = env("APP_URL");
  if (env("EMAIL_FROM")) m.email_from = env("EMAIL_FROM");
  if (env("PREVIEW_HOST_SUFFIX")) m.preview_host_suffix = env("PREVIEW_HOST_SUFFIX");
  appDefaults = { at: Date.now(), m };
  return m;
}

/** "Name <a@b.c>" with the display name swapped, same address. */
function senderAs(from: string, name: string): string {
  const mm = from.match(/<([^>]+)>/);
  const addr = (mm ? mm[1] : from).trim();
  return addr ? `${name.replace(/[<>"]/g, "")} <${addr}>` : "";
}

/**
 * One club's details. Pass the club id whenever the work is for a club
 * (settings are per club); with none (before clubs existed) it reads the
 * only club there is.
 */
export async function getClub(clubId?: string | null): Promise<Club> {
  const cacheKey = clubId ?? "";
  const cached = cache.get(cacheKey);
  if (cached && Date.now() - cached.at < 60_000) return cached.club;
  let q = admin.from("settings").select("key, value").in("key", KEYS);
  if (clubId) q = q.eq("club_id", clubId);
  const { data } = await q;
  const m: Record<string, string> = {};
  (data ?? []).forEach((r: { key: string; value: string }) => { m[r.key] = (r.value ?? "").trim(); });
  const name = m.club_name || "Your club";
  if (!m.app_url || !m.email_from || !m.preview_host_suffix) {
    const d = await appWide();
    m.app_url ||= d.app_url || "";
    m.preview_host_suffix ||= d.preview_host_suffix || "";
    if (!m.email_from && d.email_from) m.email_from = senderAs(d.email_from, name);
  }
  const appUrl = (m.app_url || "").replace(/\/+$/, "");
  let appHost = "";
  try { appHost = appUrl ? new URL(appUrl).hostname.replace(/^www\./, "") : ""; } catch { /* not a URL */ }
  const club: Club = {
    name,
    location: m.club_location || "",
    appUrl,
    appHost,
    emailFrom: m.email_from || "",
    previewHostSuffix: m.preview_host_suffix || "",
  };
  cache.set(cacheKey, { at: Date.now(), club });
  return club;
}

/** "Club · Town" for email footers. */
export function clubLine(c: Club): string {
  return [c.name, c.location].filter(Boolean).join(" · ");
}
