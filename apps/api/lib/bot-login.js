// Signing in with QQ or Discord, through the bots (routes/login.js).
//
// The main server cannot reach Discord, and QQ's own sign-in needs an
// approved QQ Connect app, so the site does not use OAuth: it shows the
// visitor a 6-digit code, they send it to a bot (QQ: "登录 123456" to the
// official bot; Discord: /login 123456), and the bot tells the site who
// sent it (POST /bot/login with the openid it binds: QQ's openid or
// "discord-<user id>"). The browser that asked for the code keeps a secret
// and polls; when the account is bound to a player it gets a sign-in key
// for that player (axsuck.player_sessions, accepted like a device key). An
// account the site has not seen yet first picks or creates its player
// (finish): the account is then bound to it (axsuck.qq_bindings, the same
// binding the bots already use), so there is nothing else to bind.

import { DISCORD_PATTERN } from '@potato-cup/shared/contact.js';
import { DISCORD_OPENID_PREFIX } from './bot-notices.js';

export const LOGIN_CODE_MINUTES = 10;
// After the bot confirmed a code, the visitor has this long to finish.
export const LOGIN_FINISH_MINUTES = 15;
export const PLAYER_ID_MAX = 40; // LOGIN_MESSAGES.badId says 40

export const LOGIN_MESSAGES = {
  unknownCode: '登录码无效或已过期，请在网页上重新获取',
  badSecret: '这个登录码不是在这个浏览器上获取的',
  notConfirmed: '还没有收到机器人的确认',
  badId: "游戏昵称不能为空，最多 40 个字符，不能含换行等特殊字符",
  badFlag: '请选择国籍 / 地区',
  taken: '这个选手 ID 已经在别的设备或别的 QQ / Discord 账号上登录过。如果是你本人：在原来登录的设备上用 QQ / Discord 登录一次就会关联起来，或者联系管理员。',
};

/** 'qq' or 'discord' from the openid a bot passes. */
export function platformOf(openid) {
  return String(openid || '').startsWith(DISCORD_OPENID_PREFIX) ? 'discord' : 'qq';
}

/** The player ID typed at first sign-in (an in-game name), or null when unusable. */
export function cleanPlayerId(value) {
  const id = String(value ?? '').trim();
  if (!id || id.length > PLAYER_ID_MAX) return null;
  // No control characters (newlines, tabs, zero-width marks don't belong in a name).
  if (/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\ufeff]/.test(id)) return null;
  return id;
}

/**
 * What the bot tells the site about the sender (kept in login_codes.profile):
 * a Discord user name (it becomes the player's Discord contact when they
 * have none) and display name.
 */
export function cleanProfile(body = {}) {
  const out = {};
  const username = String(body.username ?? '').trim();
  if (DISCORD_PATTERN.test(username)) out.username = username;
  const name = String(body.name ?? '').trim().slice(0, 64);
  if (name && !/[\u0000-\u001f]/.test(name)) out.name = name;
  return out;
}

/**
 * Whether a first sign-in may take an existing player ID: `state` from
 * lib/player-key.js keyState for the request's key; `bound` whether a QQ /
 * Discord account is already bound to the player. A player who signed in
 * before (a key) can only be taken from a browser holding that key; an
 * account-bound one likewise. Open IDs are taken as before (trust on first
 * use). Returns '' or the reason.
 */
export function claimProblem({ state, bound }) {
  if (state?.bound || bound) return state?.bound && state.ok ? '' : LOGIN_MESSAGES.taken;
  return '';
}

/** A Discord user name for the player's contact, when they have none yet. */
export function contactFill(contact, profile, platform) {
  if (platform !== 'discord' || !profile?.username) return null;
  if (contact?.qq || contact?.discord) return null;
  return profile.username;
}
