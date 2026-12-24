// Picture cards for Discord: every titled embed the bot sends (command
// replies, notices, the Ban / Pick board) is drawn as a PNG in English, a
// dark card made for Discord (not the QQ cards: those are light pages in
// Chinese). The embed stays the source of truth: embedCard() lays out its
// author, title, description (Discord markdown: **bold**, ~~struck~~,
// `command`, [links](…), <t:…> times), fields and footer, with a few
// special rows: "**A** vs **B**" as a versus row, "**A** 2 : 1 **B**" as a
// score and the Ban / Pick "Groups" field as tiles.
//
// pictured() turns a payload into { content, files: [card.png],
// components } (with a link button for the embed's link), and keeps the
// first Discord time tag in the text so everyone still sees it in their own
// time zone. Untitled embeds (short notes, errors) stay as they are, and
// so does any payload whose picture fails.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WIDTH = 720;
const DISPLAY = 'DISPLAY'; // Barlow Condensed, then the body fonts (cards.js render)

export const D = {
  page: '#111318', panel: '#1a1d24', tile: '#232733', line: '#2c3140', ink: '#f2f3f5', body: '#d4d7dd',
  muted: '#9aa1ad', faint: '#6b7280', link: '#4cb2ff', code: '#ffb37a', codeBg: '#2b2f3a', orange: '#f97316',
  ban: '#fb7185', banBg: '#3a1d26', pick: '#fdba74', pickBg: '#3b2414',
};

const hex = (c) => `#${(c ?? 0xf97316).toString(16).padStart(6, '0')}`;
const el = (type, style, children) => ({ type, props: { style, children } });
const box = (style, children) => el('div', { display: 'flex', ...style }, children);
const txt = (style, value) => el('div', { display: 'flex', ...style }, String(value));

// ---- Discord markdown → words ----

