// What the Discord bot says, in English. The site answers in Chinese, so
// its messages (errors, achievement titles, league names…) go through the
// website's own Chinese → English dictionary (apps/web/src/lib/i18n), plus
// a few lines only the bot routes say. Pure, so it can be tested.

import EN from '../../../web/src/lib/i18n/en.js';
import { createTranslator } from '../../../web/src/lib/i18n/translate.js';
import { LADDER_PICTURE } from './ladder-card.js';

export const NOT_BOUND = 'You have not linked your player yet. On the site, press **Sign in** (top right) → Discord, then send `/login 123456` here.';

// The bot routes' own messages (apps/api routes/bot.js, lib/bot-notices.js,
// lib/banpick-action.js, packages/shared/banpick.js).
const BOT_EN = {
  '你还没有绑定选手。在网站右上角点「登录」选 QQ 登录，按提示 @我 发送「登录 123456」就好（已经登录网站的，也可以在铃铛的「QQ 群提醒」里获取绑定码，发送「绑定 123456」）。': NOT_BOUND,
  '绑定码是 6 位数字': 'The binding code is 6 digits.',
  '登录码是 6 位数字': 'The sign-in code is 6 digits.',
  '登录码无效或已过期，请在网页上重新获取': 'That sign-in code is wrong or has expired. Get a new one on the site.',
  '绑定码无效或已过期，请在网站上重新获取': 'That code is wrong or has expired. Get a new one on the site.',
  '你现在没有可以报分的比赛。': 'You have no match to report a score for right now.',
  '你现在没有等你确认的比分。': 'No score is waiting for your confirmation.',
  '你现在没有可以提出异议的结果。': 'You have no result to dispute.',
  '这场赛事没有开启 Ban/Pick': 'This event has no Ban / Pick.',
  '这场赛事没有载具池模板': 'This event has no vehicle pool.',
  '双方选手确定后才能 Ban/Pick': 'Ban / Pick starts once both players are known.',
  '这场比赛已经结束了': 'This match is over.',
  'Ban/Pick 刚刚被别人更新了，已刷新为最新状态': 'Someone else just acted on this Ban / Pick. Here is the current state.',
  '未知的 Ban/Pick 操作': 'Unknown Ban / Pick action.',
  '只有本场的两位选手或管理员可以操作 Ban/Pick': 'Only the two players of this match (or an admin) can do that.',
  '只有管理员可以重置 Ban/Pick': 'Only an admin can reset the Ban / Pick.',
  '没有可以撤销的操作': 'There is nothing to undo.',
  '选手只能撤销自己刚才的禁用；其他操作请找管理员撤销': 'You can only undo your own last ban. Ask an admin for anything else.',
  '抽取结果已确认，需要管理员撤销或重置': 'The result is confirmed. Only an admin can undo or reset it.',
  '现在轮到 {0} 方禁用': "It is side {0}'s turn to ban.",
  '操作次数太多了，请管理员重置 Ban/Pick': 'Too many actions. Ask an admin to reset the Ban / Pick.',
  '没有这个大组': 'There is no such group.',
  '这辆载具不在这个大组里': 'That vehicle is not in this group.',
  '这个大组已经被禁用了': 'That group is already banned.',
  '没有可抽的大组了': 'There are no groups left to draw.',
  '这个大组没有可抽的载具了': 'This group has no vehicles left to draw.',
  '现在不能进行这个操作': "That can't be done right now.",
  '你同时有 {0} 场比赛：{1}。请在指令后面写上是哪一场：天梯比赛写「天梯」，锦标赛写赛事名，例如「报分 3:1 天梯」「确认 天梯」；在 Discord 上也可以直接在那场比赛的子区里发。': 'You have {0} matches at once ({1}). Say which one after the command: `ranked` for the ladder match, or the event\'s name, e.g. `/report 3:1 ranked` or `/confirm ranked`. Or send the command in that match\'s thread.',
  '你现在没有进行中的天梯比赛。': 'You have no ranked ladder match in progress.',
  '你现在没有进行中的锦标赛比赛。': 'You have no tournament match in progress.',
};

