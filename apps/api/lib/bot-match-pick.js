// Which of a player's open matches 报分 / 确认 / 有异议 (routes/bot.js) are
// about. With one open match, that one. With several (a ranked ladder match
// and a tournament match at once), the match of the Discord thread the
// command was sent in (`matchId`), else what was typed after the command
// (`which`): a ladder word picks the ladder match, a tournament word the
// other one, anything else an event by id or name.

import { LADDER_KIND } from '@potato-cup/shared/ladder-season.js';
import { RESULT_MESSAGES } from './bot-notices.js';

const LADDER_WORDS = new Set(['天梯', '排位', '天梯赛', '排位赛', 'ranked', 'ladder', 'rank']);
const EVENT_WORDS = new Set(['锦标赛', '赛事', '比赛', 'tournament', 'event', 'cup']);
/** 'ladder', 'event' or null for a typed word. */
export const matchKindWord = (q) => {
  const w = String(q || '').trim().toLowerCase();
  return LADDER_WORDS.has(w) ? 'ladder' : EVENT_WORDS.has(w) ? 'event' : null;
};

/**
 * { match } or { status: 404 | 409, message, code } for `list` (the player's
 * open matches, with tournament_name and event_kind). `none`: the message
 * when there is no match at all.
 */
export function pickOpenMatch(list, { which = null, matchId = null, none = RESULT_MESSAGES.noMatch } = {}) {
  if (!list.length) return { status: 404, message: none, code: 'NO_MATCH' };
  if (matchId != null && matchId !== '') {
    const inThread = list.find((m) => String(m.id) === String(matchId));
    if (inThread) return { match: inThread };
  }
  let left = list;
  if (which) {
    const q = String(which).trim().toLowerCase();
    const kind = matchKindWord(q);
    if (kind) {
      const hit = list.filter((m) => (m.event_kind === LADDER_KIND) === (kind === 'ladder'));
      if (!hit.length) return { status: 404, message: kind === 'ladder' ? RESULT_MESSAGES.noLadderMatch : RESULT_MESSAGES.noEventMatch, code: 'NO_MATCH' };
      left = hit;
    } else {
      const hit = list.filter((m) => m.tournament_id === which || String(m.tournament_name || '').toLowerCase().includes(q));
      if (hit.length) left = hit;
    }
  }
  if (left.length === 1) return { match: left[0] };
  return { status: 409, message: RESULT_MESSAGES.several(left.map((m) => m.tournament_name)), code: 'SEVERAL' };
}
