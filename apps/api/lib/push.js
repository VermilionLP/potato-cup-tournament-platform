import { parseScheduledDateTime } from './calendar.js';

/** Every kind the scheduler can send, with the wording used in the settings UI. */
export const PUSH_KINDS = Object.freeze({
  voting_open: { label: '投票开启', hint: '赛事开放投票时通知' , audience: 'all' },
  time_confirmed: { label: '时间确定', hint: '比赛时间定下来或改动时通知', audience: 'all' },
  start_1h: { label: '开赛前 1 小时', hint: '只提醒你已报名的赛事', audience: 'registered' },
  start_5m: { label: '开赛前 5 分钟', hint: '只提醒你已报名的赛事', audience: 'registered' },
});

export const DEFAULT_PREFS = Object.freeze({
  voting_open: true,
  time_confirmed: true,
  start_1h: true,
  start_5m: true,
});

const MINUTE = 60 * 1000;

/** Windows, in minutes before the start, for the two timed reminders. */
const WINDOWS = { start_1h: 60, start_5m: 5 };

function startOf(scheduledTime) {
  const parsed = parseScheduledDateTime(scheduledTime);
  if (!parsed) return null;
  return Date.UTC(parsed.year, parsed.month - 1, parsed.day, parsed.hour - 8, parsed.minute, 0);
}

/** Is this reminder due right now? Each window is (start - lead, start). */
export function reminderDue(kind, scheduledTime, now = Date.now()) {
  const lead = WINDOWS[kind];
  if (!lead) return false;
  const start = startOf(scheduledTime);
  if (!start) return false;
  return now >= start - lead * MINUTE && now < start;
}

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/**
 * Date *and* time, because a reminder that only says 20:30 does not say which day.
 * The stored value is Beijing time, so the weekday comes from the same fields rather
 * than from a Date object (which would shift by the server timezone).
 */
function whenOf(scheduledTime) {
  const parsed = parseScheduledDateTime(scheduledTime);
  if (!parsed) return '即将开始';
  const weekday = WEEKDAYS[new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay()];
  const date = `${parsed.year}-${String(parsed.month).padStart(2, '0')}-${String(parsed.day).padStart(2, '0')}`;
  const clock = `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
  return `${date}（${weekday}）${clock}`;
}

export function pushPayload(kind, tournament) {
  const url = `/tournament/${encodeURIComponent(tournament.id)}`;
  const when = whenOf(tournament.scheduled_time);
  const bodies = {
    voting_open: `${tournament.name} 开始投票，去选比赛时间`,
    time_confirmed: `${tournament.name} 的比赛时间定在 ${when}`,
    start_1h: `${tournament.name} 将在 ${when} 开始（还有 1 小时）`,
    start_5m: `${tournament.name} 将在 ${when} 开始（5 分钟后）`,
  };
  return {
    title: PUSH_KINDS[kind]?.label ? `SUCK · ${PUSH_KINDS[kind].label}` : 'SUCK 提醒',
    body: bodies[kind] || tournament.name,
    url,
    tag: `suck-${tournament.id}-${kind}`,
  };
}
