// An event's final standings on Discord: the site's results image (the
// 「分享到 Discord」 picture, apps/web/src/lib/images/result-image.js drawn
// on a <canvas> in the browser), redrawn here as a Satori tree at the same
// 1080 × 1350 with the same layout: charcoal page with the logo's orange
// slashes, the Potato Cup logo, event name and info line, the champion's
// gold card, 2nd to 8th as rows (place badge, flag, name, prize in gold,
// points in grey) and the most played vehicle at the bottom. Its words come
// from @potato-cup/shared/result-image.js through the notice's data
// (apps/api/lib/event-final-notice.js: { event, rows, info, vehicle }).
// Both use the site's HarmonyOS Sans SC in the same weights: Black (900)
// for names, places and the title, Bold (700) for the rest.
// Keep the two drawings in step when either changes.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { iconUri } from '../icons.js';

const here = dirname(fileURLToPath(import.meta.url));
export const IMAGE_W = 1080;
export const IMAGE_H = 1350;
const MEDAL = { 1: '#fbbf24', 2: '#cbd5e1', 3: '#f59e0b' };

const el = (type, style, children) => ({ type, props: { style, children } });
const box = (style, children) => el('div', { display: 'flex', ...style }, children);
const txt = (style, value) => el('div', { display: 'flex', whiteSpace: 'pre', ...style }, String(value));
const img = (src, width, height, style = {}) => (src ? { type: 'img', props: { src, width, height, style } } : null);
const svgUri = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;

const files = new Map();
function fileUri(full, type) {
  if (!files.has(full)) files.set(full, existsSync(full) ? `data:${type};base64,${readFileSync(full).toString('base64')}` : null);
  return files.get(full);
}

// The logo: the site's apps/web/static/overlay/potato-cup-logo.webp as a
// 760 px PNG (Satori cannot read WebP). Flags from the site (the bot runs
// from the whole repository).
const STATIC = join(here, '..', '..', '..', 'web', 'static');
const LOGO = { file: join(here, '..', '..', 'assets', 'result-logo.png'), width: 760, height: 198 };
export const defaultPictures = {
  logo: () => fileUri(LOGO.file, 'image/png'),
  flag: (code) => (/^[a-z]{2}(-[a-z]+)?$/.test(String(code || '')) ? fileUri(join(STATIC, 'flags', `${code}.svg`), 'image/svg+xml') : null),
};

/**
 * About how wide `text` is at `size` px in a bold sans (Satori cannot
 * measure before laying out): CJK a full em, capitals and digits 0.62,
 * the rest 0.54, spaces 0.28.
 */
export function textWidth(text, size) {
  let em = 0;
  for (const ch of String(text || '')) {
    const cp = ch.codePointAt(0);
    if (cp >= 0x2e80) em += 1;
    else if (ch === ' ') em += 0.28;
    else if (/[A-Z0-9]/.test(ch)) em += 0.62;
    else em += 0.54;
  }
  return em * size;
}

/** The canvas's fit(): the font size (2 px steps, at least 12) at which `text` fits in `max`. */
export function fitSize(text, max, size) {
  let s = size;
  // Black is a little wider than the estimate.
  while (s > 12 && textWidth(text, s) * 1.08 > max) s -= 2;
  return s;
}

