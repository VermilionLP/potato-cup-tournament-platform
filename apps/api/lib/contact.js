// Player contact (QQ number or Discord user name), kept in
// players.battle_tags as {"qq": "...", "discord": "..."}. Players must have
// at least one before they can register for an event or vote; admins acting
// for a player are not held to it.

import { parseContact } from '@potato-cup/shared/contact.js';
import { isAdminRequest } from './admin.js';

export { parseContact, contactProblem } from '@potato-cup/shared/contact.js';

export const CONTACT_REQUIRED = '请先在个人资料里填写 QQ 号或 Discord 用户名（右上角头像），再报名或投票';

export function hasContact(raw) {
  const { qq, discord } = parseContact(raw);
  return Boolean(qq || discord);
}

/** Throws 400 unless the player has a contact on file (admins skip it). */
export function requireContact(fastify, req, player) {
  if (isAdminRequest(req)) return;
  if (!hasContact(player?.battle_tags)) throw fastify.httpErrors.badRequest(CONTACT_REQUIRED);
}
