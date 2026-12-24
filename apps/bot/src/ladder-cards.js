// The ranked ladder's QQ cards (Chinese, the light site look of cards.js):
//
//   ladderSeasonCard     天梯赛: the period, today's vehicle large, the next
//                        days as tiles, open challenges, rewards, commands
//   ladderChallengeCard  the reply to 排位 / 练习 / 接受, and the group notice
//                        of a challenge posted on Discord: the challenger vs
//                        the opponent (or an empty slot), the vehicle, what
//                        to send next
//   ladderDayCard        the vehicle of the day (ladder_day notice)
//
// Vehicle pictures come from the site (/api/vehicle-images, the wiki's
// pictures): ladderPictures fetches them as data URIs; a picture that
// cannot be fetched is drawn as a grey tile, so a card never fails for it.
// The text replies of ladder-qq.js stay as the fallback.

import { BOT, C, NO_ASSETS, box, card, cmd, icon, img, num, page, tag, text } from './cards.js';
import { POOL_NAMES } from './format.js';
import { vehiclePicture } from './discord/duel.js';

const MODES = { ab: 'AB', rb: 'RB', sb: 'SB' };

/** "12月21日" */
export function md(date) {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(String(date || ''));
  return m ? `${Number(m[1])}月${Number(m[2])}日` : String(date || '');
}
const brOf = (v) => (v?.br != null ? `BR ${Number(v.br).toFixed(1)}` : null);

/** BO5 · RB · 螺旋桨 as the site's tags. */
function divisionTags(p) {
  return [
    tag('BO5', 'brand'),
    tag(MODES[p?.game_mode] || 'RB'),
    POOL_NAMES[p?.vehicle_pool] ? tag(POOL_NAMES[p.vehicle_pool]) : null,
  ].filter(Boolean);
}

/** The vehicle picture, or a grey tile when there is none. */
function picture(src, width, height) {
  return src
    ? img(src, width, height, { objectFit: 'contain' })
    : box({ width, height, borderRadius: 14, background: C.soft, alignItems: 'center', justifyContent: 'center' }, [icon('image', Math.round(height / 3), C.faint)]);
}

/** The big vehicle block: label, picture, name, BR. */
function vehicleBlock(v, src, { width = 340, height = 170, label = '今日排位载具', note = '' } = {}) {
  return box({ flexDirection: 'column', alignItems: 'center', gap: 6, width, flexShrink: 0 }, [
    text({ fontSize: 13, fontWeight: 700, color: C.orangeInk, letterSpacing: 2 }, label),
    picture(src, width, height),
    num({ fontSize: 30, lineHeight: 1.1, color: C.ink, maxWidth: width, overflow: 'hidden', justifyContent: 'center' }, v?.name || '未设置'),
    box({ alignItems: 'center', gap: 6 }, [brOf(v) ? tag(brOf(v), 'brand') : null, note ? text({ fontSize: 13, color: C.muted }, note) : null].filter(Boolean)),
  ]);
}

/** Commands to send, with what each does. */
function commands(items, note = `在群里 ${BOT} 后发送`) {
  return card({ flexDirection: 'column', gap: 10, padding: '14px 16px', border: '1px solid #fed7aa', background: '#fffaf5' }, [
    box({ alignItems: 'center', justifyContent: 'space-between' }, [
      box({ alignItems: 'center', gap: 8 }, [icon('send', 16, C.orangeInk), text({ fontSize: 15, fontWeight: 700 }, '怎么参加')]),
      text({ fontSize: 12, color: C.muted }, note),
    ]),
    box({ gap: 14, flexWrap: 'wrap' }, items.map(([c, what, main]) => box({ alignItems: 'center', gap: 6 }, [
      cmd(c, { main: Boolean(main), size: 14 }),
      text({ fontSize: 13, color: C.muted }, what),
    ]))),
  ]);
}

