// Buttons under the official QQ bot's picture cards. QQ only shows buttons
// under a Markdown message, so the card is uploaded to QQ's image store
// (/v2/media-images, no public address needed), put in a Markdown message as
// qqbot-media://…, and deleted from the store once sent (QQ keeps its own
// copy for the message; a bot may store 100 images).
//
// Two kinds of button:
//   callback  one tap: QQ sends the bot INTERACTION_CREATE. Needs the
//             INTERACTION intent; QQ closes the whole connection when a bot
//             asks for an intent it may not have, so guardInteractions takes
//             it out again and the bot carries on without it.
//   command   without that intent: the tap puts "@bot 接受 12" in the input
//             box and the player sends it (QQ sends by itself only in private
//             chats).
//
// Whatever goes wrong, sendCard returns false and the caller sends the plain
// picture card, as before; after a failure buttons are not tried again for
// RETRY_MS, so a bot that may not send them does not slow every reply down.

import { createHash } from 'node:crypto';
import { withTimeout } from './notices.js';

/** QQ gateway intent for button clicks (INTERACTION_CREATE). */
export const QQ_INTERACTION = 1 << 26;
export const RETRY_MS = 10 * 60_000;
const CALL_TIMEOUT_MS = 10_000;
const SEND_TIMEOUT_MS = 25_000;
/** Taps on the same button by the same person within this time count once. */
const REPEAT_MS = 10_000;
/** Gateway close codes: invalid intents, intents not allowed. */
const BAD_INTENTS = new Set([4013, 4014]);

const hash = (name, data) => createHash(name).update(data).digest('hex');

/** QQ's own words for a refused request. */
const why = (err) => {
  const data = err?.response?.data;
  return data?.message ? `${data.message} (${data.code ?? data.err_code ?? err.response.status})` : String(err?.message || err).slice(0, 200);
};