const translator = createTranslator({ ...EN, ...BOT_EN });
/** English for the site's Chinese text; other text (names) stays as it is. */
export const en = (text) => translator(String(text ?? ''));

export const COLORS = { brand: 0xf97316, win: 0x16a34a, loss: 0xe11d48, info: 0x0ea5e9, prize: 0xd97706, neutral: 0x64748b };
export const DEFAULT_SITE = 'https://potatocup-warthunder.com';


/** A short error line for a failed site call. */
export function failed(err) {
  if (err?.status && err.status < 500) return en(err.message);
  return 'The site is not reachable right now. Please try again in a moment.';
}

// ---- Time ----

/** Unix seconds of the site's Beijing-time "2026-11-14T20:00" (null without a date). */
export function unixOf(scheduled) {
  const m = String(scheduled || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [, y, mo, d, h = '0', mi = '0'] = m;
  return Math.floor((Date.UTC(+y, +mo - 1, +d, +h, +mi) - 8 * 3600_000) / 1000);
}

/** Discord's own time tag: shown in each reader's time zone. */
export function when(scheduled, style = 'f') {
  const t = unixOf(scheduled);
  if (t === null) return 'TBD';
  return /[T ]\d/.test(String(scheduled)) ? `<t:${t}:${style}>` : `<t:${t}:D>`;
}

/** The same for an ISO moment. */
export function whenIso(iso, style = 'f') {
  const t = Date.parse(iso || '');
  return Number.isFinite(t) ? `<t:${Math.floor(t / 1000)}:${style}>` : 'TBD';
}

// ---- Bits ----

export const eventUrl = (site, id) => (id ? `${site}/tournament/${encodeURIComponent(id)}` : site);
export const playerUrl = (site, id) => `${site}/player/${encodeURIComponent(id)}`;
export const footer = (site) => ({ text: `Potato Cup · ${String(site).replace(/^https?:\/\//, '')}` });
const pct = (won, lost) => (won + lost ? `${Math.round((won / (won + lost)) * 100)}%` : '—');
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const POOL_NAMES = { prop: 'Propeller', 'legacy-jet': 'Early jets', 'top-jet': 'Top jets', proleague: 'Pro League BVR' };
const STATUS = { registration: 'Sign-ups open', in_progress: 'In progress' };
const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};

/** "@a @b" for the message text (embeds do not ping) and who may be pinged. */
export function pings(ids = []) {
  const users = [...new Set(ids.map(String).filter((id) => /^\d{17,20}$/.test(id)))];
  return { content: users.map((id) => `<@${id}>`).join(' '), allowed_mentions: { parse: [], users } };
}

// ---- Notices (from the site's queue: kind + the structured data of each row) ----

/**
 * The message for one notice batch (GET /bot/notices?platform=discord):
 * { content (the @s), embeds, components }. Unknown kinds fall back to the
 * site's text, translated.
 */
