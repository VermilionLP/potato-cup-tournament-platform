// The Discord result card ("DUEL RESULT"): a wide picture per finished
// match, winner on the left on green, loser on the right on red, each with
// their Discord avatar (or initials), name and MMR change in the event's
// ladder division, the score around a VS, and the vehicle the Ban / Pick
// drew with its picture and BR. Data from GET /api/bot/match-card
// (apps/api/lib/match-card.js).
//
// Avatars come from Discord (GET /users/<id> with the bot token, then the
// CDN) and vehicle pictures from the site (/api/vehicle-images/slots), both
// cached in memory for an hour; a picture that cannot be fetched is left
// out (initials / no picture), never the card.

const WIDTH = 1100;
const DISPLAY = 'DISPLAY';
const HOUR = 3600_000;

const C = {
  bar: '#11141a', line: '#262b36', ink: '#f2f3f5', muted: '#9aa1ad', faint: '#6b7280',
  gold: '#e5c06b', win: '#4ade80', loss: '#f87171', tile: '#0b0d12',
};
const MODES = { rb: 'RB', ab: 'AB', sb: 'SB' };
const POOLS = { prop: 'Prop', 'legacy-jet': 'Legacy Jet', 'top-jet': 'Top Jet', proleague: 'BVR' };

const el = (type, style, children) => ({ type, props: { style, children } });
const box = (style, children) => el('div', { display: 'flex', ...style }, children);
const txt = (style, value) => el('div', { display: 'flex', ...style }, String(value));
const img = (src, width, height, style = {}) => (src ? { type: 'img', props: { src, width, height, style } } : null);

