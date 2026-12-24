// Notices for the QQ group and Discord, posted by the bots (apps/bot). The
// site already decides who needs to hear what (lib/match-flow.js: match
// ready, score to confirm, ban turn; lib/bot-scheduler.js: the hour before
// an event); each of those also queues a row here. The bot fetches the
// unsent rows, posts them with an @ for every QQ number in `mentions`, and
// marks them sent.
//
// Nothing is queued unless BOT_TOKEN is set (no bot, no queue). A notice
// the bot did not fetch within NOTICE_TTL_MS is dropped instead of being
// posted late (a "your match is ready" from an hour ago only confuses).
// Texts are pure functions so they can be tested and read in one place;
// they carry no links (links in frequent messages draw QQ's risk checks).
//
// Keeping up on match days (the bot pauses a few seconds between messages):
// urgent notices go first (admin, score to confirm, ban turn, then match
// ready; results and announcements last), notices overtaken by events are
// dropped (the match was played, the score handled, a later ban turn came),
// and ready / result notices of one event are merged into one message
// (noticeBatches). When an event is marked finished, its final placings
// (lib/event-final-notice.js).
//
// Two platforms read the same queue, each marking what it posted: the QQ
// bots (sent_at; the official bot @s the openids bound to the players, the
// community bot standing in for it the QQ numbers in `mentions`) and the Discord
// bot (?platform=discord: discord_sent_at, @ the Discord accounts bound to
// the players in `mention_players`, migration 068).

import { isBotConfigured } from './bot-auth.js';
import { parseContact } from './contact.js';
import { parseScheduledDateTime } from './calendar.js';

export const NOTICE_TTL_MS = 30 * 60 * 1000;
const MAX_MENTIONS = 40;

export function botNoticesEnabled() {
  return isBotConfigured();
}

/** What the bot's cards show as an event's tags (as the site's event list: tier and kind, mode, vehicle pool, format). */
export const eventTags = (t) => ({
  game_mode: t.game_mode || null,
  format: t.format || null,
  two_stage: Boolean(t.playoff_format),
  vehicle_pool: t.vehicle_pool || null,
  tier: t.tier || null,
  event_kind: t.event_kind || null,
});

const tag = (event) => `【${event || 'Potato Cup'}】`;

// Messages the official bot relays to a player in QQ (routes/bot.js errors).
export const BIND_MESSAGES = {
  badCode: '绑定码是 6 位数字',
  unknownCode: '绑定码无效或已过期，请在网站上重新获取',
};

/** "20:00" from a scheduled time, or a word when there is none. */
export function clockOf(parsed) {
  return parsed ? `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}` : '稍后';
}

export const resultLine = (a, s1, s2, b, winner) => `${a} ${s1} : ${s2} ${b}，${winner} 胜出`;
export const walkoverLine = (winner, loser) => `${winner} 不战而胜${loser ? `（${loser} 弃权）` : ''}`;

