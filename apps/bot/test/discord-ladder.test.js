import assert from 'node:assert/strict';
import { test } from 'node:test';
import { acceptedPing, challengeCard, ladderDayEmbed, parseLadderButton, seasonEmbed } from '../src/discord/ladder.js';

const site = 'https://example.test';
const base = {
  id: 9, kind: 'ranked', status: 'open', challenger_id: 'Alice', challenger: 'Alice', opponent_id: null, opponent: null,
  standing: { mmr: 3120, tier: '黄金 II' }, vehicle: { name: 'P-51D-5', br: 4 }, best_of: 5,
  period: { id: 1, name: 'S1', game_mode: 'rb', vehicle_pool: 'prop' }, match_id: null, lobby_error: null,
  expires_at: '2026-12-20T12:15:00Z', discord: { challenger: ['111111111111111111'], opponent: [] },
};

test('ladder buttons', () => {
  assert.deepEqual(parseLadderButton('lq:9:accept'), { id: 9, action: 'accept' });
  assert.deepEqual(parseLadderButton('lq:9:cancel'), { id: 9, action: 'cancel' });
  assert.equal(parseLadderButton('bp:9:open'), null);
  assert.equal(parseLadderButton('lq:x:accept'), null);
});

test('an open ranked challenge: English card with Accept and Cancel', () => {
  const card = challengeCard(base, site);
  const e = card.embeds[0];
  assert.equal(e.title, 'Ranked challenge');
  assert.match(e.description, /\*\*BO5\*\* · RB · Propeller/);
  assert.match(e.description, /P-51D-5/);
  assert.match(e.description, /<t:\d+:R>/);
  assert.deepEqual(card.components[0].components.map((b) => b.custom_id), ['lq:9:accept', 'lq:9:cancel']);
  assert.ok(!/[一-鿿]/.test(JSON.stringify({ ...card, embeds: [{ ...e, description: e.description.replace(base.standing.tier, '') }] })));
});

