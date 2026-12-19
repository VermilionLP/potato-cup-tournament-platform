// The log channel (DISCORD_LOG_CHANNEL): what the bot does, posted as short
// lines in a Discord channel the admins watch: the bot starting, every slash
// command and Ban / Pick click (who, what, ok or the error), every notice
// posted, and every warning it would print in its own log. Lines are
// gathered for a moment and sent together (one message per ~2 s at most),
// never @ anyone, and the console still gets everything.

import { sendToChannel } from './rest.js';

export const FLUSH_MS = 2_000;
const MAX_CHARS = 1_900; // under Discord's 2000 per message
const MAX_QUEUE = 200; // lines kept while Discord is unreachable

const stamp = (d) => {
  // Beijing time, like the site.
  const t = new Date(d.getTime() + 8 * 3600_000);
  return t.toISOString().slice(11, 19);
};

/**
 * A logger ({ info, warn }) that also posts to `channel`. `getBot()` returns
 * the online Discord bot or null (lines wait until it is back). Without a
 * channel it is the console alone.
 */
export function createChannelLog({ getBot, channel, logger = console, flushMs = FLUSH_MS, now = () => new Date(), send = sendToChannel }) {
  const queue = [];
  let timer = null;

  async function flush() {
    timer = null;
    const bot = getBot?.();
    if (!bot) {
      if (queue.length) timer = setTimeout(flush, flushMs * 5);
      return;
    }
    while (queue.length) {
      let text = '';
      while (queue.length && (text.length + queue[0].length + 1 <= MAX_CHARS || !text)) {
        text += `${text ? '\n' : ''}${queue.shift().slice(0, MAX_CHARS)}`;
      }
      try {
        await send(bot, channel, { content: text, allowed_mentions: { parse: [] } });
      } catch (err) {
        logger.warn?.(`[log channel] posting failed: ${err?.message || err}`);
        return; // these lines are dropped: a broken log channel must not pile up
      }
    }
  }

  function push(icon, text) {
    if (!channel) return;
    queue.push(`\`${stamp(now())}\` ${icon} ${text}`);
    if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
    if (!timer) timer = setTimeout(flush, flushMs);
  }

  return {
    channel,
    info(text) {
      logger.log?.(text);
      push('▫️', text);
    },
    warn(text) {
      logger.warn?.(text);
      push('⚠️', text);
    },
    /** Sends what is waiting now (tests, shutdown). */
    flush: () => {
      clearTimeout(timer);
      return flush();
    },
  };
}

/** "/report 2:1" as the user typed it, from a slash command session. */
export function commandLine(name, args = []) {
  const shown = args.filter((a) => a !== undefined && a !== null && a !== '').map(String);
  return `/${name}${shown.length ? ` ${shown.join(' ')}` : ''}`;
}

/** Who did it: a mention (shows the name, pings no one: allowed_mentions is empty). */
export const who = (session) => (session?.userId ? `<@${session.userId}>` : 'someone');
