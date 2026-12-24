// The ranked ladder's Discord cards as pictures (the Potato Cup dark look of
// duel.js): the vehicle's picture carries the card, the text is cut to
// names, numbers and a status line.
//
//   challenge  the challenger (avatar, name, MMR and tier) vs the opponent
//              (or an empty "?" slot while it is open), the vehicle of the
//              day large on the right, a status bar (open / match on /
//              expired / cancelled)
//   day        the vehicle of the day (ladder_day notice), tomorrow's below
//   season     /ranked: today's vehicle and the next days as tiles
//   lobby      the `lobby` notice: both players (avatars, names that fit),
//              the vehicle given in the room, the room's name to look for
//              and what happens next (ranked: the score counts by itself)
//
// ladder.js marks its payloads with LADDER_PICTURE ({ kind, data }); the
// picture hook (rest.js usePictures, set in commands.js) draws them here.
// The mark is a Symbol, so it never reaches Discord. Pictures that cannot
// be fetched are left out; a card that cannot be drawn goes out as the embed.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { discordAvatar, vehiclePicture } from './duel.js';

const DISPLAY_FONT = 'DISPLAY';
const here = dirname(fileURLToPath(import.meta.url));
let wordmarkUri;
/** The POTATO CUP wordmark as a data URI, or null. */
export function wordmark() {
  if (wordmarkUri === undefined) {
    const file = join(here, '..', '..', 'assets', 'wordmark.png');
    wordmarkUri = existsSync(file) ? `data:image/png;base64,${readFileSync(file).toString('base64')}` : null;
  }
  return wordmarkUri;
}

export const LADDER_PICTURE = Symbol('ladder picture');
export const LADDER_WIDTH = 1000;

const C = {
  page: '#111318', panel: '#1a1d24', tile: '#232733', line: '#2c3140', ink: '#f2f3f5', body: '#d4d7dd',
  muted: '#9aa1ad', faint: '#6b7280', orange: '#f97316', orangeSoft: '#fdba74', win: '#4ade80', info: '#60a5fa',
};
const MODES = { rb: 'RB', ab: 'AB', sb: 'SB' };
const POOLS = { prop: 'Prop', 'legacy-jet': 'Legacy Jet', 'top-jet': 'Top Jet', proleague: 'BVR' };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const el = (type, style, children) => ({ type, props: { style, children } });
const box = (style, children) => el('div', { display: 'flex', ...style }, (children || []).filter(Boolean));
const txt = (style, value) => el('div', { display: 'flex', ...style }, String(value ?? ''));
const img = (src, width, height, style = {}) => (src ? { type: 'img', props: { src, width, height, style } } : null);
const label = (value, color = C.faint) => txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color }, value);
const chip = (value, { strong = false, color = null } = {}) => txt({
  fontSize: 16, fontWeight: 700, letterSpacing: 1, padding: '4px 12px', borderRadius: 8,
  color: strong ? '#ffffff' : color || C.body, background: strong ? C.orange : C.tile,
}, value);

/** "Dec 21" */
export function shortDay(iso) {
  const [, m, d] = String(iso || '').split('-').map(Number);
  return m && d ? `${MONTHS[m - 1]} ${d}` : String(iso || '');
}
const br = (v) => (v?.br != null ? `BR ${Number(v.br).toFixed(1)}` : null);

function header(title, chips, mark) {
  return box({ alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px 14px' }, [
    box({ alignItems: 'center', gap: 16 }, [
      mark ? img(mark, 113, 28) : txt({ fontFamily: DISPLAY_FONT, fontSize: 26, fontWeight: 700, color: C.ink }, 'POTATO CUP'),
      box({ width: 1, height: 24, background: C.line }, []),
      txt({ fontSize: 19, fontWeight: 700, color: C.body, maxWidth: 520, overflow: 'hidden' }, title),
    ]),
    box({ alignItems: 'center', gap: 8 }, chips.filter(Boolean)),
  ]);
}

const frame = (children) => box({ flexDirection: 'column', width: LADDER_WIDTH, background: C.page, color: C.body, padding: '0 0 20px' }, [
  box({ height: 6, background: C.orange }, []),
  ...children,
]);
const panel = (style, children) => box({ margin: '0 20px', borderRadius: 20, background: C.panel, border: `1px solid ${C.line}`, overflow: 'hidden', ...style }, children);

