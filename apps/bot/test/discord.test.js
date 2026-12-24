import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { en, noticePayload, unixOf, when, helpEmbed, scheduleEmbed } from '../src/discord/text.js';
import { boardPayload, inputOf, parseButton } from '../src/discord/banpick.js';
import { registerDiscord } from '../src/discord/commands.js';
import { body } from '../src/discord/rest.js';

const SITE = 'https://cup.example';

test('site messages come out in English, names stay as they are', () => {
  assert.equal(en('现在不能进行这个操作'), "That can't be done right now.");
  assert.equal(en('现在轮到 B 方禁用'), "It is side B's turn to ban.");
  assert.match(en('你还没有绑定选手。在网站右上角点「登录」选 QQ 登录，按提示 @我 发送「登录 123456」就好（已经登录网站的，也可以在铃铛的「QQ 群提醒」里获取绑定码，发送「绑定 123456」）。'), /^You have not linked/);
  assert.equal(en('土豆杯冬月赛'), '土豆杯冬月赛');
  assert.equal(en('Alpha'), 'Alpha');
});

test('Beijing times become Discord time tags', () => {
  assert.equal(unixOf('2026-12-20T20:00'), Date.UTC(2026, 11, 20, 12, 0) / 1000);
  assert.equal(when('2026-12-20T20:00'), `<t:${Date.UTC(2026, 11, 20, 12, 0) / 1000}:f>`);
  assert.equal(when('2026-12-20'), `<t:${Date.UTC(2026, 11, 19, 16, 0) / 1000}:D>`);
  assert.equal(when(null), 'TBD');
});

test('notices: English embeds, @s in the text, links to the event', () => {
  const ready = noticePayload({
    kind: 'ready', tournament_id: 'w40', mentions: ['123456789012345678'],
    items: [{ event: 'Weekly #40', a: 'Alpha', b: 'Bravo' }, { event: 'Weekly #40', a: 'Charlie', b: 'Delta' }],
  }, SITE);
  assert.equal(ready.content, '<@123456789012345678>');
  assert.deepEqual(ready.allowed_mentions, { parse: [], users: ['123456789012345678'] });
  assert.equal(ready.embeds[0].title, 'Matches ready');
  assert.match(ready.embeds[0].description, /\*\*Alpha\*\* vs \*\*Bravo\*\*\n\*\*Charlie\*\* vs \*\*Delta\*\*/);
  assert.equal(ready.embeds[0].url, 'https://cup.example/tournament/w40');

  const ban = noticePayload({ kind: 'ban', tournament_id: 'w40', match_id: 9, mentions: [], items: [{ event: 'W', player: 'Alpha', opponent: 'Bravo', last: 'Jets' }] }, SITE);
  assert.match(ban.embeds[0].description, /Bravo banned \*\*Jets\*\*/);
  assert.equal(ban.components[0].components[0].custom_id, 'bp:9:open');

  const result = noticePayload({ kind: 'result', tournament_id: 'w', items: [
    { a: 'Alpha', b: 'Bravo', s1: 2, s2: 1, winner: 'Alpha' },
    { a: 'Charlie', b: 'Delta', winner: 'Delta', walkover: true },
  ] }, SITE);
  assert.match(result.embeds[0].description, /\*\*Alpha\*\* 2 : 1 \*\*Bravo\*\* · Alpha wins\n\*\*Delta\*\* wins by walkover \(Charlie forfeited\)/);

  const lobby = noticePayload({ kind: 'lobby', tournament_id: 'w', items: [{ a: 'A', b: 'B', room: 'PC · W', vehicle: 'F-16A' }] }, SITE);
  assert.deepEqual(lobby.embeds[0].fields.map((f) => f.value), ['F-16A', 'PC · W']);
  assert.equal(lobby.embeds[0].description.split('\n')[0], '**A** vs **B**', 'nothing after the names: the card reads it as the versus row');
  const mark = Object.getOwnPropertySymbols(lobby).map((k) => lobby[k])[0];
  assert.equal(mark.kind, 'lobby', 'drawn as the lobby picture');
  const ranked = noticePayload({ kind: 'lobby', mentions: ['123456789012345678'], items: [{ a: 'A', b: 'B', room: 'R', ladder: true, best_of: 5 }] }, SITE);
  assert.match(ranked.embeds[0].description, /counts by itself/);
  assert.match(Object.getOwnPropertySymbols(ranked).map((k) => ranked[k])[0].content, /^<@123456789012345678> /, 'the @ stays in the picture message');

  // Older rows without data: the site's text, translated where it can be.
  const old = noticePayload({ kind: 'unknown', text: '现在不能进行这个操作', items: [] }, SITE);
  assert.equal(old.embeds[0].description, "That can't be done right now.");
  for (const kind of ['confirm', 'open', 'soon', 'top', 'admin']) {
    const p = noticePayload({ kind, tournament_id: 'w', items: [{ event: 'W', a: 'A', b: 'B', s1: 1, s2: 0, by: 'A', season: '2026', rank: 3, name: 'A', scheduled_time: '2026-12-20T20:00', problem: 'dispute' }] }, SITE);
    assert.doesNotMatch(JSON.stringify(p), /[一-鿿]/, `${kind} is all English`);
  }
});