/** "9:20" from seconds, or null. */
export function clock(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (v) => String(v).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

function avatar(src, name, ring) {
  const size = 112;
  const inner = src
    ? img(src, size, size, { borderRadius: 999, objectFit: 'cover' })
    : box({ width: size, height: size, borderRadius: 999, background: '#2b303c', alignItems: 'center', justifyContent: 'center' }, [
      txt({ fontSize: 40, fontWeight: 700, color: C.muted, textTransform: 'uppercase' }, String(name || '?').slice(0, 2)),
    ]);
  return box({ padding: 4, borderRadius: 999, border: `3px solid ${ring}`, flexShrink: 0 }, [inner]);
}

function mmrRow(mmr, align) {
  if (!mmr) return null;
  const up = mmr.delta >= 0;
  return box({ alignItems: 'center', gap: 14, justifyContent: align, fontSize: 24 }, [
    txt({ color: C.muted }, `${mmr.before} → ${mmr.after}`),
    txt({ color: up ? C.win : C.loss, fontWeight: 700 }, `${up ? '+' : ''}${mmr.delta}`),
  ]);
}

function side(p, { won, right, avatarSrc }) {
  const align = right ? 'flex-end' : 'flex-start';
  const text = box({ flexDirection: 'column', gap: 2, alignItems: align, flexShrink: 1, minWidth: 0 }, [
    txt({ fontSize: 17, fontWeight: 700, letterSpacing: 3, color: won ? C.gold : '#c58b8b' }, won ? 'WINNER' : 'DEFEAT'),
    txt({ fontSize: 44, fontWeight: 700, color: won ? C.ink : '#d6c9cc', lineHeight: 1.1, maxWidth: 300, overflow: 'hidden' }, p.name),
    mmrRow(p.mmr, align),
  ]);
  const pic = avatar(avatarSrc, p.name, won ? C.gold : '#6b5a5e');
  return box({ alignItems: 'center', gap: 22, width: 430, justifyContent: align, padding: right ? '0 32px 0 0' : '0 0 0 32px' }, right ? [text, pic] : [pic, text]);
}

const scoreTile = (value) => box({
  width: 54, height: 64, background: C.tile, border: '2px solid #3a404d', alignItems: 'center', justifyContent: 'center',
  transform: 'skewX(-8deg)',
}, [txt({ fontFamily: DISPLAY, fontSize: 44, fontWeight: 700, color: C.ink }, value)]);

function vehicleRow(v, vehicleSrc) {
  if (!v) return null;
  const item = (right) => box({ alignItems: 'center', gap: 20, flexDirection: right ? 'row-reverse' : 'row' }, [
    vehicleSrc ? img(vehicleSrc, 96, 48, { objectFit: 'contain' }) : null,
    box({ flexDirection: 'column', alignItems: right ? 'flex-end' : 'flex-start' }, [
      txt({ fontSize: 22, fontWeight: 700, color: C.ink }, v.name),
      v.br != null ? txt({ fontSize: 16, color: C.muted }, `BR ${Number(v.br).toFixed(1)}`) : null,
    ]),
  ]);
  // Both players fly the drawn vehicle: the same on each side, as in game.
  return box({ height: 72, alignItems: 'center', justifyContent: 'space-between', padding: '0 40px', background: C.bar, borderTop: `1px solid ${C.line}` }, [
    item(false),
    box({ width: 1, height: 40, background: C.line }, []),
    item(true),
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
  const tag = card.event || POOLS[card.vehicle_pool] || 'Potato Cup';
  const time = clock(card.duration);
  const middle = walkover
    ? txt({ fontFamily: DISPLAY, fontSize: 40, fontWeight: 700, color: C.gold, fontStyle: 'italic' }, 'WALKOVER')
    : box({ alignItems: 'center', gap: 18 }, [
      scoreTile(ws),
      txt({
        fontFamily: DISPLAY, fontSize: 92, fontWeight: 700, fontStyle: 'italic', transform: 'skewX(-10deg)', padding: '0 6px',
        backgroundImage: 'linear-gradient(180deg, #ffe08a 0%, #f97316 55%, #b91c1c 100%)', backgroundClip: 'text', color: 'transparent',
      }, 'VS'),
      scoreTile(ls),
    ]);
  return box({ flexDirection: 'column', width: WIDTH, background: C.bar, color: C.ink }, [
    // Top bar: title, match time, event and mode.
    box({ height: 64, alignItems: 'center', justifyContent: 'space-between', borderLeft: `6px solid ${C.gold}`, padding: '0 28px 0 24px' }, [
      txt({ fontSize: 26, fontWeight: 700, letterSpacing: 4, color: C.gold, width: 360 }, 'DUEL RESULT'),
      time ? txt({ fontFamily: DISPLAY, fontSize: 30, fontWeight: 700, color: C.ink }, time) : box({}, []),
      box({ alignItems: 'center', gap: 12, width: 360, justifyContent: 'flex-end' }, [
        txt({ fontSize: 19, color: C.muted, maxWidth: 280, overflow: 'hidden' }, tag),
        txt({ fontSize: 17, fontWeight: 700, color: C.gold, border: `2px solid ${C.gold}`, borderRadius: 7, padding: '1px 9px' }, MODES[card.game_mode] || 'RB'),
      ]),
    ]),
    // The players, split green / red on a slant.
    box({
      height: 168, alignItems: 'center', justifyContent: 'space-between', borderTop: `1px solid ${C.line}`,
      backgroundImage: 'linear-gradient(105deg, #1d5a3c 0%, #173f2d 49.4%, #0f1115 49.5%, #0f1115 50.4%, #4a1e27 50.5%, #3a1820 100%)',
    }, [
      side(w, { won: true, right: false, avatarSrc: pics.avatars?.[w.id] }),
      middle,
      side(l, { won: false, right: true, avatarSrc: pics.avatars?.[l.id] }),
    ]),
    vehicleRow(card.vehicle, pics.vehicle),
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

/** The site's slot picture of a vehicle (wiki unit id), or null. */
export function vehiclePicture(publicUrl, unit, fetcher = fetch) {
  if (!/^[\w-]{1,80}$/.test(String(unit || ''))) return Promise.resolve(null);
  return remember(`vehicle:${unit}`, () => dataUri(`${publicUrl}/api/vehicle-images/slots/${encodeURIComponent(unit)}.png`, fetcher));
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