function avatar(src, name, { size = 96, lit = true, empty = false } = {}) {
  let inner;
  if (empty) {
    inner = box({ width: size, height: size, borderRadius: 22, border: `3px dashed ${C.line}`, alignItems: 'center', justifyContent: 'center' }, [
      txt({ fontFamily: DISPLAY_FONT, fontSize: 52, fontWeight: 700, color: C.faint }, '?'),
    ]);
    return box({ padding: 4, flexShrink: 0 }, [inner]);
  }
  inner = src
    ? img(src, size, size, { borderRadius: 22, objectFit: 'cover' })
    : box({ width: size, height: size, borderRadius: 22, background: lit ? '#3b2414' : C.tile, alignItems: 'center', justifyContent: 'center' }, [
      txt({ fontFamily: DISPLAY_FONT, fontSize: 42, fontWeight: 700, color: lit ? C.orangeSoft : C.muted, textTransform: 'uppercase' }, String(name || '?').slice(0, 2)),
    ]);
  return box({ padding: 4, borderRadius: 26, border: `3px solid ${lit ? C.orange : C.line}`, flexShrink: 0 }, [inner]);
}

function person({ name, standing, src, empty = false, lit = true, caption, size = 34 }) {
  return box({ flexDirection: 'column', alignItems: 'center', gap: 8, width: 190 }, [
    avatar(src, name, { empty, lit }),
    caption ? label(caption, empty ? C.faint : C.orange) : null,
    empty
      ? txt({ fontFamily: DISPLAY_FONT, fontSize: 34, fontWeight: 700, lineHeight: 1, color: C.faint }, 'Anyone')
      : fittedName(name, 190, size),
    standing ? txt({ fontSize: 16, color: C.muted }, `${standing.mmr} MMR${standing.tier ? ` · ${standing.tier}` : ''}`) : null,
  ]);
}

/** A name's width in Latin letters (CJK and other wide characters count twice). */
export function nameWidth(name) {
  return [...String(name || '')].reduce((n, ch) => n + (/[\u1100-\uffff]/.test(ch) ? 2 : 1), 0);
}

/** The font size that fits names of this width on two lines of a 200 px column. */
export const nameSize = (w) => (w <= 10 ? 36 : w <= 14 ? 30 : w <= 20 ? 24 : 20);

/** A player's name at `size`, centred, at most two lines of `width` px. */
function fittedName(name, width, size) {
  return txt({
    fontFamily: DISPLAY_FONT, fontSize: size, fontWeight: 700, lineHeight: 1.15, color: C.ink,
    width, justifyContent: 'center', textAlign: 'center', maxHeight: Math.ceil(size * 1.15 * 2), overflow: 'hidden',
  }, name);
}

/** The vehicle block: big picture, name, BR and nation. */
function vehicleBlock(v, pic, { width = 420, height = 210, caption = 'VEHICLE OF THE DAY' } = {}) {
  return box({ flexDirection: 'column', alignItems: 'center', gap: 6, width }, [
    label(caption),
    pic
      ? img(pic, width, height, { objectFit: 'contain' })
      : box({ width, height, alignItems: 'center', justifyContent: 'center', borderRadius: 16, background: C.tile }, [
        txt({ fontSize: 18, color: C.faint }, 'no picture'),
      ]),
    txt({ fontFamily: DISPLAY_FONT, fontSize: 40, fontWeight: 700, lineHeight: 1, color: C.ink, maxWidth: width, overflow: 'hidden' }, v?.name || 'Not set'),
    box({ gap: 8 }, [br(v) ? chip(br(v)) : null, v?.nation ? chip(v.nation) : null]),
  ]);
}

const STATUS = {
  open: { bg: 'rgba(249,115,22,0.16)', color: C.orangeSoft },
  accepted: { bg: 'rgba(74,222,128,0.14)', color: C.win },
  closed: { bg: C.tile, color: C.muted },
};