export function noticePayload(notice, site = DEFAULT_SITE) {
  const items = (notice.items || []).filter(Boolean);
  const d = items[0] || {};
  const url = eventUrl(site, notice.tournament_id);
  const base = { color: COLORS.brand, url, footer: footer(site) };
  const author = d.event ? { name: d.event, url } : undefined;
  let embed;
  let components;
  let lobbyMark = null;
  switch (notice.kind) {
    case 'ready':
      embed = {
        ...base,
        author,
        title: items.length > 1 ? 'Matches ready' : 'Match ready',
        description: [
          ...items.map((x) => `**${x.a}** vs **${x.b}**`),
          '',
          d.ladder
            ? 'Ranked ladder match, **BO5**. No in-game lobby could be opened by the bot: one of you opens a custom battle room and invites the other. After the match, report the score with `/report 3:1` (your score first).'
            : 'Get ready: the referee will set up the room. After the match, report the score with `/report 2:1` (your score first) or on the site.',
        ].join('\n'),
      };
      break;
    case 'confirm':
      embed = {
        ...base,
        author,
        title: 'Score to confirm',
        description: `**${d.a}** ${d.s1} : ${d.s2} **${d.b}**\nReported by ${d.by}. Use \`/confirm\` if it is right or \`/dispute\` if not. It counts automatically in 10 minutes.`,
      };
      break;
    case 'ban': {
      const lastLine = 'last' in d ? (d.last ? `${d.opponent} banned **${en(d.last)}**.\n` : `${d.opponent} passed.\n`) : '';
      embed = { ...base, author, title: 'Your turn to ban', description: `${lastLine}**${d.player}**, choose a group to ban.` };
      if (notice.match_id) components = [row([button(`bp:${notice.match_id}:open`, 'Open Ban / Pick', 1)])];
      break;
    }
    case 'result':
      embed = {
        ...base,
        author,
        color: COLORS.win,
        title: items.length > 1 ? 'Results' : 'Result',
        description: items.map(resultLine).join('\n'),
      };
      break;
    case 'open':
      embed = {
        ...base,
        title: `Sign-ups open: ${d.event}`,
        description: 'Use `/register` to sign up, or sign up on the site.',
        fields: [
          { name: 'Starts', value: when(d.scheduled_time), inline: true },
          ...(d.capacity ? [{ name: 'Slots', value: String(d.capacity), inline: true }] : []),
          { name: 'Check-in', value: d.checkin ? 'Required' : 'Not needed', inline: true },
        ],
      };
      break;
    case 'soon':
      embed = {
        ...base,
        title: `${d.event} starts ${when(d.scheduled_time, 'R')}`,
        description: `Starts at ${when(d.scheduled_time, 't')}.${d.checkin ? ' Check-in opens 30 minutes before the start: use `/checkin`.' : ''}`,
      };
      break;
    case 'checkin':
      embed = {
        ...base,
        title: `Check-in is open: ${d.event}`,
        description: `Use \`/checkin\` or check in on the site${d.scheduled_time ? ` before the start at ${when(d.scheduled_time, 't')}` : ' before the start'}. Players who don't check in may be removed.`,
      };
      break;
    case 'final': {
      const rows = notice.data?.rows || [];
      const top = rows.slice(0, 8);
      embed = {
        ...base,
        color: COLORS.prize,
        title: `${notice.data?.event || 'Event'}: final standings`,
        description: top.map((r) => `**${r.place}.** ${r.name}${r.points ? ` · ${r.points} pts` : ''}${r.prize ? ` · ${r.prize} GE` : ''}`).join('\n') || 'Finished.',
      };
      break;
    }
    case 'top': {
      const s = d.stats;
      const line = s ? [s.points ? `${s.points} season points` : '', `${plural(s.events, 'event')}`, s.wins + s.losses ? `${s.wins}W ${s.losses}L` : '', s.titles ? plural(s.titles, 'title') : ''].filter(Boolean).join(' · ') : '';
      embed = {
        ...base,
        url: `${site}/top`,
        color: COLORS.prize,
        title: `${d.season} Top 20 · #${d.rank}: ${d.name}`,
        description: [line, d.last ? 'That completes the Top 20!' : 'The next place is revealed at the same time tomorrow.'].filter(Boolean).join('\n'),
      };
      break;
    }
    case 'admin':
      embed = {
        ...base,
        url: `${url}/console`,
        color: COLORS.loss,
        author,
        title: d.problem === 'dispute' ? 'Admin needed: disputed score' : 'Admin needed: walkover claim',
        description: d.problem === 'dispute'
          ? `**${d.a}** vs **${d.b}**: ${d.by} reported ${d.s1 != null ? `${d.s1} : ${d.s2}` : 'a walkover'}, the opponent disagrees. Please decide in the match-day console.`
          : `**${d.a}** vs **${d.b}**: ${d.by} claims the opponent forfeited. Please confirm in the match-day console.`,
      };
      break;
    case 'lobby': {
      const ranked = d.ladder && d.best_of != null;
      embed = {
        ...base,
        author,
        title: ranked ? 'Ranked match: lobby ready' : d.ladder ? 'Practice: lobby ready' : 'Lobby ready',
        description: [
          `**${d.a}** vs **${d.b}**`,
          'Accept the room invite in War Thunder (both of you are invited).',
          ranked ? 'The score counts by itself when the battle ends: no need to report.' : d.ladder ? 'Unrated: nothing is scored.' : 'No invite? Ask the referee.',
        ].join('\n'),
        fields: [
          d.best_of ? { name: 'Format', value: `BO${d.best_of}`, inline: true } : null,
          { name: d.vehicle ? 'Vehicle (given in the room)' : 'Vehicle', value: d.vehicle || 'Your own lineup', inline: true },
          { name: 'Room', value: d.room || '—' },
        ].filter(Boolean),
      };
      // Drawn as the lobby picture (ladder-card.js lobbyTree); the @s stay in the text.
      lobbyMark = { kind: 'lobby', data: d, content: [pings(notice.mentions).content, ranked ? 'Your ranked lobby is open: accept the invite in game.' : 'Your lobby is open: accept the invite in game.'].filter(Boolean).join(' ') };
      break;
    }
    case 'ladder_cancel':
      embed = {
        ...base,
        color: COLORS.loss,
        title: `Ranked match #${d.match_id} called off`,
        description: `**${d.a}** vs **${d.b}**: not scored, nobody's MMR changes.\n${d.reason === 'player'
          ? `${d.by || 'A player'} cancelled it before any battle was played.`
          : 'The in-game lobby timed out (someone never joined or got ready) before any battle was played.'}\nYou can both post or accept a new challenge with \`/queue\`.`,
      };
      break;
    default:
      embed = { ...base, description: en(notice.text) };
  }
  return { ...pings(notice.mentions), embeds: [embed], ...(components ? { components } : {}), ...(lobbyMark ? { [LADDER_PICTURE]: lobbyMark } : {}) };
}