test('help and schedule are English', () => {
  assert.doesNotMatch(JSON.stringify(helpEmbed(SITE)), /[一-鿿]/);
  const s = scheduleEmbed({ player_id: 'Alpha', events: [{ id: 'w', name: 'Weekly', status: 'registration', scheduled_time: '2026-12-20T20:00', checkin_enabled: true, checkin_open: true }], now: [{ kind: 'ban', tournament: 'Weekly', opponent: 'Bravo' }] }, SITE);
  assert.match(s.description, /Your turn to ban \(vs Bravo\)/);
  assert.match(s.fields[0].value, /Check-in is open/);
});

const view = (over = {}) => ({
  match_id: 7, tournament_id: 'w', tournament: 'Weekly', a: 'Alpha', b: 'Bravo', side: 'A', rev: 2,
  phase: 'ban', turn: 'B', rules: { bansPerPlayer: 1, drawVehicle: true }, bans: [{ by: 'A', group: 'Jets' }],
  group: null, vehicle: null, can_confirm: false, rerolls: { groups: null, vehicles: 1 },
  groups: [{ group: 'Jets', count: 3, banned_by: 'A', available: false }, { group: 'Props', count: 4, banned_by: null, available: true }, { group: 'Bombers', count: 2, banned_by: null, available: true }],
  vehicles: [],
  ...over,
});

test('the Ban / Pick board: a button per group that can be banned, then the draw buttons', () => {
  const ban = boardPayload(view(), SITE);
  const ids = ban.components.flatMap((r) => r.components.map((c) => c.custom_id || c.url));
  assert.deepEqual(ids, ['bp:7:2:ban:1', 'bp:7:2:ban:2', 'bp:7:2:pass', 'bp:7:2:undo', 'bp:7:refresh', 'https://cup.example/tournament/w']);
  assert.match(ban.embeds[0].description, /Turn: \*\*Bravo\*\* \(side B\)/);
  assert.match(ban.embeds[0].fields[0].value, /~~Jets~~ · banned by Alpha/);

  const drawn = boardPayload(view({ phase: 'drawGroup', turn: null, group: 'Props' }), SITE);
  const labels = drawn.components[0].components.map((c) => c.label);
  assert.deepEqual(labels.slice(0, 2), ['Use Props', '↻']);

  const vehicle = boardPayload(view({ phase: 'drawVehicle', turn: null, group: 'Props', vehicle: 'Bf 109 F-4', can_confirm: true }), SITE);
  assert.deepEqual(vehicle.components[0].components.slice(0, 2).map((c) => c.label), ['Confirm Bf 109 F-4', '↻']);

  const done = boardPayload(view({ phase: 'done', turn: null, group: 'Props', vehicle: 'Bf 109 F-4' }), SITE);
  assert.match(done.embeds[0].description, /Result: Bf 109 F-4/);
  assert.equal(done.components[0].components.length, 2, 'only refresh and the site link');
  assert.doesNotMatch(JSON.stringify([ban, drawn, vehicle, done]), /[一-鿿]/);
});

test('button ids', () => {
  assert.deepEqual(parseButton('bp:7:2:ban:1'), { matchId: 7, rev: 2, action: 'ban', index: 1 });
  assert.deepEqual(parseButton('bp:7:open'), { matchId: 7, action: 'open' });
  assert.equal(parseButton('other'), null);
  assert.deepEqual(inputOf(parseButton('bp:7:2:ban:1'), view()), { action: 'ban', group: 'Props', rev: 2 });
  assert.equal(inputOf(parseButton('bp:7:2:ban:9'), view()), null);
  assert.deepEqual(inputOf(parseButton('bp:7:2:drawGroup'), view()), { action: 'drawGroup', group: null, rev: 2 });
});

test('files go multipart, plain payloads as JSON', () => {
  assert.deepEqual(body({ content: 'x' }), { content: 'x' });
  assert.ok(body({ content: 'x', files: [{ name: 'a.png', data: Buffer.from('1') }] }) instanceof FormData);
});