/** A player: initials tile, name, MMR. `empty`: the waiting slot. */
function person({ name, standing, caption, empty = false, lit = true }) {
  const tile = empty
    ? box({ width: 76, height: 76, borderRadius: 20, border: `2px dashed ${C.border}`, alignItems: 'center', justifyContent: 'center' }, [num({ fontSize: 40, color: C.faint }, '?')])
    : box({ width: 76, height: 76, borderRadius: 20, background: lit ? C.orangeSoft : C.soft, border: `2px solid ${lit ? '#fdba74' : C.border}`, alignItems: 'center', justifyContent: 'center' }, [
      num({ fontSize: 32, color: lit ? C.orangeInk : C.muted, textTransform: 'uppercase' }, String(name || '?').slice(0, 2)),
    ]);
  return box({ flexDirection: 'column', alignItems: 'center', gap: 5, width: 118 }, [
    text({ fontSize: 12, fontWeight: 700, color: empty ? C.faint : C.orangeInk, letterSpacing: 1 }, caption),
    tile,
    text({ fontSize: 17, fontWeight: 700, color: empty ? C.faint : C.ink, maxWidth: 118, overflow: 'hidden', justifyContent: 'center' }, empty ? '等你应战' : name),
    standing ? text({ fontSize: 12, color: C.muted }, `MMR ${standing.mmr}${standing.tier ? ` · ${standing.tier}` : ''}`) : null,
  ].filter(Boolean));
}

const STATUS = {
  open: ['等待应战', 'brand', true],
  accepted: ['比赛开始', 'success', true],
  expired: ['已过期', 'neutral', false],
  cancelled: ['已撤回', 'neutral', false],
  finished: ['已结束', 'neutral', false],
};

/** 怎么参加 on a card with a button under it: tap it (`button`: 'tap', or 'fill' when the tap only fills in the command). */
function tapToJoin(ranked, button) {
  const label = ranked ? '接受挑战' : '加入练习';
  const then = button === 'fill' ? '，再点发送' : '';
  return card({ flexDirection: 'column', gap: 8, padding: '14px 16px', border: '1px solid #fed7aa', background: '#fffaf5' }, [
    box({ alignItems: 'center', justifyContent: 'space-between' }, [
      box({ alignItems: 'center', gap: 8 }, [
        icon('swords', 18, C.orangeInk),
        text({ fontSize: 17, fontWeight: 700 }, `点下方「${label}」按钮${then}${ranked ? '，先到先得' : ''}`),
      ]),
      text({ fontSize: 12, color: C.muted }, '15 分钟内有效 · Discord 选手也能接'),
    ]),
    text({ fontSize: 13, color: C.muted }, `发起人想撤回：在群里 ${BOT} 发送「取消排位」`),
  ]);
}

/**
 * 排位 / 练习 / 接受, and the group notice of a challenge from Discord.
 * `pics`: { vehicle }. `button`: the card is sent with a button under it
 * ('tap' / 'fill', see tapToJoin); without one it shows the commands.
 */