function resultLine(x) {
  if (x.walkover) {
    const loser = x.winner === x.a ? x.b : x.a;
    return `**${x.winner}** wins by walkover (${loser} forfeited)`;
  }
  if (x.a && x.s1 != null) return `**${x.a}** ${x.s1} : ${x.s2} **${x.b}** · ${x.winner} wins`;
  return en(x.line || '');
}

// ---- Components ----

/** A button: style 1 primary, 2 secondary, 3 success, 4 danger; or a link (url). */
export function button(id, label, style = 2, { disabled = false, url = null } = {}) {
  if (url) return { type: 2, style: 5, label, url };
  return { type: 2, style, label: String(label).slice(0, 80), custom_id: id, disabled };
}
export const row = (components) => ({ type: 1, components });

// ---- Command replies ----

export function helpEmbed(site = DEFAULT_SITE) {
  const lines = [
    ['Account', '`/login 123456` sign in on the site with Discord (code from Sign in, top right) · `/bind 123456` link while signed in · `/unbind`'],
    ['Events', '`/register` open events · `/register 1` sign up · `/withdraw 1` · `/checkin`'],
    ['Matches', '`/schedule` your events and what to do now · `/banpick` your Ban / Pick · `/report 2:1` (your score first; ranked matches score themselves) · `/confirm` · `/dispute` · with a ranked and a tournament match at once add `ranked` or the event (`/report 3:1 ranked`), or use the match\'s thread'],
    ['Ranked ladder', '`/queue` post a ranked challenge (BO5, vehicle of the day): the first to press Accept plays you, the score counts by itself when the battle ends · `/practice` an unrated practice lobby (`/practice Bf 109 F-4` picks the plane) · `/ranked` this period and its vehicles · `/invite` the lobby invite again · `/cancelmatch` call off your match before any battle'],
    ['Stats', '`/stats [player]` · `/vs player` or `/vs A B` · `/ladder` · `/points` · `/top20` · `/badges [player]` · `/recap [player]`'],
    ['Other', '`/status` is the bot online · `/help`'],
  ];
  return {
    color: COLORS.brand,
    title: 'Potato Cup bot',
    url: site,
    description: 'Use the slash commands below, or @ me with the same words (e.g. `@Potato Cup Bot schedule`).',
    fields: lines.map(([name, value]) => ({ name, value })),
    footer: footer(site),
  };
}