// A Koishi app with the Discord commands and a fake Discord HTTP client.
function harness(site) {
  const { Context } = createRequire(import.meta.url)('koishi');
  const app = new Context({ prefix: ['', '/'] });
  registerDiscord(app, { site, siteUrl: 'http://127.0.0.1:9', publicUrl: SITE, logger: { warn() {} } });
  const calls = [];
  const http = {
    patch: async (url, data) => { calls.push(['patch', url, data]); },
    post: async (url, data) => { calls.push(['post', url, data]); },
  };
  const click = (id) => ({
    platform: 'discord', userId: '123456789012345678', event: { button: { id } }, bot: { http },
    discord: { t: 'INTERACTION_CREATE', d: { application_id: 'app', token: 'tok' } },
  });
  return { app, calls, click };
}

test('commands are English slash commands', () => {
  const { app } = harness({});
  const names = app.$commander._commandList.map((c) => c.name);
  for (const n of ['status', 'help', 'login', 'bind', 'schedule', 'register', 'report', 'confirm', 'dispute', 'banpick', 'ladder', 'points', 'top20', 'badges', 'recap', 'vs', 'stats']) {
    assert.ok(names.includes(n), n);
  }
  assert.ok(names.every((n) => !/[一-鿿]/.test(n)));
});

test('a ban button acts for the clicker and redraws the board', async () => {
  const acted = [];
  const site = {
    banpick: async () => view(),
    banpickAct: async (key, matchId, input) => { acted.push([key, matchId, input]); return view({ rev: 3, turn: null, phase: 'drawGroup', bans: [{ by: 'A', group: 'Jets' }, { by: 'B', group: 'Props' }] }); },
  };
  const { app, calls, click } = harness(site);
  await app.parallel('interaction/button', click('bp:7:2:ban:2'));
  assert.deepEqual(acted, [['discord-123456789012345678', 7, { action: 'ban', group: 'Bombers', rev: 2 }]]);
  assert.equal(calls[0][0], 'patch');
  assert.equal(calls[0][1], '/webhooks/app/tok/messages/@original');
  assert.match(calls[0][2].embeds[0].description, /Draw a group/);
});

test('a refused click: the reason only to the clicker, in English', async () => {
  const site = {
    banpick: async () => view(),
    banpickAct: async () => { throw Object.assign(new Error('现在轮到 B 方禁用'), { status: 403 }); },
  };
  const { app, calls, click } = harness(site);
  await app.parallel('interaction/button', click('bp:7:2:ban:1'));
  const [method, url, data] = calls.at(-1);
  assert.equal(method, 'post');
  assert.equal(url, '/webhooks/app/tok');
  assert.equal(data.flags, 64);
  assert.equal(data.embeds[0].description, "It is side B's turn to ban.");
});

test('a click on an old board redraws it', async () => {
  const site = { banpick: async () => view({ rev: 5 }), banpickAct: async () => { throw new Error('should not act'); } };
  const { app, calls, click } = harness(site);
  await app.parallel('interaction/button', click('bp:7:2:pass'));
  assert.equal(calls[0][0], 'patch');
  assert.match(JSON.stringify(calls[0][2].components), /bp:7:5:pass/);
});

import { embedCard, pictured, runs, timeText } from '../src/discord/cards.js';

test('picture cards: markdown runs and times in Beijing time', () => {
  assert.deepEqual(runs('**Alpha** banned ~~Jets~~, use `/banpick` or [the site](https://x)'), [
    { text: 'Alpha', kind: 'bold' }, { text: ' banned ', kind: 'plain' }, { text: 'Jets', kind: 'strike' },
    { text: ', use ', kind: 'plain' }, { text: '/banpick', kind: 'code' }, { text: ' or ', kind: 'plain' }, { text: 'the site', kind: 'link' },
  ]);
  const unix = Date.UTC(2026, 11, 20, 12, 0) / 1000;
  assert.equal(timeText(unix, 'f'), 'Sun Dec 20, 20:00 (UTC+8)');
  assert.equal(timeText(unix, 'R', new Date(Date.UTC(2026, 11, 20, 10, 0))), 'in 2 h');
  assert.deepEqual(runs(`Starts <t:${unix}:t>`)[1], { text: '20:00 (UTC+8)', kind: 'bold' });
  // The card is a tree with the title in it.
  assert.match(JSON.stringify(embedCard({ title: 'Match ready', description: '**A** vs **B**', color: 0xf97316 })).slice(-4000), /"Match".*"ready"/);
});

