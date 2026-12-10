// 选人仪式 (group draft) of a two-stage event, stored in
// tournaments.group_draft (migration 063; rules in
// @potato-cup/shared/group-draft.js). Seeds come from the season points
// leaderboard (lib/draft-seeds.js). It only forms the groups: an admin
// starts it during registration (sign-ups close then, lib/registration.js),
// the captains of the four groups pick, and the event's start uses the
// groups (it is refused while anyone is left without a group).

import { DRAFT_GROUP_COUNT, draftAct, draftComplete, draftPrune, newDraft } from '@potato-cup/shared/group-draft.js';
import { inTransaction } from '../lib/transaction.js';
import { MatchRepo } from './match-repo.js';
import { LadderRepo } from './ladder-repo.js';
import { loadSeededPlayers } from './match/rows.js';

/** Why the start must wait for the draft, or null (`playerIds`: who will play). */
export function draftStartProblem(t, playerIds) {
  if (!t?.group_draft_enabled || !t.playoff_format) return null;
  if (!t.group_draft) return '这场赛事用选人仪式分组，请先在赛事页开始并完成选人';
  const draft = draftPrune(t.group_draft, playerIds);
  if (draft.missingCaptains.length) return '有种子选手已不在赛事中，请重新开始选人';
  if (!draftComplete(t.group_draft, playerIds)) {
    const left = playerIds.length - draft.captains.length - draft.picks.length;
    return `选人仪式还没有完成（还有 ${left} 人未分组）`;
  }
  return null;
}

export function GroupDraftRepo(db) {
  const matches = MatchRepo(db);

  /**
   * Start (or restart), pick or undo. `who`: { admin, id }. Returns { draft }
   * or { error, status } (409 with the current draft when `rev` is stale).
   */
  async function act(tournamentId, { action, player = null, rev = null }, who) {
    // Starting: automatic seeds are brought up to date first (the season
    // points leaderboard, lib/draft-seeds.js); manual seeds stay as set.
    if (action === 'start' && who.admin) {
      const t = (await db.query('SELECT status, seed_mode, group_draft_enabled FROM axsuck.tournaments WHERE id = $1', [tournamentId])).rows[0];
      if (t?.status === 'registration' && t.group_draft_enabled && t.seed_mode !== 'manual') await LadderRepo(db).autoSeeds(tournamentId);
    }
    const out = await inTransaction(db, async (client) => {
      const t = (await client.query(
        'SELECT status, playoff_format, group_draft_enabled, group_draft FROM axsuck.tournaments WHERE id = $1 FOR UPDATE',
        [tournamentId],
      )).rows[0];
      if (!t) return { error: 'Tournament not found', status: 404 };
      if (!t.group_draft_enabled || !t.playoff_format) return { error: '这场赛事没有开启选人仪式', status: 400 };
      if (t.status !== 'registration') return { error: '只能在报名阶段选人（开赛后分组已确定）', status: 400 };
      const draft = t.group_draft;
      if (draft && rev !== null && rev !== undefined && Number(rev) !== Number(draft.rev)) {
        return { error: '选人刚刚有了变化，已刷新为最新状态', status: 409, draft };
      }
      let next;
      if (action === 'start') {
        if (!who.admin) return { error: '只有管理员可以开始选人', status: 403 };
        const players = await loadSeededPlayers(client, tournamentId);
        if (players.length < DRAFT_GROUP_COUNT * 2) {
          return { error: `选人仪式分 ${DRAFT_GROUP_COUNT} 组，至少需要 ${DRAFT_GROUP_COUNT * 2} 名选手（当前 ${players.length} 人）`, status: 400 };
        }
        next = { ...newDraft(players.slice(0, DRAFT_GROUP_COUNT).map((p) => p.id)), rev: (Number(draft?.rev) || 0) + 1 };
      } else {
        const ids = (await client.query(
          `SELECT player_id FROM axsuck.tournament_players WHERE tournament_id = $1
           ORDER BY seed IS NULL, seed ASC, registered_at ASC`,
          [tournamentId],
        )).rows.map((r) => r.player_id);
        const result = draftAct(draft, { action, player }, { playerIds: ids, who });
        if (result.error) return { ...result, draft };
        next = result.draft;
      }
      await client.query('UPDATE axsuck.tournaments SET group_draft = $2::jsonb WHERE id = $1', [tournamentId, JSON.stringify(next)]);
      return { draft: next };
    });
    if (!out.error) {
      // The bracket preview follows the groups (none until the draft is complete).
      await matches.generateBracket(tournamentId).catch(() => {});
    }
    return out;
  }

  return { act };
}
