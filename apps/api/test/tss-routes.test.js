import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import tssRoutes from '../routes/tss.js';
import { buildRoutes, fakeDb } from './helpers/route-harness.js';
import { createTssClient } from '../lib/tss/client.js';

process.env.ADMIN_TOKEN = 'test-admin-token';
const ADMIN = { 'x-admin-token': 'test-admin-token' };

// A TSS site answering from the 23359 fixture (1v1, 16 bracket), the way
// functions.php does: JSON strings inside the detail, team pages, match times.
function fakeTss() {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/tss/tss-23359.json', import.meta.url), 'utf8'));
  const row = ([id, typeBracket, idTeamA, realNameA, idTeamB, realNameB, scoreA, scoreB, matchResult, side]) => ({
    id, typeBracket, idTeamA, realNameA, idTeamB, realNameB, scoreA, scoreB, matchResult,
    teamA: `a${id}`, teamB: `b${id}`, winner: side === 1 ? `a${id}` : side === 2 ? `b${id}` : '',
  });
  const rounds = (rs) => rs.map((r) => r.map(row));
  const calls = [];
  const answer = (params) => {
    calls.push(params.get('action'));
    switch (params.get('action')) {
      case 'DetailTournament':
        return params.get('id') === '23359' ? { ...raw.detail, listTeams: JSON.stringify(raw.detail.listTeams), rewards: JSON.stringify(raw.detail.rewards) } : { status: 'ERROR' };
      case 'GetArrayBracketData':
        return { status: 'OK', data: { bracket: { winner: { Winner: rounds(raw.bracket.winner.Winner), Final: rounds(raw.bracket.winner.Final) }, loser: { Looser: [], LooserFinal: [], Semifinal: [] } } } };
      case 'infoTeam':
        return { users_team: [{ nick: 'x', role: 'captain' }], param_tournaments: { statisticGroup: 'aircraft' } };
      case 'getInfoMatch':
        return { status: 'OK', data: { timeInviteMatch: 1764183960, timeStartMatch: 1764184020 } };
      default:
        return { status: 'ERROR' };
    }
  };
  const fetch = async (url, init = {}) => {
    if (String(url).includes('/icon_tournament/')) {
      calls.push('logo');
      const found = String(url).endsWith(`/${raw.detail.icon_name}`);
      return {
        ok: found,
        status: found ? 200 : 404,
        headers: new Headers({ 'content-type': found ? 'image/png' : 'text/html' }),
        arrayBuffer: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer,
      };
    }
    const params = init.method === 'POST' ? new URLSearchParams(init.body) : new URL(url).searchParams;
    return { ok: true, status: 200, text: async () => JSON.stringify(answer(params)) };
  };
  return { client: createTssClient({ fetch, base: 'https://tss.test' }), calls };
}

test('GET /tss/:id: the event, its rounds and numbered matches; bad ids and unknown events are refused', async () => {
  const { client } = fakeTss();
  const { inject } = await buildRoutes([(f) => tssRoutes(f, { client })], fakeDb({ row: { settings: null } }));
  const res = await inject({ method: 'GET', url: '/tss/23359', headers: ADMIN });
  assert.equal(res.statusCode, 200, res.error?.message);
  const { summary, matches, settings } = res.payload.data;
  assert.equal(summary.name, 'Jet Duel RB 1x1');
  assert.equal(summary.solo, true);
  assert.deepEqual(summary.upper_rounds.map((r) => r.teams), [16, 8, 4, 2]);
  assert.equal(matches.length, 15);
  assert.equal(settings.opponent, 'auto');
  assert.equal(summary.logo, '06ab8d9df63b836129099247301c038b.png');
  assert.equal(settings.image, 'Jet Duel RB 1x1 allmode.png', 'a file name is suggested for the TSS logo');
  assert.equal((await inject({ method: 'GET', url: '/tss/abc', headers: ADMIN })).statusCode, 400);
  assert.equal((await inject({ method: 'GET', url: '/tss/1', headers: ADMIN })).statusCode, 404);
  assert.equal((await inject({ method: 'GET', url: '/tss/23359', headers: {} })).statusCode, 200, 'open to everyone');
  assert.equal((await inject({ method: 'GET', url: '/tss', headers: {} })).statusCode, 200);
});

