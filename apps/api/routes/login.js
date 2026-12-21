// Signing in with QQ or Discord through the bots (lib/bot-login.js).
//
// Browser: POST /login/codes -> { code, secret } -> shows "登录 <code>" /
// "/login <code>" -> POST /login/codes/:code/check { secret } every few
// seconds: waiting | done { player_id, key } | new { platform, name,
// username }. A new account picks or creates its player with POST
// /login/codes/:code/finish { secret, player_id, flag, statshark_id }.
// Bot: POST /bot/login { code, openid, username?, name? } (BOT_TOKEN).
// POST /login/sign-out drops this browser's sign-in key.

import { randomInt } from 'crypto';
import { normalizeStatsharkId } from '@potato-cup/shared/spaded.js';
import { contactTags, parseContact } from '@potato-cup/shared/contact.js';
import { requireBot } from '../lib/bot-auth.js';
import { getRequesterId } from '../lib/admin.js';
import { hashPlayerKey, keyState, newPlayerKey, playerKeyMatches, requestPlayerKey } from '../lib/player-key.js';
import { hasBoundAccount } from '../lib/contact.js';
import {
  LOGIN_CODE_MINUTES, LOGIN_FINISH_MINUTES, LOGIN_MESSAGES, claimProblem, cleanPlayerId, cleanProfile, contactFill, platformOf,
} from '../lib/bot-login.js';
import { BotRepo } from '../repositories/bot-repo.js';
import { LoginRepo } from '../repositories/login-repo.js';
import { PlayerRepo } from '../repositories/player-repo.js';

const OPENID = /^[A-Za-z0-9_-]{8,128}$/;
const CODE = /^\d{6}$/;

export default async function loginRoutes(fastify) {
  const logins = LoginRepo(fastify.db);
  const bots = BotRepo(fastify.db);
  const players = PlayerRepo(fastify.db);

  // The code row this browser asked for (its secret), or 404 / 403.
  async function ownCode(req) {
    const code = String(req.params.code || '');
    const row = CODE.test(code) ? await logins.code(code) : null;
    if (!row) throw fastify.httpErrors.notFound(LOGIN_MESSAGES.unknownCode);
    if (!playerKeyMatches(String(req.body?.secret || ''), row.secret_hash)) throw fastify.httpErrors.forbidden(LOGIN_MESSAGES.badSecret);
    return row;
  }

  // Signs the browser in as `playerId`: a new sign-in key, the code used up,
  // and a Discord user name as the contact when the player has none.
  async function signIn(row, playerId) {
    const platform = platformOf(row.openid);
    const player = await players.getById(playerId);
    const contact = parseContact(player?.battle_tags);
    const discord = contactFill(contact, row.profile, platform);
    await logins.seen(playerId, discord ? JSON.stringify({ ...contactTags(player?.battle_tags), discord }) : null);
    const key = newPlayerKey();
    await logins.addSession(playerId, hashPlayerKey(key), platform);
    await logins.dropCode(row.code);
    fastify.esLogger?.audit?.({ level: 'info', action: 'login.signed_in', playerId, via: platform });
    return { status: 'done', player_id: playerId, key, via: platform };
  }

  fastify.post('/login/codes', async () => {
    const secret = newPlayerKey();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      const row = await logins.addCode(code, hashPlayerKey(secret), LOGIN_CODE_MINUTES);
      if (row) return { data: { code: row.code, secret, expires_at: row.expires_at } };
    }
    throw fastify.httpErrors.serviceUnavailable('Could not make a code, please try again');
  });

  fastify.post('/login/codes/:code/check', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const row = await ownCode(req);
    if (!row.confirmed_at || !row.openid) return { data: { status: 'waiting', expires_at: row.expires_at } };
    const playerId = await bots.playerOf(row.openid);
    if (playerId) return { data: await signIn(row, playerId) };
    const profile = row.profile || {};
    return { data: { status: 'new', platform: platformOf(row.openid), name: profile.name || null, username: profile.username || null } };
  });

  // First sign-in of an account: the player it belongs to (new or existing).
  fastify.post('/login/codes/:code/finish', async (req) => {
    const row = await ownCode(req);
    if (!row.confirmed_at || !row.openid) throw fastify.httpErrors.badRequest(LOGIN_MESSAGES.notConfirmed);
    const already = await bots.playerOf(row.openid);
    if (already) return { data: await signIn(row, already) };

    const playerId = cleanPlayerId(req.body?.player_id);
    if (!playerId) throw fastify.httpErrors.badRequest(LOGIN_MESSAGES.badId);
    const existing = await players.getById(playerId);
    if (existing) {
      // Taking an ID someone signed in with needs that browser's key.
      const state = getRequesterId(req) === playerId ? await keyState(fastify.db, playerId, requestPlayerKey(req)) : await keyState(fastify.db, playerId, '');
      const problem = claimProblem({ state, bound: await hasBoundAccount(fastify.db, playerId) });
      if (problem) throw fastify.httpErrors.conflict(problem);
    } else {
      const flag = String(req.body?.flag ?? '').trim().toLowerCase();
      if (!/^[a-z]{2}$/.test(flag)) throw fastify.httpErrors.badRequest(LOGIN_MESSAGES.badFlag);
      let statshark;
      if (req.body?.statshark_id) {
        statshark = normalizeStatsharkId(req.body.statshark_id);
        if (statshark === null) throw fastify.httpErrors.badRequest('Statshark ID 应为数字，或者 statshark.net/player/ 后面的那串数字');
      }
      await players.upsert(playerId, flag, '', '', '{}', req.ip, statshark);
    }
    await bots.bind(row.openid, playerId);
    return { data: await signIn(row, playerId) };
  });

  // Signs this browser out: its QQ / Discord sign-in key stops working.
  fastify.post('/login/sign-out', async (req) => {
    const playerId = getRequesterId(req);
    const key = requestPlayerKey(req);
    if (!playerId || !key) return { data: { removed: 0 } };
    return { data: { removed: await logins.dropSession(playerId, hashPlayerKey(key)) } };
  });

  // ---- The bots

  fastify.post('/bot/login', async (req) => {
    requireBot(fastify, req);
    const code = String(req.body?.code || '').trim();
    const openid = String(req.body?.openid || '').trim();
    if (!CODE.test(code)) throw fastify.httpErrors.badRequest('登录码是 6 位数字');
    if (!OPENID.test(openid)) throw fastify.httpErrors.badRequest('openid is missing or malformed');
    if (!(await logins.confirm(code, openid, cleanProfile(req.body), LOGIN_FINISH_MINUTES))) {
      throw fastify.httpErrors.notFound(LOGIN_MESSAGES.unknownCode);
    }
    return { data: { player_id: await bots.playerOf(openid) } };
  });
}
