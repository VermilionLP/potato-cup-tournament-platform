// The site's notices in the QQ group, posted by the official bot
// (QQ_GROUP_OPENID): startNoticeLoop (notices.js) offers each one here
// first, and the community bot, if there is one, posts what this could not.
//
// QQ lets a bot speak first in a group (主动消息) once the group's owner has
// switched on 「机器人主动在群聊内发言」 on its profile card: 20 messages a
// minute and 1000 a day per group. @s, pictures and buttons need a Markdown
// message; anything else goes as plain text. An @ takes the openid QQ gave
// this bot for the person, so only players who signed in or bound with it
// are @-ed (`mention_openids`, apps/api lib/bot-notices.js).
//
// A refused Markdown message is sent once more as plain text. When QQ says
// the bot may not speak (or not now), it stops trying for a while; a notice
// that is refused MAX_TRIES times is left alone, so it does not hold up the rest.

import { PICTURES, withTimeout } from './notices.js';
import { hearsClicks, noticeKeyboard, why, withImage } from './qq-buttons.js';

export const MAX_TRIES = 3;
const SEND_TIMEOUT_MS = 25_000;
/** QQ's codes: 主动消息 switched off by the group; too many of them. */
const NOT_ALLOWED = 40034105;
const TOO_MANY = 40034100;
const PAUSE_MS = { notAllowed: 10 * 60_000, tooMany: 60_000, trouble: 30_000 };

const codeOf = (err) => Number(err?.response?.data?.code ?? err?.response?.data?.err_code) || 0;
/** QQ answered no (as against no answer at all, or trouble on its side). */
const refused = (err) => err?.response?.status >= 400 && err.response.status < 500;

// Names are typed by players: none of them may become a QQ tag (an @) or Markdown.
const noTags = (text) => String(text).replace(/</g, '＜');
/** Plain text as Markdown that reads the same; each line a paragraph (QQ joins single line breaks). */
export const markdownOf = (text) => noTags(text)
  .replace(/[\\`*_~[\]]/g, '\\$&')
  .replace(/^(\s*)([#>+-])/gm, '$1\\$2')
  .replace(/\n+/g, '\n\n');
export const mentionTag = (openid) => `<qqbot-at-user id="${openid}" />`;

/**
 * (notice) => true when the official bot posted it, false when it is left to
 * the community bot. `getBot()`: the online official bot or null; `group`:
 * the group's openid; `cards`: the renderer, or null (text only).
 */
export function createOfficialPoster({ getBot, group, cards = null, logger = console, now = () => Date.now(), fetchImpl = fetch, timeoutMs = SEND_TIMEOUT_MS }) {
  let offUntil = 0;
  const failures = new Map(); // notice id -> times refused

  async function draw(notice, callback) {
    const picture = cards && notice.data ? PICTURES[notice.kind] : null;
    if (!picture?.when(notice.data)) return null;
    try {
      // (`button`: how the challenge card says to accept; the other cards take no third argument.)
      return { png: await cards[picture.card](notice.data, new Date(now()), callback ? 'tap' : 'fill'), alone: picture.alone };
    } catch (err) {
      logger.warn?.(`[official] #${notice.id}: drawing the ${notice.kind} picture failed, text only: ${err?.message || err}`);
      return null;
    }
  }

  async function post(bot, notice) {
    const callback = hearsClicks(bot);
    const send = (data) => bot.internal.sendMessage(group, data);
    const plain = () => send({ msg_type: 0, content: noTags(notice.text) });
    const keyboard = noticeKeyboard(notice, { callback });
    const mentions = notice.mention_openids || [];
    const card = await draw(notice, callback);
    if (!keyboard && !mentions.length && !card) return plain();
    const rich = (image = '') => send({
      msg_type: 2,
      markdown: {
        content: [mentions.map(mentionTag).join(' '), card?.alone ? '' : markdownOf(notice.text), image].filter(Boolean).join('\n\n'),
        ...(image ? { force_verify_image_resource: true } : {}),
      },
      ...(keyboard ? { keyboard } : {}),
    });
    try {
      return await (card ? withImage(bot, card.png, '卡片', rich, { logger, fetchImpl }) : rich());
    } catch (err) {
      if (!refused(err) || [NOT_ALLOWED, TOO_MANY].includes(codeOf(err))) throw err;
      logger.warn?.(`[official] #${notice.id} (${notice.kind}) refused, sending it as plain text: ${why(err)}`);
      return plain();
    }
  }

  return async (notice) => {
    const bot = getBot();
    if (!bot || now() < offUntil || (failures.get(notice.id) || 0) >= MAX_TRIES) return false;
    try {
      await withTimeout(post(bot, notice), timeoutMs, `no answer in ${timeoutMs / 1000} s`);
      failures.delete(notice.id);
      return true;
    } catch (err) {
      const code = codeOf(err);
      const pause = code === NOT_ALLOWED ? PAUSE_MS.notAllowed : code === TOO_MANY ? PAUSE_MS.tooMany : refused(err) ? 0 : PAUSE_MS.trouble;
      offUntil = now() + pause;
      if (!pause) failures.set(notice.id, (failures.get(notice.id) || 0) + 1);
      logger.warn?.(`[official] #${notice.id} (${notice.kind}) not sent${pause ? `, not trying again for ${pause / 1000} s` : ''}: ${why(err)}`);
      return false;
    }
  };
}