test('PUT /tss/:id/wiki: builds the page with match times, saves the settings', async () => {
  const { client, calls } = fakeTss();
  const db = fakeDb();
  const { inject } = await buildRoutes([(f) => tssRoutes(f, { client })], db);
  const res = await inject({ method: 'PUT', url: '/tss/23359/wiki', headers: ADMIN, body: { settings: { startRound: 2, tier: '5', tiertype: 'Weekly' } } });
  assert.equal(res.statusCode, 200, res.error?.message);
  const { wikiScript, warnings } = res.payload.data;
  assert.match(wikiScript, /\{\{Bracket\|Bracket\/8\|/);
  assert.ok(warnings.length);
  // 7 shown matches, one time request each; 1v1 needs no rosters beyond the vehicle class.
  assert.equal(calls.filter((c) => c === 'getInfoMatch').length, 7);
  assert.equal(calls.filter((c) => c === 'infoTeam').length, 1);
  assert.ok(db.writes.some((w) => w.startsWith('INSERT INTO axsuck.tss_exports')));
  assert.equal(res.payload.data.saved, true);
  // Anyone can build the page; only admins' settings are saved.
  const before = db.writes.length;
  const pub = await inject({ method: 'PUT', url: '/tss/23359/wiki', headers: {}, body: { settings: { startRound: 3 } } });
  assert.equal(pub.statusCode, 200, pub.error?.message);
  assert.match(pub.payload.data.wikiScript, /\{\{Bracket\|Bracket\/4\|/);
  assert.equal(pub.payload.data.saved, false);
  assert.ok(!db.writes.slice(before).some((w) => w.includes('tss_exports')), 'a visitor\'s settings are not saved');
  const bad = await inject({ method: 'PUT', url: '/tss/23359/wiki', headers: ADMIN, body: { settings: { filter: { ranges: 'x-y' } } } });
  assert.equal(bad.statusCode, 400);
});

test('GET /tss/:id/logo: the TSS logo, saved under the Liquipedia file name; the same logo takes its saved name', async () => {
  const { client, calls } = fakeTss();
  const { inject } = await buildRoutes([(f) => tssRoutes(f, { client })], fakeDb());
  const res = await inject({ method: 'GET', url: '/tss/23359/logo', query: { name: 'File:Jet Duel allmode' } });
  assert.equal(res.statusCode, 200, res.error?.message);
  assert.ok(Buffer.isBuffer(res.payload));
  assert.deepEqual([...res.payload], [0x89, 0x50, 0x4e, 0x47]);
  await inject({ method: 'GET', url: '/tss/23359/logo' });
  assert.equal(calls.filter((c) => c === 'logo').length, 1, 'kept after the first download');
  assert.equal((await inject({ method: 'GET', url: '/tss/1/logo' })).statusCode, 404);

  // Another event with this TSS logo was saved with its own file name.
  const db = fakeDb();
  const query = db.query;
  db.query = async (sql, params) => {
    if (/FROM axsuck\.tss_exports\s+WHERE tss_id = \$1/.test(sql)) return { rows: [], rowCount: 0 };
    if (/settings->>'tssIcon'/.test(sql)) return { rows: [{ image: 'Jet Duel 2025 allmode.png', imagedark: '' }], rowCount: 1 };
    if (/WHERE solo = \$1/.test(sql)) return { rows: [], rowCount: 0 };
    return query(sql, params);
  };
  const again = await buildRoutes([(f) => tssRoutes(f, { client })], db);
  const got = await again.inject({ method: 'GET', url: '/tss/23359' });
  assert.equal(got.payload.data.settings.image, 'Jet Duel 2025 allmode.png');
  const put = await again.inject({ method: 'PUT', url: '/tss/23359/wiki', headers: ADMIN, body: { settings: got.payload.data.settings } });
  assert.match(put.payload.data.wikiScript, /\|image=Jet Duel 2025 allmode\.png\n/);
  assert.equal(put.payload.data.settings.tssIcon, '06ab8d9df63b836129099247301c038b.png', 'saved with the TSS logo it names');
});

test('POST /tss/logos: the uploaded logos list, through Liquipedia pages to TSS logos; the export uses it', async () => {
  const { client } = fakeTss();
  const saved = [];
  const db = fakeDb();
  const query = db.query;
  db.query = async (sql, params) => {
    if (/INSERT INTO axsuck\.tss_logos/.test(sql)) {
      saved.push(params);
      return { rows: [], rowCount: 1 };
    }
    if (/FROM axsuck\.tss_logos WHERE icon = \$1/.test(sql)) {
      const hit = saved.find((p) => p[2] === params[0]);
      return { rows: hit ? [{ image: hit[0], imagedark: hit[1] }] : [], rowCount: hit ? 1 : 0 };
    }
    if (/FROM axsuck\.tss_exports\s+WHERE tss_id = \$1/.test(sql)) return { rows: [], rowCount: 0 };
    return query(sql, params);
  };
  const readPages = async (titles) => new Map(titles.map((t) => [t, {
    'Jet Duel RB/1x1/2023/Weekly/43': '{{Infobox league\n|bracket=https://tss.warthunder.com/index.php?action=tournament&id=23359\n}}',
    'No TSS': '{{Infobox league\n}}',
  }[t] ?? null]));
  const { inject } = await buildRoutes([(f) => tssRoutes(f, { client, readPages })], db);
  const text = [
    'Blitz_Tournament_1х1_RB_Allmode.png, Jet_Duel_RB/1x1/2023/Weekly/43',
    'Wt14_lightmode.png, ',
    'Wt14_darkmode.png, ',
    'a.png, No_TSS',
    'b.png, Missing_page',
    'c.png, 999',
  ].join('\n');
  assert.equal((await inject({ method: 'POST', url: '/tss/logos', headers: {}, body: { text } })).statusCode, 401, 'admins only');
  const res = await inject({ method: 'POST', url: '/tss/logos', headers: ADMIN, body: { text } });
  assert.equal(res.statusCode, 200, res.error?.message);
  assert.deepEqual(res.payload.data.results.map((r) => [r.image, r.status, r.tss_id, r.icon]), [
    ['Blitz_Tournament_1х1_RB_Allmode.png', 'ok', '23359', '06ab8d9df63b836129099247301c038b.png'],
    ['Wt14_lightmode.png', 'no_source', null, ''],
    ['a.png', 'no_tss', null, ''],
    ['b.png', 'page_missing', null, ''],
    ['c.png', 'tss_missing', '999', ''],
  ]);
  assert.equal(saved.length, 5);
  assert.deepEqual(saved[1].slice(0, 2), ['Wt14_lightmode.png', 'Wt14_darkmode.png']);
  // The export of an event with that TSS logo takes the listed file name.
  const got = await inject({ method: 'GET', url: '/tss/23359' });
  assert.equal(got.payload.data.settings.image, 'Blitz_Tournament_1х1_RB_Allmode.png');
  assert.equal(got.payload.data.uploaded.image, 'Blitz_Tournament_1х1_RB_Allmode.png');

  // Liquipedia out of reach: the files are kept, the pages reported.
  const down = await buildRoutes([(f) => tssRoutes(f, { client, readPages: async () => { throw Object.assign(new Error('Liquipedia 返回了错误（HTTP 429）'), { code: 'LIQUIPEDIA' }); } })], db);
  const r2 = await down.inject({ method: 'POST', url: '/tss/logos', headers: ADMIN, body: { text: 'd.png, Some/Page' } });
  assert.equal(r2.payload.data.results[0].status, 'liquipedia_failed');
  assert.match(r2.payload.data.liquipedia_error, /429/);
  assert.equal((await inject({ method: 'GET', url: '/tss/logos' })).statusCode, 200);
});

test('TSS out of reach: 502 with a readable message', async () => {
  const client = createTssClient({ fetch: async () => { throw new Error('ECONNREFUSED'); }, base: 'https://tss.test' });
  const { inject } = await buildRoutes([(f) => tssRoutes(f, { client })], fakeDb());
  const res = await inject({ method: 'GET', url: '/tss/23359', headers: ADMIN });
  assert.equal(res.statusCode, 502);
  assert.match(res.error.message, /无法连接 TSS/);
});
