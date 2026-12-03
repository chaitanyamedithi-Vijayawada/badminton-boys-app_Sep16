// Draws the "Session wrapped" recap as a 1080×1350 PNG (4:5, fits Instagram
// and WhatsApp) on a plain canvas. No libraries; the only asset is the app
// mark, which is optional.
import type { SessionRecap } from './sessionRecap';

export const RECAP_W = 1080;
export const RECAP_H = 1350;

const PAD = 72;
const FONT = `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`;
const HEAD_FONT = `'Exo 2', ${FONT}`;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

async function loadHeadFont(): Promise<void> {
  try {
    if (typeof FontFace === 'undefined' || !document.fonts) return;
    if (document.fonts.check(`900 40px 'Exo 2'`)) return;
    const face = new FontFace('Exo 2', `url(/fonts/Exo2-Black.woff2)`, { weight: '900' });
    document.fonts.add(await face.load());
  } catch { /* fall back to the system font */ }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Shortens text with an ellipsis until it fits maxW. */
function fit(ctx: CanvasRenderingContext2D, text: string, maxW: number): string {
  if (ctx.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t}…`;
}

const fmtNum = (n: number) => String(Math.round(n * 100) / 100);

export async function drawRecap(canvas: HTMLCanvasElement, r: SessionRecap, footer: string): Promise<void> {
  await loadHeadFont();
  const mark = await loadImage('/brand/mark.png');
  canvas.width = RECAP_W;
  canvas.height = RECAP_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Background: deep violet with two soft glows (same palette as the app).
  const bg = ctx.createLinearGradient(0, 0, 0, RECAP_H);
  bg.addColorStop(0, '#1a1140');
  bg.addColorStop(1, '#0a0718');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, RECAP_W, RECAP_H);
  const glow = (x: number, y: number, rad: number, color: string) => {
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, color);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, RECAP_W, RECAP_H);
  };
  glow(RECAP_W - 80, 120, 620, 'rgba(124,92,255,0.45)');
  glow(60, RECAP_H - 120, 560, 'rgba(255,111,145,0.28)');

  ctx.textBaseline = 'alphabetic';

  // Header: mark + club name.
  let x = PAD;
  if (mark) {
    ctx.drawImage(mark, PAD, PAD, 84, 84);
    x = PAD + 84 + 24;
  }
  ctx.fillStyle = '#e2e8f0';
  ctx.font = `700 38px ${FONT}`;
  ctx.fillText(fit(ctx, r.clubName || 'CourtCrew', RECAP_W - x - PAD), x, PAD + 56);

  // Kicker + title + date.
  let y = 280;
  ctx.font = `800 30px ${FONT}`;
  ctx.fillStyle = '#ff8fab';
  ctx.letterSpacing = '8px';
  ctx.fillText('SESSION WRAPPED', PAD, y);
  ctx.letterSpacing = '0px';
  y += 96;
  ctx.font = `900 84px ${HEAD_FONT}`;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(fit(ctx, r.title, RECAP_W - PAD * 2), PAD, y);
  y += 60;
  ctx.font = `500 38px ${FONT}`;
  ctx.fillStyle = '#a5b4fc';
  ctx.fillText(r.dateLabel, PAD, y);

  // Stat tiles.
  y += 56;
  const stats: [string, string][] = [
    [String(r.turnout), r.turnout === 1 ? 'player' : 'players'],
    [fmtNum(r.courtHours), r.courtHours === 1 ? 'court-hour' : 'court-hours'],
  ];
  if (r.perPerson > 0) stats.push([`$${r.perPerson.toFixed(2)}`, 'a head']);
  const gap = 24;
  const tileW = (RECAP_W - PAD * 2 - gap * (stats.length - 1)) / stats.length;
  const tileH = 190;
  stats.forEach(([big, label], i) => {
    const tx = PAD + i * (tileW + gap);
    roundRect(ctx, tx, y, tileW, tileH, 32);
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(167,139,250,0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `900 76px ${HEAD_FONT}`;
    ctx.fillText(fit(ctx, big, tileW - 48), tx + 28, y + 100);
    ctx.fillStyle = '#c4b5fd';
    ctx.font = `600 30px ${FONT}`;
    ctx.fillText(label, tx + 28, y + 150);
  });
  y += tileH + 64;

  // Highlights take what they need from the bottom; names fill the middle.
  const footerY = RECAP_H - PAD + 8;
  const hlLine = 58;
  const hlTop = footerY - 70 - r.highlights.length * hlLine;

  // Player name chips.
  ctx.font = `600 32px ${FONT}`;
  const chipH = 58;
  const chipGapX = 14;
  const chipGapY = 16;
  const names = r.players.slice();
  const chipText = (n: string) => fit(ctx, n, 300);
  const maxBottom = hlTop - 24;
  let cx = PAD;
  let cy = y;
  let drawn = 0;
  for (let i = 0; i < names.length; i++) {
    const label = chipText(names[i]);
    const w = ctx.measureText(label).width + 44;
    if (cx + w > RECAP_W - PAD) { cx = PAD; cy += chipH + chipGapY; }
    // Leave room for a "+N more" chip on the last row.
    const remaining = names.length - i;
    const moreW = 170;
    const lastRow = cy + (chipH + chipGapY) * 2 > maxBottom;
    if (cy + chipH > maxBottom || (lastRow && remaining > 1 && cx + w + chipGapX + moreW > RECAP_W - PAD)) {
      break;
    }
    roundRect(ctx, cx, cy, w, chipH, chipH / 2);
    ctx.fillStyle = 'rgba(124,92,255,0.22)';
    ctx.fill();
    ctx.fillStyle = '#ede9fe';
    ctx.fillText(label, cx + 22, cy + 40);
    cx += w + chipGapX;
    drawn++;
  }
  const extra = names.length - drawn + r.guestsCount;
  if (extra > 0) {
    const label = drawn < names.length ? `+${extra} more` : `+${r.guestsCount} guest${r.guestsCount === 1 ? '' : 's'}`;
    const w = ctx.measureText(label).width + 44;
    if (cx + w > RECAP_W - PAD) { cx = PAD; cy += chipH + chipGapY; }
    if (cy + chipH <= maxBottom + chipH) {
      roundRect(ctx, cx, cy, w, chipH, chipH / 2);
      ctx.fillStyle = 'rgba(34,211,238,0.16)';
      ctx.fill();
      ctx.fillStyle = '#a5f3fc';
      ctx.fillText(label, cx + 22, cy + 40);
    }
  }

  // Highlights.
  ctx.font = `600 36px ${FONT}`;
  r.highlights.forEach((h, i) => {
    const hy = hlTop + i * hlLine + 40;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(h.emoji, PAD, hy);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(fit(ctx, h.text, RECAP_W - PAD * 2 - 64), PAD + 64, hy);
  });

  // Footer.
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, footerY - 46);
  ctx.lineTo(RECAP_W - PAD, footerY - 46);
  ctx.stroke();
  ctx.font = `600 28px ${FONT}`;
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(fit(ctx, footer, RECAP_W - PAD * 2 - 220), PAD, footerY);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#c4b5fd';
  ctx.fillText('🏸 CourtCrew', RECAP_W - PAD, footerY);
  ctx.textAlign = 'left';
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise(resolve => canvas.toBlob(b => resolve(b), 'image/png'));
}
