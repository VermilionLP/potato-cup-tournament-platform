// One Ban / Pick action on a match, for a player (or an admin): the site's
// route (routes/matches.js) and the Discord bot's (routes/bot.js, acting for
// the player bound to the Discord user) both go through here, so the rules,
// the draws, the 409 on a stale `rev` and the ban-turn notice are the same.
// The pool vehicles neither player has spaded (Statshark, lib/statshark.js)
// are left out: fixed in the record (`excluded`) when the match's Ban / Pick
// starts, and again on a reset.

import { act, emptyRecord, groupVehicles, matchRules } from '@potato-cup/shared/banpick.js';
import { withoutExcluded } from '@potato-cup/shared/spaded.js';
import { normalizeRules, resolveTemplate } from '@potato-cup/shared/vehicle-pools.js';
import { MatchRepo } from '../repositories/match-repo.js';
import { inTransaction } from './transaction.js';
import { matchExcluded } from './statshark.js';
import { withUnits } from './wt-unit-index.js';
import { notifyBanTurn } from './match-flow.js';

/** The match's pool (with unit ids) and rules, or throws a 400 when the event has none. */
export async function banpickPool(fastify, tournamentId, repo = MatchRepo(fastify.db)) {
  const { event: t, templates } = await repo.banpickSetup(tournamentId);
  if (!t?.banpick_enabled) throw fastify.httpErrors.badRequest('这场赛事没有开启 Ban/Pick');
  const template = resolveTemplate(templates, t);
  if (!template) throw fastify.httpErrors.badRequest('这场赛事没有载具池模板');
  return { event: t, template, rules: normalizeRules(template.rules), pool: withUnits(template).vehicles || [] };
}

/**
 * What the match's Ban / Pick looks like now without changing it: the
 * record (an empty one before the first action) and the groups, with the
 * vehicles out of this match's draw left out.
 */
export async function banpickView(fastify, tournamentId, match, repo = MatchRepo(fastify.db)) {
  const { rules, pool } = await banpickPool(fastify, tournamentId, repo);
  const record = match.banpick?.state ? match.banpick : null;
  const excluded = record ? record.excluded || [] : await matchExcluded(fastify.db, tournamentId, pool, match.player1_id, match.player2_id);
  const grouped = groupVehicles(withoutExcluded(pool, excluded));
  return { record: record || emptyRecord(matchRules(rules, grouped)), grouped };
}

/**
 * Carries out `action` ({ action, group, vehicle, rev }) for `requester`
 * (a player id, or admin). Returns { banpick, entry }; throws 4xx errors.
 */
export async function runBanpick(fastify, { tournamentId, match, input, admin = false, requester = null }, repo = MatchRepo(fastify.db)) {
  const { action, group = null, vehicle = null, rev = null } = input || {};
  if (!match.player1_id || !match.player2_id) throw fastify.httpErrors.badRequest('双方选手确定后才能 Ban/Pick');
  if (!admin && match.status !== 'pending') throw fastify.httpErrors.badRequest('这场比赛已经结束了');
  const { rules, pool } = await banpickPool(fastify, tournamentId, repo);
  const by = admin ? 'admin' : requester;
  const side = requester && requester === match.player1_id ? 'A' : requester && requester === match.player2_id ? 'B' : null;

  const out = await inTransaction(fastify.db, async (client) => {
    const row = { banpick: await repo.lockBanpick(match.id, client) };
    const fresh = !row?.banpick?.state;
    if (rev !== null && rev !== undefined && Number(rev) !== (fresh ? 0 : row.banpick.rev)) {
      return { conflict: true, record: fresh ? emptyRecord(rules) : row.banpick };
    }
    const excluded = fresh || action === 'reset'
      ? await matchExcluded(client, tournamentId, pool, match.player1_id, match.player2_id)
      : row.banpick.excluded || [];
    // With unit ids, as the pages have them (copies are matched by them too).
    const grouped = groupVehicles(withoutExcluded(pool, excluded));
    // No bans when few groups are left (the template's skipBansAt).
    const rulesNow = matchRules(rules, grouped);
    const record = fresh ? emptyRecord(rulesNow) : row.banpick;
    const result = act(record, { action, group, vehicle }, { grouped, rules: rulesNow, who: { admin, side }, by });
    if (result.error) return { ...result, record };
    result.record.excluded = excluded;
    await repo.saveBanpick(match.id, result.record, client);
    return result;
  });
  if (out.conflict) throw Object.assign(fastify.httpErrors.conflict('Ban/Pick 刚刚被别人更新了，已刷新为最新状态'), { code: 'STALE' });
  if (out.error) throw out.status === 403 ? fastify.httpErrors.forbidden(out.error) : fastify.httpErrors.badRequest(out.error);
  fastify.tournamentEvents?.emit(`update:${tournamentId}`, { type: 'match_banpick', matchId: match.id });
  notifyBanTurn(fastify.db, tournamentId, match, out.record, fastify.log).catch((err) => {
    fastify.log?.error({ err, matchId: match.id }, 'ban turn notice failed');
  });
  return { banpick: out.record, entry: out.entry };
}
