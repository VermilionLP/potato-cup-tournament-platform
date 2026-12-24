// The Discord bot's commands, in English: slash commands (/schedule …) and
// the same words after an @ of the bot. Every reply is an embed (text.js);
// Ban / Pick is a board with buttons (banpick.js). Who is asking is the
// Discord user, bound to a player as "discord-<user id>" with the site's
// binding code. With a renderer, every titled embed is sent as a picture
// card (cards.js) with the same buttons. Only registered when the process
// runs the Discord bot alone (the QQ bots' commands use some of the same
// English words).

import { attemptLimiter } from '../commands.js';
import { findPlayer, parseScore, pickEvent } from '../format.js';
import { pingSite } from '../site.js';
import { inputOf, parseButton } from './banpick.js';
import { pictured } from './cards.js';
import { boardPicture } from './bpcard.js';
import { matchOfThreadName } from './threads.js';
import { commandLine, who } from './log.js';
import { errorText, followUp, interactionOf, reply, usePictures, useRestLog } from './rest.js';
import { PING_BUTTON, acceptedPing, challengeCard, expireCardLater, parseLadderButton, seasonPayload, togglePingRole, withRolePing } from './ladder.js';
import { ladderPictured } from './ladder-card.js';
import {
  COLORS, NOT_BOUND, answeredText, badgesEmbed, checkedInText, en, failed, headToHeadEmbed, helpEmbed, ladderEmbed, openEventsEmbed,
  pointsEmbed, recapEmbed, registeredText, reportedText, resolveLookup, scheduleEmbed, statsEmbed, topEmbed,
} from './text.js';

/** The id the site binds for a Discord user. */
export const discordKey = (session) => `discord-${session.userId}`;

// A click for the log: "ban Tier I", "drawVehicle -> M4A1".
function clickText(click, before, after) {
  const target = click.index != null ? before.groups?.[click.index]?.group : null;
  const result = /^draw|^remove/.test(click.action) ? after.vehicle || after.group : null;
  return [click.action, target && en(target), result && `-> ${en(result)}`].filter(Boolean).join(' ');
}

const note = (text, color = COLORS.brand) => ({ embeds: [{ color, description: text }] });
const oops = (text) => note(text, COLORS.loss);

/**
 * Registers the commands and the Ban / Pick buttons on `ctx` (the app).
 * `site` from createSite, `siteUrl` the site's API address (for /status),
 * `publicUrl` the address printed in links.
 */
