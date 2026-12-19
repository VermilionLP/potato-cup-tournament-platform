// The Ban / Pick board as a picture, in the look of the result card
// (duel.js): header with the wordmark and event, the two players with the
// side whose turn it is lit, what to do now, the drawn vehicle large (or
// the drawn group with a few of its vehicles), and every group as a tile
// with a picture of one of its vehicles: banned ones struck in red with
// who banned them, the drawn one in orange. The buttons stay under the
// picture (banpick.js boardPayload); boardPicture() swaps the embed for
// the picture and keeps the embed when drawing fails.
//
// Pictures: the site's slot pictures (one per group, the drawn group's
// vehicles) and the wiki's large picture for the drawn vehicle, through
// duel.js vehiclePicture (cached an hour; missing ones are left out).

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardPayload } from './banpick.js';
import { textLine } from './cards.js';
import { vehiclePicture } from './duel.js';
import { en } from './text.js';

const here = dirname(fileURLToPath(import.meta.url));
const WIDTH = 1000;
const DISPLAY = 'DISPLAY';

const C = {
  page: '#111318', panel: '#1a1d24', tile: '#232733', line: '#2c3140', ink: '#f2f3f5', body: '#d4d7dd',
  muted: '#9aa1ad', faint: '#6b7280', orange: '#f97316', orangeSoft: '#fdba74', pickBg: '#3b2414',
  ban: '#fb7185', banBg: '#3a1d26', banLine: '#5b2333', win: '#4ade80', A: '#eab308', B: '#a855f7',
};
const PHASES = { ban: 'BAN PHASE', drawGroup: 'DRAW GROUP', drawVehicle: 'DRAW VEHICLE', done: 'RESULT' };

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

const chip = (label, { color = C.body, background = C.tile } = {}) => txt({
  fontSize: 15, fontWeight: 700, letterSpacing: 1, padding: '4px 12px', borderRadius: 8, color, background,
}, label);
const br = (v) => (v?.br != null ? `BR ${Number(v.br).toFixed(1)}` : null);
const nameOf = (v, side) => (side === 'A' ? v.a : side === 'B' ? v.b : '—');

/** What to do now, in one line of markdown. */
export function statusLine(v) {
  if (v.phase === 'ban') {
    const left = (v.rules?.bansPerPlayer || 0) * 2 - (v.bans || []).length;
    return `**${nameOf(v, v.turn)}** bans next · ${left} ban${left === 1 ? '' : 's'} left`;
  }
  if (v.phase === 'drawGroup') return v.group ? `Drawn group **${en(v.group)}**: use it or reroll` : 'Either player can **draw a group**';
  if (v.phase === 'drawVehicle') return v.vehicle ? `Drawn **${v.vehicle}**: confirm it or reroll` : `Draw a vehicle from **${en(v.group)}** (${(v.vehicles || []).length} left)`;
  if (v.phase === 'done') return 'Ready to play · report the score with `/report 2:1`';
  return '';
}

function playerPlate(v, side) {
  const turn = v.phase === 'ban' && v.turn === side;
  const color = C[side];
  const banned = (v.bans || []).filter((b) => b.by === side).length;
  return box({
    flexDirection: 'column', gap: 4, width: 400, padding: '14px 18px', borderRadius: 14, alignItems: side === 'A' ? 'flex-start' : 'flex-end',
    background: turn ? 'rgba(249,115,22,0.14)' : C.tile, border: `2px solid ${turn ? C.orange : 'transparent'}`,
  }, [
    box({ alignItems: 'center', gap: 8 }, [
      txt({ fontSize: 13, fontWeight: 700, letterSpacing: 2, color }, `SIDE ${side}`),
      turn ? txt({ fontSize: 13, fontWeight: 700, letterSpacing: 2, color: C.orange }, '· BANNING') : null,
    ]),
    txt({ fontFamily: DISPLAY, fontSize: 38, fontWeight: 700, lineHeight: 1, color: C.ink, maxWidth: 360, overflow: 'hidden' }, nameOf(v, side)),
    v.rules?.bansPerPlayer ? txt({ fontSize: 15, color: C.muted }, `${banned} / ${v.rules.bansPerPlayer} bans`) : null,
  ]);
}

/** The drawn vehicle (large), or the drawn group with a few of its vehicles. */
function hero(v, pics) {
  if (v.vehicle) {
    const d = v.drawn || { name: v.vehicle };
    const big = pics.big || pics.units?.[d.unit];
    return box({ alignItems: 'center', gap: 26, padding: '18px 24px', borderRadius: 16, background: C.pickBg, border: `2px solid ${C.orange}` }, [
      big ? img(big, 240, 120, { objectFit: 'contain' }) : null,
      box({ flexDirection: 'column', gap: 6 }, [
        txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color: C.orange }, v.phase === 'done' ? 'PLAYING WITH' : 'DRAWN VEHICLE'),
        txt({ fontFamily: DISPLAY, fontSize: 50, fontWeight: 700, lineHeight: 1, color: C.ink }, d.name),
        box({ gap: 8 }, [br(d) ? chip(br(d)) : null, v.group ? chip(en(v.group), { color: C.orangeSoft, background: '#2a1a0f' }) : null]),
      ]),
    ]);
  }
  if (!v.group) return null;
  const g = (v.groups || []).find((x) => x.group === v.group);
  const shots = (g?.preview || []).map((p) => pics.units?.[p.unit]).filter(Boolean);
  return box({ alignItems: 'center', justifyContent: 'space-between', gap: 20, padding: '16px 24px', borderRadius: 16, background: C.pickBg, border: `2px solid ${C.orange}` }, [
    box({ flexDirection: 'column', gap: 6 }, [
      txt({ fontSize: 14, fontWeight: 700, letterSpacing: 3, color: C.orange }, 'DRAWN GROUP'),
      txt({ fontFamily: DISPLAY, fontSize: 46, fontWeight: 700, lineHeight: 1, color: C.ink }, en(v.group)),
      txt({ fontSize: 16, color: C.muted }, `${(v.vehicles || []).length || g?.count || 0} vehicles in the draw`),
    ]),
    box({ gap: 10 }, shots.map((s) => img(s, 120, 60, { objectFit: 'contain' }))),
  ]);
}