const pad = (v) => String(v).padStart(2, '0');
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A Discord time tag as text in Beijing time (the site's time), "in 2 h" for relative ones. */
export function timeText(unix, style, now = new Date()) {
  if (style === 'R') {
    const min = Math.round((unix * 1000 - now.getTime()) / 60000);
    const abs = Math.abs(min);
    const span = abs < 60 ? `${abs} min` : abs < 48 * 60 ? `${Math.round(abs / 60)} h` : `${Math.round(abs / 1440)} days`;
    return min >= 0 ? `in ${span}` : `${span} ago`;
  }
  const bj = new Date(unix * 1000 + 8 * 3600_000);
  const day = `${DAYS[bj.getUTCDay()]} ${MONTHS[bj.getUTCMonth()]} ${bj.getUTCDate()}`;
  const time = `${pad(bj.getUTCHours())}:${pad(bj.getUTCMinutes())}`;
  if (style === 'D' || style === 'd') return day;
  if (style === 't' || style === 'T') return `${time} (UTC+8)`;
  return `${day}, ${time} (UTC+8)`;
}

/**
 * One line of markdown as styled runs: [{ text, kind }] with kind one of
 * plain, bold, strike, code, link, muted. Mentions read as "@player".
 */
export function runs(line, now = new Date()) {
  const out = [];
  const re = /\*\*(.+?)\*\*|~~(.+?)~~|`([^`]+)`|\[([^\]]+)\]\([^)]+\)|<t:(\d+)(?::(\w))?>|<@!?\d+>|(?<![*\w])\*([^*\n]+)\*(?!\*)/g;
  let at = 0;
  for (const m of line.matchAll(re)) {
    if (m.index > at) out.push({ text: line.slice(at, m.index), kind: 'plain' });
    if (m[1] != null) out.push({ text: m[1], kind: 'bold' });
    else if (m[2] != null) out.push({ text: m[2], kind: 'strike' });
    else if (m[3] != null) out.push({ text: m[3], kind: 'code' });
    else if (m[4] != null) out.push({ text: m[4], kind: 'link' });
    else if (m[5] != null) out.push({ text: timeText(Number(m[5]), m[6] || 'f', now), kind: 'bold' });
    else if (m[7] != null) out.push({ text: m[7], kind: 'muted' });
    else out.push({ text: '@player', kind: 'bold' });
    at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ text: line.slice(at), kind: 'plain' });
  return out.filter((r) => r.text !== '');
}

const RUN_STYLE = {
  plain: {},
  bold: { fontWeight: 700, color: D.ink },
  strike: { color: D.faint, textDecoration: 'line-through' },
  code: { color: D.code, background: D.codeBg, borderRadius: 6, padding: '0 7px', fontWeight: 700 },
  link: { color: D.link, fontWeight: 700 },
  muted: { color: D.muted },
};

/** A line as wrapping words (Satori has no inline layout: each word is a box). */
export function textLine(line, style, now) {
  const words = [];
  for (const r of runs(line, now)) {
    // A command chip or a time stays in one piece; other runs wrap at spaces.
    const parts = r.kind === 'code' || r.kind === 'link' ? [r.text] : r.text.split(/(?<= )/);
    for (const p of parts) {
      const trimmed = p.replace(/ +$/, '');
      if (!trimmed && !/ /.test(p)) continue;
      const space = p.length > trimmed.length;
      words.push(txt({ ...RUN_STYLE[r.kind], marginRight: space ? 6 : 0, whiteSpace: 'pre' }, trimmed || ' '));
    }
  }
  return box({ flexWrap: 'wrap', alignItems: 'center', rowGap: 4, ...style }, words);
}

// ---- Special rows ----

const VERSUS = /^\*\*([^*]+)\*\* vs \*\*([^*]+)\*\*$/;
const SCORE = /^\*\*(.+?)\*\* (\d+) : (\d+) \*\*(.+?)\*\*(.*)$/;

function versusRow(a, b, accent, mid = null) {
  const name = (n, align) => txt({ flexGrow: 1, flexBasis: 0, justifyContent: align, fontFamily: DISPLAY, fontWeight: 700, fontSize: 34, color: D.ink, lineHeight: 1.1 }, n);
  return box({ alignItems: 'center', gap: 18, background: D.tile, borderRadius: 16, padding: '16px 22px' }, [
    name(a, 'flex-end'),
    mid || txt({ fontFamily: DISPLAY, fontWeight: 700, fontSize: 24, color: accent, padding: '2px 12px', border: `2px solid ${accent}`, borderRadius: 10 }, 'VS'),
    name(b, 'flex-start'),
  ]);
}

function scoreRow(m, accent, now) {
  const [, a, s1, s2, b, rest] = m;
  const mid = txt({ fontFamily: DISPLAY, fontWeight: 700, fontSize: 44, color: accent, lineHeight: 1 }, `${s1} : ${s2}`);
  const tail = rest.replace(/^ · /, '').trim();
  return box({ flexDirection: 'column', gap: 6 }, [
    versusRow(a, b, accent, mid),
    tail ? textLine(tail, { fontSize: 19, color: D.muted, justifyContent: 'center' }, now) : null,
  ]);
}

function descriptionBlock(description, accent, now) {
  const rows = [];
  for (const line of String(description || '').split('\n')) {
    if (!line.trim()) {
      rows.push(box({ height: 6 }, []));
      continue;
    }
    const vs = line.match(VERSUS);
    const sc = line.match(SCORE);
    if (vs) rows.push(versusRow(vs[1], vs[2], accent));
    else if (sc) rows.push(scoreRow(sc, accent, now));
    else rows.push(textLine(line, { fontSize: 21, color: D.body, lineHeight: 1.4 }, now));
  }
  return box({ flexDirection: 'column', gap: 8 }, rows);
}

/** The Ban / Pick "Groups" field: one tile per group, banned ones struck, the drawn one lit. */
function groupTiles(value, now) {
  const tiles = String(value).split('\n').filter(Boolean).map((line) => {
    const banned = line.startsWith('~~');
    const picked = line.startsWith('▶');
    const clean = line.replace(/^▶\s*/, '');
    const [head, ...rest] = clean.split(' · ');
    const name = head.replace(/\*\*|~~/g, '');
    return box({
      flexDirection: 'column', gap: 2, width: 164, padding: '10px 14px', borderRadius: 12,
      background: banned ? D.banBg : picked ? D.pickBg : D.tile,
      border: `2px solid ${banned ? '#5b2333' : picked ? D.orange : D.line}`,
    }, [
      txt({ fontSize: 20, fontWeight: 700, color: banned ? D.ban : picked ? D.pick : D.ink, textDecoration: banned ? 'line-through' : 'none' }, name),
      rest.length ? textLine(rest.join(' · '), { fontSize: 15, color: banned ? D.ban : D.muted }, now) : null,
    ]);
  });
  return box({ flexWrap: 'wrap', gap: 10 }, tiles);
}

function fieldsBlock(fields, now) {
  const inline = fields.filter((f) => f.inline);
  const blocks = fields.filter((f) => !f.inline);
  const label = (name) => txt({ fontSize: 15, fontWeight: 700, color: D.muted, textTransform: 'uppercase', letterSpacing: 1 }, name);
  return box({ flexDirection: 'column', gap: 14 }, [
    inline.length ? box({ flexWrap: 'wrap', gap: 10 }, inline.map((f) => box({
      flexDirection: 'column', gap: 4, width: 168, background: D.tile, borderRadius: 12, padding: '12px 14px',
    }, [label(f.name), textLine(f.value, { fontSize: 22, fontWeight: 700, color: D.ink }, now)]))) : null,
    ...blocks.map((f) => box({ flexDirection: 'column', gap: 8 }, [
      label(f.name),
      f.name === 'Groups'
        ? groupTiles(f.value, now)
        : box({ flexDirection: 'column', gap: 4 }, String(f.value).split('\n').map((l) => textLine(l, { fontSize: 20, color: D.body, lineHeight: 1.4 }, now))),
    ])),
  ]);
}

let wordmarkUri;
function wordmark() {
  if (wordmarkUri === undefined) {
    const file = join(here, '..', '..', 'assets', 'wordmark.png');
    wordmarkUri = existsSync(file) ? `data:image/png;base64,${readFileSync(file).toString('base64')}` : null;
  }
  return wordmarkUri;
}

/** The card (a Satori tree) for one embed. */
export function embedCard(embed, now = new Date()) {
  const accent = hex(embed.color);
  const mark = wordmark();
  const footer = embed.footer?.text || 'Potato Cup';
  return box({ flexDirection: 'column', width: WIDTH, background: D.page, color: D.body }, [
    box({ height: 6, background: accent }, []),
    box({ alignItems: 'center', justifyContent: 'space-between', padding: '16px 28px 0' }, [
      mark ? { type: 'img', props: { src: mark, width: 113, height: 28 } } : txt({ fontFamily: DISPLAY, fontWeight: 700, fontSize: 24, color: D.ink, letterSpacing: 1 }, 'POTATO CUP'),
      embed.author?.name ? txt({ fontSize: 16, fontWeight: 700, color: D.muted, maxWidth: 440 }, embed.author.name) : null,
    ]),
    box({ flexDirection: 'column', gap: 16, margin: '16px 20px 0', padding: '22px 24px', background: D.panel, borderRadius: 18, borderLeft: `6px solid ${accent}` }, [
      embed.title ? textLine(embed.title, { fontFamily: DISPLAY, fontSize: 38, fontWeight: 700, color: D.ink, lineHeight: 1.1 }, now) : null,
      embed.description ? descriptionBlock(embed.description, accent, now) : null,
      embed.fields?.length ? fieldsBlock(embed.fields, now) : null,
    ]),
    box({ alignItems: 'center', justifyContent: 'space-between', padding: '14px 28px 18px' }, [
      txt({ fontSize: 15, color: D.faint }, footer),
      txt({ fontSize: 15, color: D.faint }, 'Discord bot'),
    ]),
  ]);
}

// ---- Payloads ----

const TIME_TAG = /<t:\d+(?::\w)?>/;

/** The first Discord time tag in an embed, as a line for the message text. */
function timeLine(embed) {
  const all = [embed.title, embed.description, ...(embed.fields || []).map((f) => f.value)].join('\n');
  const m = all.match(TIME_TAG);
  if (!m) return null;
  const unix = m[0].match(/\d+/)[0];
  return `🕒 <t:${unix}:F> (<t:${unix}:R>)`;
}

/**
 * The payload with its first titled embed drawn as card.png (`render`: a
 * Satori tree → PNG, cards.js createRenderer().render). Other payloads,
 * and any that fail to draw, come back unchanged.
 */
export async function pictured(payload, render, { logger = console, now = new Date() } = {}) {
  const embed = payload?.embeds?.[0];
  if (!embed?.title || !render) return payload;
  let png;
  try {
    png = await render(embedCard(embed, now));
  } catch (err) {
    logger.warn?.(`[discord] picture card failed, sending the embed: ${err?.message || err}`);
    return payload;
  }
  const components = [...(payload.components || [])];
  const hasLink = components.some((r) => r.components.some((c) => c.style === 5));
  if (embed.url && !hasLink && components.length < 5) {
    components.push({ type: 1, components: [{ type: 2, style: 5, label: 'Open on the site', url: embed.url }] });
  }
  const content = [payload.content, timeLine(embed)].filter(Boolean).join('\n');
  return {
    ...payload,
    content: content || '',
    embeds: payload.embeds.slice(1),
    components,
    files: [...(payload.files || []), { name: 'card.png', data: png }],
  };
}
