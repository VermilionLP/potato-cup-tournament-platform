import { QQ_INTERACTION } from './qq-buttons.js';

/** QQ gateway intent: GROUP_AT_MESSAGE_CREATE + C2C_MESSAGE_CREATE. */
export const QQ_USER_MESSAGE = 1 << 25;
/**
 * Discord gateway intents: GUILDS (1 << 0), GUILD_MESSAGES (1 << 9) and
 * DIRECT_MESSAGES (1 << 12). No privileged intent (MESSAGE_CONTENT,
 * GUILD_MEMBERS): Discord still gives the text of messages that @ the bot
 * and of private messages, and slash commands need none, so nothing has to
 * be switched on in the Developer Portal.
 */
export const DISCORD_INTENTS = (1 << 0) | (1 << 9) | (1 << 12);
const SNOWFLAKE = /^\d{17,20}$/;

// Reads the bot settings from environment variables (apps/bot/.env). Pure,
// so it can be tested without starting Koishi.

/**
 * @returns {{ qq: object|null, onebot: object|null, siteUrl: string, problems: string[] }}
 * `problems` lists what stops the process from starting.
 */
export function readConfig(env) {
  const problems = [];

  let qq = null;
  if (env.QQ_APP_ID || env.QQ_APP_SECRET) {
    if (!env.QQ_APP_ID || !env.QQ_APP_SECRET) {
      problems.push('QQ_APP_ID and QQ_APP_SECRET must be set together (official QQ bot).');
    } else {
      qq = {
        appId: env.QQ_APP_ID.trim(),
        appSecret: env.QQ_APP_SECRET.trim(),
        // The new QQ bot console (q.qq.com, 2026) has no sandbox: an
        // unpublished bot is limited by its 服务范围 instead.
        sandbox: env.QQ_SANDBOX === 'true',
        // The group's openid (状态 in the group shows it): this bot posts the
        // site's notices there, with buttons (official-notices.js); the
        // community bot only what it cannot. Empty: the community bot posts all.
        // Several, comma separated: the first is the main group, the others get the same notices (admin alerts stay in the main one).
        groups: [...new Set((env.QQ_GROUP_OPENID || '').split(/[,\s]+/).filter(Boolean))],
        // Events to receive. Default USER_MESSAGE (1 << 25): group messages
        // that @ the bot and private (C2C) messages, and INTERACTION
        // (1 << 26): taps on the cards' buttons, dropped again when QQ does
        // not allow it (qq-buttons.js guardInteractions). Without intents
        // the gateway answers "invalid intents".
        intents: Number(env.QQ_INTENTS) || (QQ_USER_MESSAGE | QQ_INTERACTION),
      };
    }
  }

  let onebot = null;
  if (env.ONEBOT_SELF_ID || env.ONEBOT_TOKEN) {
    if (!/^\d{5,12}$/.test(env.ONEBOT_SELF_ID || '')) {
      problems.push('ONEBOT_SELF_ID must be the community bot account\'s QQ number.');
    } else if (!env.ONEBOT_TOKEN) {
      problems.push('ONEBOT_TOKEN is required (the token set on NapCat\'s WebSocket server).');
    } else {
      const groups = (env.ONEBOT_GROUPS || '').split(',').map((s) => s.trim()).filter(Boolean);
      if (groups.length === 0) problems.push('ONEBOT_GROUPS must list at least one group number.');
      const noticeGroup = (env.ONEBOT_NOTICE_GROUP || groups[0] || '').trim();
      if (noticeGroup && !groups.includes(noticeGroup)) problems.push('ONEBOT_NOTICE_GROUP must be one of ONEBOT_GROUPS.');
      onebot = {
        noticeGroup,
        selfId: env.ONEBOT_SELF_ID,
        token: env.ONEBOT_TOKEN,
        endpoint: env.ONEBOT_ENDPOINT || 'ws://127.0.0.1:3001',
        groups: new Set(groups),
      };
    }
  }

  // Discord bot: runs on a server that can reach Discord (not the mainland
  // site server) and calls the site over HTTPS (SITE_API_URL).
  let discord = null;
  if (env.DISCORD_TOKEN || env.DISCORD_NOTICE_CHANNEL) {
    const channel = (env.DISCORD_NOTICE_CHANNEL || '').trim();
    const logChannel = (env.DISCORD_LOG_CHANNEL || '').trim();
    const resultChannel = (env.DISCORD_RESULT_CHANNEL || '').trim();
    const ladderChannel = (env.DISCORD_LADDER_CHANNEL || '').trim();
    const ladderRole = (env.DISCORD_LADDER_ROLE || '').trim();
    const eventRoles = parseEventRoles(env.DISCORD_EVENT_ROLES);
    if (!env.DISCORD_TOKEN?.trim()) {
      problems.push('DISCORD_TOKEN is required (Developer Portal -> your application -> Bot -> Reset Token).');
    } else if (channel && !SNOWFLAKE.test(channel)) {
      problems.push('DISCORD_NOTICE_CHANNEL must be a channel ID (a long number: right-click the channel -> Copy Channel ID).');
    } else if (logChannel && !SNOWFLAKE.test(logChannel)) {
      problems.push('DISCORD_LOG_CHANNEL must be a channel ID (a long number: right-click the channel -> Copy Channel ID).');
    } else if (resultChannel && !SNOWFLAKE.test(resultChannel)) {
      problems.push('DISCORD_RESULT_CHANNEL must be a channel ID (a long number: right-click the channel -> Copy Channel ID).');
    } else if (ladderChannel && !SNOWFLAKE.test(ladderChannel)) {
      problems.push('DISCORD_LADDER_CHANNEL must be a channel ID (a long number: right-click the channel -> Copy Channel ID).');
    } else if (ladderRole && !SNOWFLAKE.test(ladderRole)) {
      problems.push('DISCORD_LADDER_ROLE must be a role ID (Server Settings -> Roles -> right-click the role -> Copy Role ID).');
    } else if (eventRoles.problem) {
      problems.push(eventRoles.problem);
    } else {
      discord = {
        token: env.DISCORD_TOKEN.trim(),
        // Empty: the bot answers commands but posts no notices.
        noticeChannel: channel || null,
        // Empty: no log channel (the console log only). Admin alerts go here instead of the notice channel.
        logChannel: logChannel || null,
        // Empty: results and final standings go to the notice channel.
        resultChannel: resultChannel || null,
        // Empty: the ranked ladder's vehicle of the day goes to the notice channel.
        ladderChannel: ladderChannel || null,
        // Empty: ranked challenges ping nobody. Else this role is @-ed on each new one.
        ladderRole: ladderRole || null,
        // Event type -> role ID: given to a player who registers for an event of that type.
        eventRoles: eventRoles.roles,
        // A thread per match under the notice channel (discord/threads.js) unless DISCORD_MATCH_THREADS=false.
        matchThreads: env.DISCORD_MATCH_THREADS !== 'false',
        intents: Number(env.DISCORD_INTENTS) || DISCORD_INTENTS,
        // Slash commands (/赛程 ...) are registered unless DISCORD_SLASH=false.
        slash: env.DISCORD_SLASH !== 'false',
      };
    }
  }

  // The Discord bot has its own (English) commands, some with the same
  // words as the QQ bots' aliases: it runs in a process of its own.
  if (discord && (qq || onebot)) {
    problems.push('Run the Discord bot on its own: leave QQ_* and ONEBOT_* empty in this .env (the QQ bots run on the site\'s server).');
  }

  if (!qq && !onebot && !discord && problems.length === 0) {
    problems.push('No bot is configured: fill in apps/bot/.env (see .env.example).');
  }

  // BOT_TOKEN opens the site's /api/bot routes: notices for the community
  // bot, bindings and schedules for the official bot. Without it only the
  // 状态 check works.
  const botToken = (env.BOT_TOKEN || '').trim() || null;

  // The site's public address, printed on the cards ("potatocup-warthunder.com").
  const siteHost = String(env.SITE_PUBLIC_URL || 'https://potatocup-warthunder.com')
    .trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');

  return { qq, onebot, discord, botToken, siteUrl: (env.SITE_API_URL || 'http://127.0.0.1:3100').replace(/\/+$/, ''), siteHost, problems };
}

/**
 * DISCORD_EVENT_ROLES: "prop=<role id>,legacy-jet=<role id>,proleague=<role id>"
 * -> { roles: { prop: '…', … } } or { problem }.
 */
export function parseEventRoles(value) {
  const roles = {};
  for (const part of String(value || '').split(/[,;\s]+/).filter(Boolean)) {
    const m = /^([a-z][a-z-]*)[=:](\d{17,20})$/.exec(part.trim());
    if (!m) return { roles: {}, problem: `DISCORD_EVENT_ROLES: "${part}" should look like prop=123456789012345678 (event type = role ID).` };
    roles[m[1]] = m[2];
  }
  return { roles };
}