test('accepted, cancelled and expired cards have no buttons', () => {
  const accepted = challengeCard({ ...base, status: 'accepted', opponent: 'Bob', opponent_id: 'Bob', match_id: 42 }, site);
  assert.equal(accepted.embeds[0].title, 'Ranked match on');
  assert.match(accepted.embeds[0].description, /Match #42/);
  assert.equal(accepted.components.length, 0);
  assert.equal(challengeCard({ ...base, status: 'expired' }, site).embeds[0].title, 'Challenge expired');
  assert.equal(challengeCard({ ...base, status: 'cancelled' }, site).embeds[0].title, 'Challenge cancelled');
  const practice = challengeCard({ ...base, kind: 'practice', best_of: null }, site);
  assert.equal(practice.embeds[0].title, 'Practice lobby');
  assert.equal(practice.components[0].components[0].label, 'Join');
});

test('both players are pinged once someone accepts', () => {
  const ping = acceptedPing({ ...base, status: 'accepted', opponent: 'Bob', match_id: 42, discord: { challenger: ['111111111111111111'], opponent: ['222222222222222222'] } });
  assert.match(ping.content, /^<@111111111111111111> <@222222222222222222> your ranked match \(#42\)/);
  assert.deepEqual(ping.allowed_mentions.users, ['111111111111111111', '222222222222222222']);
});

test('/ranked and the vehicle of the day', () => {
  const s = seasonEmbed({
    period: { ...base.period, starts_on: '2026-12-20', ends_on: '2026-12-31', rewards: '1st: 5000 GE' },
    vehicle: { name: 'P-51D-5' }, next_rotation: '2026-12-20T16:00:00Z',
    rotation: [{ date: '2026-12-20', vehicle: { name: 'P-51D-5' } }, { date: '2026-12-21', vehicle: { name: 'Bf 109 F-4' } }],
  }, site);
  assert.equal(s.title, 'Ranked ladder · S1');
  assert.match(s.fields[0].value, /Dec 21 · Bf 109 F-4/);
  assert.equal(s.fields[1].value, '1st: 5000 GE');
  assert.match(seasonEmbed({ period: null }, site).description, /No ladder period/);
  const day = ladderDayEmbed({ period: 'S1', game_mode: 'rb', vehicle_pool: 'prop', vehicle: { name: 'P-51D-5' }, tomorrow: { name: 'Yak-3' }, first: true }, site);
  assert.equal(day.title, 'Vehicle of the day: P-51D-5');
  assert.match(day.description, /starts today/);
  assert.match(day.description, /Tomorrow: \*\*Yak-3\*\*/);
});

test('ladder cards go out as their own pictures with the vehicle image', async () => {
  const { challengeCard, seasonPayload, dayPayload } = await import('../src/discord/ladder.js');
  const { ladderPictured } = await import('../src/discord/ladder-card.js');
  const c = {
    id: 5, kind: 'ranked', status: 'open', challenger: 'Alice', best_of: 5, expires_at: '2026-12-20T12:15:00Z', from: 'qq',
    vehicle: { name: 'P-51D-5', br: 4, unit: 'p-51d-5' }, period: { name: 'S1', game_mode: 'rb', vehicle_pool: 'prop' },
  };
  const fetched = [];
  const fetcher = async (url) => {
    fetched.push(url);
    return { ok: true, headers: { get: () => 'image/png' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  };
  let drawn = null;
  const render = async (tree) => { drawn = tree; return Buffer.from('png'); };
  const out = await ladderPictured(challengeCard(c, 'https://site'), { render, publicUrl: 'https://site', fetcher });
  assert.equal(out.files[0].name, 'ladder.png');
  assert.deepEqual(out.embeds, []);
  assert.equal(out.components[0].components[0].custom_id, 'lq:5:accept');
  assert.match(out.content, /Alice.*closes <t:\d+:R>/s);
  assert.match(out.content, /QQ group/);
  assert.ok(fetched.some((u) => u === 'https://site/api/vehicle-images/images/p-51d-5.png'));
  assert.match(JSON.stringify(drawn), /OPEN CHALLENGE/);
  // Not a ladder payload: left to the ordinary picture hook.
  assert.equal(await ladderPictured({ embeds: [{ title: 'x' }] }, { render, publicUrl: 'https://site', fetcher }), null);
  // /ranked without a period stays an embed; with one, a picture.
  assert.equal(await ladderPictured(seasonPayload({ period: null }, 'https://site'), { render, publicUrl: 'https://site', fetcher }), null);
  const day = await ladderPictured(dayPayload({ period: 'S1', vehicle: { name: 'Yak-3', unit: 'yak-3' }, date: '2026-12-20' }, 'https://site'), { render, publicUrl: 'https://site', fetcher });
  assert.equal(day.files[0].name, 'ladder.png');
  // Drawing fails: null, so the embed goes out.
  assert.equal(await ladderPictured(challengeCard(c, 'https://site'), { render: async () => { throw new Error('x'); }, publicUrl: 'https://site', fetcher, logger: {} }), null);
});

test('roles: the ladder role is pinged on new ranked challenges; event roles given and taken back', async () => {
  const { withRolePing, challengeCard } = await import('../src/discord/ladder.js');
  const { LADDER_PICTURE } = await import('../src/discord/ladder-card.js');
  const { applyRole } = await import('../src/discord/roles.js');
  const { parseEventRoles, readConfig } = await import('../src/config.js');
  const role = '123456789012345678';
  const c = { id: 1, kind: 'ranked', status: 'open', challenger: 'A', expires_at: '2026-12-20T12:15:00Z', period: {} };
  const pinged = withRolePing(challengeCard(c, 'https://s'), c, role);
  assert.match(pinged.content, /^<@&123456789012345678>/);
  assert.deepEqual(pinged.allowed_mentions, { parse: [], roles: [role] });
  assert.match(pinged[LADDER_PICTURE].content, /^<@&123456789012345678> \*\*A\*\*/);
  assert.equal(withRolePing(challengeCard({ ...c, kind: 'practice' }, 'https://s'), { ...c, kind: 'practice' }, role).allowed_mentions.roles, undefined);
  assert.equal(withRolePing(challengeCard(c, 'https://s'), c, null).content, undefined);

  assert.deepEqual(parseEventRoles('prop=111111111111111111, legacy-jet=222222222222222222'), { roles: { prop: '111111111111111111', 'legacy-jet': '222222222222222222' } });
  assert.match(parseEventRoles('prop=abc').problem, /DISCORD_EVENT_ROLES/);
  const cfg = readConfig({ DISCORD_TOKEN: 't', DISCORD_LADDER_ROLE: role, DISCORD_EVENT_ROLES: 'prop=111111111111111111', BOT_TOKEN: 'b', SITE_API_URL: 'https://x' });
  assert.equal(cfg.discord.ladderRole, role);
  assert.equal(cfg.discord.eventRoles.prop, '111111111111111111');

  const calls = [];
  const bot = { http: {
    get: async () => ({ guild_id: '999999999999999999' }),
    put: async (p) => { calls.push(['put', p]); },
    delete: async (p) => { calls.push(['delete', p]); },
  } };
  const roles = { prop: '111111111111111111' };
  const notice = (remove) => ({ kind: 'discord_role', mentions: ['555555555555555555'], items: [{ player_id: 'Alice', event_type: 'prop', remove }] });
  assert.equal(await applyRole(bot, { notice: notice(false), channel: '888888888888888888', roles, logger: {} }), 1);
  assert.equal(await applyRole(bot, { notice: notice(true), channel: '888888888888888888', roles, logger: {} }), 1);
  assert.deepEqual(calls, [
    ['put', '/guilds/999999999999999999/members/555555555555555555/roles/111111111111111111'],
    ['delete', '/guilds/999999999999999999/members/555555555555555555/roles/111111111111111111'],
  ]);
  // No role set up for this type: nothing happens.
  assert.equal(await applyRole(bot, { notice: { ...notice(false), items: [{ event_type: 'proleague' }] }, channel: '888888888888888888', roles, logger: {} }), 0);
});

test('the ranked pings button gives the ladder role, a second press takes it back', async () => {
  const { PING_BUTTON, seasonPayload, dayPayload, togglePingRole } = await import('../src/discord/ladder.js');
  const role = '123456789012345678';
  const season = { period: { name: 'S1', starts_on: '2026-12-20', ends_on: '2026-12-31' }, vehicle: { name: 'Yak-3' }, rotation: [] };
  assert.equal(seasonPayload(season, 'https://s', role).components[0].components[0].custom_id, PING_BUTTON);
  assert.deepEqual(seasonPayload(season, 'https://s').components, []);
  assert.equal(dayPayload({ period: 'S1', vehicle: { name: 'Yak-3' } }, 'https://s', role).components[0].components[0].custom_id, PING_BUTTON);
  const calls = [];
  const bot = { http: { put: async (p) => calls.push(['put', p]), delete: async (p) => calls.push(['delete', p]) } };
  const click = (roles) => ({ guild_id: '999999999999999999', member: { user: { id: '555555555555555555' }, roles } });
  assert.equal(await togglePingRole(bot, click([]), role), 'on');
  assert.equal(await togglePingRole(bot, click([role]), role), 'off');
  assert.deepEqual(calls.map((c) => c[0]), ['put', 'delete']);
  assert.equal(calls[0][1], `/guilds/999999999999999999/members/555555555555555555/roles/${role}`);
  assert.equal(await togglePingRole(bot, click([]), null), null);
});

test('errors in the log carry Discord\'s reason', async () => {
  const { errorText } = await import('../src/discord/rest.js');
  const err = Object.assign(new Error('Bad Request'), { response: { status: 400, data: { message: 'Invalid Form Body', code: 50035, errors: { components: { 0: { _errors: [{ code: 'X' }] } } } } } });
  assert.match(errorText(err), /^Bad Request \[400\]: Invalid Form Body \(code 50035\) \{"components"/);
  const html = Object.assign(new Error('Bad Request'), { response: { status: 400, url: 'https://discord.com/api/v10/webhooks/123/secret-token/messages/@original', data: '<html><h1>400 Bad Request</h1></html>' } });
  assert.equal(errorText(html), 'Bad Request [400 /api/v10/webhooks/123/…/messages/@original]: 400 Bad Request');
  assert.equal(errorText(new Error('timeout')), 'timeout');
});

test('a picture message Discord refuses goes out as the plain card, and the reason is logged', async () => {
  const { reply, usePictures, useRestLog } = await import('../src/discord/rest.js');
  const logged = [];
  useRestLog((l) => logged.push(l));
  usePictures(async (p) => ({ ...p, embeds: [], files: [{ name: 'card.png', data: Buffer.from('x') }] }));
  const sent = [];
  const session = {
    discord: { t: 'INTERACTION_CREATE', d: { application_id: '1', token: 't' } },
    bot: { http: { patch: async (_url, b) => {
      sent.push(b);
      if (b instanceof FormData) throw Object.assign(new Error('Bad Request'), { response: { status: 400, data: { message: 'Invalid Form Body', code: 50035 } } });
      return { id: 'm' };
    } } },
  };
  const out = await reply(session, { embeds: [{ title: 'Help' }] });
  assert.equal(out.id, 'm');
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[1], { attachments: [], embeds: [{ title: 'Help' }] });
  assert.match(logged[0], /refused, trying without the picture: Bad Request \[400\]: Invalid Form Body \(code 50035\)/);
  usePictures(null);
  useRestLog(null);
});

test('an answer the network in front of Discord refuses is posted in the channel instead', async () => {
  const { reply, useRestLog } = await import('../src/discord/rest.js');
  const logged = [];
  useRestLog((l) => logged.push(l));
  const calls = [];
  const refused = () => { throw Object.assign(new Error('Bad Request'), { response: { status: 400, url: 'https://discord.com/api/v10/webhooks/1/tok/messages/@original', data: '<h1>400 Bad Request</h1> cloudflare' } }); };
  const session = {
    channelId: '55',
    discord: { t: 'INTERACTION_CREATE', d: { application_id: '1', token: 'tok' } },
    bot: { http: {
      patch: async (url) => { calls.push(['patch', url]); refused(); },
      post: async (url, b) => { calls.push(['post', url, b]); return { id: 'm2' }; },
      delete: async (url) => { calls.push(['delete', url]); },
    } },
  };
  const out = await reply(session, { embeds: [{ title: 'Help' }] });
  assert.equal(out.id, 'm2');
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['patch', '/webhooks/1/tok/messages/@original'], ['post', '/channels/55/messages'], ['delete', '/webhooks/1/tok/messages/@original']]);
  assert.match(logged[0], /refused \(Bad Request \[400 \/api\/v10\/webhooks\/1\/…\/messages\/@original\]: 400 Bad Request cloudflare; token 3 chars, Node v\d+/);
  assert.ok(!logged[0].includes('tok/'), 'the token stays out of the log');
  // Discord's own JSON refusal is not retried this way.
  session.bot.http.patch = async () => { throw Object.assign(new Error('Bad Request'), { response: { status: 400, data: { message: 'Invalid Form Body' } } }); };
  await assert.rejects(reply(session, { embeds: [{ title: 'Help' }] }), /Bad Request/);
  useRestLog(null);
});

test('PATCH goes out upper case (fetch leaves a lower-case "patch" as it is)', async () => {
  const { patch } = await import('../src/discord/rest.js');
  const calls = [];
  const http = async (url, config) => { calls.push([url, config.method, config.data]); return { data: { id: 'm' } }; };
  assert.deepEqual(await patch(http, '/channels/1/messages/2', { content: 'x' }), { id: 'm' });
  assert.deepEqual(calls, [['/channels/1/messages/2', 'PATCH', { content: 'x' }]]);
});

import { lobbyTree, nameSize, nameWidth } from '../src/discord/ladder-card.js';
import { embedCard as plainCard } from '../src/discord/cards.js';

test('lobby picture: both names at one size that fits the longer, the room, the next steps', () => {
  assert.equal(nameWidth('老鸢呸'), 6);
  assert.equal(nameWidth('萌新の虎-美利坚空战猫娘'), 23);
  const d = { a: '老鸢呸', b: '萌新の虎-美利坚空战猫娘', room: 'PC · Ladder', vehicle: 'P-51C-10-NT', ladder: true, best_of: 5 };
  const json = JSON.stringify(lobbyTree(d));
  const sizes = [...json.matchAll(/"fontSize":(\d+),"fontWeight":700,"lineHeight":1.15/g)].map((m) => Number(m[1]));
  assert.deepEqual(sizes, [nameSize(23), nameSize(23)]);
  assert.match(json, /PC · Ladder/);
  assert.match(json, /score counts by itself/);
  assert.doesNotMatch(JSON.stringify(lobbyTree({ ...d, ladder: false, best_of: null })), /score counts by itself/);
});

test('versus row: text after the second name is not read as part of it', () => {
  const json = JSON.stringify(plainCard({ title: 'T', description: '**A** vs **Bob** · **BO5**' }));
  assert.doesNotMatch(json, /"Bob\*\*/);
});