export const noticeText = {
  ready: (event, a, b) => `${tag(event)}比赛就绪：${a} vs ${b}\n请双方准备，房间信息以网站和裁判安排为准。打完后在群里 @土豆杯机器人 发送「报分 2:1」（自己的比分在前），或到网站填报。`,
  confirm: (event, a, s1, s2, b) => `${tag(event)}请确认比分：${a} ${s1} : ${s2} ${b}\n对手已提交。在群里 @土豆杯机器人 发送「确认」或「有异议」，也可以到网站处理；10 分钟内不处理将自动生效。`,
  ban: (event, who, before) => `${tag(event)}轮到 ${who} 禁用${before ? `（${before}）` : ''}\n请到网站的 Ban/Pick 里选择要禁用的大组。`,
  result: (event, a, s1, s2, b, winner) => `${tag(event)}赛果：${resultLine(a, s1, s2, b, winner)}`,
  walkover: (event, winner, loser) => `${tag(event)}赛果：${walkoverLine(winner, loser)}`,
  // Several at once (noticeBatches).
  readyMany: (event, pairs) => `${tag(event)}比赛就绪：\n${pairs.map(([a, b]) => `${a} vs ${b}`).join('\n')}\n请双方准备，房间信息以网站和裁判安排为准。打完后在群里 @土豆杯机器人 发送「报分 2:1」（自己的比分在前），或到网站填报。`,
  resultMany: (event, lines) => `${tag(event)}赛果：\n${lines.join('\n')}`,
  // podium: [{ from, place, name }] (places 1-3, best first).
  final: (event, podium) => {
    const title = (r) => (r.place === '1' ? '冠军' : r.place === '2' ? '亚军' : r.place === '3' ? '季军' : `第 ${r.place} 名`);
    const lines = [...new Set(podium.map((r) => r.place))].map((place) => {
      const same = podium.filter((r) => r.place === place);
      return `${title(same[0])} ${same.map((r) => r.name).join(' / ')}`;
    });
    return `${tag(event)}比赛结束！\n${lines.join('\n')}\n恭喜各位！完整排名和积分见网站赛事页。`;
  },
  open: (event, when, capacity, checkin) => `${tag(event)}开放报名！比赛时间 ${when}，名额 ${capacity} 人${checkin ? '，需要签到' : ''}。\n在群里 @土豆杯机器人 发送「报名」即可报名，也可以到网站报名。`,
  // The season's Top 20, one place a day (lib/season-top.js).
  topReveal: (season, rank, name, line) => `【${season} 年度 Top20】第 ${rank} 名：${name}${line ? `\n${line}` : ''}\n${rank > 1 ? '明天同一时间揭晓下一位。' : '年度 Top20 全部揭晓！'}完整名单在网站「排行 → 年度 Top20」。`,
  // A revealed player's season in one line (lib/player-awards.js buildSeasonRecap).
  topStats: (r) => [
    r.points ? `年度积分 ${r.points.total}` : '',
    `参赛 ${r.events} 场`,
    r.matches ? `${r.wins} 胜 ${r.losses} 负` : '',
    r.titles ? `冠军 ${r.titles} 次` : '',
  ].filter(Boolean).join(' · '),
  // Matches waiting for an admin (lib/admin-alerts.js).
  adminDispute: (event, a, b, reporter, first, disputer) => `${tag(event)}需要管理员处理：${a} vs ${b} 的结果有异议（${reporter} 报 ${first}，${disputer ? `${disputer} 不同意` : '对手不同意'}）\n请管理员到网站的比赛日控制台裁决。`,
  adminWalkover: (event, a, b, by) => `${tag(event)}需要管理员确认：${by} 在 ${a} vs ${b} 申报对手弃权\n请管理员到网站的比赛日控制台处理。`,
  // The console opened an in-game lobby for a match (routes/wtapi.js).
  lobby: (event, a, b, room, vehicle) => `${tag(event)}游戏里的房间已开好：${a} vs ${b}\n房间名「${room}」，邀请已发到双方的游戏里，请上线接受邀请进房${vehicle ? `（本场载具 ${vehicle}，进房后自动发放）` : ''}。没收到邀请请联系裁判。`,
  // The ranked ladder (lib/ladder-queue.js): a new challenge, a ladder match without a lobby, the vehicle of the day.
  ladderChallenge: (c) => {
    const vehicle = c.vehicle?.name ? `，今日载具 ${c.vehicle.name}` : '';
    const what = c.kind === 'practice'
      ? `${c.challenger} 开了一个练习房（不计分，无限重生${vehicle}）\n想一起练的 @土豆杯机器人 发送「接受 ${c.id}」加入。`
      : `${c.challenger} 发起排位挑战 #${c.id}（BO5${vehicle}${c.standing ? `，MMR ${c.standing.mmr}` : ''}）\n想打的 @土豆杯机器人 发送「接受 ${c.id}」应战，先到先得。`;
    return `【天梯赛】${what}${c.from === 'discord' ? '（来自 Discord）' : ''}15 分钟内有效。`;
  },
  ladderReady: (event, a, b) => `${tag(event)}天梯比赛就绪：${a} vs ${b}（BO5）\n房间没能自动开好，请双方自己开自定义房间。打完后 @土豆杯机器人 发送「报分 3:1」（自己的比分在前）。`,
  ladderDay: (d) => `【天梯赛】${d.first ? `${d.period} 开始了！` : ''}今日排位载具：${d.vehicle?.name || '未设置'}${d.tomorrow?.name ? `\n明天：${d.tomorrow.name}` : ''}\n@土豆杯机器人 发送「排位」发起挑战，「天梯赛」查看本期安排。`,
  // A ladder match called off before any battle: a player cancelled it, or the game closed its lobby (someone never came).
  ladderCancel: (d) => `【天梯赛】比赛 #${d.match_id} ${d.a} vs ${d.b} 已取消，不计分：${d.reason === 'player'
    ? `${d.by || '一位选手'}在一局都没打的时候取消了比赛。`
    : '游戏里的房间因为有人没进房或没准备而超时关闭，一局都没打。'}\n双方可以重新发「排位」或接受新的挑战。`,
  // Check-in is open (lib/bot-scheduler.js on time, or an admin's 开始签到).
  checkin: (event, time) => `${tag(event)}签到开始了！${time ? `${time} 开赛，` : ''}已报名的选手请在开赛前签到，没签到的可能被移出名单。\n在群里 @土豆杯机器人 发送「签到」，也可以到网站签到。`,
  soon: (event, time, checkin) => `${tag(event)}将在 ${time} 开始${checkin ? '，开赛前 30 分钟开放签到，请记得到网站签到' : ''}。`,
};