// Background: the radial charcoal and the three orange slashes, as one SVG.
function background() {
  const W = IMAGE_W;
  const H = IMAGE_H;
  const lean = H * 0.38;
  const slash = (x, w, alpha) => `<polygon points="${x + lean},0 ${x + lean + w},0 ${x + w},${H} ${x},${H}" fill="url(#o)" opacity="${alpha}"/>`;
  return svgUri(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
<radialGradient id="bg" gradientUnits="userSpaceOnUse" cx="${W / 2}" cy="${H * 0.4}" r="${H}" fx="${W / 2}" fy="${H * 0.35}">
<stop offset="${80 / H}" stop-color="#1b2028"/><stop offset="1" stop-color="#07090c"/></radialGradient>
<linearGradient id="o" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="${H}"><stop offset="0" stop-color="#ff7a00"/><stop offset="1" stop-color="#ff3d00"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="url(#bg)"/>
${slash(W * 0.72, 46, 0.9)}${slash(W * 0.72 + 64, 12, 0.6)}${slash(-W * 0.32, 22, 0.5)}
</svg>`);
}

// A line of text centred across the image with its baseline at `baseline` (as the canvas's fillText).
const centred = (baseline, size, style, value) => box({
  position: 'absolute', left: 0, width: IMAGE_W, top: baseline - size * 0.93, height: size * 1.2, justifyContent: 'center', alignItems: 'center',
}, [txt({ fontSize: size, lineHeight: 1.2, ...style }, value)]);

const reward = (r) => [r.prize ? `${Number(r.prize).toLocaleString('en-US')} GE` : '', r.points ? `${r.points} PTS` : ''].filter(Boolean).join('  ·  ');

/**
 * The results image as a Satori tree (render it IMAGE_W wide). `data`: the
 * final notice's data; `pictures`: { logo(), flag(code) } data URIs.
 */
export function resultImageCard({ event = '', rows = [], info = '', vehicle = null } = {}, pictures = defaultPictures) {
  const W = IMAGE_W;
  const H = IMAGE_H;
  const parts = [img(background(), W, H, { position: 'absolute', left: 0, top: 0 })];

  let y = 70;
  const logo = pictures.logo?.();
  if (logo) {
    const lw = 760;
    const lh = (LOGO.height / LOGO.width) * lw;
    parts.push(img(logo, lw, lh, { position: 'absolute', left: (W - lw) / 2, top: y }));
    y += lh + 40;
  }

  // Event name and line.
  const nameSize = fitSize(event, W - 140, 60);
  parts.push(centred(y + 50, nameSize, { fontWeight: 900, color: '#ffffff' }, event));
  if (info) parts.push(centred(y + 100, 26, { fontWeight: 700, color: '#94a3b8' }, info));
  y += 150;

  // Champion card.
  const [champ, ...rest] = rows;
  if (champ) {
    const x = 90;
    const w = W - 180;
    const h = 210;
    const size = fitSize(champ.name, w - 200, 76);
    const flag = pictures.flag?.(champ.flag);
    parts.push(box({
      position: 'absolute', left: x, top: y, width: w, height: h, borderRadius: 28,
      background: 'rgba(251, 191, 36, 0.10)', border: '3px solid #fbbf24',
    }, []));
    parts.push(box({ position: 'absolute', left: 0, width: W, top: y + 24, height: 36, justifyContent: 'center', alignItems: 'center', gap: 14 }, [
      img(iconUri('trophy', '#fbbf24'), 30, 30),
      txt({ fontSize: 28, fontWeight: 900, color: '#fbbf24' }, 'CHAMPION'),
    ]));
    parts.push(box({ position: 'absolute', left: x, width: w, top: y + 72, height: 88, justifyContent: 'center', alignItems: 'center', gap: 20 }, [
      flag ? img(flag, 64, 48, { flexShrink: 0 }) : null,
      txt({ fontSize: size, fontWeight: 900, color: '#ffffff', maxWidth: w - 200, overflow: 'hidden' }, champ.name),
    ]));
    if (reward(champ)) parts.push(centred(y + 186, 26, { fontWeight: 700, color: '#fcd34d' }, reward(champ)));
    y += h + 36;
  }

  // The other places (2nd to 8th), sized to fit above the footer.
  const others = rest.slice(0, 7);
  const footH = vehicle ? 80 : 40;
  const gap = 12;
  const rowH = Math.min(74, Math.floor((H - footH - y - gap * Math.max(0, others.length - 1)) / Math.max(1, others.length)));
  others.forEach((r, i) => {
    const top = y + i * (rowH + gap);
    const x = 90;
    const w = W - 180;
    const flag = pictures.flag?.(r.flag);
    const right = [
      r.prize ? txt({ fontSize: 24, fontWeight: 700, color: '#fcd34d' }, `${Number(r.prize).toLocaleString('en-US')} GE`) : null,
      r.points ? txt({ fontSize: 24, fontWeight: 700, color: '#94a3b8' }, `${r.points} PTS`) : null,
    ].filter(Boolean);
    parts.push(box({
      position: 'absolute', left: x, top, width: w, height: rowH, borderRadius: 16, background: 'rgba(24, 29, 37, 0.94)', alignItems: 'center',
    }, [
      box({
        marginLeft: 18, width: 76, height: 44, borderRadius: 12, flexShrink: 0, alignItems: 'center', justifyContent: 'center',
        background: MEDAL[r.from] || '#334155',
      }, [txt({ fontSize: 26, fontWeight: 900, color: MEDAL[r.from] ? '#0f172a' : '#e2e8f0' }, r.place)]),
      box({ width: 40, height: 30, marginLeft: 22, flexShrink: 0 }, [flag ? img(flag, 40, 30) : null]),
      txt({ marginLeft: 16, fontSize: fitSize(r.name, w - 470, 34), fontWeight: 900, color: '#ffffff', flexGrow: 1, flexShrink: 1, minWidth: 0, overflow: 'hidden' }, r.name),
      box({ marginRight: 24, gap: 28, alignItems: 'center', flexShrink: 0 }, right),
    ]));
  });

  // Footer: the vehicle played most.
  if (vehicle?.name) {
    parts.push(centred(H - 40, 24, { fontWeight: 700, color: '#64748b' }, `Most played vehicle: ${vehicle.name} (${vehicle.count} ${vehicle.count === 1 ? 'match' : 'matches'})`));
  }
  return box({ position: 'relative', width: W, height: H, background: '#07090c' }, parts.filter(Boolean));
}

/**
 * The final standings notice as the results image (with the notice's @s
 * and site link), or null when it cannot be drawn: the caller then sends
 * the ordinary card. `base`: the notice's ordinary payload.
 */
export async function resultImagePayload(notice, base, { render, pictures = defaultPictures, logger = console }) {
  const d = notice.data || notice.items?.[0] || {};
  if (!render || !d.rows?.length) return null;
  try {
    const png = await render(resultImageCard(d, pictures), IMAGE_W, 1);
    const url = base.embeds?.[0]?.url;
    return {
      content: base.content || '',
      allowed_mentions: base.allowed_mentions,
      files: [{ name: 'results.png', data: png }],
      components: url ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Open on the site', url }] }] : [],
    };
  } catch (err) {
    logger.warn?.(`[discord] results image failed, sending the ordinary card: ${err?.message || err}`);
    return null;
  }
}