test('picture cards: a titled embed goes out as card.png with the same buttons, a link and the local time', async () => {
  const unix = Date.UTC(2026, 11, 20, 12, 0) / 1000;
  const payload = {
    content: '<@123456789012345678>',
    embeds: [{ title: 'Soon', url: 'https://cup.example/tournament/w', description: `Starts <t:${unix}:t>` }],
    components: [{ type: 1, components: [{ type: 2, style: 1, custom_id: 'bp:1:open', label: 'Open' }] }],
  };
  const out = await pictured(payload, async () => Buffer.from('png'));
  assert.equal(out.embeds.length, 0);
  assert.deepEqual(out.files, [{ name: 'card.png', data: Buffer.from('png') }]);
  assert.equal(out.content, `<@123456789012345678>\n🕒 <t:${unix}:F> (<t:${unix}:R>)`);
  assert.deepEqual(out.components[1].components[0], { type: 2, style: 5, label: 'Open on the site', url: 'https://cup.example/tournament/w' });

  // Short notes stay text; a failed picture sends the embed.
  const note = { embeds: [{ description: 'Nope' }] };
  assert.equal(await pictured(note, async () => Buffer.from('x')), note);
  assert.equal(await pictured(payload, async () => { throw new Error('no fonts'); }, { logger: { warn() {} } }), payload);
});

test('picture cards render with the real fonts', async () => {
  const { createRenderer } = await import('../src/cards.js');
  const png = await createRenderer().render(embedCard({ title: 'Result', color: 0x16a34a, description: '**Alpha** 2 : 1 **Bravo** · Alpha wins', fields: [{ name: 'Groups', value: '~~**Jets**~~ · banned by Alpha\n▶ **Props** · 8 vehicles' }] }));
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
});

import { clock, duelCard, duelPayload } from '../src/discord/duel.js';

const duel = {
  match_id: 9, tournament_id: 'w', event: 'Weekly #41', game_mode: 'rb', vehicle_pool: 'top-jet',
  a: { id: 'belg', name: 'belg', discord: null, mmr: { before: 983, after: 967, delta: -16 } },
  b: { id: 'n02', name: 'n02', discord: '123456789012345678', mmr: { before: 1065, after: 1081, delta: 16 } },
  s1: 1, s2: 3, winner: 'n02', walkover: false, duration: 560, vehicle: { name: 'F-15A', unit: 'f_15a', br: 12.7 },
};

test('result card: winner first, score, MMR change, vehicle, time', () => {
  assert.equal(clock(560), '9:20');
  assert.equal(clock(3725), '1:02:05');
  assert.equal(clock(null), null);
  const s = JSON.stringify(duelCard(duel));
  assert.ok(s.indexOf('"n02"') < s.indexOf('"belg"'), 'the winner is on the left');
  for (const part of ['VICTORY', 'DEFEAT', 'TIME 9:20', '"3"', '"1"', '▲ 16', '▼ 16', '1081 MMR', '967 MMR', 'F-15A', 'BR 12.7', 'RB', 'Top Jet']) assert.ok(s.includes(part), part);
  assert.match(JSON.stringify(duelCard({ ...duel, walkover: true, s1: null, s2: null })), /WALKOVER/);
});

test('duel result notice: one picture per match, ordinary card when there is none', async () => {
  const notice = { kind: 'result', tournament_id: 'w', items: [{ a: 'belg', b: 'n02', match_id: 9 }] };
  const base = { content: '<@1>', allowed_mentions: { parse: [] }, embeds: [{ title: 'Result', url: 'https://cup.example/tournament/w' }] };
  const site = { matchCard: async (id) => (id === 9 ? duel : null) };
  const http = { get: async () => { throw new Error('offline'); } };
  const out = await duelPayload(notice, base, { site, render: async () => Buffer.from('png'), bot: { http }, publicUrl: 'http://127.0.0.1:9', logger: { warn() {} } });
  assert.deepEqual(out.files.map((f) => f.name), ['result-9.png']);
  assert.equal(out.content, '<@1>');
  assert.equal(out.components[0].components[0].url, 'https://cup.example/tournament/w');
  assert.equal(await duelPayload({ ...notice, items: [{ match_id: 5 }] }, base, { site, render: async () => Buffer.from('x') }), null);
  assert.equal(await duelPayload({ ...notice, items: [{}] }, base, { site, render: async () => Buffer.from('x') }), null);
});

import { boardPicture, bpCard, statusLine } from '../src/discord/bpcard.js';