/** QQ numbers of these players (in their order, each once), from their contacts. */
export async function qqNumbersOf(db, playerIds) {
  const ids = [...new Set(playerIds.filter(Boolean))];
  if (!ids.length) return [];
  const rows = (await db.query(
    'SELECT id, battle_tags FROM axsuck.players WHERE id = ANY($1::text[])', [ids],
  )).rows;
  const byId = new Map(rows.map((r) => [r.id, parseContact(r.battle_tags).qq]));
  return [...new Set(ids.map((id) => byId.get(id)).filter(Boolean))];
}

/**
 * Queues one notice; `mention` = player ids to @ (those without a QQ number
 * are just named in the text). Returns the new row id, or null when the
 * bots are off. Never throws: a notice must not fail the request behind it.
 */
export async function queueBotNotice(db, { kind, tournamentId = null, text, mention = [], matchId = null, data = null }, log = console) {
  if (!botNoticesEnabled()) return null;
  try {
    const qq = (await qqNumbersOf(db, mention)).slice(0, MAX_MENTIONS);
    const players = [...new Set(mention.filter(Boolean))].slice(0, MAX_MENTIONS);
    const { rows } = await db.query(
      `INSERT INTO axsuck.bot_notices (kind, tournament_id, text, mentions, match_id, data, mention_players)
       VALUES ($1, $2, $3, $4::text[], $5, $6, $7::text[]) RETURNING id`,
      [kind, tournamentId, text, qq, matchId, data ? JSON.stringify(data) : null, players],
    );
    return rows[0]?.id ?? null;
  } catch (err) {
    log.error?.({ err, kind, tournamentId }, 'queueing a bot notice failed');
    return null;
  }
}

/**
 * A Discord-only `discord_role` notice: the Discord bot gives the player's
 * bound Discord accounts the role of the event type (its DISCORD_EVENT_ROLES),
 * or (`remove`, after withdrawing) takes it back.
 * Marked as sent for the QQ group at once. Nothing when no Discord is bound.
 */
export async function queueDiscordRole(db, { playerId, eventType, event, remove = false }, log = console) {
  if (!botNoticesEnabled() || !playerId) return null;
  try {
    const bound = await discordIdsOf(db, [playerId]);
    if (!bound.get(playerId)?.length) return null;
    const { rows } = await db.query(
      `INSERT INTO axsuck.bot_notices (kind, tournament_id, text, mentions, data, mention_players, sent_at)
       VALUES ('discord_role', $1, $2, '{}'::text[], $3, $4::text[], NOW()) RETURNING id`,
      [event?.id || null, `role ${eventType} ${remove ? 'removed from' : 'for'} ${playerId}`, JSON.stringify({ player_id: playerId, event_type: eventType, event: event?.name || null, remove }), [playerId]],
    );
    return rows[0]?.id ?? null;
  } catch (err) {
    log.error?.({ err, playerId }, 'queueing a Discord role failed');
    return null;
  }
}

/** push_reminders kind of the check-in message: the automatic one goes out once per event (and start time). */
export const CHECKIN_NOTICE_KIND = 'bot-checkin';

/** Whether the check-in message of this event is still to be sent; from now on it is not. */
export async function claimCheckinNotice(db, tournamentId) {
  const { rowCount } = await db.query(`
    INSERT INTO axsuck.push_reminders (tournament_id, kind) VALUES ($1, $2)
    ON CONFLICT DO NOTHING RETURNING tournament_id
  `, [tournamentId, CHECKIN_NOTICE_KIND]);
  return rowCount > 0;
}

