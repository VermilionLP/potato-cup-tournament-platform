// The official bot's commands (on the QQ platform and on Discord: the
// community bot never answers these). Who is asking comes from the openid
// QQ gives the bot (session.userId), or "discord-<user id>" on Discord
// (userKey), bound to a player with "绑定 <code>".

import {
  HELP, NOT_BOUND, findPlayer, formatAchievements, formatAnswered, formatCheckedIn, formatHeadToHead, formatLadder, formatOpenEvents,
  formatPoints, formatRecap, formatRegistered, formatReported, formatSchedule, formatStats, formatTappedIn, formatTop, formatUnknown, parseScore, pickEvent,
  resolveLookup,
} from './format.js';
import { formatAccepted, formatPosted, formatSeason, pickChallenge } from './ladder-qq.js';
import { acceptKeyboard, createButtonSender, eventsKeyboard, hearsClicks, tapFilter, tapOf } from './qq-buttons.js';

/** At most `limit` tries per key in `windowMs` (binding codes are only 6 digits). */
export function attemptLimiter(limit = 5, windowMs = 10 * 60_000, now = () => Date.now()) {
  const hits = new Map();
  return (key) => {
    const t = now();
    const recent = (hits.get(key) || []).filter((at) => t - at < windowMs);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return false;
    }
    recent.push(t);
    hits.set(key, recent);
    return true;
  };
}

// "绑定123456", "报名1": a number typed straight after the command (no
// space) is common on phones; Koishi only matches "绑定 123456".
const GLUED = /^\/?(登录|登陆|绑定|bind|报名|取消报名|签到|报分|report|接受)(\d{1,6}|\d{1,2}\s*[:：\-－比]\s*\d{1,2})$/i;

/**
 * The command with the space put back (and no "/"), or null when the text
 * is not a glued command. Also "Top20" / "TOP 20" in any case (Koishi's
 * command names are lower case).
 */