test('Ban / Pick picture: status, tiles with pictures, the drawn vehicle large; buttons kept', async () => {
  const v = view({ groups: view().groups.map((g) => ({ ...g, preview: [{ name: `${g.group} 1`, unit: `u-${g.group}`, br: 6.7 }] })) });
  assert.equal(statusLine(v), '**Bravo** bans next · 1 ban left');
  const tree = JSON.stringify(bpCard(v, { units: { 'u-Props': 'data:image/png;base64,AA==' } }));
  for (const part of ['BAN PHASE', 'BANNING', 'BANNED · Alpha', '4 vehicles', 'data:image/png;base64,AA==']) assert.ok(tree.includes(part), part);
  const drawn = view({ phase: 'drawVehicle', turn: null, group: 'Props', vehicle: 'Bf 109 F-4', drawn: { name: 'Bf 109 F-4', unit: 'bf', br: 6.7 } });
  const big = JSON.stringify(bpCard(drawn, { big: 'data:image/png;base64,BB==' }));
  for (const part of ['DRAWN VEHICLE', 'Bf 109 F-4', 'BR 6.7', 'data:image/png;base64,BB==']) assert.ok(big.includes(part), part);

  const out = await boardPicture(v, { publicUrl: SITE, render: async () => Buffer.from('png'), pictures: async () => ({}) });
  assert.deepEqual(out.files.map((f) => f.name), ['banpick.png']);
  assert.equal(out.embeds.length, 0);
  assert.match(JSON.stringify(out.components), /bp:7:2:ban:1/);
  // No renderer, or a failed drawing: the embed board.
  assert.equal((await boardPicture(v, { publicUrl: SITE, render: null })).embeds.length, 1);
  const failed = await boardPicture(v, { publicUrl: SITE, render: async () => { throw new Error('x'); }, pictures: async () => ({}), logger: { warn() {} } });
  assert.equal(failed.embeds.length, 1);
});

import { fitSize, resultImageCard, resultImagePayload, IMAGE_W, IMAGE_H } from '../src/discord/result-image.js';

const finalData = {
  event: 'Potato Cup December Season - Prop',
  info: '2026-12-19  ·  RB  ·  Prop  ·  14 Players',
  vehicle: { name: 'La-7', count: 2 },
  rows: [
    { from: 1, to: 1, place: '1', name: 'Alpha', flag: 'cn', prize: 10000, points: 300 },
    { from: 2, to: 2, place: '2', name: 'Bravo', flag: '', prize: 5000, points: 180 },
    { from: 3, to: 4, place: '3-4', name: '弥赛亚', flag: 'jp', prize: 0, points: 75 },
  ],
};

test('final standings: the site\'s results image, 1080 × 1350', async () => {
  const words = (n) => (n == null || typeof n !== 'object' ? (n == null ? '' : String(n)) : Array.isArray(n) ? n.map(words).join('|') : words(n.props?.children));
  const tree = resultImageCard(finalData, { logo: () => null, flag: () => null });
  assert.equal(tree.props.style.width, IMAGE_W);
  assert.equal(tree.props.style.height, IMAGE_H);
  const all = words(tree);
  for (const w of ['Potato Cup December Season - Prop', 'CHAMPION', 'Alpha', '10,000 GE  ·  300 PTS', '5,000 GE', '180 PTS', '3-4', '75 PTS', 'Most played vehicle: La-7 (2 matches)']) assert.ok(all.includes(w), w);
  assert.ok(fitSize('x'.repeat(80), 900, 60) < 60);
  assert.equal(fitSize('Short', 900, 60), 60);

  const { createRenderer } = await import('../src/cards.js');
  const png = await createRenderer().render(tree, IMAGE_W, 1);
  assert.equal(png.readUInt32BE(16), IMAGE_W); // PNG width
  assert.equal(png.readUInt32BE(20), IMAGE_H);
});

test('final notice: posted as the results image with the @s and the site link', async () => {
  const base = { content: '<@1>', allowed_mentions: { users: ['1'] }, embeds: [{ title: 'x', url: 'https://example.test/tournament/w1' }] };
  const out = await resultImagePayload({ kind: 'final', data: finalData }, base, { render: async () => Buffer.from('png') });
  assert.equal(out.content, '<@1>');
  assert.deepEqual(out.allowed_mentions, { users: ['1'] });
  assert.equal(out.files[0].name, 'results.png');
  assert.equal(out.components[0].components[0].url, 'https://example.test/tournament/w1');
  assert.equal(out.embeds, undefined);
  assert.equal(await resultImagePayload({ kind: 'final', data: { rows: [] } }, base, { render: async () => Buffer.from('x') }), null);
  const failing = await resultImagePayload({ kind: 'final', data: finalData }, base, { render: async () => { throw new Error('no'); }, logger: { warn() {} } });
  assert.equal(failing, null);
});