export function registerDiscord(ctx, { site, siteUrl, publicUrl, render = null, logger = console, ladderRole = null }) {
  const dc = ctx.platform('discord');
  // Titled embeds go out as picture cards when the renderer runs (cards.js).
  // Ladder cards are their own pictures (vehicle images, ladder-card.js); other titled embeds as before.
  const discordBot = () => ctx.bots.find((b) => b.platform === 'discord') || null;
  useRestLog((line) => logger.warn?.(line));
  usePictures(render ? async (payload) => (await ladderPictured(payload, { render, publicUrl, bot: discordBot(), logger })) || pictured(payload, render, { logger }) : null);
  // The Ban / Pick board: a picture with vehicle previews (bpcard.js), the embed without a renderer.
  const board = (v) => boardPicture(v, { publicUrl, render, logger });
  const mayBind = attemptLimiter();
  // " in #channel" for the log (nothing in a DM).
  const where = (session) => (session?.guildId && session.channelId ? ` in <#${session.channelId}>` : '');

  // Runs a command: its reply (a payload) goes out as the answer; errors become a red line.
  const run = (what, fn) => async ({ session }, ...args) => {
    try {
      const out = await fn(session, ...args);
      if (out) await reply(session, out);
      logger.info?.(`${who(session)}${where(session)} ${commandLine(what, args)}`);
    } catch (err) {
      logger.warn?.(`[discord] ${who(session)}${where(session)} ${commandLine(what, args)} failed: ${errorText(err)}`);
      await reply(session, oops(failed(err))).catch(() => {});
    }
  };

  async function me(session) {
    return site.whois(discordKey(session));
  }
  async function resolveName(name) {
    return resolveLookup(name, await site.lookup(name.trim()));
  }
  // A typed name, or the asker when none: { id, note } or { message }.
  async function playerOf(session, name) {
    if (name?.trim()) return resolveName(name.trim());
    const id = await me(session);
    return id ? { id } : { message: `${NOT_BOUND}\nOr add a player name to the command.` };
  }
  const withNote = (n, payload) => (n ? { ...payload, content: n } : payload);

  dc.command('status', 'Is the bot online and can it reach the site?').action(run('status', async () => {
    const ping = await pingSite(siteUrl);
    return note(`Potato Cup bot online. Site: ${ping.ok ? 'reachable ✓' : `not reachable (${ping.error})`}`, ping.ok ? COLORS.win : COLORS.loss);
  }));

  dc.command('help', 'What the bot can do').action(run('help', async () => ({ embeds: [helpEmbed(publicUrl)] })));

  dc.command('bind <code:string>', 'Link your Discord account to your player (code from the bell on the site)').action(run('bind', async (session, code) => {
    if (!code) return oops('Send `/bind 123456`. Get the code on the site: bell (top right) → QQ / Discord bot → Get a code.');
    if (!mayBind(discordKey(session))) return oops('Too many tries. Please wait 10 minutes.');
    const { player_id: playerId } = await site.bind(String(code).trim(), discordKey(session));
    return note(`Linked to **${playerId}** ✓\nTry \`/schedule\` or \`/stats\`.`, COLORS.win);
  }));

  // Signing in on the site with Discord (apps/api routes/login.js): the site
  // shows a code, the player sends /login <code>, the site learns who they are.
  dc.command('login <code:string>', 'Sign in on the Potato Cup site with Discord (code from Sign in on the site)').action(run('login', async (session, code) => {
    if (!code) return oops('Send `/login 123456`. Get the code on the site: Sign in (top right) → Discord.');
    if (!mayBind(discordKey(session))) return oops('Too many tries. Please wait 10 minutes.');
    const user = interactionOf(session)?.member?.user || interactionOf(session)?.user || {};
    const { player_id: playerId } = await site.login(String(code).trim(), discordKey(session), {
      username: user.username || session.username || undefined,
      name: user.global_name || undefined,
    });
    return note(playerId
      ? `Code confirmed ✓ The site signs you in as **${playerId}**. Go back to the page.`
      : 'Code confirmed ✓ Go back to the page and type your in-game name to finish your first sign-in. Your Discord is linked from then on.', COLORS.win);
  }));

  dc.command('unbind', 'Unlink your Discord account').action(run('unbind', async (session) => {
    const { removed } = await site.unbind(discordKey(session));
    return note(removed ? 'Unlinked.' : 'Your account is not linked.');
  }));

  dc.command('schedule', 'Your events and what to do now').action(run('schedule', async (session) => {
    const playerId = await me(session);
    if (!playerId) return oops(NOT_BOUND);
    return { embeds: [scheduleEmbed(await site.schedule(playerId), publicUrl)] };
  }));

  dc.command('stats [player:text]', 'A player\'s record (yours without a name)').action(run('stats', async (session, name) => {
    const who = await playerOf(session, name);
    if (who.message) return oops(who.message);
    const stats = await site.statistics();
    const player = findPlayer(stats.players, who.id);
    if (!player) return oops(`${who.id} has no matches yet.`);
    const ladder = await site.ladder(player.id).catch(() => null);
    return withNote(who.note, { embeds: [statsEmbed(player, ladder, publicUrl)] });
  }));

  // ---- Events (the site's rules: lib/registration.js) ----

  dc.command('register [event:text]', 'Events taking sign-ups; with a number, sign up').action(run('register', async (session, arg) => {
    const data = await site.openEvents(discordKey(session));
    if (!arg?.trim()) return { embeds: [openEventsEmbed(data, publicUrl)] };
    if (!data.player_id) return oops(NOT_BOUND);
    const event = pickEvent(data.events, arg);
    if (!event) return oops(`No event "${arg.trim()}". Send \`/register\` for the list and numbers.`);
    if (event.registered) return note(`You are already signed up for **${event.name}**.`);
    await site.register(discordKey(session), event.id);
    return note(registeredText(event), COLORS.win);
  }));

  dc.command('withdraw [event:text]', 'Leave an event you signed up for').action(run('withdraw', async (session, arg) => {
    const data = await site.openEvents(discordKey(session));
    if (!data.player_id) return oops(NOT_BOUND);
    const mine = (events) => {
      const registered = events.filter((e) => e.registered);
      return registered.length === 1 ? registered[0] : null;
    };
    const event = pickEvent(data.events, arg, mine);
    if (!event) return oops(arg?.trim() ? `No event "${arg.trim()}".` : 'Send `/withdraw <number>` (numbers from `/register`).');
    if (!event.registered) return oops(`You are not signed up for **${event.name}**.`);
    await site.unregister(discordKey(session), event.id);
    return note(`You left **${event.name}**.`);
  }));

  dc.command('checkin [event:text]', 'Check in (opens 30 minutes before the start)').action(run('checkin', async (session, arg) => {
    const data = await site.openEvents(discordKey(session));
    if (!data.player_id) return oops(NOT_BOUND);
    const event = arg?.trim() ? pickEvent(data.events, arg) : null;
    if (arg?.trim() && !event) return oops(`No event "${arg.trim()}".`);
    const { checked_in: ids } = await site.checkin(discordKey(session), event?.id);
    const names = ids.map((id) => data.events.find((e) => e.id === id)?.name || id);
    return note(checkedInText(names), names.length ? COLORS.win : COLORS.brand);
  }));

  // ---- Results (lib/player-reports.js) ----

  // Sent in a match's thread ("#123 · A vs B"): that match. Thread names don't change, so they are kept.
  const threadMatches = new Map();
  async function threadMatch(session) {
    const id = session?.channelId;
    if (!id || !session.guildId) return null;
    if (threadMatches.has(id)) return threadMatches.get(id);
    let match = null;
    try {
      const ch = await session.bot.http.get(`/channels/${id}`);
      if ([10, 11, 12].includes(ch?.type)) match = matchOfThreadName(ch.name);
    } catch (err) {
      logger.warn?.(`[discord] reading channel ${id}: ${errorText(err)}`);
      return null;
    }
    if (threadMatches.size > 500) threadMatches.clear();
    threadMatches.set(id, match);
    return match;
  }

  dc.command('report <score:text>', 'Report your match score, yours first (e.g. 2:1, or 3:1 ranked)').action(run('report', async (session, arg) => {
    const score = parseScore(arg);
    if (!score) return oops('Send `/report 2:1` with your score first (2:1 = you won 2 games, your opponent 1). With a ranked and a tournament match at once: `/report 3:1 ranked`, or send it in the match\'s thread.');
    return note(reportedText(await site.report(discordKey(session), score.mine, score.theirs, score.event || undefined, await threadMatch(session))));
  }));

  dc.command('confirm [which:text]', 'Confirm the score your opponent reported (which: "ranked" or the event, with two matches)').action(run('confirm', async (session, which) => (
    note(answeredText(await site.confirm(discordKey(session), which?.trim() || undefined, await threadMatch(session))), COLORS.win)
  )));

  dc.command('dispute [which:text]', 'Dispute the score your opponent reported (which: "ranked" or the event, with two matches)').action(run('dispute', async (session, which) => (
    note(answeredText(await site.dispute(discordKey(session), which?.trim() || undefined, await threadMatch(session))))
  )));

  // ---- Ban / Pick ----

  dc.command('banpick', 'Your match\'s Ban / Pick, with buttons').action(run('banpick', async (session) => (
    board(await site.banpick(discordKey(session)))
  )));

  // ---- Rankings and players ----

  dc.command('ladder', 'Ladder top 10 and your place').action(run('ladder', async (session) => {
    const [board, id] = await Promise.all([site.ladderBoard(), me(session)]);
    const players = board.players || [];
    return { embeds: [ladderEmbed(players, id ? players.find((p) => p.id === id) || null : null, publicUrl)] };
  }));

  dc.command('points', 'This season\'s points boards').action(run('points', async (session) => {
    const [data, id] = await Promise.all([site.points(), me(session)]);
    return { embeds: [pointsEmbed(data, id, publicUrl)] };
  }));

  dc.command('top20', 'The season\'s Top 20 revealed so far').action(run('top20', async () => {
    const season = (await site.points()).season;
    return { embeds: [topEmbed(season, await site.seasonTop(season), publicUrl)] };
  }));

  dc.command('badges [player:text]', 'Achievement badges').action(run('badges', async (session, name) => {
    const who = await playerOf(session, name);
    if (who.message) return oops(who.message);
    const data = await site.achievements(who.id);
    return withNote(who.note, { embeds: [badgesEmbed({ id: who.id, name: who.id }, data, publicUrl)] });
  }));

  dc.command('recap [player:text]', 'Season recap').action(run('recap', async (session, name) => {
    const who = await playerOf(session, name);
    if (who.message) return oops(who.message);
    return withNote(who.note, { embeds: [recapEmbed(await site.seasonRecap(who.id), publicUrl)] });
  }));

  dc.command('vs <players:text>', 'Head to head: one name (you against them) or two').action(run('vs', async (session, arg) => {
    const names = String(arg || '').trim().split(/\s+/).filter(Boolean);
    if (!names.length || names.length > 2) return oops('Send `/vs player` (you against them) or `/vs A B`.');
    const [first, second] = names.length === 2
      ? await Promise.all(names.map(resolveName))
      : [await playerOf(session, ''), await resolveName(names[0])];
    for (const r of [first, second]) if (r.message) return oops(r.message);
    if (first.id === second.id) return oops('Pick two different players.');
    const h = await site.headToHead(first.id, second.id);
    return withNote([first.note, second.note].filter(Boolean).join(' '), { embeds: [headToHeadEmbed(h, publicUrl)] });
  }));

  // ---- Ranked ladder (the site's lib/ladder-queue.js) ----

  const expireLater = (bot, msg, c) => expireCardLater({
    site, bot, channelId: msg?.channel_id, messageId: msg?.id, challenge: c, publicUrl, logger,
  });

  const challenge = (kind) => async ({ session }, vehicle) => {
    const what = kind === 'ranked' ? 'queue' : 'practice';
    try {
      const c = await site.ladderPost(discordKey(session), kind, 'en', kind === 'practice' ? String(vehicle || '').trim() : '');
      const msg = await reply(session, withRolePing(challengeCard(c, publicUrl), c, ladderRole));
      expireLater(session.bot, msg, c);
      logger.info?.(`${who(session)}${where(session)} /${what}: challenge #${c.id}`);
    } catch (err) {
      logger.warn?.(`[discord] ${who(session)}${where(session)} /${what} failed: ${errorText(err)}`);
      await reply(session, oops(failed(err))).catch(() => {});
    }
  };

  dc.command('queue', 'Post a ranked ladder challenge (BO5, vehicle of the day): the first to accept plays you').action(challenge('ranked'));
  dc.command('practice [vehicle:text]', 'Open an unrated practice lobby (unlimited respawns); vehicle: a plane by name, else the vehicle of the day').action(challenge('practice'));
  // The player's own ranked match: the lobby invite again, or calling it off before any battle.
  dc.command('invite', 'Send the in-game lobby invite of your ranked match to both players again').action(run('invite', async (session) => {
    const r = await site.ladderReinvite(discordKey(session));
    return `Lobby invite of ranked match #${r.match_id} sent again${r.failed ? ` (${r.failed} could not be sent: is the player in game?)` : ''}. Accept it in War Thunder.`;
  }));
  dc.command('cancelmatch', 'Call off your ranked match while no battle has been played (not scored)').action(run('cancelmatch', async (session) => {
    const r = await site.ladderCancelMatch(discordKey(session));
    return `Ranked match #${r.id} called off, not scored. You can \`/queue\` again.`;
  }));
  dc.command('ranked', 'The ranked ladder period: today\'s vehicle, the next days, rewards').action(run('ranked', async () => (
    seasonPayload(await site.ladderSeason(), publicUrl, ladderRole)
  )));

  // An @ of the bot with words that are not a command.
  dc.middleware((session, next) => next(() => {
    if (session.type !== 'message') return undefined;
    reply(session, note('Hi! Use `/help` to see what I can do.')).catch(() => {});
    return undefined;
  }));

  // ---- Ban / Pick buttons ----

  ctx.on('interaction/button', async (session) => {
    if (session.platform !== 'discord') return;
    const key = discordKey(session);
    const privately = (text) => followUp(session, oops(text), { ephemeral: true }).catch(() => {});
    if (session.event?.button?.id === PING_BUTTON) {
      try {
        const now = await togglePingRole(session.bot, interactionOf(session), ladderRole);
        await followUp(session, note(now === 'on'
          ? `🔔 You'll be pinged when someone posts a ranked challenge (<@&${ladderRole}>). Press again to stop.`
          : now === 'off' ? '🔕 Ranked pings are off. Press again to turn them back on.' : 'Ranked pings are not set up on this server.'), { ephemeral: true });
        logger.info?.(`${who(session)} turned ranked pings ${now || '(not set up)'}`);
      } catch (err) {
        logger.warn?.(`[discord] ${who(session)} ranked pings: ${errorText(err)}`);
        await privately('Could not change your role: the bot needs Manage Roles, and its role must be above the ladder role.');
      }
      return;
    }
    const ladder = parseLadderButton(session.event?.button?.id);
    if (ladder) {
      try {
        const c = ladder.action === 'accept' ? await site.ladderAccept(key, ladder.id) : await site.ladderCancel(key, ladder.id);
        await reply(session, challengeCard(c, publicUrl));
        if (ladder.action === 'accept') await followUp(session, acceptedPing(c));
        logger.info?.(`${who(session)} ${ladder.action === 'accept' ? 'accepted' : 'cancelled'} challenge #${ladder.id}${c.match_id ? ` (match #${c.match_id})` : ''}`);
      } catch (err) {
        // Taken, cancelled or run out: redraw the card as it is now.
        if (err?.view) await reply(session, challengeCard(err.view, publicUrl)).catch(() => {});
        logger.warn?.(`[discord] ${who(session)} ${ladder.action} challenge #${ladder.id} failed: ${errorText(err)}`);
        await privately(failed(err));
      }
      return;
    }
    const click = parseButton(session.event?.button?.id);
    if (!click) return;
    try {
      if (click.action === 'open') {
        // From a ban notice: the board as a new message.
        const v = await site.banpick(key, click.matchId);
        await followUp(session, await board(v));
        return;
      }
      const v = await site.banpick(key, click.matchId);
      if (click.action === 'refresh') {
        await reply(session, await board(v));
        return;
      }
      const input = inputOf(click, v);
      if (!input || click.rev !== v.rev) {
        await reply(session, await board(v));
        await privately(en('Ban/Pick 刚刚被别人更新了，已刷新为最新状态'));
        return;
      }
      const after = await site.banpickAct(key, click.matchId, input);
      await reply(session, await board(after));
      logger.info?.(`${who(session)} Ban/Pick match #${click.matchId}: ${clickText(click, v, after)}`);
    } catch (err) {
      if (err?.status === 409) {
        const fresh = await site.banpick(key, click.matchId).catch(() => null);
        if (fresh) await reply(session, await board(fresh)).catch(() => {});
      }
      logger.warn?.(`[discord] ${who(session)} Ban/Pick match #${click.matchId} ${click.action} failed: ${errorText(err)}`);
      await privately(failed(err));
    }
  });

  return { interactionOf };
}