/** "Check-in is open", with an @ for the registered players who have not checked in; false when there are none (or no bot). */
export async function queueCheckinOpen(db, event, log = console) {
  const { rows } = await db.query(
    'SELECT player_id, checked_in_at FROM axsuck.tournament_players WHERE tournament_id = $1 ORDER BY player_id', [event.id],
  );
  const absent = rows.filter((r) => !r.checked_in_at);
  if (!absent.length) return false;
  const start = parseScheduledDateTime(event.scheduled_time);
  return Boolean(await queueBotNotice(db, {
    kind: 'checkin',
    tournamentId: event.id,
    text: noticeText.checkin(event.name, start?.hasTime ? clockOf(start) : ''),
    mention: absent.map((r) => r.player_id),
    data: { event: event.name, scheduled_time: event.scheduled_time || null, player_count: rows.length, checked_in: rows.length - absent.length, ...eventTags(event) },
  }, log));
}

/** "11月14日 20:00" from a scheduled time, or a word when there is none. */
export function dateOf(scheduledTime) {
  const p = parseScheduledDateTime(scheduledTime);
  if (!p) return '待定';
  return `${p.month}月${p.day}日${p.hasTime ? ` ${clockOf(p)}` : ''}`;
}

/** "Sign-ups are open" for a new event in registration. */
export function queueRegistrationOpen(db, event, log = console) {
  if (!event || event.status !== 'registration') return Promise.resolve(null);
  return queueBotNotice(db, {
    kind: 'open',
    tournamentId: event.id,
    text: noticeText.open(event.name, dateOf(event.scheduled_time), event.player_capacity, event.checkin_enabled),
    data: { event: event.name, scheduled_time: event.scheduled_time || null, capacity: event.player_capacity ?? null, checkin: Boolean(event.checkin_enabled), ...eventTags(event) },
  }, log);
}

// Replies of the bot's registration routes (routes/bot.js).
export const REGISTER_MESSAGES = {
  notBound: '你还没有绑定选手。在网站右上角点「登录」选 QQ 登录，按提示 @我 发送「登录 123456」就好（已经登录网站的，也可以在铃铛的「QQ 群提醒」里获取绑定码，发送「绑定 123456」）。',
};

// The official bot's replies about results (routes/bot.js).
export const RESULT_MESSAGES = {
  noMatch: '你现在没有可以报分的比赛。',
  nothingToConfirm: '你现在没有等你确认的比分。',
  nothingToDispute: '你现在没有可以提出异议的结果。',
  noLadderMatch: '你现在没有进行中的天梯比赛。',
  noEventMatch: '你现在没有进行中的锦标赛比赛。',
  // (No "·" in the names: Discord's translation of this line can't take one.)
  several: (names) => `你同时有 ${names.length} 场比赛：${names.map((n) => String(n).replace(/\s*[·•|]\s*/g, ' - ')).join('、')}。请在指令后面写上是哪一场：天梯比赛写「天梯」，锦标赛写赛事名，例如「报分 3:1 天梯」「确认 天梯」；在 Discord 上也可以直接在那场比赛的子区里发。`,
};

// Which notices go first: someone is waiting on these.
/** Notices whose data goes to the QQ bot too (it draws them as picture cards). */
const PICTURED = new Set(['final', 'ladder_challenge', 'ladder_day', 'open', 'checkin', 'confirm']);

export const NOTICE_PRIORITY = { admin: 0, confirm: 1, ban: 1, lobby: 1, ready: 2, soon: 2, checkin: 2, result: 3, final: 3, open: 4, top: 4, ladder_day: 4, ladder_challenge: 1, discord_role: 4 };
// Ready / result notices of one event merged into one message, at most this many.
export const MERGE_MAX = 8;

/**
 * The messages to post, from unsent rows in posting order: ready and result
 * rows of the same event (with their `data`) become one message (up to
 * MERGE_MAX, the @s of all of them); the rest go one by one. Each batch
 * carries the row ids to mark sent. Pure.
 */