export function unglue(text) {
  const t = String(text || '').trim();
  if (/^\/?top\s*20$/i.test(t) && t.replace(/^\//, '') !== 'top20') return 'top20';
  const m = t.match(GLUED);
  return m ? `${m[1]} ${m[2]}` : null;
}

/** The id the site binds: QQ's openid, or "discord-<user id>" (apps/api lib/bot-notices.js DISCORD_OPENID_PREFIX). */
export function userKey(session) {
  return session.platform === 'discord' ? `discord-${session.userId}` : session.userId;
}

const failed = (err) => (err?.status && err.status < 500 ? err.message : '网站暂时连不上，请稍后再试。');

/**
 * `pictures`: { cards, h } to answer 帮助 / 报名 / 赛程 / 战绩 with PNG cards
 * (src/cards.js); without it, or if drawing fails, the replies are text.
 * `buttons`: sends a card with buttons under it (src/qq-buttons.js).
 */
export function registerCommands(ctx, site, logger = console, pictures = null, buttons = createButtonSender({ logger })) {
  const qq = ctx.platform('qq', 'discord');
  // A card for the reply, or the text when there are no cards or drawing fails.
  async function picture(draw, fallback) {
    if (!pictures) return fallback();
    try {
      return pictures.h.image(await draw(pictures.cards), 'image/png');
    } catch (err) {
      logger.warn?.(`[commands] drawing a card failed, sending text: ${err?.message || err}`);
      return fallback();
    }
  }
  const mayBind = attemptLimiter();

  qq.middleware((session, next) => {
    const fixed = unglue(session.stripped?.content ?? session.content);
    return fixed ? session.execute(fixed) : next();
  }, true);

  // Who is bound by which openid in which group: the site needs it to @ them
  // there. Told once per person and group (again after a restart), after the command: it may be the one that binds.
  const seen = new Set();
  async function noteSeen(session) {
    const key = `${session.channelId}:${session.userId}`;
    if (session.platform !== 'qq' || session.isDirect || !session.userId || seen.has(key)) return;
    try {
      if ((await site.seenInGroup(session.userId, session.channelId)).bound) seen.add(key);
    } catch (err) {
      logger.warn?.(`[commands] noting a group member failed: ${err?.message || err}`);
    }
  }
  qq.middleware(async (session, next) => {
    try {
      return await next();
    } finally {
      noteSeen(session);
    }
  }, true);

  qq.command('帮助', '查看指令').alias('help').action(() => picture((cards) => cards.help(), () => HELP));

  // A typed player name: exact, any case, an old name or one near match
  // (GET /players/lookup); otherwise the reply lists who they may mean.
  async function resolveName(name) {
    return resolveLookup(name, await site.lookup(name.trim()));
  }
  // "名字" or nothing (= me): { id, note } or { message }.
  async function playerOf(session, name) {
    if (name?.trim()) return resolveName(name.trim());
    const id = await site.whois(userKey(session));
    return id ? { id } : { message: `${NOT_BOUND}\n也可以在指令后面加选手名查任意选手。` };
  }
  const withNote = (note, reply) => (note && typeof reply === 'string' ? `${note}\n${reply}` : reply);

  qq.command('绑定 <code:string>', '绑定选手').alias('bind').action(async ({ session }, code) => {
    if (!code) return '请发送「绑定 123456」，绑定码在网站右上角铃铛的「QQ 群提醒」里获取。';
    if (!mayBind(userKey(session))) return '尝试次数太多，请 10 分钟后再试。';
    try {
      const { player_id: playerId } = await site.bind(String(code).trim(), userKey(session));
      return `绑定成功：${playerId}。现在可以发送「赛程」或「战绩」查询。`;
    } catch (err) {
      logger.warn?.(`[commands] bind failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  // Signing in on the site (apps/api routes/login.js): the site shows a code,
  // the visitor sends it here, the site learns who they are. No binding needed.
  qq.command('登录 <code:string>', '登录网站').alias('登陆').action(async ({ session }, code) => {
    if (!code) return '请发送「登录 123456」，登录码在网站右上角「登录」里获取。';
    if (!mayBind(userKey(session))) return '尝试次数太多，请 10 分钟后再试。';
    try {
      const { player_id: playerId } = await site.login(String(code).trim(), userKey(session));
      return playerId
        ? `已确认，网页会以「${playerId}」登录。请回到网页。`
        : '已确认。请回到网页，填写游戏昵称完成第一次登录（之后就不用再绑定了）。';
    } catch (err) {
      logger.warn?.(`[commands] login failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('解绑', '解除绑定').alias('unbind').action(async ({ session }) => {
    try {
      const { removed } = await site.unbind(userKey(session));
      return removed ? '已解除绑定。' : '你还没有绑定选手。';
    } catch (err) {
      return failed(err);
    }
  });

  qq.command('赛程', '我报名的比赛').alias('schedule').action(async ({ session }) => {
    try {
      const playerId = await site.whois(userKey(session));
      if (!playerId) return NOT_BOUND;
      const data = await site.schedule(playerId);
      return picture((cards) => cards.schedule(data), () => formatSchedule(data));
    } catch (err) {
      logger.warn?.(`[commands] schedule failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('战绩 [name:text]', '查询战绩').alias('stats').action(async ({ session }, name) => {
    try {
      const who = name?.trim() || (await site.whois(userKey(session)));
      if (!who) return `${NOT_BOUND}\n也可以发送「战绩 选手名」查询任意选手。`;
      const stats = await site.statistics();
      let player = findPlayer(stats.players, who);
      if (!player && name?.trim()) {
        const found = await resolveName(who);
        if (found.message) return found.message;
        player = findPlayer(stats.players, found.id);
        if (!player) return `${found.id} 还没有比赛记录。`;
      }
      if (!player) return `没有找到「${who}」的比赛记录。`;
      // The ladder adds league, MMR and recent form to the card; the card still works without it.
      const ladder = pictures ? await site.ladder(player.id).catch(() => null) : null;
      return picture((cards) => cards.stats(player, ladder), () => formatStats(player));
    } catch (err) {
      logger.warn?.(`[commands] stats failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  // ---- Registration (the site's rules apply: lib/registration.js) ----

  qq.command('报名 [event:text]', '报名赛事').alias('register').action(async ({ session }, arg) => {
    try {
      const data = await site.openEvents(userKey(session));
      if (!arg?.trim()) {
        const list = () => picture((cards) => cards.openEvents(data), () => formatOpenEvents(data));
        const keyboard = pictures && buttons.usable(session) ? eventsKeyboard(data.events, { callback: hearsClicks(session.bot) }) : null;
        if (!keyboard) return list();
        const png = await pictures.cards.openEvents(data).catch(() => null);
        return png && (await buttons.sendCard(session, png, keyboard, '报名')) ? undefined : list();
      }
      if (!data.player_id) return NOT_BOUND;
      const event = pickEvent(data.events, arg);
      if (!event) return `没有找到「${arg.trim()}」。发送「报名」查看正在报名的赛事和编号。`;
      if (event.registered) return `你已经报名了 ${event.name}。`;
      await site.register(userKey(session), event.id);
      return formatRegistered(event);
    } catch (err) {
      logger.warn?.(`[commands] register failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('取消报名 [event:text]', '退出报名').alias('withdraw').action(async ({ session }, arg) => {
    try {
      const data = await site.openEvents(userKey(session));
      if (!data.player_id) return NOT_BOUND;
      const mine = (events) => {
        const registered = events.filter((e) => e.registered);
        return registered.length === 1 ? registered[0] : null;
      };
      const event = pickEvent(data.events, arg, mine);
      if (!event) return arg?.trim() ? `没有找到「${arg.trim()}」。` : '请发送「取消报名 编号」，编号见「报名」列表。';
      if (!event.registered) return `你没有报名 ${event.name}。`;
      await site.unregister(userKey(session), event.id);
      return `已退出 ${event.name} 的报名。`;
    } catch (err) {
      return failed(err);
    }
  });

  qq.command('签到 [event:text]', '签到').alias('checkin').action(async ({ session }, arg) => {
    try {
      const data = await site.openEvents(userKey(session));
      if (!data.player_id) return NOT_BOUND;
      const event = arg?.trim() ? pickEvent(data.events, arg) : null;
      if (arg?.trim() && !event) return `没有找到「${arg.trim()}」。`;
      const { checked_in: ids } = await site.checkin(userKey(session), event?.id);
      const names = ids.map((id) => data.events.find((e) => e.id === id)?.name || id);
      return formatCheckedIn(names);
    } catch (err) {
      return failed(err);
    }
  });

  // ---- Results (the site's rules: lib/player-reports.js) ----

  qq.command('报分 <score:text>', '报比分（自己的在前）').alias('report').action(async ({ session }, arg) => {
    const score = parseScore(arg);
    if (!score) return '请发送「报分 2:1」，自己的比分在前（2:1 = 你赢 2 局、对手赢 1 局）。';
    try {
      const r = await site.report(userKey(session), score.mine, score.theirs, score.event || undefined);
      return formatReported(r);
    } catch (err) {
      logger.warn?.(`[commands] report failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('确认 [which:text]', '确认对手报的比分（同时有两场时写「确认 天梯」或赛事名）').alias('confirm').action(async ({ session }, which) => {
    try {
      return formatAnswered(await site.confirm(userKey(session), which?.trim() || undefined));
    } catch (err) {
      return failed(err);
    }
  });

  qq.command('有异议 [which:text]', '对对手报的比分提出异议（同时有两场时写「有异议 天梯」或赛事名）').alias('异议').alias('dispute').action(async ({ session }, which) => {
    try {
      return formatAnswered(await site.dispute(userKey(session), which?.trim() || undefined));
    } catch (err) {
      return failed(err);
    }
  });

  // ---- Rankings and players ----

  qq.command('天梯', '天梯排行和我的名次').alias('ladder').action(async ({ session }) => {
    try {
      const [board, me] = await Promise.all([site.ladderBoard(), site.whois(userKey(session))]);
      const players = board.players || [];
      const mine = me ? players.find((p) => p.id === me) || null : null;
      return picture((cards) => cards.ladder({ players, me: mine }), () => formatLadder(players, mine));
    } catch (err) {
      logger.warn?.(`[commands] ladder failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('积分', '本赛季积分榜').alias('points').action(async ({ session }) => {
    try {
      const [data, me] = await Promise.all([site.points(), site.whois(userKey(session))]);
      return picture((cards) => cards.points({ data, meId: me }), () => formatPoints(data, me));
    } catch (err) {
      logger.warn?.(`[commands] points failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('top20', '年度 Top20').alias('top').alias('年度').action(async () => {
    try {
      const season = (await site.points()).season;
      const view = await site.seasonTop(season);
      return picture((cards) => cards.top({ season, view }), () => formatTop(season, view));
    } catch (err) {
      logger.warn?.(`[commands] top20 failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('成就 [name:text]', '成就徽章').alias('badges').action(async ({ session }, name) => {
    try {
      const who = await playerOf(session, name);
      if (who.message) return who.message;
      const data = await site.achievements(who.id);
      const stats = await site.statistics().catch(() => null);
      const p = findPlayer(stats?.players, who.id);
      const player = { id: who.id, name: p?.display_name || who.id, flag: p?.flag || '' };
      return withNote(who.note, await picture((cards) => cards.achievements({ player, data }), () => formatAchievements(player.name, data)));
    } catch (err) {
      logger.warn?.(`[commands] achievements failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('回顾 [name:text]', '赛季回顾').alias('recap').action(async ({ session }, name) => {
    try {
      const who = await playerOf(session, name);
      if (who.message) return who.message;
      const r = await site.seasonRecap(who.id);
      return withNote(who.note, await picture((cards) => cards.recap(r), () => formatRecap(r)));
    } catch (err) {
      logger.warn?.(`[commands] recap failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  // 交手 A B, or 交手 B (me against B).
  qq.command('交手 [names:text]', '交手记录').alias('vs').action(async ({ session }, arg) => {
    const names = String(arg || '').trim().split(/\s+/).filter(Boolean);
    if (!names.length || names.length > 2) return '请发送「交手 选手名」查你和他的交手记录，或「交手 A B」查两位选手。';
    try {
      const [first, second] = names.length === 2
        ? await Promise.all(names.map(resolveName))
        : [await playerOf(session, ''), await resolveName(names[0])];
      for (const r of [first, second]) if (r.message) return r.message;
      if (first.id === second.id) return '请填两位不同的选手。';
      const h = await site.headToHead(first.id, second.id);
      return withNote([first.note, second.note].filter(Boolean).join('\n'), await picture((cards) => cards.headToHead(h), () => formatHeadToHead(h)));
    } catch (err) {
      logger.warn?.(`[commands] vs failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  // ---- The ranked ladder (one pool with Discord's /queue: cards in src/ladder-cards.js, text in src/ladder-qq.js) ----

  // The challenge with 接受挑战 under it in a group; the card alone when that
  // cannot be sent, the text when the card cannot be drawn.
  async function challengeReply(session, c) {
    const plain = () => picture((cards) => cards.ladderChallenge(c), () => formatPosted(c));
    if (!pictures || !buttons.usable(session)) return plain();
    const callback = hearsClicks(session.bot);
    let png;
    try {
      png = await pictures.cards.ladderChallenge(c, new Date(), callback ? 'tap' : 'fill');
    } catch (err) {
      logger.warn?.(`[commands] drawing a card failed, sending text: ${err?.message || err}`);
      return formatPosted(c);
    }
    const sent = await buttons.sendCard(session, png, acceptKeyboard(c, { callback }), c.kind === 'practice' ? '练习房' : '排位挑战');
    // Without the button the card must say what to type: drawn again.
    return sent ? undefined : plain();
  }

  // A tap on a button (qq-buttons.js): the same as its command, for the one
  // who tapped. (The adapter has already told QQ the tap arrived.) The
  // replies name the player, and errors what was tapped: nothing in the
  // group shows which tap they answer.
  const TAPS = {
    'ladder:accept': {
      label: (id) => `接受挑战 #${id}`,
      run: async (who, id) => {
        const c = await site.ladderAccept(who, id, 'zh');
        return picture((cards) => cards.ladderChallenge(c), () => formatAccepted(c));
      },
    },
    'event:register': {
      label: () => '报名',
      run: async (who, id) => {
        const r = await site.register(who, id);
        return `${r.player_id} ${formatRegistered(r)}`;
      },
    },
    'event:checkin': { label: () => '签到', run: async (who, id) => formatTappedIn((await site.checkin(who, id)).player_id) },
    'match:confirm': { label: () => '确认比分', run: async (who, id) => formatAnswered(await site.confirm(who, undefined, Number(id))) },
    'match:dispute': { label: () => '有异议', run: async (who, id) => formatAnswered(await site.dispute(who, undefined, Number(id))) },
  };
  const firstTap = tapFilter();
  ctx.on('interaction/button', async (session) => {
    if (session.platform !== 'qq') return;
    const data = session.event?.button?.data;
    const tap = tapOf(data);
    if (!tap || !firstTap(`${session.userId}:${data}`)) return;
    const { label, run } = TAPS[tap.action];
    let reply;
    try {
      reply = await run(userKey(session), tap.id);
    } catch (err) {
      logger.warn?.(`[commands] ${tap.action} (button) failed: ${err?.message || err}`);
      reply = `${label(tap.id)}：${failed(err)}`;
    }
    noteSeen(session);
    await session.send(reply).catch((err) => logger.warn?.(`[commands] answering a button failed: ${err?.message || err}`));
  });

  const post = (kind) => async ({ session }, vehicle) => {
    try {
      const c = await site.ladderPost(userKey(session), kind, 'zh', String(vehicle || '').trim());
      return await challengeReply(session, c);
    } catch (err) {
      logger.warn?.(`[commands] ladder ${kind} failed: ${err?.message || err}`);
      return failed(err);
    }
  };
  qq.command('排位', '发起天梯排位挑战（BO5，今日载具）').action(post('ranked'));
  qq.command('练习 [vehicle:text]', '开一个不计分的练习房（可指定飞机，如「练习 Bf 109 F-4」，不写就用今日载具）').action(post('practice'));

  qq.command('接受 [id:string]', '接受天梯挑战').action(async ({ session }, arg) => {
    try {
      let id = String(arg || '').replace(/^#/, '').trim();
      if (id && !/^\d{1,9}$/.test(id)) return '请发送「接受 12」，12 是挑战编号。';
      if (!id) {
        const [season, me] = await Promise.all([site.ladderSeason(), site.whois(userKey(session))]);
        if (!me) return NOT_BOUND;
        const pick = pickChallenge(season, me);
        if (pick.message) return pick.message;
        id = String(pick.id);
      }
      const c = await site.ladderAccept(userKey(session), id, 'zh');
      return picture((cards) => cards.ladderChallenge(c), () => formatAccepted(c));
    } catch (err) {
      logger.warn?.(`[commands] ladder accept failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  qq.command('取消排位', '撤回自己发起的天梯挑战').action(async ({ session }) => {
    try {
      const c = await site.ladderCancelMine(userKey(session), 'zh');
      return `已撤回${c.kind === 'practice' ? '练习房' : '排位挑战'} #${c.id}。`;
    } catch (err) {
      return failed(err);
    }
  });

  // The player's ladder match: someone missed the lobby invite, or never came.
  qq.command('重新邀请', '把天梯比赛的房间邀请重新发给双方').action(async ({ session }) => {
    try {
      const r = await site.ladderReinvite(userKey(session), 'zh');
      return `已重新邀请比赛 #${r.match_id} 的双方进房${r.failed ? `（${r.failed} 个邀请没发出去，对方可能不在游戏里）` : ''}，请在游戏里接受邀请。`;
    } catch (err) {
      return failed(err);
    }
  });

  qq.command('取消比赛', '一局还没打时取消自己的天梯比赛（不计分）').action(async ({ session }) => {
    try {
      const r = await site.ladderCancelMatch(userKey(session), 'zh');
      return `已取消天梯比赛 #${r.id}，不计分。可以重新发「排位」了。`;
    } catch (err) {
      return failed(err);
    }
  });

  qq.command('天梯赛', '本期天梯赛：今日载具、接下来几天、等待应战的挑战').action(async () => {
    try {
      const s = await site.ladderSeason();
      return picture((cards) => cards.ladderSeason(s), () => formatSeason(s));
    } catch (err) {
      logger.warn?.(`[commands] ladder season failed: ${err?.message || err}`);
      return failed(err);
    }
  });

  // Anything else said to the bot: suggest the command it was probably
  // meant to be (the official bot only gets messages that @ it, or private ones).
  qq.middleware((session, next) => next(() => {
    const content = String(session.stripped?.content ?? session.content ?? '').trim();
    if (!content) return '在呢！发送「帮助」查看指令。';
    return formatUnknown(content);
  }));
}
