// Potato Cup bots: one Koishi process that runs the official QQ bot
// (answers when @ed, posts the group's notices), the community NapCat bot
// (posts the notices the official bot cannot; optional) and
// the Discord bot (both: commands and notices). Each adapter starts only
// when its credentials are in apps/bot/.env, so any bot can be brought up
// on its own; the Discord bot runs on its own server outside the mainland
// (DISCORD_* only, SITE_API_URL = the site's https address). Both talk to the website only
// through its API; this process stores nothing.

import { createRequire } from 'node:module';
import dotenv from 'dotenv';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readConfig } from './config.js';
import { allowSession } from './filters.js';
import { createSite, pingSite } from './site.js';
import { registerCommands } from './commands.js';
import { createRenderer } from './cards.js';
import { startNoticeLoop } from './notices.js';
import { guardInteractions } from './qq-buttons.js';
import { createGroupsPoster } from './official-notices.js';
import { registerDiscord } from './discord/commands.js';
import { noticePayload } from './discord/text.js';
import { sendToChannel } from './discord/rest.js';
import { duelPayload } from './discord/duel.js';
import { resultImagePayload } from './discord/result-image.js';
import { createChannelLog } from './discord/log.js';
import { createThreads, matchOf } from './discord/threads.js';
import { challengeCard, dayPayload, expireCardLater, withRolePing } from './discord/ladder.js';
import { applyRole } from './discord/roles.js';

// Koishi's ESM build fails to load on Node 22 (@koishijs/loader), and the
// adapters require() the CommonJS build: load everything through require so
// the app and its adapters share one Koishi instance.
const require = createRequire(import.meta.url);
const { Context, h, Universal } = require('koishi');
const HttpService = require('@koishijs/plugin-http').default;
const QQAdapter = require('@koishijs/plugin-adapter-qq').default ?? require('@koishijs/plugin-adapter-qq');
const OneBotAdapter = require('koishi-plugin-adapter-onebot').default ?? require('koishi-plugin-adapter-onebot');
const DiscordAdapter = require('@koishijs/plugin-adapter-discord').default ?? require('@koishijs/plugin-adapter-discord');

// A failed background call (e.g. registering slash commands) is logged, not fatal.
process.on('unhandledRejection', (err) => console.error(`[bot] unhandled: ${err?.stack || err}`));

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: join(__dirname, '..', '.env'), quiet: true });

const config = readConfig(process.env);
if (config.problems.length > 0) {
  for (const problem of config.problems) console.error(`[bot] ${problem}`);
  process.exit(1);
}

// Commands work with or without a leading "/": QQ's command menu (typing /
// in a chat) sends "/赛程", people type "赛程".
const app = new Context({ prefix: ['', '/'] });
// ctx.http: both adapters wait for it (the Koishi CLI adds it; a bare app does not).
app.plugin(HttpService);

if (config.qq) {
  app.plugin(QQAdapter, {
    id: config.qq.appId,
    secret: config.qq.appSecret,
    type: 'private',
    sandbox: config.qq.sandbox,
    intents: config.qq.intents,
    protocol: 'websocket',
  });
  // Runs before the bot connects: without the button intent if QQ refuses it, never offline for it.
  app.on('ready', () => {
    const bot = app.bots.find((b) => b.platform === 'qq' && b.adapter);
    if (bot) guardInteractions(bot);
  });
}

if (config.onebot) {
  app.plugin(OneBotAdapter, {
    selfId: config.onebot.selfId,
    token: config.onebot.token,
    protocol: 'ws',
    endpoint: config.onebot.endpoint,
  });
}

if (config.discord) {
  app.plugin(DiscordAdapter, {
    token: config.discord.token,
    intents: config.discord.intents,
    slash: config.discord.slash,
  });
}

// Runs before every command: the community bot only works in the groups
// listed in ONEBOT_GROUPS and never answers private messages.
app.middleware((session, next) => (allowSession(session, config) ? next() : undefined), true);

