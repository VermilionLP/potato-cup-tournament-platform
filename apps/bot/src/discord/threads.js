// One thread per match under the notice channel (DISCORD_NOTICE_CHANNEL):
// the match's notices (ready, Ban / Pick turn, score to confirm, lobby) go
// into its thread, the Ban / Pick turn as the board itself (picture and
// buttons), and the thread is archived and locked when the result comes.
// Threads are found again by name ("#<match id> · A vs B") after a restart:
// no state is kept on disk.

import { boardPicture } from './bpcard.js';
import { pings, noticePayload } from './text.js';
import { sendToChannel, patch } from './rest.js';

/** Notices that live in the match's thread. */
export const THREAD_KINDS = new Set(['ready', 'ban', 'confirm', 'lobby']);

export const threadPrefix = (matchId) => `#${matchId} ·`;
/** "#123 · Alice vs Bob" (Discord allows 100 characters). */
export const threadName = (m) => `${threadPrefix(m.match_id)} ${m.a} vs ${m.b}`.slice(0, 100);

/** The match a notice is about, or null. */
/** The match id of a thread called "#123 · Alice vs Bob", or null. */
export function matchOfThreadName(name) {
  const m = String(name || '').match(/^#(\d{1,9}) ·/);
  return m ? Number(m[1]) : null;
}
export const matchOf = (notice) => notice?.match_id ?? notice?.items?.find((x) => x?.match_id)?.match_id ?? null;

/** The thread of match `matchId` in a list of channels from Discord, or null. */
export function pickThread(threads, channel, matchId) {
  const prefix = threadPrefix(matchId);
  return (threads || []).find((t) => String(t.parent_id) === String(channel) && String(t.name || '').startsWith(`${prefix} `)) || null;
}

export function createThreads({ site, channel, publicUrl, render = null, logger = console, send = sendToChannel }) {
  const known = new Map(); // match id -> thread id
  let guildId = null;

  async function guildOf(bot) {
    if (!guildId) guildId = (await bot.http.get(`/channels/${channel}`))?.guild_id || null;
    return guildId;
  }

  /** The match's thread id (open or archived), or null. */
  async function find(bot, matchId) {
    if (known.has(matchId)) return known.get(matchId);
    const guild = await guildOf(bot);
    const active = guild ? await bot.http.get(`/guilds/${guild}/threads/active`) : null;
    let t = pickThread(active?.threads, channel, matchId);
    if (!t) {
      const old = await bot.http.get(`/channels/${channel}/threads/archived/public?limit=100`).catch(() => null);
      t = pickThread(old?.threads, channel, matchId);
    }
    if (t) known.set(matchId, t.id);
    return t?.id || null;
  }

  /** The match's thread, created (with a starter line in the channel) when missing; null once the match is over. */
  async function open(bot, matchId) {
    const id = await find(bot, matchId);
    if (id) return id;
    let m;
    try {
      m = await site.openMatch(matchId);
    } catch (err) {
      if (err?.status === 404) return null; // played already: no thread
      throw err;
    }
    const starter = await send(bot, channel, {
      content: `⚔️ **${m.a}** vs **${m.b}** · ${m.event}\n${m.banpick ? 'Ban / Pick and everything' : 'Everything'} about this match: in the thread below.`,
      allowed_mentions: { parse: [] },
    });
    const thread = await bot.http.post(`/channels/${channel}/messages/${starter.id}/threads`, {
      name: threadName(m),
      auto_archive_duration: 1440,
    });
    known.set(matchId, thread.id);
    logger.info?.(`Thread <#${thread.id}> opened for match #${matchId}`);
    return thread.id;
  }

  /**
   * Posts a match notice in its thread. Returns the thread id, or null when
   * the notice is not for a thread (the caller posts it in the channel).
   */
  async function post(bot, notice) {
    const matchId = matchOf(notice);
    if (!matchId || !THREAD_KINDS.has(notice.kind)) return null;
    const thread = await open(bot, matchId);
    if (!thread) return null;
    let payload = noticePayload(notice, publicUrl);
    if (notice.kind === 'ban') {
      // The board itself: whose turn it is is on the picture, the buttons act for whoever clicks.
      const board = await site.banpickBoard(matchId).catch((err) => {
        logger.warn?.(`[threads] board of match #${matchId}: ${err?.message || err}`);
        return null;
      });
      if (board) payload = { ...(await boardPicture(board, { publicUrl, render, logger })), ...pings(notice.mentions) };
    }
    await send(bot, thread, payload);
    return thread;
  }

  /** After the result: a last line, then the thread is archived and locked. */
  async function close(bot, matchId, where = null, note = null) {
    const thread = await find(bot, matchId);
    if (!thread) return false;
    await send(bot, thread, {
      content: note || `🏁 Match over.${where ? ` The result is in <#${where}>.` : ''} This thread is now closed.`,
      allowed_mentions: { parse: [] },
    }).catch(() => {});
    try {
      await patch(bot.http, `/channels/${thread}`, { archived: true, locked: true });
    } catch (err) {
      // Locking needs Manage Threads: archive at least.
      logger.warn?.(`[threads] locking <#${thread}> failed (${err?.message || err}), archiving only`);
      await patch(bot.http, `/channels/${thread}`, { archived: true });
    }
    known.delete(matchId);
    logger.info?.(`Thread <#${thread}> closed (match #${matchId} over)`);
    return true;
  }

  return { post, close, find, open };
}
