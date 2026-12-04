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

/** Sends one short email. `bodyHtml` must already be escaped. */
export async function sendAccountEmail(to: string, subject: string, bodyHtml: string, clubId?: string | null): Promise<boolean> {
  const club = await getClub(clubId);
  if (!RESEND_API_KEY || !club.emailFrom) {
    console.error("account email: RESEND_API_KEY or email_from is not set");
    return false;
  }
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#0f172a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;">
<div style="max-width:480px;margin:0 auto;padding:28px 20px;color:#e2e8f0;font-size:15px;line-height:1.5;">
  <div style="font-size:13px;font-weight:700;color:#94a3b8;text-transform:uppercase;letter-spacing:1px;margin-bottom:16px;">${escapeHtml(club.name)}</div>
  ${bodyHtml}
  <div style="margin-top:28px;font-size:11px;color:#475569;">${escapeHtml(clubLine(club))}</div>
</div></body></html>`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: club.emailFrom, to: [to.trim()], subject, html }),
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