// Setup check: proves the message path (QQ -> bot -> website -> QQ) works.
// (The Discord bot has its own /status, src/discord/commands.js.)
if (config.qq || config.onebot) {
  app.command('状态', '检查机器人和网站是否连通')
    .alias('status')
    .action(async ({ session }) => {
      const site = await pingSite(config.siteUrl);
      const who = session.platform === 'qq' ? '官方机器人' : '社区机器人';
      // The id QQ_GROUP_OPENID wants (only the official bot can use it).
      const group = session.platform === 'qq' && !session.isDirect ? `\n本群 openid：${session.channelId}` : '';
      return `${who}在线。网站 API：${site.ok ? '正常' : `无法连接（${site.error}）`}${group}`;
    });
}

let discordLog = null;
if (config.botToken) {
  const site = createSite({ siteUrl: config.siteUrl, botToken: config.botToken });
  // Picture cards (the official bot's replies, the community bot's results
  // post); text if the renderer cannot start.
  let pictures = null;
  // (The Discord bot draws its own English cards, src/discord/cards.js, with the same renderer.)
  if (config.qq || config.onebot || config.discord) {
    try {
      pictures = { cards: createRenderer({ siteHost: config.siteHost, siteUrl: config.siteUrl }), h };
    } catch (err) {
      console.warn(`[bot] picture cards are off: ${err?.message || err}`);
    }
  }
  if (config.qq) registerCommands(app, site, console, pictures);
  // The site's public address for links in the Discord embeds.
  const publicUrl = `https://${config.siteHost}`;
  const discordBot = () => app.bots.find((b) => b.platform === 'discord' && b.status === Universal.Status.ONLINE) || null;
  // The log channel (DISCORD_LOG_CHANNEL): commands, clicks, notices and warnings; the console alone without one.
  discordLog = config.discord ? createChannelLog({ getBot: discordBot, channel: config.discord.logChannel }) : null;
  if (config.discord) {
    registerDiscord(app, { site, siteUrl: config.siteUrl, publicUrl, render: pictures?.cards.render || null, logger: discordLog, ladderRole: config.discord.ladderRole });
  }
  // The QQ group's notices: the official bot posts them (QQ_GROUP_OPENID), the community bot what it cannot.
  if (config.onebot || config.qq?.groups.length) {
    // The online OneBot bot, or null while NapCat is down or logging in, or without one.
    const getBot = () => app.bots.find((b) => b.platform === 'onebot' && b.status === Universal.Status.ONLINE) || null;
    const officialBot = () => app.bots.find((b) => b.platform === 'qq' && b.adapter && b.status === Universal.Status.ONLINE) || null;
    const first = config.qq?.groups.length ? createGroupsPoster({ getBot: officialBot, groups: config.qq.groups, cards: pictures?.cards || null }) : null;
    startNoticeLoop({ site, getBot, groupId: config.onebot?.noticeGroup, h, cards: pictures?.cards || null, first });
  }
  if (config.discord?.noticeChannel) {
    const getBot = discordBot;
    const { noticeChannel: channel, logChannel, resultChannel, ladderChannel } = config.discord;
    const render = pictures?.cards.render || null;
    const matchThreads = (where) => (config.discord.matchThreads ? createThreads({ site, channel: where, publicUrl, render, logger: discordLog }) : null);
    const eventThreads = matchThreads(channel);
    // Ranked ladder matches get their threads (and results) in the ladder channel when there is one.
    const ladderThreads = ladderChannel ? matchThreads(ladderChannel) : eventThreads;
    const isLadder = (notice) => String(notice.tournament_id || '').startsWith('ladder-') || String(notice.kind).startsWith('ladder_');
    // Where a notice goes: admin alerts to the log channel, results and final
    // standings to the result channel, a match's notices to its thread.
    const channelOf = (notice) => {
      const { kind } = notice;
      if (kind === 'admin' && logChannel) return logChannel;
      if (isLadder(notice) && ladderChannel) return ladderChannel;
      if ((kind === 'result' || kind === 'final') && resultChannel) return resultChannel;
      return channel;
    };
    startNoticeLoop({
      site, getBot, groupId: channel, h, platform: 'discord', pauseFor: () => 1000, logger: discordLog,
      post: async (notice) => {
        const bot = getBot();
        const ids = (notice.ids || [notice.id]).filter(Boolean).join(',');
        const threads = isLadder(notice) ? ladderThreads : eventThreads;
        if (threads) {
          try {
            const thread = await threads.post(bot, notice);
            if (thread) {
              discordLog.info(`Notice #${ids} (${notice.kind}) posted in <#${thread}>`);
              return thread;
            }
          } catch (err) {
            discordLog.warn(`[threads] notice #${ids} (${notice.kind}): ${err?.message || err}; posting in the channel`);
          }
        }
        // Registered for (or withdrew from) an event: its type's role, given or taken back. Nothing is posted.
        if (notice.kind === 'discord_role') {
          const done = await applyRole(bot, { notice, channel, roles: config.discord.eventRoles, logger: discordLog });
          return done || true;
        }
        // A ranked challenge posted in the QQ group: the same card as /queue, Accept works here too.
        if (notice.kind === 'ladder_challenge' && notice.items?.[0]) {
          const c = notice.items[0];
          const to = channelOf(notice);
          const sent = await sendToChannel(bot, to, withRolePing(challengeCard(c, publicUrl), c, config.discord.ladderRole));
          expireCardLater({ site, bot, channelId: sent?.channel_id || to, messageId: sent?.id, challenge: c, publicUrl, logger: discordLog });
          discordLog.info(`Notice #${ids} (QQ challenge #${c.id}) posted in <#${to}>`);
          return sent;
        }
        const base = notice.kind === 'ladder_day' && notice.items?.[0]
          ? dayPayload(notice.items[0], publicUrl, config.discord.ladderRole)
          : noticePayload(notice, publicUrl);
        // Results as duel cards (discord/duel.js) and final standings as the
        // site's results image (discord/result-image.js) when they can be drawn, else the ordinary card.
        const drawn = notice.kind === 'result' ? await duelPayload(notice, base, { site, render, bot, publicUrl })
          : notice.kind === 'final' ? await resultImagePayload(notice, base, { render, logger: discordLog })
            : null;
        const to = channelOf(notice);
        const sent = await sendToChannel(bot, to, drawn || base);
        discordLog.info(`Notice #${ids} (${notice.kind}) posted in <#${to}>`);
        // The match is over: close its thread.
        if (threads && notice.kind === 'result' && matchOf(notice)) {
          await threads.close(bot, matchOf(notice), to).catch((err) => discordLog.warn(`[threads] closing match #${matchOf(notice)}: ${err?.message || err}`));
        }
        // A ladder match called off: its thread closes too.
        if (threads && notice.kind === 'ladder_cancel' && matchOf(notice)) {
          await threads.close(bot, matchOf(notice), to, '🚫 Match called off, not scored. This thread is now closed.')
            .catch((err) => discordLog.warn(`[threads] closing match #${matchOf(notice)}: ${err?.message || err}`));
        }
        return sent;
      },
    });
  }
} else {
  console.warn('[bot] BOT_TOKEN is not set: group notices and the official bot\'s commands are off (only 状态 works).');
}

await app.start();
console.log(`[bot] started: ${[
  config.qq && `official QQ bot${config.qq.groups.length ? ` (notices to ${config.qq.groups.length} group${config.qq.groups.length > 1 ? 's' : ''})` : ''}`,
  config.onebot && `community bot (${config.qq?.groups.length ? 'stands in for notices' : 'notices'} to ${config.onebot.noticeGroup})`,
  config.discord && `Discord bot (${config.discord.noticeChannel ? `notices to channel ${config.discord.noticeChannel}` : 'no notice channel'})`,
].filter(Boolean).join(', ')}`);
// The log channel says the bot (re)started: a restart in the middle of a match shows there.
discordLog?.info(`Bot started (${config.discord.noticeChannel ? `notices to <#${config.discord.noticeChannel}>` : 'no notice channel'}).`);
