// Logos uploaded to Liquipedia for TSS events (axsuck.tss_logos): an admin
// pastes a list, a line per file — "<file name>, <source>" — where the
// source is a TSS event (its ID or page link) or the Liquipedia page of an
// event (its title or link), whose infobox links the TSS event. Light and
// dark files of one source become one logo (image + imagedark). The TSS
// logo (icon_name) of each event is then read, so the export writes these
// names for every event with that logo (weekly cups of a series share it).

import { fileName } from './settings.js';

const LIQUIPEDIA = 'https://liquipedia.net/warthunder';
const UA = 'PotatoCup-TSS-Export/1.0 (Liquipedia export of TSS events)';
const BATCH = 50; // titles per API request (MediaWiki's limit)
const PAUSE_MS = 2_000; // Liquipedia's API terms: one request per 2 seconds

/** A source as written: a TSS event, a Liquipedia page, or nothing. */
export function parseSource(raw) {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'none' };
  if (/^\d{1,10}$/.test(s)) return { kind: 'tss', tssId: String(Number(s)) };
  const tss = /tss\.warthunder\.com\S*?[?&]id=(\d{1,10})/i.exec(s);
  if (tss) return { kind: 'tss', tssId: String(Number(tss[1])) };
  let page = s;
  const url = /liquipedia\.net\/warthunder\/(?:index\.php\?title=)?([^?#&\s]+)/i.exec(s);
  if (url) {
    try {
      page = decodeURIComponent(url[1]);
    } catch {
      page = url[1];
    }
  }
  page = page.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  return page && !/[[\]{}|#<>]/.test(page) ? { kind: 'page', page } : { kind: 'bad', text: s };
}

const isDark = (file) => /darkmode/i.test(file);

/**
 * The pasted list as logos: [{ image, imagedark, source, kind, tssId?, page? }]
 * and the lines it could not read. A light / dark pair shares its source;
 * a dark file alone is kept as image.
 */
export function parseLogoList(text) {
  const bySource = new Map();
  const logos = [];
  const problems = [];
  for (const [i, line] of String(text || '').split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const cut = line.search(/[,，\t]/);
    const file = fileName(cut < 0 ? line : line.slice(0, cut));
    const sourceText = cut < 0 ? '' : line.slice(cut + 1).trim();
    if (!file) {
      problems.push({ line: i + 1, text: line.trim(), problem: '没有文件名' });
      continue;
    }
    const src = parseSource(sourceText);
    if (src.kind === 'bad') {
      problems.push({ line: i + 1, text: line.trim(), problem: '看不懂后面的来源，请写 TSS 比赛 ID、TSS 链接或 Liquipedia 页面' });
      continue;
    }
    // A pair shares its source; without one, its name ("x_lightmode" / "x_darkmode").
    const key = src.kind === 'none'
      ? `file:${file.toLowerCase().replace(/(light|dark)mode/, '')}`
      : `${src.kind}:${src.tssId || src.page.toLowerCase()}`;
    const same = bySource.get(key);
    if (same && isDark(file) && !same.imagedark && !isDark(same.image)) {
      same.imagedark = file;
      continue;
    }
    if (same && !isDark(file) && isDark(same.image) && !same.imagedark) {
      same.imagedark = same.image;
      same.image = file;
      continue;
    }
    const logo = { image: file, imagedark: '', source: sourceText.slice(0, 300), ...src };
    logos.push(logo);
    if (!same) bySource.set(key, logo);
  }
  return { logos, problems };
}

/**
 * The TSS event a Liquipedia page is about: the infobox's bracket= link,
 * else the first TSS event link on the page; '' for none.
 */
export function tssIdOfPage(wikitext) {
  const t = String(wikitext || '');
  const id = (s) => /tss\.warthunder\.com\S*?[?&]id=(\d{1,10})/i.exec(s || '')?.[1] || '';
  const bracket = /\|\s*bracket\s*=([^\n|]*)/i.exec(t)?.[1];
  return id(bracket) || id(t);
}

/**
 * Wikitext of Liquipedia War Thunder pages by title (redirects followed),
 * through the MediaWiki API as Liquipedia's API terms ask: a descriptive
 * User-Agent, gzip, 50 titles a request and 2 seconds between requests.
 * Returns Map(title as asked -> wikitext | null when the page is missing).
 */
export async function readLiquipediaPages(titles, { fetch: fetchImpl = globalThis.fetch, base = LIQUIPEDIA, wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const out = new Map();
  const list = [...new Set(titles)];
  for (let i = 0; i < list.length; i += BATCH) {
    if (i) await wait(PAUSE_MS);
    const chunk = list.slice(i, i + BATCH);
    const q = new URLSearchParams({
      action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main',
      format: 'json', formatversion: '2', redirects: '1', titles: chunk.join('|'),
    });
    const res = await fetchImpl(`${base}/api.php?${q}`, {
      headers: { 'user-agent': UA, 'accept-encoding': 'gzip', accept: 'application/json' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw Object.assign(new Error(`Liquipedia 返回了错误（HTTP ${res.status}）`), { code: 'LIQUIPEDIA' });
    const body = await res.json();
    // Asked title -> final title, through normalization and redirects.
    const step = new Map();
    for (const n of body.query?.normalized || []) step.set(n.from, n.to);
    for (const r of body.query?.redirects || []) step.set(r.from, r.to);
    const pages = new Map((body.query?.pages || []).map((p) => [p.title, p.missing ? null : p.revisions?.[0]?.slots?.main?.content ?? null]));
    for (const title of chunk) {
      let t = title;
      for (let k = 0; k < 5 && step.has(t); k += 1) t = step.get(t);
      out.set(title, pages.has(t) ? pages.get(t) : null);
    }
  }
  return out;
}
