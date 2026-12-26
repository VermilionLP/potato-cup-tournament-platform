// The QQ cards of the notices with buttons under them (official-notices.js),
// in the light site look of cards.js:
//
//   openCard     sign-ups are open for an event: 报名
//   checkinCard  check-in is open: 签到
//   confirmCard  a score waits for the opponent: 确认比分 / 有异议
//
// `button`: 'tap' (a tap does it), 'fill' (a tap only fills in the command)
// or null (no buttons: the community bot, so the card says what to send).

import { BOT, C, NO_ASSETS, box, card, cmd, dateParts, eventTagList, eventTitle, icon, num, page, tag, text, whenText } from './cards.js';

/** What to do next: which button to tap, or the commands. */
function nextStep({ iconName, tap, commands, note }, button) {
  const then = button === 'fill' ? '，再点发送' : '';
  return card({ flexDirection: 'column', gap: 9, padding: '15px 18px', border: '1px solid #fed7aa', background: '#fffaf5' }, [
    button
      ? box({ alignItems: 'center', gap: 8 }, [icon(iconName, 19, C.orangeInk), text({ fontSize: 18, fontWeight: 700 }, `${tap}${then}`)])
      : box({ alignItems: 'center', gap: 10 }, [text({ fontSize: 14, color: C.muted }, `在群里 ${BOT}`), ...commands.map((c, i) => cmd(c, { main: i === 0 }))]),
    text({ fontSize: 13, color: C.muted }, note),
  ]);
}

/** The event: day tile, name, tags; `side` on the right (a number and what it counts). */
function eventBlock(d, [value, label]) {
  const day = dateParts(d.scheduled_time);
  const tags = eventTagList(d);
  return card({ alignItems: 'center', gap: 18, padding: '20px' }, [
    box({ flexDirection: 'column', width: 84, height: 92, borderRadius: 18, background: C.orangeSoft, alignItems: 'center', justifyContent: 'center', flexShrink: 0 }, day ? [
      text({ fontSize: 14, color: C.orangeInk, fontWeight: 700 }, `${day.month}月`),
      num({ fontSize: 40, lineHeight: 1, color: C.orangeInk }, day.day),
      text({ fontSize: 13, color: C.muted, marginTop: 2 }, day.weekday),
    ] : [text({ fontSize: 15, color: C.muted }, '待定')]),
    box({ flexDirection: 'column', flexGrow: 1, flexShrink: 1, gap: 9 }, [
      eventTitle(d.event || '', { fontSize: 32 }),
      tags.length ? box({ gap: 6, flexWrap: 'wrap' }, tags.map(([l, tone]) => tag(l, tone))) : null,
      box({ alignItems: 'center', gap: 6 }, [icon('clock', 16, C.orangeInk), text({ fontSize: 16, fontWeight: 700 }, `${whenText(d.scheduled_time)}${day?.time ? ' 开赛（北京时间）' : ''}`)]),
    ]),
    value == null ? null : box({ flexDirection: 'column', alignItems: 'center', flexShrink: 0, gap: 3 }, [
      num({ fontSize: 44, lineHeight: 1, color: C.ink }, value),
      text({ fontSize: 13, color: C.muted }, label),
    ]),
  ]);
}

export function openCard(d, now, assets = NO_ASSETS, button = null) {
  return page({ iconName: 'trophy', title: '开放报名', subtitle: d.checkin ? '需要赛前签到' : '不用签到，报名后等开赛', side: tag('报名中', 'brand', { dot: true }) }, [
    eventBlock(d, [d.capacity, '个名额']),
    nextStep({
      iconName: 'circle-check',
      tap: '点下方「报名」按钮',
      commands: ['报名'],
      note: `要先用 QQ 登录过网站或绑定过选手${d.checkin ? ' · 开赛前 30 分钟开放签到，群里会通知' : ''}`,
    }, button),
  ], now, assets);
}

export function checkinCard(d, now, assets = NO_ASSETS, button = null) {
  return page({ iconName: 'circle-check', title: '签到开始了', subtitle: '已报名的选手请在开赛前签到', side: tag('签到中', 'success', { dot: true }) }, [
    eventBlock(d, [d.player_count == null ? null : `${d.checked_in ?? 0} / ${d.player_count}`, '发出时已签到']),
    nextStep({
      iconName: 'circle-check',
      tap: '点下方「签到」按钮',
      commands: ['签到'],
      note: '没签到的选手，开赛时可能被移出名单或判弃权 · 也可以到网站签到',
    }, button),
  ], now, assets);
}

export function confirmCard(d, now, assets = NO_ASSETS, button = null) {
  const side = (name, won) => box({ flexDirection: 'column', alignItems: 'center', width: 210, gap: 8 }, [
    text({ fontSize: 24, fontWeight: 700, color: won ? C.ink : C.muted, maxWidth: 210, overflow: 'hidden', justifyContent: 'center' }, name || '—'),
    won ? tag('胜', 'success') : tag('负'),
  ]);
  const first = Number(d.s1) > Number(d.s2);
  const score = (value, won) => num({ fontSize: 84, lineHeight: 1, color: won ? C.orange : C.faint }, value);
  return page({ iconName: 'swords', title: '请确认比分', subtitle: d.event || '', side: tag('等待确认', 'brand', { dot: true }) }, [
    card({ flexDirection: 'column', alignItems: 'center', gap: 14, padding: '24px 18px 18px' }, [
      box({ alignItems: 'center', justifyContent: 'center', gap: 14 }, [
        side(d.a, first),
        score(d.s1, first),
        num({ fontSize: 48, color: C.faint }, ':'),
        score(d.s2, !first),
        side(d.b, !first),
      ]),
      d.by ? text({ fontSize: 13, color: C.muted }, `${d.by} 提交`) : null,
    ]),
    nextStep({
      iconName: 'circle-check',
      tap: '比分对就点「确认比分」，不对点「有异议」',
      commands: ['确认', '有异议'],
      note: '10 分钟内不处理会自动生效 · 有异议的交给管理员处理',
    }, button),
  ], now, assets);
}