const NOW = {
  confirm: (i) => `Confirm the score against ${i.opponent} (${i.score?.[0] ?? '?'} : ${i.score?.[1] ?? '?'}): \`/confirm\` or \`/dispute\``,
  ban: (i) => `Your turn to ban (vs ${i.opponent}): \`/banpick\``,
  ready: (i) => `Ready to play against ${i.opponent}`,
};

export function scheduleEmbed(s, site = DEFAULT_SITE) {
  const events = s?.events || [];
  const embed = { color: COLORS.brand, title: `${s?.player_id || ''}: schedule`, url: playerUrl(site, s?.player_id || ''), footer: footer(site) };
  if (!events.length) return { ...embed, description: 'No upcoming events. Use `/register` to see the events taking sign-ups.' };
  embed.fields = events.slice(0, 10).map((e) => ({
    name: e.name,
    value: [
      `${STATUS[e.status] || e.status} · ${when(e.scheduled_time)}`,
      e.status === 'registration' && e.checkin_enabled ? (e.checked_in ? 'Checked in ✓' : (e.checkin_open ? 'Check-in is open: `/checkin`' : 'Check-in needed (opens 30 min before)')) : '',
      `[Event page](${eventUrl(site, e.id)})`,
    ].filter(Boolean).join('\n'),
  }));
  if (s.now?.length) embed.description = `**Now**\n${s.now.map((i) => `• ${i.tournament}: ${(NOW[i.kind] || (() => i.kind))(i)}`).join('\n')}`;
  return embed;
}

export function statsEmbed(p, ladder = null, site = DEFAULT_SITE) {
  const won = p.matches_won || 0;
  const lost = p.matches_lost || 0;
  const fields = [
    { name: 'Events', value: String(p.tournaments_played || 0), inline: true },
    { name: 'Matches', value: `${won}W ${lost}L (${pct(won, lost)})`, inline: true },
    { name: 'Games', value: `${p.maps_won || 0} : ${p.maps_lost || 0}`, inline: true },
    { name: 'Titles', value: String(p.championships || 0), inline: true },
    { name: 'Runner-up', value: String(p.runner_ups || 0), inline: true },
  ];
  if (ladder?.mmr) fields.push({ name: 'Ladder', value: `${ladder.mmr} MMR${ladder.tier?.name ? ` · ${en(ladder.tier.name)}` : ''}`, inline: true });
  return { color: COLORS.brand, title: `${p.display_name || p.id}: stats`, url: playerUrl(site, p.id), fields, footer: footer(site) };
}

export function openEventsEmbed(data, site = DEFAULT_SITE) {
  const events = data?.events || [];
  const embed = { color: COLORS.brand, title: 'Events taking sign-ups', url: site, footer: footer(site) };
  if (!events.length) return { ...embed, description: 'No event is taking sign-ups right now.' };
  embed.description = events.map((e, i) => {
    let state = '';
    if (e.registered) state = e.checkin_enabled && e.checked_in ? ' · **signed up, checked in**' : ' · **signed up**';
    else if (e.player_count >= e.player_capacity) state = ' · full';
    return `**${i + 1}. [${e.name}](${eventUrl(site, e.id)})**\n${when(e.scheduled_time)} · ${e.player_count}/${e.player_capacity} players${e.checkin_enabled ? ' · check-in' : ''}${state}`;
  }).join('\n\n');
  const open = events.findIndex((e) => !e.registered && e.player_count < e.player_capacity);
  embed.fields = [{
    name: 'Next',
    value: !data.player_id ? NOT_BOUND : open >= 0 ? `\`/register ${open + 1}\` to sign up, \`/withdraw <number>\` to leave.` : '`/withdraw <number>` to leave an event.',
  }];
  return embed;
}

