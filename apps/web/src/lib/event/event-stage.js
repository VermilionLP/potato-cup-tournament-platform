// Stage actions of the event page: status changes, the check-in switch,
// opening check-in and checking a player in, playoffs (start / withdraw), Swiss round count, the
// console's live match and the JSON download. `ctx` gives the page's state: tid(), tournament(),
// setTournament(t), bracketMatches(), live(), liveChannel(),
// setStageView(v), setPlayoffBusy(b), isAdmin(), load(), ensureAdmin().
// The time dialogs (TimeEditDialog, FinalTimeDialog) carry their own flows.

import { toast } from "svelte-sonner";
import { API } from "#lib/api.js";
import { askConfirm, askText } from "#lib/confirm.svelte.js";
import { downloadText } from "#lib/download.js";
import { isValidSwissRounds, MAX_SWISS_ROUNDS, MIN_SWISS_ROUNDS } from "#lib/event/tournament.js";
import { eventStatusLabel } from "#lib/event/event-view.js";

export function stageActions(ctx) {
  async function changeStatus(status) {
    if (!ctx.ensureAdmin()) return;
    try {
      ctx.setTournament(await API.updateStatus(ctx.tid(), status));
      toast.success(`赛事状态已切换至: ${eventStatusLabel(status)}`);
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function setCheckin(enabled) {
    if (!ctx.ensureAdmin()) return;
    try {
      await API.updateTournament(ctx.tid(), { checkin_enabled: enabled });
      toast.success(enabled ? "已开启签到：开赛前 30 分钟开放" : "已关闭签到");
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // 开始签到: opens check-in now and calls the players in the groups; again when it is open.
  async function openCheckin() {
    if (!ctx.ensureAdmin()) return;
    const again = Boolean(ctx.tournament()?.checkin?.open);
    const ask = again ? "再提醒一次还没签到的选手吗？会在 QQ 群和 Discord 里 @ 他们。" : "现在就开放签到，并在 QQ 群和 Discord 里通知已报名的选手，确定吗？";
    if (!(await askConfirm(ask))) return;
    try {
      const res = await API.openCheckin(ctx.tid());
      if (res.notified) toast.success(res.already_open ? "已再次提醒还没签到的选手" : "签到已开放，已通知选手");
      else if (res.already_open) toast.info("没有发送提醒：选手都已签到，或机器人没有启用");
      else toast.success("签到已开放");
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // An admin checks a player in (any time during registration).
  async function checkInFor(playerId) {
    if (!ctx.ensureAdmin()) return;
    try {
      await API.checkIn(ctx.tid(), playerId);
      toast.success(`已替 ${playerId} 签到`);
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // Puts a match live on this console's channel, or takes it off.
  async function toggleActiveMatch(match) {
    const isActive = ctx.live()?.active_match_id === match.id;
    try {
      await API.setActiveMatch(ctx.tid(), isActive ? null : match.id, ctx.liveChannel());
      ctx.setTournament(await API.getTournament(ctx.tid()));
      toast.success(isActive ? "已取消直播该场次" : "已开启该场次直播！");
    } catch (err) {
      toast.error("更新直播状态失败: " + err.message);
    }
  }

  async function playoffStep(question, call, done) {
    if (!(await askConfirm(question, { danger: /警告|撤回/.test(question) }))) return;
    ctx.setPlayoffBusy(true);
    try {
      await call(ctx.tid());
      ctx.setStageView(null);
      toast.success(done);
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      ctx.setPlayoffBusy(false);
    }
  }

  async function startPlayoffs() {
    if (!ctx.ensureAdmin()) return;
    const t = ctx.tournament();
    const q = t?.group_stage?.qualifiers?.length || 0;
    const warn = t?.group_stage?.warnings?.length
      ? "\n\n注意：晋级线上有同分，由报名种子决定（详见名单上方提示）。"
      : "";
    await playoffStep(
      `按当前名单生成淘汰赛（${q} 人）？生成后小组赛结果将被锁定。${warn}`,
      API.startPlayoffs,
      "淘汰赛已生成",
    );
  }

  async function withdrawPlayoffs() {
    if (!ctx.ensureAdmin()) return;
    const played = ctx.bracketMatches().some(
      (m) => (m.status === "completed" || m.status === "walkover") && m.player1_id && m.player2_id,
    );
    await playoffStep(
      played
        ? "【警告】淘汰赛已有比赛打完！撤回会删除整个淘汰赛对阵和比分，回到小组赛（可修改小组赛结果）。确定继续吗？"
        : "撤回淘汰赛并回到小组赛？淘汰赛对阵会被删除。",
      API.withdrawPlayoffs,
      "已撤回淘汰赛，回到小组赛",
    );
  }

  async function editSwissRounds() {
    if (!ctx.ensureAdmin()) return;
    const current = ctx.tournament()?.swiss_rounds ?? "";
    const input = await askText(
      `瑞士轮总轮数（${MIN_SWISS_ROUNDS}-${MAX_SWISS_ROUNDS}）。留空 = 自动（单循环，每人与同组所有人各打一场）。比赛进行中修改时，不能少于当前轮次。`,
      String(current),
    );
    if (input === null) return;
    const trimmed = input.trim();
    const rounds = trimmed === "" ? null : Number(trimmed);
    if (rounds !== null && !isValidSwissRounds(rounds)) {
      toast.error(`轮数必须是 ${MIN_SWISS_ROUNDS}-${MAX_SWISS_ROUNDS} 之间的整数，或留空表示自动`);
      return;
    }
    try {
      await API.setSwissRounds(ctx.tid(), rounds);
      toast.success(rounds === null ? "瑞士轮轮数已改为自动（单循环）" : `瑞士轮已设为 ${rounds} 轮`);
      await ctx.load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // Admin: download the event as JSON.
  function downloadJson() {
    const t = ctx.tournament();
    if (!t || !ctx.isAdmin()) return;
    downloadText(`potato-cup-${t.id}.json`, JSON.stringify(t, null, 2));
    toast.success("赛事 JSON 导出成功");
  }

  return { changeStatus, setCheckin, openCheckin, checkInFor, toggleActiveMatch, startPlayoffs, withdrawPlayoffs, editSwissRounds, downloadJson };
}