/** The challenge card tree. `pics`: { challenger, opponent (avatars), vehicle } data URIs. */
export function challengeTree(c, pics = {}, mark = null) {
  const ranked = c.kind === 'ranked';
  const p = c.period || {};
  const state = c.status === 'open' ? 'open' : c.status === 'accepted' ? 'accepted' : 'closed';
  const title = `${ranked ? 'Ranked Ladder' : 'Practice'}${p.name ? ` · ${p.name}` : ''}`;
  const chips = ranked
    ? [chip(`BO${c.best_of || 5}`, { strong: true }), chip(MODES[p.game_mode] || 'RB'), POOLS[p.vehicle_pool] ? chip(POOLS[p.vehicle_pool]) : null]
    : [chip('UNRATED', { color: C.info }), chip('UNLIMITED RESPAWNS'), chip(MODES[p.game_mode] || 'RB')];
  let status;
  if (state === 'open') status = ranked ? 'OPEN CHALLENGE · FIRST TO ACCEPT PLAYS' : 'PRACTICE LOBBY · PRESS JOIN';
  else if (state === 'accepted') status = ranked ? `MATCH ON${c.match_id ? ` · #${c.match_id}` : ''}` : 'PRACTICE LOBBY OPEN';
  else status = c.status === 'cancelled' ? 'CANCELLED' : 'EXPIRED · NOBODY ACCEPTED';
  const dim = state === 'closed';
  // Both names at one size, so a long name doesn't dwarf the other side.
  const size = Math.min(34, nameSize(Math.max(nameWidth(c.challenger), c.opponent ? nameWidth(c.opponent) : 0)));
  return frame([
    header(title, chips, mark),
    panel({ flexDirection: 'column', opacity: dim ? 0.6 : 1 }, [
      box({
        alignItems: 'center', justifyContent: 'space-between', padding: '24px 28px',
        backgroundImage: 'linear-gradient(90deg, rgba(249,115,22,0.16) 0%, rgba(249,115,22,0.04) 45%, rgba(0,0,0,0) 60%)',
      }, [
        box({ alignItems: 'center', gap: 6 }, [
          person({ name: c.challenger, standing: c.standing, src: pics.challenger, caption: 'CHALLENGER', size }),
          txt({ fontFamily: DISPLAY_FONT, fontSize: 40, fontWeight: 700, color: C.faint, width: 50, justifyContent: 'center' }, 'VS'),
          c.opponent
            ? person({ name: c.opponent, src: pics.opponent, caption: 'OPPONENT', lit: false, size })
            : person({ empty: true, caption: state === 'open' ? 'WAITING' : '—' }),
        ]),
        vehicleBlock(c.vehicle, pics.vehicle, { width: 380, height: 190 }),
      ]),
      box({ justifyContent: 'center', padding: '12px 24px', background: STATUS[state].bg, borderTop: `1px solid ${C.line}` }, [
        txt({ fontSize: 18, fontWeight: 700, letterSpacing: 2, color: STATUS[state].color }, status),
      ]),
    ]),
  ]);
}

/** The vehicle of the day (ladder_day notice). `pics`: { vehicle, tomorrow }. */
export function dayTree(d, pics = {}, mark = null) {
  const chips = [chip('BO5', { strong: true }), chip(MODES[d.game_mode] || 'RB'), POOLS[d.vehicle_pool] ? chip(POOLS[d.vehicle_pool]) : null];
  return frame([
    header(`Ranked Ladder · ${d.period || ''}`, chips, mark),
    panel({ alignItems: 'center', justifyContent: 'space-between', padding: '24px 32px' }, [
      vehicleBlock(d.vehicle, pics.vehicle, { width: 520, height: 260, caption: `VEHICLE OF THE DAY · ${shortDay(d.date).toUpperCase()}` }),
      box({ flexDirection: 'column', gap: 14, width: 330 }, [
        d.first ? txt({ fontFamily: DISPLAY_FONT, fontSize: 34, fontWeight: 700, color: C.orange }, 'NEW PERIOD STARTS!') : null,
        txt({ fontSize: 20, color: C.body }, 'Every ranked match today is played in this vehicle.'),
        d.tomorrow
          ? box({ flexDirection: 'column', gap: 6, padding: '12px 14px', borderRadius: 14, background: C.tile }, [
            label('TOMORROW'),
            box({ alignItems: 'center', gap: 12 }, [
              pics.tomorrow ? img(pics.tomorrow, 96, 48, { objectFit: 'contain' }) : null,
              txt({ fontSize: 22, fontWeight: 700, color: C.ink, maxWidth: 190, overflow: 'hidden' }, d.tomorrow.name),
            ]),
          ])
          : txt({ fontSize: 18, color: C.muted }, `The period ends ${shortDay(d.ends_on)}.`),
      ]),
    ]),
  ]);
}