export const registeredText = (e) => `Signed up for **${e.name}** (${when(e.scheduled_time)}).${e.checkin_enabled ? ' This event needs a check-in: use `/checkin` in the 30 minutes before the start.' : ''}`;
export const checkedInText = (names) => (names.length
  ? `Checked in: **${names.join('**, **')}**.`
  : 'Nothing to check in to now. Check-in opens 30 minutes before the start, for events that need it.');

export function reportedText(r) {
  const head = `${r.tournament}: **${r.me}** ${r.mine} : ${r.theirs} **${r.opponent}**`;
  if (r.result === 'confirmed') return `${head}\nYour opponent reported the same score: it counts.`;
  if (r.result === 'disputed') return `${head}\nThat differs from your opponent's report, so an admin will decide.`;
  return `${head}\nSent. Waiting for ${r.opponent} to \`/confirm\` or \`/dispute\`; it counts automatically in 10 minutes.`;
}

export function answeredText(r) {
  const score = r.report ? `${r.report.mine} : ${r.report.theirs}` : '';
  return r.result === 'confirmed'
    ? `${r.tournament}: **${r.me}** ${score} **${r.opponent}**: the score counts.`
    : `${r.tournament}: you disputed ${r.opponent}'s score. An admin will look at it soon.`;
}

const rankLine = (p, value, meId) => {
  const name = p.display_name || p.name || p.id;
  const line = `\`${String(p.rank).padStart(2)}\` ${name} · ${value}`;
  return (p.id || p.player_id) === meId ? `**${line}**` : line;
};

export function ladderEmbed(players, me = null, site = DEFAULT_SITE, n = 10) {
  const embed = { color: COLORS.brand, title: 'Ladder', url: `${site}/ladder`, footer: footer(site) };
  if (!players?.length) return { ...embed, description: 'No ranked players yet.' };
  const top = players.slice(0, n);
  const lines = top.map((p) => rankLine(p, `${p.mmr} MMR${p.tier?.name ? ` · ${en(p.tier.name)}` : ''}`, me?.id));
  if (me && !top.some((p) => p.id === me.id)) lines.push('…', rankLine(me, `${me.mmr} MMR${me.tier?.name ? ` · ${en(me.tier.name)}` : ''}`, me.id));
  return { ...embed, description: `Players active in the last year.\n\n${lines.join('\n')}` };
}

export function pointsEmbed(data, meId = null, site = DEFAULT_SITE, n = 5) {
  const boards = (data?.boards || []).filter((b) => b.players?.length);
  const embed = { color: COLORS.brand, title: `${data?.season || ''} season points`, url: `${site}/points`, footer: footer(site) };
  if (!boards.length) return { ...embed, description: 'No points this season yet.' };
  embed.fields = boards.slice(0, 6).map((b) => {
    const lines = b.players.slice(0, n).map((p) => rankLine(p, `${p.total} pts`, meId));
    const mine = meId ? b.players.find((p) => (p.id || p.player_id) === meId) : null;
    if (mine && mine.rank > n) lines.push('…', rankLine(mine, `${mine.total} pts`, meId));
    return { name: POOL_NAMES[b.pool] || en(b.pool || 'All'), value: lines.join('\n') };
  });
  return embed;
}

export function topEmbed(season, view, site = DEFAULT_SITE) {
  const embed = { color: COLORS.prize, title: `${season} Top 20`, url: `${site}/top`, footer: footer(site) };
  if (!view?.size || !view.start_at) return { ...embed, description: 'Not announced yet. After the season, one place is revealed each day, starting from #20.' };
  if (!view.revealed?.length) return { ...embed, description: `The reveal starts ${whenIso(view.start_at)}.` };
  const lines = [...view.revealed].sort((a, b) => a.rank - b.rank).map((r) => `\`${String(r.rank).padStart(2)}\` ${r.recap?.player?.name || r.id}`);
  if (view.next) lines.push('', `Next (#${view.next.rank}): ${whenIso(view.next.at)}`);
  return { ...embed, description: `Revealed ${view.revealed.length} of ${view.size}.\n\n${lines.join('\n')}` };
}

