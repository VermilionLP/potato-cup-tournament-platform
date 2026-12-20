import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveDoubleElimRows } from '../lib/double-elim.js';
import {
  bracketKeys,
  buildWikiPage,
  doubleElimTemplate,
  inferBestOf,
  matchStart,
  placementList,
  prizeSlots,
  singleElimTemplate,
  wikiId,
} from '../lib/liquipedia/export.js';
import { defaultWikiMeta, normalizePlace, normalizeWikiMeta } from '../lib/liquipedia/export-meta.js';

const ids = (n) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const deRows = (n) => resolveDoubleElimRows(ids(n)).map((r) => ({ ...r, id: r.key }));
const keyList = (rows, opts) => {
  const keys = bracketKeys(rows, opts);
  return [...keys.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
};
const players = (n) => ids(n).map((id, i) => ({ id, display_name: id, flag: i % 2 ? 'cn' : 'xx', link: '', seed: i + 1 }));

test('double elimination keys follow the Liquipedia templates', () => {
  // Potato_Cup/2026/June/Europe playoff (8 players, Bracket/8U4L2DSL1D).
  assert.deepEqual(keyList(deRows(8), { double: true }), [
    'R1M1', 'R1M2', 'R1M3', 'R1M4', 'R1M5', 'R1M6', 'R2M1', 'R2M2', 'R2M3', 'R2M4', 'R3M1', 'R4M1', 'R4M2', 'R5M1', 'RxMBR',
  ].filter((k) => k !== 'RxMBR'));
  // Potato_Cup/2026/Aug/Asia_Pacific (12 players, Bracket/8L4DSSU8L2DSL1D).
  assert.deepEqual(keyList(deRows(12), { double: true }), [
    'R1M1', 'R1M2', 'R1M3', 'R1M4',
    'R2M1', 'R2M2', 'R2M3', 'R2M4', 'R2M5', 'R2M6', 'R2M7', 'R2M8',
    'R3M1', 'R3M2', 'R4M1', 'R4M2', 'R4M3', 'R4M4', 'R5M1', 'R6M1', 'R6M2', 'R7M1',
  ]);
  assert.equal(doubleElimTemplate(8).name, 'Bracket/8U4L2DSL1D');
  assert.equal(doubleElimTemplate(12).name, 'Bracket/8L4DSSU8L2DSL1D');
  assert.equal(doubleElimTemplate(16).name, 'Bracket/16U8L4DSL2DSL1D');
  assert.equal(doubleElimTemplate(6).name, 'Bracket/4L2DSU4L1D');
  assert.equal(doubleElimTemplate(20).compact, false);
});

test('the grand-final reset is RxMBR', () => {
  const rows = deRows(4);
  rows.push({ id: 'reset', bracket: 'gf', round: 1, position: 2, player1_id: 'p1', player2_id: 'p2', status: 'pending' });
  assert.equal(bracketKeys(rows, { double: true }).get('reset'), 'RxMBR');
});

test('single elimination leaves first-round byes out (Bracket/4L2DH8LS for 14)', () => {
  // 16 slots, 14 players: two first-round byes.
  const rows = [];
  let n = 0;
  for (let round = 4; round >= 1; round -= 1) {
    for (let position = 1; position <= 2 ** (round - 1); position += 1) {
      const bye = round === 4 && (position === 1 || position === 5);
      rows.push({
        id: `m${++n}`,
        bracket: 'main',
        round,
        position,
        player1_id: round === 4 ? `a${position}` : null,
        player2_id: round === 4 && !bye ? `b${position}` : null,
        status: bye ? 'completed' : 'pending',
        winner_id: bye ? `a${position}` : null,
      });
    }
  }
  assert.equal(singleElimTemplate(14).name, 'Bracket/4L2DH8LS');
  const keys = bracketKeys(rows);
  assert.deepEqual(
    [...keys.values()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })),
    ['R1M1', 'R1M2', 'R1M3', 'R1M4', 'R1M5', 'R1M6', 'R2M1', 'R2M2', 'R2M3', 'R2M4', 'R3M1', 'R3M2', 'R4M1'],
  );
  // a2 vs b2 is the first match shown (a1 had a bye).
  assert.equal(keys.get('m2'), 'R1M1');
});