/** /ranked: the period, today's vehicle large, the next days as tiles. `pics`: { today, days: [data URI] }. */
export function seasonTree(s, pics = {}, mark = null) {
  const p = s.period;
  const chips = [chip('BO5', { strong: true }), chip(MODES[p.game_mode] || 'RB'), POOLS[p.vehicle_pool] ? chip(POOLS[p.vehicle_pool]) : null];
  const next = (s.rotation || []).slice(1, 7);
  const open = (s.challenges || []).length;
  return frame([
    header(`Ranked Ladder · ${p.name}`, chips, mark),
    panel({ flexDirection: 'column' }, [
      box({ alignItems: 'center', justifyContent: 'space-between', padding: '22px 32px' }, [
        vehicleBlock(s.vehicle, pics.today, { width: 460, height: 230, caption: 'TODAY' }),
        box({ flexDirection: 'column', gap: 10, width: 360 }, [
          label('PERIOD'),
          txt({ fontFamily: DISPLAY_FONT, fontSize: 36, fontWeight: 700, color: C.ink }, `${shortDay(p.starts_on)} – ${shortDay(p.ends_on)}`),
          txt({ fontSize: 18, color: C.muted }, 'Same MMR as tournaments'),
          txt({ fontSize: 20, fontWeight: 700, color: open ? C.orangeSoft : C.muted }, open ? `${open} open challenge${open > 1 ? 's' : ''}` : 'No open challenges'),
        ]),
      ]),
      next.length
        ? box({ gap: 10, padding: '16px 20px', borderTop: `1px solid ${C.line}` }, next.map((r, i) => box({
          flexDirection: 'column', alignItems: 'center', gap: 4, width: 146, padding: '10px 6px', borderRadius: 12, background: C.tile,
        }, [
          label(shortDay(r.date).toUpperCase()),
          pics.days?.[i] ? img(pics.days[i], 120, 60, { objectFit: 'contain' }) : box({ height: 60 }, []),
          txt({ fontSize: 15, fontWeight: 700, color: C.ink, maxWidth: 136, overflow: 'hidden', justifyContent: 'center' }, r.vehicle?.name || '?'),
        ])))
        : null,
    ]),
  ]);
}

/**
 * The `lobby` notice: the room is open. `d`: the notice data (a, b, room,
 * vehicle, vehicle_unit, ladder, best_of, event, game_mode, vehicle_pool).
 * `pics`: { a, b (avatars), vehicle }.
 */
export function lobbyTree(d, pics = {}, mark = null) {
  const ranked = !!d.ladder && d.best_of != null;
  const chips = [
    d.best_of ? chip(`BO${d.best_of}`, { strong: true }) : null,
    d.ladder && !ranked ? chip('UNRATED', { color: C.info }) : null,
    chip(MODES[d.game_mode] || 'RB'),
    POOLS[d.vehicle_pool] ? chip(POOLS[d.vehicle_pool]) : null,
  ];
  // One size for both names, so a long name doesn't make the sides look unequal.
  const size = nameSize(Math.max(nameWidth(d.a), nameWidth(d.b)));
  const side = (name, src) => box({ flexDirection: 'column', alignItems: 'center', gap: 10, width: 200 }, [
    avatar(src, name, { size: 88 }),
    fittedName(name, 200, size),
  ]);
  const step = (n, words) => box({ alignItems: 'center', gap: 12 }, [
    txt({ width: 30, height: 30, borderRadius: 15, background: C.orange, color: C.page, fontSize: 17, fontWeight: 700, justifyContent: 'center', alignItems: 'center' }, n),
    txt({ fontSize: 19, color: C.body, flexShrink: 1 }, words),
  ]);
  const last = ranked ? 'Play the BO5: the score counts by itself when the battle ends.'
    : d.ladder ? 'Practice as long as you like: nothing is scored.'
      : 'Play the match: the referee records the score.';
  return frame([
    header(d.event || (ranked ? 'Ranked Ladder' : 'Match lobby'), chips, mark),
    panel({ flexDirection: 'column' }, [
      box({
        alignItems: 'center', justifyContent: 'space-between', padding: '24px 28px',
        backgroundImage: 'linear-gradient(90deg, rgba(249,115,22,0.16) 0%, rgba(249,115,22,0.04) 50%, rgba(0,0,0,0) 62%)',
      }, [
        box({ alignItems: 'flex-start', gap: 4 }, [
          side(d.a, pics.a),
          txt({ fontFamily: DISPLAY_FONT, fontSize: 40, fontWeight: 700, color: C.orange, width: 56, height: 96, alignItems: 'center', justifyContent: 'center' }, 'VS'),
          side(d.b, pics.b),
        ]),
        d.vehicle
          ? vehicleBlock({ name: d.vehicle, nation: d.vehicle_nation }, pics.vehicle, { width: 380, height: 180, caption: 'GIVEN TO YOU IN THE ROOM' })
          : box({ flexDirection: 'column', alignItems: 'center', gap: 8, width: 380 }, [
            label('VEHICLE'),
            txt({ fontSize: 22, fontWeight: 700, color: C.ink }, 'Bring your own lineup'),
          ]),
      ]),
      box({ flexDirection: 'column', gap: 12, padding: '18px 28px 20px', borderTop: `1px solid ${C.line}` }, [
        box({ alignItems: 'center', gap: 14 }, [
          label('ROOM'),
          txt({ fontSize: 22, fontWeight: 700, color: C.orangeSoft, background: C.tile, borderRadius: 10, padding: '6px 14px' }, d.room || '—'),
        ]),
        step('1', 'Open War Thunder and accept the room invite (both of you are invited).'),
        step('2', last),
      ]),
    ]),
  ]);
}

