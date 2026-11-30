// The club this install serves. Nothing club-specific is written in code:
// admins fill these in the Admin tab ("Club details"), stored in `settings`:
//   club_name        e.g. "Riverside Badminton"
//   club_location    e.g. "Springfield"
//   app_url          the web address players open, e.g. "https://example.club"
//   email_from       sender for club email, e.g. "Club <notifications@example.club>"
//   preview_host_suffix  optional, e.g. "-myteam.vercel.app": preview builds whose
//                        host ends with this get their own test-only passkeys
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
let cached: { at: number; club: Club } | null = null;

export async function getClub(): Promise<Club> {
  if (cached && Date.now() - cached.at < 60_000) return cached.club;
  const { data } = await admin.from("settings").select("key, value").in("key", KEYS);
  const m: Record<string, string> = {};
  (data ?? []).forEach((r: { key: string; value: string }) => { m[r.key] = (r.value ?? "").trim(); });
  const appUrl = (m.app_url || "").replace(/\/+$/, "");
  let appHost = "";
  try { appHost = appUrl ? new URL(appUrl).hostname.replace(/^www\./, "") : ""; } catch { /* not a URL */ }
  const name = m.club_name || "Your club";
  const club: Club = {
    name,
    location: m.club_location || "",
    appUrl,
    appHost,
    emailFrom: m.email_from || "",
    previewHostSuffix: m.preview_host_suffix || "",
  };
  cached = { at: Date.now(), club };
  return club;
}

/** "Club · Town" for email footers. */
export function clubLine(c: Club): string {
  return [c.name, c.location].filter(Boolean).join(" · ");
}
