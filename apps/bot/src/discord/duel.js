// The Discord result card: a wide picture per finished match in the Potato
// Cup look (the dark English cards of cards.js: near-black page, orange
// accent, Barlow Condensed numbers). The winner's half is lit in orange,
// the loser's is dimmed: Discord avatar (or initials) in a rounded square,
// name, MMR change in the event's ladder division; the score in the
// middle; under it the vehicle the Ban / Pick drew (picture, name, BR); a
// header with the wordmark, event, mode and match time. Data from
// GET /api/bot/match-card (apps/api/lib/match-card.js).
//
// Avatars come from Discord (GET /users/<id> with the bot token, then the
// CDN) and vehicle pictures from the site (/api/vehicle-images/slots), both
// cached in memory for an hour; a picture that cannot be fetched is left
// out (initials / no picture), never the card.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WIDTH = 1000;
const DISPLAY = 'DISPLAY';
const HOUR = 3600_000;

const C = {
  page: '#111318', panel: '#1a1d24', tile: '#232733', line: '#2c3140', ink: '#f2f3f5', body: '#d4d7dd',
  muted: '#9aa1ad', faint: '#6b7280', orange: '#f97316', orangeSoft: '#fdba74', win: '#4ade80', loss: '#fb7185',
};
const MODES = { rb: 'RB', ab: 'AB', sb: 'SB' };
const POOLS = { prop: 'Prop', 'legacy-jet': 'Legacy Jet', 'top-jet': 'Top Jet', proleague: 'BVR' };

const el = (type, style, children) => ({ type, props: { style, children } });
const box = (style, children) => el('div', { display: 'flex', ...style }, children);
const txt = (style, value) => el('div', { display: 'flex', ...style }, String(value));
const img = (src, width, height, style = {}) => (src ? { type: 'img', props: { src, width, height, style } } : null);

let wordmarkUri;
function wordmark() {
  if (wordmarkUri === undefined) {
    const file = join(here, '..', '..', 'assets', 'wordmark.png');
    wordmarkUri = existsSync(file) ? `data:image/png;base64,${readFileSync(file).toString('base64')}` : null;
  }
  return wordmarkUri;
}

/** "9:20" from seconds, or null. */
export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

const chip = (label, { strong = false } = {}) => txt({
  fontSize: 16, fontWeight: 700, letterSpacing: 1, padding: '4px 12px', borderRadius: 8,
  color: strong ? '#ffffff' : C.body, background: strong ? C.orange : C.tile,
}, label);

function avatar(src, name, won) {
  const size = 104;
  const inner = src
    ? img(src, size, size, { borderRadius: 24, objectFit: 'cover' })
    : box({ width: size, height: size, borderRadius: 24, background: won ? '#3b2414' : C.tile, alignItems: 'center', justifyContent: 'center' }, [
      txt({ fontFamily: DISPLAY, fontSize: 46, fontWeight: 700, color: won ? C.orangeSoft : C.muted, textTransform: 'uppercase' }, String(name || '?').slice(0, 2)),
    ]);
  return box({ padding: 4, borderRadius: 28, border: `3px solid ${won ? C.orange : C.line}`, flexShrink: 0, opacity: won ? 1 : 0.75 }, [inner]);
}

function mmrLine(mmr, align) {
  if (!mmr) return null;
  const up = mmr.delta >= 0;
  return box({ alignItems: 'center', gap: 10, justifyContent: align }, [
    txt({ fontSize: 17, fontWeight: 700, color: up ? C.win : C.loss, background: up ? 'rgba(74,222,128,0.12)' : 'rgba(251,113,133,0.12)', borderRadius: 6, padding: '2px 8px' }, `${up ? '▲' : '▼'} ${Math.abs(mmr.delta)}`),
    txt({ fontSize: 18, color: C.muted }, `${mmr.after} MMR`),
  ]);
}