// ---- Drawing a marked payload ----

const big = async (publicUrl, unit, fetcher) => (await vehiclePicture(publicUrl, unit, fetcher, 'images')) || vehiclePicture(publicUrl, unit, fetcher);
const firstId = (ids) => (ids || []).map(String).find((id) => /^\d{17,20}$/.test(id)) || null;

/** The pictures a card needs (data URIs; null where there is none). */
export async function picturesFor(kind, data, { publicUrl, bot = null, fetcher = fetch } = {}) {
  if (kind === 'challenge') {
    const [challenger, opponent, vehicle] = await Promise.all([
      bot && firstId(data.discord?.challenger) ? discordAvatar(bot, firstId(data.discord.challenger), fetcher) : null,
      bot && firstId(data.discord?.opponent) ? discordAvatar(bot, firstId(data.discord.opponent), fetcher) : null,
      data.vehicle?.unit ? big(publicUrl, data.vehicle.unit, fetcher) : null,
    ]);
    return { challenger, opponent, vehicle };
  }
  if (kind === 'lobby') {
    const [a, b, vehicle] = await Promise.all([
      bot && firstId([data.discord?.a]) ? discordAvatar(bot, firstId([data.discord.a]), fetcher) : null,
      bot && firstId([data.discord?.b]) ? discordAvatar(bot, firstId([data.discord.b]), fetcher) : null,
      data.vehicle_unit ? big(publicUrl, data.vehicle_unit, fetcher) : null,
    ]);
    return { a, b, vehicle };
  }
  if (kind === 'day') {
    const [vehicle, tomorrow] = await Promise.all([
      data.vehicle?.unit ? big(publicUrl, data.vehicle.unit, fetcher) : null,
      data.tomorrow?.unit ? vehiclePicture(publicUrl, data.tomorrow.unit, fetcher) : null,
    ]);
    return { vehicle, tomorrow };
  }
  const next = (data.rotation || []).slice(1, 7);
  const [today, ...days] = await Promise.all([
    data.vehicle?.unit ? big(publicUrl, data.vehicle.unit, fetcher) : null,
    ...next.map((r) => (r.vehicle?.unit ? vehiclePicture(publicUrl, r.vehicle.unit, fetcher) : null)),
  ]);
  return { today, days };
}

const TREES = { challenge: challengeTree, day: dayTree, season: seasonTree, lobby: lobbyTree };

/**
 * A payload ladder.js marked, as a picture (`ladder.png`) with its buttons
 * and the short text ladder.js put in `content`; other payloads (and any
 * failure) are returned as they are, for the ordinary picture hook.
 */
export async function ladderPictured(payload, { render, publicUrl, bot = null, logger = console, fetcher = fetch }) {
  const mark = payload?.[LADDER_PICTURE];
  if (!mark || !render) return null;
  try {
    const pics = await picturesFor(mark.kind, mark.data, { publicUrl, bot, fetcher });
    const png = await render(TREES[mark.kind](mark.data, pics, wordmark()), LADDER_WIDTH);
    const { embeds, ...rest } = payload;
    const components = [...(payload.components || [])];
    const url = embeds?.[0]?.url;
    if (url && components.length < 5 && !components.some((r) => r.components.some((b) => b.style === 5))) {
      components.push({ type: 1, components: [{ type: 2, style: 5, label: 'Open on the site', url }] });
    }
    return { ...rest, content: mark.content || '', embeds: [], components, files: [{ name: 'ladder.png', data: png }] };
  } catch (err) {
    logger.warn?.(`[discord] ladder picture (${mark.kind}) failed, sending the embed: ${err?.message || err}`);
    return null;
  }
}

