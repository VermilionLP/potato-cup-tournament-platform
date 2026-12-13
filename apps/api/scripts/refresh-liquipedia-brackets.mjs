#!/usr/bin/env node
// Regenerate apps/suck-tournament-api/lib/liquipedia-brackets.json from Liquipedia.
//
// Liquipedia draws a bracket from Template:Bracket/<name>, and the name encodes
// the wiring: every {{TemplateMatch}} lists its toupper/tolower feeders. This
// script enumerates every Template:Bracket/* page, parses that wiring into a
// slot tree, and keeps the templates whose digit sum equals the player count,
// so the exporter can pick a template whose wiring matches the stored bracket
// instead of guessing one from the player count.
//
// Usage: node scripts/refresh-liquipedia-brackets.mjs [--players 2..128]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIQUIPEDIA_BRACKET_TEMPLATES } from '../lib/bracket.js';

const API = 'https://liquipedia.net/commons/api.php';
const UA = { 'user-agent': 'WayneTournamentTooling/1.0 (suck-tournament-api bracket export)' };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'lib', 'liquipedia-brackets.json');

async function api(params) {
  const url = `${API}?${new URLSearchParams({ format: 'json', ...params })}`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

function parseTemplate(raw) {
  const text = raw.replace(/<\/?noinclude>/g, '');
  const calls = [...text.matchAll(/\{\{TemplateMatch\b([\s\S]*?)\n?\}\}/g)].map((m) => m[1].replace(/\s+/g, ' '));
  const nodes = new Map();
  for (const body of calls) {
    const id = (body.match(/matchid=([A-Za-z0-9-]+)/) || [])[1];
    if (!id) continue;
    nodes.set(id, {
      up: (body.match(/toupper=([A-Za-z0-9-]*)/) || [, ''])[1] || '',
      low: (body.match(/tolower=([A-Za-z0-9-]*)/) || [, ''])[1] || '',
    });
  }
  if (!nodes.size) return null;

  const referenced = new Set();
  for (const node of nodes.values()) {
    if (node.up) referenced.add(node.up);
    if (node.low) referenced.add(node.low);
  }
  const roots = [...nodes.keys()].filter((id) => !referenced.has(id) && id !== 'RxMTP');
  if (roots.length !== 1) return null;

  const byRound = new Map();
  for (const id of nodes.keys()) {
    const parts = id.match(/^R(\d+)-M(\d+)$/);
    if (!parts) continue;
    const round = Number(parts[1]);
    const index = Number(parts[2]) - 1;
    if (!byRound.has(round)) byRound.set(round, []);
    byRound.get(round)[index] = id;
  }
  const roundNumbers = [...byRound.keys()].sort((a, b) => a - b);
  // Liquipedia numbers R01 as the FIRST round and the final at the highest
  // round number, so a match's feeders live in round - 1.
  const layout = roundNumbers.map((round) => {
    const ids = byRound.get(round);
    const next = byRound.get(round - 1) || [];
    return ids.map((id) => {
      const node = nodes.get(id);
      const slot = (ref) => (ref && next.indexOf(ref) >= 0 ? next.indexOf(ref) : -1);
      return [slot(node.up), slot(node.low)];
    });
  });
  // Rounds are not always 1..N contiguous in designer output, so resolve them
  // through the sorted round list instead of assuming round - 1.
  const roundIndex = new Map(roundNumbers.map((round, index) => [round, index]));
  const encode = (round, index) => {
    const row = layout[roundIndex.get(round)];
    if (!row || !row[index]) return '-';
    const [up, low] = row[index];
    const kids = [up >= 0 ? encode(round - 1, up) : '-', low >= 0 ? encode(round - 1, low) : '-'].sort();
    return kids[0] === '-' && kids[1] === '-' ? 'L' : `(${kids[0]}|${kids[1]})`;
  };
  // The root is the unique unreferenced match (the final), which lives at the
  // highest round number, not at R01.
  const rootParts = roots[0].match(/^R(\d+)-M(\d+)$/);
  if (!rootParts) return null;
  return { tree: encode(Number(rootParts[1]), Number(rootParts[2]) - 1), layout };
}

const digits = (name) => (name.match(/\d+/g) || []).reduce((sum, value) => sum + Number(value), 0);

async function listTitles() {
  const titles = [];
  let cont = null;
  for (let page = 0; page < 20; page += 1) {
    const params = { action: 'query', list: 'allpages', apnamespace: '10', apprefix: 'Bracket/', aplimit: '500' };
    if (cont) params.apcontinue = cont;
    const data = await api(params);
    for (const item of data.query?.allpages || []) titles.push(item.title);
    cont = data.continue?.apcontinue || null;
    if (!cont) break;
  }
  return titles;
}

// Prefer the name a human would pick: the documented name for that player count
// first (so 12 players stays Bracket/8L4DSS and 10 stays Bracket/4L2DH4LS), then
// a late-entry section first (like the whole 8L4DSS / 16L8DSSS family), then
// fewer header markers, then shorter, then alphabetical. Aliases are kept so the
// export can mention the equivalent names.
function pickName(names) {
  const documented = new Set(Object.values(LIQUIPEDIA_BRACKET_TEMPLATES));
  const bare = (name) => name.replace(/^Bracket\//, '');
  const score = (name) => [
    documented.has(name) ? 0 : 1,
    /^\d+L/.test(bare(name)) ? 0 : 1,
    (bare(name).match(/H/g) || []).length,
    name.length,
  ];
  return names.slice().sort((a, b) => {
    const sa = score(a);
    const sb = score(b);
    for (let i = 0; i < sa.length; i += 1) if (sa[i] !== sb[i]) return sa[i] - sb[i];
    return a < b ? -1 : 1;
  })[0];
}

async function main() {
  const titles = await listTitles();
  console.log(`enumerated ${titles.length} Template:Bracket/* pages`);
  const byCount = new Map();
  let parsed = 0;
  let skipped = 0;
  for (let i = 0; i < titles.length; i += 40) {
    const batch = titles.slice(i, i + 40);
    const data = await api({ action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: batch.join('|') });
    for (const page of Object.values(data.query?.pages || {})) {
      const text = page.revisions?.[0]?.slots?.main?.['*'];
      const parsedTemplate = text ? parseTemplate(text) : null;
      const name = String(page.title || '').replace('Template:', '');
      const players = digits(name.replace('Bracket/', ''));
      if (!parsedTemplate || players < 2 || players > 128) { skipped += 1; continue; }
      parsed += 1;
      if (!byCount.has(players)) byCount.set(players, new Map());
      const trees = byCount.get(players);
      if (!trees.has(parsedTemplate.tree)) trees.set(parsedTemplate.tree, { names: [], layout: parsedTemplate.layout });
      trees.get(parsedTemplate.tree).names.push(name);
    }
  }
  const catalog = {};
  for (const [players, trees] of [...byCount.entries()].sort((a, b) => a[0] - b[0])) {
    catalog[players] = [...trees.entries()].map(([tree, info]) => {
      const name = pickName(info.names);
      const aliases = info.names.filter((other) => other !== name).sort();
      const entry = { name, tree, layout: info.layout };
      if (aliases.length) entry.aliases = aliases;
      return entry;
    });
  }
  const payload = {
    generatedAt: new Date().toISOString().slice(0, 10),
    source: `${API}?action=query&list=allpages&apnamespace=10&apprefix=Bracket/`,
    note: 'Each entry is one wiring tree; layout[r][k] = [upperFeed, lowerFeed] indexes into round r+1, -1 = no feed. Names sharing a tree draw identically.',
    players: catalog,
  };
  fs.writeFileSync(OUT, `${JSON.stringify(payload)}\n`);
  console.log(`parsed ${parsed}, skipped ${skipped}; wrote ${Object.keys(catalog).length} player counts to ${OUT}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});