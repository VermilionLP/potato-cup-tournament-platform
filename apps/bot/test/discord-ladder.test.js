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
