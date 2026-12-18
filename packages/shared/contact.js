// Player contact (QQ number or Discord user name), kept in
// players.battle_tags as {"qq": "...", "discord": "..."} (a JSON string in
// the database). The server checks it when saving a profile and the site
// checks it in the profile and sign-up forms, with these same rules.

export const QQ_PATTERN = /^[1-9]\d{4,11}$/;
// Discord user names: 2-32 characters without spaces, "@", "#" or ":"; an
// old-style "#1234" discriminator is accepted too.
export const DISCORD_PATTERN = /^[^\s@#:]{2,32}(#\d{4})?$/;

function first(value) {
  if (Array.isArray(value)) value = value.find((v) => typeof v === 'string' && v.trim());
  return typeof value === 'string' ? value.trim() : '';
}

/** The battle_tags object from a stored value (string or object); {} when unreadable. */
export function contactTags(raw) {
  let tags = raw;
  if (typeof raw === 'string') {
    try {
      tags = JSON.parse(raw || '{}');
    } catch {
      tags = {};
    }
  }
  return tags && typeof tags === 'object' && !Array.isArray(tags) ? tags : {};
}

/** { qq, discord } from a battle_tags value (string or object). */
export function parseContact(raw) {
  const tags = contactTags(raw);
  return { qq: first(tags.qq), discord: first(tags.discord) };
}

/** First problem with the contact values, or '' when they are fine. */
export function contactProblem({ qq = '', discord = '' } = {}) {
  if (qq && !QQ_PATTERN.test(qq)) return 'QQ 号应为 5-12 位数字';
  if (discord && !DISCORD_PATTERN.test(discord)) return 'Discord 用户名应为 2-32 个字符，不含空格、@、# 和冒号';
  return '';
}