test('prize slots merge the points table with the prize money', () => {
  const slots = prizeSlots(
    [{ from: 1, to: 1, points: 300 }, { from: 2, to: 2, points: 180 }, { from: 9, to: 12, points: 20 }],
    [{ place: '1', localprize: '374', freetext: '10000' }, { place: '5-6', localprize: '49', freetext: '' }],
    ['2'],
  );
  assert.deepEqual(slots.map((s) => [s.place, s.localprize, s.points, s.qualified]), [
    ['1', '374', 300, false],
    ['2', '', 180, true],
    ['5-6', '49', null, false],
    ['9-12', '', 20, false],
  ]);
});

test('helpers: ids, placements, best-of, places', () => {
  const a = wikiId('weekly-40', 'r1');
  assert.match(a, /^[a-z0-9]{10}$/);
  assert.notEqual(a, wikiId('weekly-40', 'r2'));
  assert.equal(wikiId('weekly-40', 'r1'), a);
  const places = new Map([['a', { from: 1, to: 1 }], ['b', { from: 2, to: 2 }], ['c', { from: 3, to: 4 }], ['d', { from: 3, to: 4 }]]);
  assert.equal(placementList(places), '1;2;3-4');
  assert.equal(inferBestOf([{ status: 'completed', player1_id: 'a', player2_id: 'b', score1: 3, score2: 1 }]), 5);
  assert.equal(inferBestOf([]), null);
  assert.equal(normalizePlace(' 3 - 4 '), '3-4');
  assert.equal(normalizePlace('4-3'), '');
});

test('settings are cleaned and talent carries over to a new event', () => {
  const meta = normalizeWikiMeta({
    tier: '9',
    currency: 'eur',
    bestOf: { group: 3, playoff: 4 },
    prizes: [{ place: '1', localprize: '¥374', freetext: 'x' }, { place: 'first' }],
    talents: [{ position: 'Host', people: [{ name: 'A|B', flag: 'CN!' }, { name: '' }] }, { people: [] }],
    qualifies: { name: 'Winter', places: '1, 2，x' },
    extra: 'dropped',
  });
  assert.equal(meta.tier, '');
  assert.equal(meta.currency, 'cny');
  assert.deepEqual(meta.bestOf, { group: 3, playoff: null, final: null });
  assert.deepEqual(meta.prizes, [{ place: '1', localprize: '374', freetext: 'x' }]);
  assert.deepEqual(meta.talents, [{ position: 'Host', lang: '', people: [{ name: 'AB', flag: 'cn' }] }]);
  assert.equal(meta.qualifies.places, '1,2');
  assert.equal(meta.extra, undefined);

  const fresh = defaultWikiMeta({ points_kind: 'weekly' });
  assert.equal(fresh.talents[0].position, 'Host');
  assert.equal(fresh.prizes[0].localprize, '136');
  const carried = defaultWikiMeta({ points_kind: 'monthly', points_invite: true }, { ...meta, __kind: 'weekly' });
  assert.equal(carried.talents[0].people[0].name, 'AB');
  assert.equal(carried.prizes[0].localprize, '374'); // monthly defaults, not the weekly event's prizes
  assert.equal(carried.qualifies.places, '1');
});