export function noticeBatches(rows, platform = 'qq') {
  const out = [];
  const open = new Map(); // "kind:tournament" -> batch still taking rows
  for (const r of rows) {
    // Discord: one message per match (each match has its own thread and result card).
    const mergeable = platform !== 'discord' && ((r.kind === 'ready' && r.data?.a && !r.data?.ladder) || (r.kind === 'result' && r.data?.line));
    const key = `${r.kind}:${r.tournament_id}`;
    const batch = mergeable ? open.get(key) : null;
    const openids = r.mention_openids || [];
    if (batch && batch.rows.length < MERGE_MAX && batch.mentions.length + (r.mentions?.length || 0) <= MAX_MENTIONS) {
      batch.rows.push(r);
      for (const qq of r.mentions || []) if (!batch.mentions.includes(qq)) batch.mentions.push(qq);
      for (const id of openids) if (!batch.openids.includes(id)) batch.openids.push(id);
      Object.assign(batch.groups, r.mention_groups);
      continue;
    }
    const fresh = { kind: r.kind, tournament_id: r.tournament_id, match_id: r.match_id ?? null, rows: [r], mentions: [...(r.mentions || [])], openids: [...openids], groups: { ...r.mention_groups } };
    out.push(fresh);
    if (mergeable) open.set(key, fresh);
  }
  return out.map((b) => {
    const [first] = b.rows;
    let text = first.text;
    if (b.rows.length > 1 && b.kind === 'ready') text = noticeText.readyMany(first.data.event, b.rows.map((r) => [r.data.a, r.data.b]));
    if (b.rows.length > 1 && b.kind === 'result') text = noticeText.resultMany(first.data.event, b.rows.map((r) => r.data.line));
    const ids = b.rows.map((r) => Number(r.id));
    // The data of these kinds travels along: the bot draws them as pictures.
    const data = PICTURED.has(b.kind) && first.data ? { data: first.data } : {};
    // The official QQ bot's own @s (mention_groups: each one's openid per group it was seen in), and the event's name for its buttons' commands.
    const official = platform === 'qq' ? { mention_openids: b.openids, mention_groups: b.groups, event: first.data?.event || null } : {};
    // The Discord bot words each notice itself (in English) from these.
    const items = platform === 'discord' ? { items: b.rows.map((r) => (r.data ? { ...r.data, match_id: r.match_id ?? null } : null)) } : {};
    return {
      id: ids[0], ids, kind: b.kind, tournament_id: b.tournament_id, match_id: b.match_id, text, mentions: b.mentions, created_at: first.created_at, ...data, ...official, ...items,
    };
  });
}

/**
 * Messages to post now (noticeBatches of the unsent rows not older than
 * NOTICE_TTL_MS, most urgent first). Drops old rows and ones overtaken by
 * events: a ready notice for a match that was played, a score to confirm
 * that was handled, a ban turn when the match is past it or a later turn
 * was announced.
 */
// The platforms that read the queue, and the column each marks.
export const NOTICE_PLATFORMS = { qq: 'sent_at', discord: 'discord_sent_at' };
export const DISCORD_OPENID_PREFIX = 'discord-';

