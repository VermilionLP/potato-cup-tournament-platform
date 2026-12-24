// The ranked ladder on QQ (the official bot; the site's lib/ladder-queue.js):
// the same pool of challenges as Discord's /queue and /practice, with text
// commands: 排位 posts a ranked challenge (BO5, the vehicle of the day),
// 练习 a practice lobby, 接受 12 takes challenge #12 (the first to accept
// plays), 取消排位 withdraws one's own, 天梯赛 shows the period. A challenge
// posted on Discord reaches the QQ group as a notice (and the other way
// round), so either side can accept it. Replies are picture cards
// (src/ladder-cards.js); these texts are their fallback.

import { POOL_NAMES } from './format.js';

const MODES = { ab: 'AB', rb: 'RB', sb: 'SB' };

/** "RB 螺旋桨" */
export function divisionZh(p) {
  return [MODES[p?.game_mode] || null, POOL_NAMES[p?.vehicle_pool] || p?.vehicle_pool || null].filter(Boolean).join(' ');
}

const vehicleZh = (v) => (v?.name ? `${v.name}${v.br != null ? `（BR ${Number(v.br).toFixed(1)}）` : ''}` : '未设置');
const md = (date) => {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(date || ''));
  return m ? `${Number(m[1])}月${Number(m[2])}日` : String(date || '');
};

/** The reply to 排位 / 练习: the challenge is up, how to accept it. */
export function formatPosted(c) {
  if (c.kind === 'practice') {
    return [
      `练习房 #${c.id} 已发出（不计分，无限重生，${c.vehicle?.chosen ? '载具' : '今日载具'} ${vehicleZh(c.vehicle)}）`,
      `想一起练的 @我 发送「接受 ${c.id}」加入，Discord 上的选手也能加入。`,
      '15 分钟内没人加入会自动关闭；发送「取消排位」可以撤回。',
    ].join('\n');
  }
  const standing = c.standing ? `，你的 MMR ${c.standing.mmr}${c.standing.tier ? ` ${c.standing.tier}` : ''}` : '';
  return [
    `排位挑战 #${c.id} 已发出（BO${c.best_of || 5}，${divisionZh(c.period)}，今日载具 ${vehicleZh(c.vehicle)}${standing}）`,
    `想打的 @我 发送「接受 ${c.id}」应战，先到先得，Discord 上的选手也能接。`,
    '15 分钟内没人接会自动关闭；发送「取消排位」可以撤回。',
  ].join('\n');
}

/** The reply to 接受: who plays, the lobby (or why there is none), how to report. */
export function formatAccepted(c) {
  const vs = `${c.challenger} vs ${c.opponent}`;
  const room = c.lobby_error
    ? '游戏房间没能自动开好，请双方自己开自定义房间。'
    : '游戏房间已开好，邀请已发到双方的游戏里，请上线接受邀请进房。';
  if (c.kind === 'practice') return [`已加入练习房 #${c.id}：${vs}（不计分，载具 ${vehicleZh(c.vehicle)}）`, room].join('\n');
  return [
    `已接受排位挑战 #${c.id}：${vs}（BO${c.best_of || 5}，载具 ${vehicleZh(c.vehicle)}）`,
    room,
    c.lobby_error
      ? `打完后 @我 发送「报分 3:1」（自己的比分在前），对手发送「确认」。${c.match_id ? `比赛编号 #${c.match_id}。` : ''}`
      : `打完后机器人按对局结果自动记分，不用报分。${c.match_id ? `比赛编号 #${c.match_id}。` : ''}`,
  ].join('\n');
}

/** 天梯赛: the period, today's vehicle, the next days, open challenges, rewards. */
export function formatSeason(s) {
  if (!s?.period) {
    const next = s?.upcoming ? `\n下一期「${s.upcoming.name}」${md(s.upcoming.starts_on)}开始。` : '';
    return `现在没有进行中的天梯赛期。${next}`;
  }
  const p = s.period;
  const lines = [
    `【天梯赛】${p.name}（${divisionZh(p)}，BO5，与锦标赛共用 MMR）`,
    `${md(p.starts_on)} – ${md(p.ends_on)}（北京时间）`,
    `今日排位载具：${vehicleZh(s.vehicle)}（每天 0 点换下一辆）`,
  ];
  const next = (s.rotation || []).slice(1, 4);
  if (next.length) lines.push(`接下来：${next.map((r) => `${md(r.date)} ${r.vehicle?.name || '?'}`).join('，')}`);
  const open = s.challenges || [];
  if (open.length) {
    lines.push(`等待应战：${open.slice(0, 5).map((c) => `#${c.id} ${c.challenger_id}${c.kind === 'practice' ? '（练习）' : ''}`).join('，')}`);
  }
  if (p.rewards) lines.push(`本期奖励：${String(p.rewards).replace(/\s*\n\s*/g, '；')}`);
  lines.push('发送「排位」发起挑战，「接受 编号」应战，「练习」开练习房。需要先在网站填写 Statshark ID（游戏 UID）。');
  return lines.join('\n');
}

/**
 * Which challenge a bare 接受 means: the only open one that is not the
 * player's own. { id } or { message } (none open, or several: pick one).
 */
export function pickChallenge(season, playerId) {
  const open = (season?.challenges || []).filter((c) => c.challenger_id !== playerId);
  if (open.length === 1) return { id: open[0].id };
  if (!open.length) return { message: '现在没有等待应战的挑战。发送「排位」自己发起一个。' };
  return { message: `有好几个挑战在等人：${open.slice(0, 5).map((c) => `#${c.id} ${c.challenger_id}${c.kind === 'practice' ? '（练习）' : ''}`).join('，')}\n请发送「接受 编号」，例如「接受 ${open[0].id}」。` };
}