function player(p, { won, right, avatarSrc }) {
  const align = right ? 'flex-end' : 'flex-start';
  const info = box({ flexDirection: 'column', gap: 6, alignItems: align, minWidth: 0 }, [
    won
      ? txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color: C.orange }, 'VICTORY')
      : txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color: C.faint }, 'DEFEAT'),
    txt({ fontFamily: DISPLAY, fontSize: 46, fontWeight: 700, lineHeight: 1, color: won ? C.ink : C.muted, maxWidth: 250, overflow: 'hidden' }, p.name),
    mmrLine(p.mmr, align),
  ]);
  const pic = avatar(avatarSrc, p.name, won);
  return box({ alignItems: 'center', gap: 20, width: 380, justifyContent: align }, right ? [info, pic] : [pic, info]);
}

function scoreBlock(ws, ls, walkover) {
  if (walkover) {
    return box({ flexDirection: 'column', alignItems: 'center', gap: 4, width: 160 }, [
      txt({ fontFamily: DISPLAY, fontSize: 44, fontWeight: 700, color: C.orange, letterSpacing: 1 }, 'W/O'),
      txt({ fontSize: 14, fontWeight: 700, letterSpacing: 2, color: C.faint }, 'WALKOVER'),
    ]);
  }
  return box({ flexDirection: 'column', alignItems: 'center', gap: 2, width: 160 }, [
    txt({ fontSize: 13, fontWeight: 700, letterSpacing: 3, color: C.faint }, 'FINAL'),
    box({ alignItems: 'center', gap: 12 }, [
      txt({ fontFamily: DISPLAY, fontSize: 84, fontWeight: 700, lineHeight: 1, color: C.orange }, ws),
      txt({ fontFamily: DISPLAY, fontSize: 64, fontWeight: 700, color: C.faint }, ':'),
      txt({ fontFamily: DISPLAY, fontSize: 84, fontWeight: 700, lineHeight: 1, color: C.muted }, ls),
    ]),
  ]);
}

function vehicleStrip(v, vehicleSrc) {
  if (!v) return null;
  return box({ alignItems: 'center', justifyContent: 'center', gap: 18, padding: '12px 24px', borderTop: `1px solid ${C.line}` }, [
    txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color: C.faint }, 'PLAYED WITH'),
    vehicleSrc ? img(vehicleSrc, 84, 42, { objectFit: 'contain' }) : null,
    txt({ fontSize: 22, fontWeight: 700, color: C.ink }, v.name),
    v.br != null ? chip(`BR ${Number(v.br).toFixed(1)}`) : null,
  ]);
}

/**
 * The card tree for one match (`card`: GET /bot/match-card data). `pics`:
 * { avatars: { <player id>: data URI }, vehicle: data URI } (optional).
 */
export function duelCard(card, pics = {}) {
  const aWon = card.winner === card.a.id;
  const [w, l] = aWon ? [card.a, card.b] : [card.b, card.a];
  const [ws, ls] = aWon ? [card.s1, card.s2] : [card.s2, card.s1];
  const walkover = card.walkover || ws == null || ls == null;
  const time = clock(card.duration);
  const mark = wordmark();
  return box({ flexDirection: 'column', width: WIDTH, background: C.page, color: C.body, padding: '0 0 20px' }, [
    box({ height: 6, background: C.orange }, []),
    // Header: wordmark, event; type, mode and match time.
    box({ alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px 14px' }, [
      box({ alignItems: 'center', gap: 16 }, [
        mark ? img(mark, 113, 28) : txt({ fontFamily: DISPLAY, fontSize: 26, fontWeight: 700, color: C.ink }, 'POTATO CUP'),
        box({ width: 1, height: 24, background: C.line }, []),
        txt({ fontSize: 19, fontWeight: 700, color: C.body, maxWidth: 480, overflow: 'hidden' }, card.event || 'Match result'),
      ]),
      box({ alignItems: 'center', gap: 8 }, [
        POOLS[card.vehicle_pool] ? chip(POOLS[card.vehicle_pool]) : null,
        chip(MODES[card.game_mode] || 'RB'),
        time ? chip(`TIME ${time}`) : null,
      ]),
    ]),
    // The match: winner's half lit, loser's dimmed.
    box({
      flexDirection: 'column', margin: '0 20px', borderRadius: 20, background: C.panel, border: `1px solid ${C.line}`, overflow: 'hidden',
    }, [
      box({
        alignItems: 'center', justifyContent: 'space-between', padding: '26px 28px',
        backgroundImage: 'linear-gradient(90deg, rgba(249,115,22,0.20) 0%, rgba(249,115,22,0.06) 38%, rgba(0,0,0,0) 55%, rgba(0,0,0,0.18) 100%)',
      }, [
        player(w, { won: true, right: false, avatarSrc: pics.avatars?.[w.id] }),
        scoreBlock(ws, ls, walkover),
        player(l, { won: false, right: true, avatarSrc: pics.avatars?.[l.id] }),
      ]),
      vehicleStrip(card.vehicle, pics.vehicle),
    ]),
  ]);
}