/** Discord user ids bound to these players (player id -> [user id]). */
export async function discordIdsOf(db, playerIds) {
  const ids = [...new Set(playerIds.filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await db.query(
    `SELECT player_id, openid FROM axsuck.qq_bindings
     WHERE player_id = ANY($1::text[]) AND openid LIKE '${DISCORD_OPENID_PREFIX}%' ORDER BY bound_at`,
    [ids],
  );
  for (const r of rows) {
    const list = out.get(r.player_id) || [];
    list.push(r.openid.slice(DISCORD_OPENID_PREFIX.length));
    out.set(r.player_id, list);
  }
  return out;
}

/**
 * The openid the official QQ bot can @ each of these players with (player id
 * -> openid): the one it last saw in a group, else the newest binding.
 */
export async function qqOpenidsOf(db, playerIds) {
  const ids = [...new Set(playerIds.filter(Boolean))];
  if (!ids.length) return new Map();
  const { rows } = await db.query(
    `SELECT DISTINCT ON (player_id) player_id, openid FROM axsuck.qq_bindings
     WHERE player_id = ANY($1::text[]) AND openid NOT LIKE '${DISCORD_OPENID_PREFIX}%'
     ORDER BY player_id, group_seen_at DESC NULLS LAST, bound_at DESC`,
    [ids],
  );
  return new Map(rows.map((r) => [r.player_id, r.openid]));
}

/** The same per group: player id -> { group openid: openid }, for the groups the bot saw them in (each with the openid seen last there). */
export async function qqGroupOpenidsOf(db, playerIds) {
  const ids = [...new Set(playerIds.filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const { rows } = await db.query(
    `SELECT DISTINCT ON (b.player_id, s.group_openid) b.player_id, s.group_openid, s.openid
     FROM axsuck.qq_group_seen s JOIN axsuck.qq_bindings b ON b.openid = s.openid
     WHERE b.player_id = ANY($1::text[])
     ORDER BY b.player_id, s.group_openid, s.seen_at DESC`,
    [ids],
  );
  for (const r of rows) out.set(r.player_id, { ...out.get(r.player_id), [r.group_openid]: r.openid });
  return out;
}

export async function pendingNotices(db, limit = 20, platform = 'qq') {
  const sent = NOTICE_PLATFORMS[platform] || NOTICE_PLATFORMS.qq;
  await db.query(`
    DELETE FROM axsuck.bot_notices
    WHERE created_at < NOW() - INTERVAL '7 days'
       OR (sent_at IS NULL AND discord_sent_at IS NULL AND created_at < NOW() - INTERVAL '1 day')
  `);
  // Overtaken by events: dropped for both bots (one that already posted it loses nothing).
  await db.query(`
    DELETE FROM axsuck.bot_notices n
    USING axsuck.matches m
    WHERE (n.sent_at IS NULL OR n.discord_sent_at IS NULL) AND n.match_id = m.id AND (
      (n.kind IN ('ready', 'lobby') AND m.status <> 'pending')
      OR (n.kind = 'confirm' AND (m.status <> 'pending' OR m.pending_report IS NULL))
      OR (n.kind = 'ban' AND (
        m.status <> 'pending'
        OR COALESCE(m.banpick->'state'->>'phase', '') <> 'ban'
        OR EXISTS (SELECT 1 FROM axsuck.bot_notices later WHERE later.match_id = n.match_id AND later.kind = 'ban' AND later.id > n.id)
      ))
    )
  `);
  // The event started: too late to check in.
  await db.query(`
    DELETE FROM axsuck.bot_notices n
    USING axsuck.tournaments t
    WHERE n.kind = 'checkin' AND (n.sent_at IS NULL OR n.discord_sent_at IS NULL) AND n.tournament_id = t.id AND t.status <> 'registration'
  `);
  // A ranked ladder challenge that was taken, cancelled or ran out is not announced any more.
  await db.query(`
    DELETE FROM axsuck.bot_notices n
    WHERE n.kind = 'ladder_challenge' AND (n.sent_at IS NULL OR n.discord_sent_at IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM axsuck.ladder_challenges c
        WHERE c.id = (n.data->>'id')::int AND c.status = 'open' AND c.expires_at > NOW()
      )
  `);
  const { rows } = await db.query(`
    SELECT id, kind, tournament_id, match_id, text, mentions, mention_players, data, created_at
    FROM axsuck.bot_notices
    WHERE ${sent} IS NULL AND created_at > NOW() - ($1::int * INTERVAL '1 millisecond')
    ORDER BY CASE kind ${Object.entries(NOTICE_PRIORITY).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')} ELSE 3 END, id
    LIMIT $2
  `, [NOTICE_TTL_MS, limit * MERGE_MAX]);
  let list = rows.map((r) => ({ ...r, id: Number(r.id) }));
  if (platform === 'discord') {
    // @ the Discord accounts bound to the players (none for players who bound none).
    const bound = await discordIdsOf(db, list.flatMap((r) => r.mention_players || []));
    list = list.map((r) => ({
      ...r,
      mentions: [...new Set((r.mention_players || []).flatMap((id) => bound.get(id) || []))],
      // The lobby card shows each player's Discord avatar: whose account is whose.
      ...(r.kind === 'lobby' && r.data ? { data: { ...r.data, discord: { a: bound.get(r.data.a)?.[0] || null, b: bound.get(r.data.b)?.[0] || null } } } : {}),
    }));
  }
  if (platform === 'qq') {
    const players = list.flatMap((r) => r.mention_players || []);
    const [openids, inGroups] = [await qqOpenidsOf(db, players), await qqGroupOpenidsOf(db, players)];
    list = list.map((r) => {
      const bound = (r.mention_players || []).filter((id) => openids.has(id));
      return {
        ...r,
        mention_openids: bound.map((id) => openids.get(id)),
        mention_groups: Object.fromEntries(bound.filter((id) => inGroups.has(id)).map((id) => [openids.get(id), inGroups.get(id)])),
      };
    });
  }
  return noticeBatches(list.map(({ mention_players: _, ...r }) => r), platform).slice(0, limit);
}