test('Swiss weekly page: Swiss table and one match list per round', () => {
  const t = {
    id: 'weekly-12', name: 'Potato Cup Weekly 12', status: 'completed', format: 'swiss', game_mode: 'sb',
    points_kind: 'weekly', points_season: '2026', scheduled_time: '2025-05-04T20:00',
    points_table: [{ from: 1, to: 1, points: 30 }],
  };
  const matches = [
    { id: 1, bracket: 'sw', round: 1, position: 1, player1_id: 'p1', player2_id: 'p2', status: 'completed', winner_id: 'p2', score1: 1, score2: 3 },
    { id: 2, bracket: 'sw', round: 1, position: 2, player1_id: 'p3', player2_id: 'p4', status: 'walkover', winner_id: 'p3' },
    { id: 3, bracket: 'sw', round: 2, position: 1, player1_id: 'p2', player2_id: 'p3', status: 'completed', winner_id: 'p2', score1: 3, score2: 0 },
  ];
  const placements = new Map([['p2', { from: 1, to: 1 }], ['p3', { from: 2, to: 2 }], ['p1', { from: 3, to: 4 }], ['p4', { from: 3, to: 4 }]]);
  const { text, warnings } = buildWikiPage({ t, players: players(4), matches, placements, meta: defaultWikiMeta(t) });
  assert.deepEqual(warnings, []);
  assert.match(text, /^\{\{DISPLAYTITLE:Potato Cup Weekly #\{\{SUBPAGENAME\}\} \(土豆杯周赛#\{\{SUBPAGENAME\}\}\)\}\}/);
  assert.match(text, /\|mode=SB\n/);
  assert.match(text, /\|liquipediatier=4 \|liquipediatiertype=Weekly/);
  // The event's own tier comes first (A = 2), then the tier type of its kind.
  const tiered = buildWikiPage({ t: { ...t, tier: 'A', event_kind: 'qualifier' }, players: players(4), matches, placements, meta: defaultWikiMeta(t) }).text;
  assert.match(tiered, /\|liquipediatier=2 \|liquipediatiertype=Qualifier/);
  assert.match(text, /\* All matches are \{\{Abbr\/Bo5\}\}/);
  assert.match(text, /\{\{SwissTableLeague\|placements=1;2;3-4\n/);
  assert.match(text, /==\{\{HiddenSort\|Round 1\}\}===\n\{\{Matchlist\|id=[a-z0-9]{10}\|title=Round 1\|collapsed=1/);
  assert.match(text, /\|M1=\{\{Match\|bestof=5\|matchsection=Round 1\n {4}\|date=2025-05-04 - 20:00 \{\{Abbr\/CST\}\}\n {4}\|opponent1=\{\{SoloOpponent\|p1=p1\|score=1\}\}\n {4}\|opponent2=\{\{SoloOpponent\|p1=p2\|flag=cn\|score=3\}\}/);
  assert.match(text, /opponent1=\{\{SoloOpponent\|p1=p3\|score=W\}\}\n {4}\|opponent2=\{\{SoloOpponent\|p1=p4\|flag=cn\|score=FF\}\}/);
  // A match with a replay has its own start time (Beijing).
  const timed = buildWikiPage({ t, players: players(4), matches: matches.map((m) => (m.id === 3 ? { ...m, started_at: '2025-05-04T12:41:07Z' } : m)), placements, meta: defaultWikiMeta(t) }).text;
  assert.match(timed, /\|M1=\{\{Match\|bestof=5\|matchsection=Round 2\n {4}\|date=2025-05-04 - 20:41 \{\{Abbr\/CST\}\}/);
  assert.match(text, /\|\{\{Slot\|place=1\|localprize=136\|points=30\}\}/);
  assert.match(text, /\|points1=PotatoCup Leaderboard 2026\|points1link=Potato_Cup\/Leaderboard\/2026/);
  assert.match(text, /\{\{BroadcasterCard\n\|position=Host\|lang=English\n\|b1=Vermilion\n\}\}/);
});

test('Swiss groups + double-elimination playoff page', () => {
  const t = {
    id: 'june-eu', name: 'Potato Cup 2026 June Cup - Europe', status: 'in_progress', format: 'swiss',
    playoff_format: 'double_elim', current_stage: 'playoff', advance_per_group: 2, game_mode: 'rb',
    points_kind: 'monthly', scheduled_time: '2026-06-13T20:00',
  };
  const group = (g, round, position, a, b, winner) => ({ id: `g${g}${round}${position}`, bracket: 'sw', swiss_group: g, round, position, player1_id: a, player2_id: b, status: 'completed', winner_id: winner, score1: winner === a ? 2 : 0, score2: winner === b ? 2 : 0 });
  const matches = [
    group(1, 1, 1, 'p1', 'p2', 'p1'), group(1, 1, 2, 'p3', 'p4', 'p3'), group(1, 2, 1, 'p1', 'p3', 'p1'),
    group(2, 1, 1, 'p5', 'p6', 'p5'), group(2, 1, 2, 'p7', 'p8', 'p8'),
    ...deRows(4).map((r) => ({ ...r, id: `po-${r.id}` })),
  ];
  const groupStage = { groups: [{ label: 'A', rows: [{}, {}, {}, {}] }, { label: 'B', rows: [{}, {}, {}, {}] }] };
  const meta = normalizeWikiMeta({ ...defaultWikiMeta(t), endDate: '2026-06-14', bestOf: { playoff: 5 } });
  const { text, warnings } = buildWikiPage({ t, players: players(8), matches, groupStage, meta });
  assert.equal(warnings[0], '赛事还没有结束，导出的是当前进度。');
  assert.match(text, /\|sdate=2026-06-13\n\|edate=2026-06-14/);
  assert.match(text, /\* '''Group Stage:''' \n\*\* Swiss-Round\n\*\* All matches are \{\{Abbr\/Bo3\}\}\n\*\* Top 2 of each group advance/);
  assert.match(text, /\*\* Double-Elimination bracket\n\*\* All matches are \{\{Abbr\/Bo5\}\}/);
  assert.match(text, /===\{\{Stage\|Group Stage\}\}===\n\{\{Toggle group start\|state=show\}\}/);
  assert.doesNotMatch(text, /GroupTableLeague/);
  const id = /\{\{Matchlist\|id=([A-Za-z0-9]{10})\|width=320\|title=Group A Matches\|collapsed=true/.exec(text)?.[1];
  assert.ok(id);
  assert.ok(text.includes([
    '===={{HiddenSort|Group A}}====',
    '{{GroupStandings',
    '\t|bg=1-2=up,3-100=down',
    '\t|exclusive=true',
    '\t|finished=true',
    '\t|format=srr',
    '\t|import=true',
    '\t|importopponents=true',
    '\t|overtime=false',
    '\t|points=win=3, draw=1, loss=0',
    `\t|round1={{Round|matches=${id}_0001,${id}_0002|finished=true|title=Round 1|started=true}}`,
    `\t|round2={{Round|matches=${id}_0003|finished=true|title=Round 2|started=true}}`,
    '\t|started=true',
    '\t|tabletype=group',
    '\t|tiebreakers={{Json|1=matchscore|2=gamescore|3=ml.matchscore|4=ml.gamescore}}',
    '\t|title=Group A',
    '}}',
    `{{Matchlist|id=${id}|width=320|title=Group A Matches|collapsed=true`,
  ].join('\n')));
  assert.match(text, /\|M3=\{\{Match\|bestof=3\|matchsection=Round 2/);
  assert.match(text, /===\{\{Stage\|Playoffs\}\}===\n<section begin=Results \/>\n\{\{Toggle bracket start\|sdate=2026-06-14\|dateexact=true\}\}\n\{\{Bracket\|Bracket\/4U2L1D\|id=/);
  assert.equal((text.match(/\{\{Matchlist/g) || []).length, 2);
  assert.match(text, /<!-- Grand Final -->\n\|R\d+M1=\{\{Match\|bestof=5/);
});

test('double-elimination groups follow Potato_Cup/2026/Fall/Europe', async () => {
  const { groupBracketRows } = await import('../lib/group-brackets.js');
  const { doubleElimGroupTemplate } = await import('../lib/liquipedia/export.js');
  assert.deepEqual(doubleElimGroupTemplate(8, 2), { name: 'Bracket/8-1Q-U-4L2DSL1D-1Q', compact: true });
  assert.equal(doubleElimGroupTemplate(8, 4), null);

  const group = (g) => groupBracketRows('double_elim', ids(8).map((id) => `${g}${id}`), 2, g === 'a' ? 1 : 2)
    .map((r) => ({ ...r, id: `${g}-${r.key}`, next_key: r.next_key && `${g}-${r.next_key}`, swiss_group: g === 'a' ? 1 : 2 }));
  const rows = [...group('a'), ...group('b')];
  // Same keys as the page's groups: upper R1M1-4, R2M1-2, R4M1; lower R1M5-6, R2M3-4, R3M1, R4M2.
  assert.deepEqual(keyList(rows.filter((r) => r.swiss_group === 1), { double: true, upper: 'gwb', lower: 'glb' }), [
    'R1M1', 'R1M2', 'R1M3', 'R1M4', 'R1M5', 'R1M6', 'R2M1', 'R2M2', 'R2M3', 'R2M4', 'R3M1', 'R4M1', 'R4M2',
  ]);

  const t = {
    id: 'fall-eu', name: 'Potato Cup 2026 Fall Cup - Europe', status: 'in_progress', format: 'double_elim',
    playoff_format: 'double_elim', current_stage: 'group', advance_per_group: 2, game_mode: 'rb',
    points_kind: 'monthly', scheduled_time: '2026-10-03T21:00',
  };
  const groupStage = { groups: [{ label: 'A', rows: [] }, { label: 'B', rows: [] }] };
  const { text, warnings } = buildWikiPage({
    t, players: [...ids(8).map((id) => ({ id: `a${id}` })), ...ids(8).map((id) => ({ id: `b${id}` }))],
    matches: rows, groupStage, meta: defaultWikiMeta(t),
  });
  assert.deepEqual(warnings, ['赛事还没有结束，导出的是当前进度。']);
  assert.match(text, /===\{\{Stage\|Group Stage\}\}===\n\n====Group A====\n\{\{Bracket\|Bracket\/8-1Q-U-4L2DSL1D-1Q\|id=[A-Za-z0-9]{10}\n\n<!-- Upper Bracket Quarterfinals -->\n\|R1M1=\{\{Match\|bestof=1/);
  assert.match(text, /<!-- Upper Bracket Final -->\n\|R4M1=/);
  assert.match(text, /<!-- Lower Bracket Round 1 -->\n\|R1M5=/);
  assert.match(text, /<!-- Lower Bracket Semifinal -->\n\|R3M1=/);
  assert.match(text, /<!-- Lower Bracket Final -->\n\|R4M2=/);
  assert.doesNotMatch(text, /Toggle group start|Grand Final -->[^]*Stage\|Playoffs/);
  assert.match(text, /\}\}\n\{\{Box\|break\|padding=2em\}\}\n\n====Group B====/);
  assert.match(text, /\{\{Box\|break\|padding=2em\}\}\n\n===\{\{Stage\|Playoffs\}\}===/);
});

test('double elimination 4-16: every match lands on a template slot', async () => {
  const { templateKeys, DOUBLE_ELIM_TEMPLATES } = await import('../lib/liquipedia/export.js');
  for (let n = 4; n <= 16; n += 1) {
    const rows = deRows(n);
    const keys = templateKeys(rows, DOUBLE_ELIM_TEMPLATES[n]);
    assert.ok(keys, `${n} players`);
    assert.equal(keys.size, 2 * n - 2, `${n} players: every real match has a key`);
    assert.equal(new Set(keys.values()).size, keys.size, `${n} players: keys are unique`);
    // Byes and empty slots are left out.
    for (const r of rows) if (keys.has(r.id)) assert.ok(!r.slot1_void && !r.slot2_void, `${n}: ${r.id}`);
  }
  // Same keys as the column rule where the pages confirmed it (8 and 12 players).
  for (const n of [8, 12]) {
    const rows = deRows(n);
    assert.deepEqual(templateKeys(rows, DOUBLE_ELIM_TEMPLATES[n]), bracketKeys(rows, { double: true }));
  }
  // 13 players: the upper bracket starts in column 2 (a lower match is alone in column 1).
  const thirteen = templateKeys(deRows(13), DOUBLE_ELIM_TEMPLATES[13]);
  const upperFirst = deRows(13).filter((r) => r.bracket === 'wb' && r.round === 4 && thirteen.has(r.id));
  assert.ok(upperFirst.every((r) => thirteen.get(r.id).startsWith('R2M')));
  assert.equal(templateKeys(deRows(9), DOUBLE_ELIM_TEMPLATES[10]), null); // wrong template: shapes differ
});

test('a double-elimination group of 7 uses Bracket/2L1DH4L-1Q-U-2H2L1DLL1D-1Q', async () => {
  const { groupBracketRows } = await import('../lib/group-brackets.js');
  const { doubleElimGroupTemplate, templateKeys } = await import('../lib/liquipedia/export.js');
  const tpl = doubleElimGroupTemplate(7, 2);
  assert.equal(tpl.name, 'Bracket/2L1DH4L-1Q-U-2H2L1DLL1D-1Q');
  assert.equal(doubleElimGroupTemplate(9, 2), null);
  const rows = groupBracketRows('double_elim', ids(7), 2, 1).map((r) => ({ ...r, id: r.key }));
  const keys = templateKeys(rows, tpl.name, { upper: 'gwb', lower: 'glb' });
  assert.deepEqual([...keys.values()].sort(), ['R01M1', 'R01M2', 'R01M3', 'R01M4', 'R02M1', 'R02M2', 'R02M3', 'R02M4', 'R03M1', 'R04M1', 'R04M2'].map((k) => k.replace('R0', 'R')).sort());
  // The playoff of 7 keeps the version with a grand final.
  const { DOUBLE_ELIM_TEMPLATES } = await import('../lib/liquipedia/export.js');
  assert.equal(DOUBLE_ELIM_TEMPLATES[7], 'Bracket/2L1DH4LU2H2L1DLL1D');
});

test('double-elimination groups of 4-8: every match lands on a group template slot', async () => {
  const { groupBracketRows } = await import('../lib/group-brackets.js');
  const { doubleElimGroupTemplate, templateKeys } = await import('../lib/liquipedia/export.js');
  assert.equal(doubleElimGroupTemplate(4, 2).name, 'Bracket/4-1Q-U-2L1D-1Q');
  assert.equal(doubleElimGroupTemplate(5, 2).name, 'Bracket/2L1DH2L-1Q-U-2L2D-1Q');
  assert.equal(doubleElimGroupTemplate(6, 2).name, 'Bracket/4L2DS-1Q-U-4L1D-1Q');
  for (let n = 4; n <= 8; n += 1) {
    const rows = groupBracketRows('double_elim', ids(n), 2, 1).map((r) => ({ ...r, id: r.key }));
    const keys = templateKeys(rows, doubleElimGroupTemplate(n, 2).name, { upper: 'gwb', lower: 'glb' });
    assert.ok(keys, `${n} players`);
    // n players, 2 advance: each of the other n - 2 loses twice, the lower winner once.
    assert.equal(keys.size, 2 * (n - 2) + 1, `${n} players: every real match has a key`);
    assert.equal(new Set(keys.values()).size, keys.size, `${n} players: keys are unique`);
  }
  // 4 players: semifinals R1M1-2, upper final R2M1; lower R1M3, lower final R2M2.
  const four = groupBracketRows('double_elim', ids(4), 2, 1).map((r) => ({ ...r, id: r.key }));
  assert.deepEqual([...templateKeys(four, 'Bracket/4-1Q-U-2L1D-1Q', { upper: 'gwb', lower: 'glb' }).values()].sort(), ['R1M1', 'R1M2', 'R1M3', 'R2M1', 'R2M2']);
});

test('matchStart: the replay start in Beijing time, or nothing', () => {
  assert.equal(matchStart({ started_at: new Date('2026-12-05T15:59:30Z') }), '2026-12-05 - 23:59 {{Abbr/CST}}');
  assert.equal(matchStart({ started_at: '2026-12-05T16:00:00Z' }), '2026-12-06 - 00:00 {{Abbr/CST}}');
  assert.equal(matchStart({ started_at: null }), '');
  assert.equal(matchStart({}), '');
});