// ---- Pictures ----

const cache = new Map(); // url -> { at, value: Promise<data URI | null> }

function remember(key, load, now = Date.now()) {
  const hit = cache.get(key);
  if (hit && now - hit.at < HOUR) return hit.value;
  const value = load().catch(() => null);
  cache.set(key, { at: now, value });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return value;
}

async function dataUri(url, fetcher = fetch) {
  const res = await fetcher(url, { signal: AbortSignal.timeout(8000) });
  if (!res.ok) return null;
  const type = (res.headers.get('content-type') || 'image/png').split(';')[0];
  if (!/^image\/(png|jpeg|webp|gif)$/.test(type)) return null;
  return `data:${type};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`;
}

/** A Discord user's avatar as a data URI (the default avatar when they have none), or null. */
export function discordAvatar(bot, userId, fetcher = fetch) {
  if (!/^\d{5,25}$/.test(String(userId || ''))) return Promise.resolve(null);
  return remember(`avatar:${userId}`, async () => {
    const user = await bot.http.get(`/users/${userId}`);
    const url = user?.avatar
      ? `https://cdn.discordapp.com/avatars/${userId}/${user.avatar}.png?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${Number((BigInt(userId) >> 22n) % 6n)}.png`;
    return dataUri(url, fetcher);
  });
}

/**
 * The site's picture of a vehicle (wiki unit id): `slots` (the small
 * in-game slot picture) or `images` (the wiki's large one), or null.
 */
export function vehiclePicture(publicUrl, unit, fetcher = fetch, kind = 'slots') {
  if (!/^[\w-]{1,80}$/.test(String(unit || ''))) return Promise.resolve(null);
  return remember(`vehicle:${kind}:${unit}`, () => dataUri(`${publicUrl}/api/vehicle-images/${kind}/${encodeURIComponent(unit)}.png`, fetcher));
}

/**
 * The result notice as duel cards (one picture per match, at most 10), or
 * null when there are none to draw (no match ids, the site has no card for
 * them, or drawing fails): the caller then sends the ordinary card.
 * `base`: the notice's ordinary payload (its @s and link are kept).
 */
export async function duelPayload(notice, base, { site, render, bot, publicUrl, logger = console }) {
  const ids = [...new Set((notice.items || []).map((x) => x?.match_id).filter(Boolean))].slice(0, 10);
  if (!ids.length || !render) return null;
  try {
    const cards = (await Promise.all(ids.map((id) => site.matchCard(id).catch(() => null)))).filter(Boolean);
    if (!cards.length) return null;
    const files = [];
    for (const card of cards) {
      const players = [card.a, card.b];
      const [avA, avB, vehicle] = await Promise.all([
        bot && card.a.discord ? discordAvatar(bot, card.a.discord) : null,
        bot && card.b.discord ? discordAvatar(bot, card.b.discord) : null,
        card.vehicle?.unit ? vehiclePicture(publicUrl, card.vehicle.unit) : null,
      ]);
      const pics = { avatars: { [players[0].id]: avA, [players[1].id]: avB }, vehicle };
      files.push({ name: `result-${card.match_id}.png`, data: await render(duelCard(card, pics), WIDTH) });
    }
    const url = base.embeds?.[0]?.url;
    return {
      content: base.content || '',
      allowed_mentions: base.allowed_mentions,
      files,
      components: url ? [{ type: 1, components: [{ type: 2, style: 5, label: 'Open on the site', url }] }] : [],
    };
  } catch (err) {
    logger.warn?.(`[discord] result card failed, sending the ordinary card: ${err?.message || err}`);
    return null;
  }
}
