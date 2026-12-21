// Player contact (QQ number or Discord user name), kept in
// players.battle_tags as {"qq": "...", "discord": "..."}. Players must have
// at least one before they can register for an event or vote; admins acting
// for a player are not held to it. A QQ / Discord account bound to the
// player (signed in with it, or bound with a code: axsuck.qq_bindings)
// counts as a contact too: the bots can reach them.

import { parseContact } from '@potato-cup/shared/contact.js';
import { isAdminRequest } from './admin.js';

export { parseContact, contactProblem } from '@potato-cup/shared/contact.js';

export const CONTACT_REQUIRED = '请先在个人资料里填写 QQ 号或 Discord 用户名（右上角头像），再报名或投票';

export function hasContact(raw) {
  const { qq, discord } = parseContact(raw);
  return Boolean(qq || discord);
}

/** Whether a QQ / Discord account is bound to the player. */
export async function hasBoundAccount(db, playerId) {
  if (!db || !playerId) return false;
  const { rows } = await db.query('SELECT 1 FROM axsuck.qq_bindings WHERE player_id = $1 LIMIT 1', [String(playerId)]);
  return rows.length > 0;
}

/** A contact on file or a bound QQ / Discord account. */
export async function contactOk(db, playerId, battleTags) {
  return hasContact(battleTags) || hasBoundAccount(db, playerId);
}

/** Throws 400 unless the player has a contact (admins skip it). */
export async function requireContact(fastify, req, player, playerId = player?.id) {
  if (isAdminRequest(req)) return;
  if (!(await contactOk(fastify.db, playerId, player?.battle_tags))) throw fastify.httpErrors.badRequest(CONTACT_REQUIRED);
}
