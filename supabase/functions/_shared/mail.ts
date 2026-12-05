// Small account emails sent straight from a function (PIN reset codes, "your
// PIN was changed"). Club name and sender come from settings (club.ts), so
// nothing here is specific to one club.
import { clubLine, getClub } from "./club.ts";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

export function looksLikeEmail(s: string | null | undefined): s is string {
  const e = (s ?? "").trim();
  return e.length > 0 && e.length <= 254 && /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(e);
}

/** "Club <a@b.c>" with the display name swapped, same address. */
export function withSenderName(from: string, name: string): string {
  const m = from.match(/<([^>]+)>/);
  const addr = (m ? m[1] : from).trim();
  return `${name.replace(/[<>"]/g, "")} <${addr}>`;
}

/** Plain-text copy of a small HTML email (mail with a text part lands in spam less). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(br|\/p|\/div)\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * Sends one short email. `bodyHtml` must already be escaped. `brand` sends it
 * as the app (sign-in codes for people who may not be in any group yet).
 */
export async function sendAccountEmail(to: string, subject: string, bodyHtml: string, clubId?: string | null, brand?: string): Promise<boolean> {
  const club = await getClub(clubId);
  if (!RESEND_API_KEY || !club.emailFrom) {
    console.error("account email: RESEND_API_KEY or email_from is not set");
    return false;
  }
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<div style="max-width:480px;margin:0 auto;padding:28px 20px;color:#e2e8f0;font-size:15px;line-height:1.5;">
  <div style="font-size:13px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:1px;margin-bottom:16px;">${escapeHtml(brand ?? club.name)}</div>
  ${bodyHtml}
  ${brand ? "" : `<div style="margin-top:28px;font-size:11px;color:#475569;">${escapeHtml(clubLine(club))}</div>`}
</div></body></html>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: brand ? withSenderName(club.emailFrom, brand) : club.emailFrom,
      to: [to.trim()], subject, html, text: htmlToText(bodyHtml),
    }),
  }).catch((e) => { console.error("account email: fetch failed", e); return null; });
  if (!res?.ok) {
    console.error("account email: Resend refused", res?.status, await res?.text().catch(() => ""));
    return false;
  }
  return true;
}

/** Lets slow work (sending email) finish after the response is returned. */
export function inBackground(p: Promise<unknown>): void {
  const rt = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(p);
  else p.catch((e) => console.error("background task failed", e));
}