/** The size of a PNG, from its header. */
export function pngSize(png) {
  const b = Buffer.from(png.buffer, png.byteOffset, png.byteLength);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const ACCEPT = /^ladder:accept:(\d{1,9})$/;

/** The challenge a click on 接受挑战 is about, or null for any other button. */
export function acceptedId(data) {
  return ACCEPT.exec(String(data || ''))?.[1] || null;
}

/** The keyboard under an open challenge: 接受挑战 (a practice lobby: 加入练习). */
export function acceptKeyboard(challenge, { callback = true } = {}) {
  const command = `接受 ${challenge.id}`;
  const label = challenge.kind === 'practice' ? '加入练习' : '接受挑战';
  return {
    content: {
      rows: [{
        buttons: [{
          id: 'accept',
          render_data: { label, visited_label: label, style: 1 },
          action: {
            type: callback ? 1 : 2,
            permission: { type: 2 },
            data: callback ? `ladder:accept:${challenge.id}` : command,
            unsupport_tips: `请 @我 发送「${command}」`,
          },
        }],
      }],
    },
  };
}

/** Uploads a PNG to the bot's image store: { id, url } (url: qqbot-media://…, for Markdown). */
export async function uploadImage(http, png, { name = 'card.png', fetchImpl = fetch } = {}) {
  const type = 'image/png';
  const call = (path, data) => http(path, { method: 'POST', data, timeout: CALL_TIMEOUT_MS }).then((res) => res.data);
  const job = await call('/v2/media-images/prepare', {
    file_name: name, file_size: png.length, content_type: type, md5: hash('md5', png), sha1: hash('sha1', png),
  });
  const put = await fetchImpl(job.presigned_url, {
    method: 'PUT', headers: { 'content-type': type }, body: png, signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (!put.ok) throw new Error(`image upload: HTTP ${put.status}`);
  const etag = String(put.headers.get('etag') || '').replace(/^W\/|"/g, '');
  const done = await call('/v2/media-images/complete', { upload_id: job.upload_id, md5: etag || hash('md5', png) });
  if (!done?.url) throw new Error('image upload: no reference in the answer');
  return { id: done.image_id, url: done.url };
}

/** Sends cards with buttons; one per process (it remembers a failure for RETRY_MS). */
export function createButtonSender({ logger = console, now = () => Date.now(), fetchImpl = fetch, timeoutMs = SEND_TIMEOUT_MS } = {}) {
  let offUntil = 0;

  async function send(session, png, keyboard, alt) {
    const { bot } = session;
    const image = await uploadImage(bot.http, png, { fetchImpl });
    try {
      // Drawn at twice its size.
      const { width, height } = pngSize(png);
      // The adapter counts the replies to a message in session.seq: a second one with the same number is refused.
      // Without a message to reply to, the bot speaks first (主动消息: 20 a minute, 1000 a day per group).
      if (session.messageId) session.seq = (session.seq || 0) + 1;
      await bot.internal.sendMessage(session.channelId, {
        msg_type: 2,
        // force_verify_image_resource: an error (and the plain card) rather than a message with a broken picture.
        markdown: { content: `![${alt} #${Math.round(width / 2)}px #${Math.round(height / 2)}px](${image.url})`, force_verify_image_resource: true },
        keyboard,
        msg_id: session.messageId,
        msg_seq: session.seq,
      });
    } finally {
      bot.http(`/v2/media-images/${encodeURIComponent(image.id)}/delete`, { method: 'DELETE', timeout: CALL_TIMEOUT_MS })
        .catch((err) => logger.warn?.(`[buttons] deleting image ${image.id} failed: ${why(err)}`));
    }
  }

  return {
    /** No failure in the last RETRY_MS. */
    ready: () => now() >= offUntil,
    /** Whether to try: the official bot, in a group (the poster is alone in a private chat), no recent failure. */
    usable: (session) => session?.platform === 'qq' && !session.isDirect && Boolean(session.messageId) && now() >= offUntil,
    /** True when the card went out with its buttons; false: send it without. */
    async sendCard(session, png, keyboard, alt = '卡片') {
      try {
        await withTimeout(send(session, png, keyboard, alt), timeoutMs, `no answer in ${timeoutMs / 1000} s`);
        return true;
      } catch (err) {
        offUntil = now() + RETRY_MS;
        logger.warn?.(`[buttons] card with buttons not sent, plain cards for ${RETRY_MS / 60_000} minutes: ${why(err)}`);
        return false;
      }
    },
  };
}

/** Whether the bot is getting button clicks (its connection has the INTERACTION intent). */
export const hearsClicks = (bot) => Boolean((bot?.config?.intents ?? 0) & QQ_INTERACTION);

/**
 * Posts a challenge from Discord in the QQ group as the official bot, with
 * the button (the community bot cannot send any): (notice) => true when it
 * went out, false when the community bot should post its plain card.
 * `getBot()`: the online official bot or null; `group`: the group's openid
 * (QQ_GROUP_OPENID). Its own `buttons`: a bot that may not speak first can
 * still answer with buttons.
 */
export function createChallengePoster({ getBot, group, cards, logger = console, buttons = createButtonSender({ logger }) }) {
  return async (notice) => {
    const c = notice.data;
    if (notice.kind !== 'ladder_challenge' || !c?.id || !buttons.ready()) return false;
    const bot = getBot();
    if (!bot) return false;
    const callback = hearsClicks(bot);
    const png = await cards.ladderChallenge(c, new Date(), callback ? 'tap' : 'fill');
    return buttons.sendCard({ bot, channelId: group }, png, acceptKeyboard(c, { callback }), c.kind === 'practice' ? '练习房' : '排位挑战');
  };
}

/**
 * Keeps the bot online when QQ does not allow it the INTERACTION intent: a
 * connection refused for its intents, or closed twice in a row before it was
 * ready, is made again without it (the adapter reads config.intents each
 * time it signs in). `bot`: the adapter's QQ bot, before it connects.
 */
export function guardInteractions(bot, logger = console) {
  const { adapter } = bot;
  const accept = adapter.accept;
  let failed = 0;
  adapter.accept = function guarded(socket) {
    let ready = false;
    socket.addEventListener('message', ({ data }) => {
      if (ready) return;
      try {
        ready = ['READY', 'RESUMED'].includes(JSON.parse(String(data)).t);
      } catch { /* not ours to report */ }
      if (ready) failed = 0;
    });
    socket.addEventListener('close', ({ code }) => {
      if (ready || !hearsClicks(bot)) return;
      failed += 1;
      if (!BAD_INTENTS.has(code) && failed < 2) return;
      bot.config.intents &= ~QQ_INTERACTION;
      logger.warn?.(`[buttons] QQ closed the connection (${code}) with the button-click intent on: going on without it, 接受挑战 fills in the command instead.`);
    });
    return accept.call(this, socket);
  };
}

/** Drops repeated taps: true the first time a key is seen in REPEAT_MS. */
export function tapFilter(now = () => Date.now()) {
  const seen = new Map();
  return (key) => {
    const t = now();
    for (const [k, at] of seen) if (t - at >= REPEAT_MS) seen.delete(k);
    if (seen.has(key)) return false;
    seen.set(key, t);
    return true;
  };
}