function groupTile(v, g, pics) {
  const banned = Boolean(g.banned_by);
  const out = !banned && !g.available;
  const current = g.group === v.group;
  const pic = pics.units?.[g.preview?.[0]?.unit];
  const status = banned ? `BANNED · ${nameOf(v, g.banned_by)}` : out ? 'OUT' : `${g.count} vehicle${g.count === 1 ? '' : 's'}`;
  return box({
    alignItems: 'center', gap: 10, width: 262, height: 72, padding: '0 14px', borderRadius: 12,
    background: banned ? C.banBg : current ? C.pickBg : C.tile,
    border: `2px solid ${banned ? C.banLine : current ? C.orange : C.line}`, opacity: out ? 0.45 : 1,
  }, [
    box({ width: 76, height: 38, alignItems: 'center', justifyContent: 'center', flexShrink: 0, opacity: banned ? 0.4 : 1 }, [
      pic ? img(pic, 76, 38, { objectFit: 'contain' }) : txt({ fontSize: 13, color: C.faint }, '—'),
    ]),
    box({ flexDirection: 'column', gap: 2, minWidth: 0 }, [
      txt({ fontSize: 19, fontWeight: 700, color: banned ? C.ban : current ? C.orangeSoft : C.ink, textDecoration: banned ? 'line-through' : 'none', maxWidth: 150, overflow: 'hidden' }, en(g.group)),
      txt({ fontSize: 13, fontWeight: 700, letterSpacing: 1, color: banned ? C.ban : C.muted }, status),
    ]),
  ]);
}

/** The board picture (a Satori tree) for a view from GET /bot/banpick; `pics`: { units: { <unit>: data URI }, big }. */
export function bpCard(v, pics = {}) {
  const mark = wordmark();
  const groups = (v.groups || []).slice(0, 24);
  return box({ flexDirection: 'column', width: WIDTH, background: C.page, color: C.body, paddingBottom: 20 }, [
    box({ height: 6, background: v.phase === 'done' ? C.win : C.orange }, []),
    box({ alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px 14px' }, [
      box({ alignItems: 'center', gap: 16 }, [
        mark ? img(mark, 113, 28) : txt({ fontFamily: DISPLAY, fontSize: 26, fontWeight: 700, color: C.ink }, 'POTATO CUP'),
        box({ width: 1, height: 24, background: C.line }, []),
        txt({ fontSize: 19, fontWeight: 700, color: C.body, maxWidth: 480, overflow: 'hidden' }, v.tournament || 'Ban / Pick'),
      ]),
      box({ gap: 8 }, [chip('BAN / PICK'), chip(PHASES[v.phase] || v.phase, { color: '#ffffff', background: v.phase === 'done' ? '#15803d' : C.orange })]),
    ]),
    box({ flexDirection: 'column', gap: 16, margin: '0 20px', padding: '20px 22px', borderRadius: 20, background: C.panel, border: `1px solid ${C.line}` }, [
      box({ alignItems: 'center', justifyContent: 'space-between' }, [
        playerPlate(v, 'A'),
        txt({ fontFamily: DISPLAY, fontSize: 30, fontWeight: 700, color: C.faint }, 'VS'),
        playerPlate(v, 'B'),
      ]),
      textLine(statusLine(v), { fontSize: 21, color: C.body, justifyContent: 'center' }),
      hero(v, pics),
      groups.length ? box({ flexWrap: 'wrap', gap: 12 }, groups.map((g) => groupTile(v, g, pics))) : null,
    ]),
  ]);
}

/** The pictures a board needs: one slot picture per group (and the drawn group's), the drawn vehicle large. */
export async function boardPictures(v, publicUrl) {
  const units = new Set();
  for (const g of v.groups || []) {
    if (g.preview?.[0]?.unit) units.add(g.preview[0].unit);
    if (g.group === v.group) for (const p of g.preview || []) if (p.unit) units.add(p.unit);
  }
  if (v.drawn?.unit) units.add(v.drawn.unit);
  const list = [...units];
  const [shots, big] = await Promise.all([
    Promise.all(list.map((u) => vehiclePicture(publicUrl, u))),
    v.drawn?.unit ? vehiclePicture(publicUrl, v.drawn.unit, fetch, 'images') : null,
  ]);
  return { units: Object.fromEntries(list.map((u, i) => [u, shots[i]])), big };
}

/**
 * The board payload with its embed drawn as banpick.png (buttons kept), or
 * the embed board when there is no renderer or drawing fails.
 */
export async function boardPicture(v, { publicUrl, render, pictures = boardPictures, logger = console }) {
  const payload = boardPayload(v, publicUrl);
  if (!render) return payload;
  try {
    const png = await render(bpCard(v, await pictures(v, publicUrl)), WIDTH);
    return { ...payload, embeds: [], files: [{ name: 'banpick.png', data: png }] };
  } catch (err) {
    logger.warn?.(`[discord] Ban / Pick picture failed, sending the embed: ${err?.message || err}`);
    return payload;
  }
}