export function badgesEmbed(player, data, site = DEFAULT_SITE) {
  const list = data?.achievements || [];
  const got = list.filter((a) => a.earned);
  const next = list.filter((a) => !a.earned).sort((a, b) => b.value / b.target - a.value / a.target).slice(0, 3);
  return {
    color: COLORS.prize,
    title: `${player.name}: badges ${data?.earned || got.length} / ${data?.total || list.length}`,
    url: playerUrl(site, player.id),
    fields: [
      { name: 'Earned', value: got.length ? got.map((a) => `🏅 ${en(a.title)}`).join('\n') : 'None yet' },
      ...(next.length ? [{ name: 'Closest', value: next.map((a) => `${en(a.title)} (${a.value}/${a.target}): ${en(a.desc)}`).join('\n') }] : []),
    ],
    footer: footer(site),
  };
}

export function headToHeadEmbed(h, site = DEFAULT_SITE) {
  const embed = { color: COLORS.brand, title: `${h?.a?.name} vs ${h?.b?.name}`, footer: footer(site) };
  if (!h?.total) return { ...embed, description: 'They have not met in an event yet.' };
  return {
    ...embed,
    description: `Matches **${h.series.a} : ${h.series.b}** · games ${h.games.a} : ${h.games.b}`,
    fields: [{
      name: 'Recent meetings',
      value: h.meetings.slice(0, 6).map((m) => `• ${m.event.name}: ${m.walkover ? `${m.winner === h.a.id ? h.a.name : h.b.name} by walkover` : `${m.score_a} : ${m.score_b}`}${m.vehicle ? ` · ${m.vehicle}` : ''}`).join('\n'),
    }],
  };
}

export function recapEmbed(r, site = DEFAULT_SITE) {
  const embed = { color: COLORS.brand, title: `${r?.player?.name || ''}: ${r?.season || ''} season`, url: r?.player?.id ? playerUrl(site, r.player.id) : site, footer: footer(site) };
  if (!r?.events) return { ...embed, description: 'No events played this season.' };
  const rate = r.win_rate == null ? '—' : `${Math.round(r.win_rate * 100)}%`;
  const fields = [
    ...(r.points?.total ? [{ name: 'Season points', value: `${r.points.total} (${ordinal(r.points.rank)} of ${r.points.of})`, inline: true }] : []),
    { name: 'Events', value: String(r.events), inline: true },
    { name: 'Matches', value: `${r.wins}W ${r.losses}L (${rate})`, inline: true },
    { name: 'Titles', value: String(r.titles), inline: true },
    { name: 'Podiums', value: String(r.podiums), inline: true },
    { name: 'Best streak', value: String(r.best_streak), inline: true },
    ...(r.peak_mmr ? [{ name: 'Peak MMR', value: String(r.peak_mmr), inline: true }] : []),
    ...(r.rival ? [{ name: 'Most played', value: `${r.rival.name} (${r.rival.won}W ${r.rival.played - r.rival.won}L)`, inline: true }] : []),
  ];
  return { ...embed, fields };
}

/** "Not found" and "did you mean" for a typed player name (GET /players/lookup). */
export function resolveLookup(name, res) {
  if (res?.exact) return { id: res.exact.id };
  if (res?.alias?.player) return { id: res.alias.player.id, note: `"${res.alias.alias}" is now called "${res.alias.player.id}".` };
  const similar = res?.similar || [];
  const sameButCase = similar.filter((p) => p.id.toLowerCase() === String(name).trim().toLowerCase());
  if (sameButCase.length === 1) return { id: sameButCase[0].id };
  if (similar.length === 1) return { id: similar[0].id, note: `Showing "${similar[0].id}".` };
  if (similar.length) return { message: `No player "${name}". Did you mean: ${similar.slice(0, 5).map((p) => p.id).join(', ')}?` };
  return { message: `No player "${name}".` };
}