export function ladderChallengeCard(c, pics = {}, now = new Date(), assets = NO_ASSETS, button = null) {
  const ranked = c.kind !== 'practice';
  const p = c.period || {};
  const [label, tone, dot] = STATUS[c.status] || STATUS.open;
  const open = c.status === 'open' || !c.status;
  const accepted = c.status === 'accepted';
  const title = `${ranked ? '排位挑战' : '练习房'} #${c.id}`;
  const division = [ranked ? `BO${c.best_of || 5}` : '不计分', MODES[p.game_mode] || 'RB', POOL_NAMES[p.vehicle_pool] || null].filter(Boolean).join(' ');
  const subtitle = [p.name, division, c.from === 'discord' ? '来自 Discord' : null].filter(Boolean).join(' · ');

  const duel = card({ alignItems: 'center', justifyContent: 'space-between', padding: '18px 18px', opacity: open || accepted ? 1 : 0.6 }, [
    box({ alignItems: 'center', gap: 4 }, [
      person({ name: c.challenger, standing: c.standing, caption: ranked ? '挑战者' : '开房' }),
      num({ fontSize: 30, color: C.faint, width: 44, justifyContent: 'center' }, 'VS'),
      c.opponent ? person({ name: c.opponent, caption: ranked ? '应战' : '加入', lit: false }) : person({ empty: true, caption: open ? '空位' : '—' }),
    ]),
    vehicleBlock(c.vehicle, pics.vehicle, { width: 300, height: 150, label: ranked ? '本场载具' : '练习载具' }),
  ]);

  let next;
  if (open && button) {
    next = tapToJoin(ranked, button);
  } else if (open) {
    next = commands([
      [`接受 ${c.id}`, ranked ? '应战，先到先得' : '加入练习', true],
      ['取消排位', '发起人撤回'],
    ], '15 分钟内有效 · Discord 选手也能接');
  } else if (accepted) {
    const room = c.lobby_error ? '游戏房间没能自动开好，请双方自己开自定义房间' : '房间已开好，邀请已发到双方的游戏里，请上线进房';
    next = box({ flexDirection: 'column', gap: 12 }, [
      card({ alignItems: 'center', gap: 10, padding: '12px 16px', background: c.lobby_error ? '#fff7ed' : '#f0fdf4', border: `1px solid ${c.lobby_error ? '#fed7aa' : '#bbf7d0'}` }, [
        icon(c.lobby_error ? 'message-circle-warning' : 'circle-check', 20, c.lobby_error ? C.orangeInk : C.win),
        box({ flexDirection: 'column', gap: 4 }, [
          text({ fontSize: 15, fontWeight: 700, color: C.ink }, room),
          ranked && !c.lobby_error
            ? text({ fontSize: 14, color: C.muted }, `打完后机器人按对局结果自动记分，不用报分也不用确认${c.match_id ? `（比赛编号 #${c.match_id}）` : ''}`)
            : null,
        ].filter(Boolean)),
      ]),
      ranked && c.lobby_error
        ? commands([['报分 3:1', '打完报分（自己的比分在前）', true], ['确认', '对手确认']], c.match_id ? `比赛编号 #${c.match_id}` : `在群里 ${BOT} 后发送`)
        : null,
    ].filter(Boolean));
  } else {
    next = commands([['排位', '发起新的挑战', true], ['天梯赛', '本期安排']]);
  }

  return page({
    iconName: ranked ? 'swords' : 'flame',
    title,
    subtitle,
    side: tag(label, tone, { dot }),
  }, [duel, next], now, assets);
}

/** The vehicle of the day (ladder_day notice). `pics`: { vehicle, tomorrow }. */
export function ladderDayCard(d, pics = {}, now = new Date(), assets = NO_ASSETS) {
  const main = card({ alignItems: 'center', justifyContent: 'space-between', padding: '18px 22px' }, [
    vehicleBlock(d.vehicle, pics.vehicle, { width: 400, height: 200, label: `今日排位载具 · ${md(d.date)}` }),
    box({ flexDirection: 'column', gap: 12, width: 200 }, [
      d.first ? box({ alignSelf: 'flex-start' }, [tag('新赛期开始', 'brand', { iconName: 'sparkles' })]) : null,
      text({ fontSize: 15, color: C.muted, lineHeight: 1.5 }, '今天所有排位赛都用这辆，北京时间 0 点换下一辆。'),
      d.tomorrow
        ? box({ flexDirection: 'column', gap: 6, padding: '10px 12px', borderRadius: 12, background: C.soft }, [
          text({ fontSize: 12, fontWeight: 700, color: C.faint }, '明天'),
          picture(pics.tomorrow, 160, 80),
          text({ fontSize: 15, fontWeight: 700, color: C.ink, maxWidth: 176, overflow: 'hidden' }, d.tomorrow.name),
        ])
        : text({ fontSize: 14, color: C.muted }, `本期 ${md(d.ends_on)} 结束`),
    ].filter(Boolean)),
  ]);
  return page({
    iconName: 'calendar-days',
    title: '天梯赛',
    subtitle: d.period || '',
    side: box({ alignItems: 'center', gap: 6 }, divisionTags(d)),
  }, [main, commands([['排位', '发起挑战', true], ['练习', '开练习房'], ['天梯赛', '本期安排']])], now, assets);
}

/** 天梯赛. `pics`: { today, days: [data URI] }. */
export function ladderSeasonCard(s, pics = {}, now = new Date(), assets = NO_ASSETS) {
  if (!s?.period) {
    return page({ iconName: 'zap', title: '天梯赛', subtitle: '天梯排位赛' }, [
      card({ flexDirection: 'column', alignItems: 'center', padding: '28px 20px', gap: 8 }, [
        text({ fontSize: 19, fontWeight: 700, color: C.muted }, '现在没有进行中的天梯赛期'),
        s?.upcoming ? text({ fontSize: 14, color: C.faint }, `下一期「${s.upcoming.name}」${md(s.upcoming.starts_on)}开始`) : null,
      ].filter(Boolean)),
    ], now, assets);
  }
  const p = s.period;
  const next = (s.rotation || []).slice(1, 5);
  const open = s.challenges || [];
  const body = [
    card({ alignItems: 'center', justifyContent: 'space-between', padding: '18px 22px' }, [
      vehicleBlock(s.vehicle, pics.today, { width: 380, height: 190, label: '今日排位载具', note: '每天 0 点换下一辆' }),
      box({ flexDirection: 'column', gap: 8, width: 220 }, [
        text({ fontSize: 12, fontWeight: 700, color: C.faint, letterSpacing: 2 }, '本期'),
        num({ fontSize: 28, color: C.ink }, `${md(p.starts_on)} – ${md(p.ends_on)}`),
        text({ fontSize: 13, color: C.muted }, '北京时间 · 与锦标赛共用 MMR'),
        box({ alignItems: 'center', gap: 6, marginTop: 6 }, [
          icon('swords', 16, open.length ? C.orangeInk : C.faint),
          text({ fontSize: 15, fontWeight: 700, color: open.length ? C.orangeInk : C.muted }, open.length ? `${open.length} 个挑战等待应战` : '暂时没有等待应战的挑战'),
        ]),
      ]),
    ]),
  ];
  if (next.length) {
    body.push(box({ gap: 10 }, next.map((r, i) => card({ flexDirection: 'column', alignItems: 'center', gap: 4, flexGrow: 1, flexBasis: 0, padding: '10px 8px' }, [
      text({ fontSize: 13, fontWeight: 700, color: C.faint }, md(r.date)),
      picture(pics.days?.[i], 130, 65),
      text({ fontSize: 14, fontWeight: 700, color: C.ink, maxWidth: 140, overflow: 'hidden', justifyContent: 'center' }, r.vehicle?.name || '?'),
    ]))));
  }
  if (open.length) {
    body.push(card({ flexDirection: 'column', gap: 8, padding: '12px 16px' }, [
      text({ fontSize: 15, fontWeight: 700 }, '等待应战'),
      ...open.slice(0, 5).map((c) => box({ alignItems: 'center', justifyContent: 'space-between' }, [
        box({ alignItems: 'center', gap: 8 }, [
          num({ fontSize: 18, color: C.faint }, `#${c.id}`),
          text({ fontSize: 15, fontWeight: 700 }, c.challenger || c.challenger_id),
          c.kind === 'practice' ? tag('练习', 'info') : null,
        ].filter(Boolean)),
        cmd(`接受 ${c.id}`, { size: 13 }),
      ])),
    ]));
  }
  if (p.rewards) {
    body.push(card({ alignItems: 'flex-start', gap: 10, padding: '12px 16px' }, [
      icon('award', 18, C.prize),
      text({ fontSize: 14, color: C.ink, lineHeight: 1.5, flexShrink: 1 }, `本期奖励：${String(p.rewards).replace(/\s*\n\s*/g, '；')}`),
    ]));
  }
  body.push(commands([['排位', '发起挑战', true], ['接受 编号', '应战'], ['练习', '开练习房']], '需要先在网站填写 Statshark ID · 打完自动记分'));
  return page({
    iconName: 'zap',
    title: '天梯赛',
    subtitle: p.name,
    side: box({ alignItems: 'center', gap: 6 }, divisionTags(p)),
  }, body, now, assets);
}

// ---- Pictures ----

const big = async (base, unit, fetcher) => (await vehiclePicture(base, unit, fetcher, 'images')) || vehiclePicture(base, unit, fetcher);

/** The vehicle pictures a card needs, from the site at `base` (data URIs; null where there is none). */
export async function ladderPictures(kind, data, base, fetcher = fetch) {
  if (kind === 'challenge') return { vehicle: data?.vehicle?.unit ? await big(base, data.vehicle.unit, fetcher) : null };
  if (kind === 'day') {
    const [vehicle, tomorrow] = await Promise.all([
      data?.vehicle?.unit ? big(base, data.vehicle.unit, fetcher) : null,
      data?.tomorrow?.unit ? vehiclePicture(base, data.tomorrow.unit, fetcher) : null,
    ]);
    return { vehicle, tomorrow };
  }
  if (!data?.period) return {};
  const next = (data.rotation || []).slice(1, 5);
  const [today, ...days] = await Promise.all([
    data.vehicle?.unit ? big(base, data.vehicle.unit, fetcher) : null,
    ...next.map((r) => (r.vehicle?.unit ? vehiclePicture(base, r.vehicle.unit, fetcher) : null)),
  ]);
  return { today, days };
}
