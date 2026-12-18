// The stages of an event, for the stage guide above the event tabs
// (PhaseStepper.svelte): the four statuses split into the steps people go
// through, like Challonge's status menu. Optional steps say so; a time vote
// nobody voted in is marked skipped; check-in only shows when the event
// uses it; two-stage events show the group stage and the playoff apart; a
// stage whose matches are all played waits for the admin ("确认结果").
// Pure functions, tested with node --test.

import { GROUP_FORMATS, formatLabel } from "./tournament.js";
import { bracketMatchesOf, championshipMatchOf, isDoubleElimEvent, isTwoStageEvent } from "./event-view.js";

const decided = (m) => m.status === "completed" || m.status === "walkover";

/** Whether every match that can be played in the elimination bracket is decided and the final has a winner. */
function bracketDone(t) {
  const matches = bracketMatchesOf(t);
  if (!matches.length) return false;
  if (t.format === "swiss" && !isTwoStageEvent(t)) {
    const rounds = Number(t.swiss_rounds_effective) || 0;
    const played = Math.max(0, ...matches.map((m) => m.round || 0));
    return rounds > 0 && played >= rounds && matches.every(decided);
  }
  const final = championshipMatchOf(matches, isDoubleElimEvent(t));
  if (!final || !decided(final) || !final.winner_id) return false;
  return !matches.some((m) => !decided(m) && m.player1_id && m.player2_id);
}

/** Whether every group of a two-stage event has finished. */
export function groupStageDone(t) {
  const groups = t?.group_stage?.groups || [];
  return groups.length > 0 && groups.every((g) => g.complete);
}

/**
 * The steps of event `t`: [{ id, label, hint, optional, state, note? }],
 * state "done" | "current" | "upcoming" | "skipped". `note` on the current
 * step says what is happening right now when that is more than its hint.
 */
export function eventPhases(t) {
  if (!t) return [];
  const twoStage = isTwoStageEvent(t);
  const status = t.status;
  const hasVotes = (t.votes || []).length > 0;
  const steps = [];

  steps.push({ id: "voting", label: "时间投票", optional: true, hint: "选手投票选出比赛时间；管理员直接定好时间就跳过" });
  steps.push({ id: "registration", label: "报名", hint: twoStage ? "选手报名，管理员排种子、分小组" : "选手报名，管理员排种子" });
  if (t.checkin_enabled) steps.push({ id: "checkin", label: "签到", optional: true, hint: "开赛前 30 分钟开放，开赛时处理没签到的人" });
  if (twoStage) {
    const group = GROUP_FORMATS.find((f) => f.id === t.format)?.label || "瑞士轮";
    steps.push({ id: "group", label: "小组赛", hint: `组内${group}，每组前 ${t.advance_per_group || 1} 名晋级淘汰赛` });
    steps.push({ id: "playoff", label: "淘汰赛", hint: `${formatLabel(t.playoff_format)}，决出冠军` });
  } else {
    steps.push({ id: "play", label: "比赛", hint: `${formatLabel(t.format)}，选手报比分、对手确认` });
  }
  steps.push({ id: "review", label: "确认结果", hint: "全部比赛打完后，管理员核对比分并结束赛事" });
  steps.push({ id: "completed", label: "赛事结束", hint: t.points_table?.length ? "公布名次，积分计入积分榜" : "公布名次" });

  // Where the event is now, and what to say about it.
  let current = "voting";
  let note = "";
  if (status === "registration") {
    current = t.checkin_enabled && t.checkin?.open ? "checkin" : "registration";
  } else if (status === "in_progress") {
    if (twoStage && t.current_stage !== "playoff") {
      current = "group";
      if (groupStageDone(t)) note = "小组赛已全部打完，等待管理员开始淘汰赛";
    } else {
      current = bracketDone(t) ? "review" : twoStage ? "playoff" : "play";
      if (current === "review") note = "比赛已全部打完，等待管理员核对比分并结束赛事";
    }
  } else if (status === "completed") {
    current = "completed";
  }

  const at = steps.findIndex((s) => s.id === current);
  return steps.map((s, i) => {
    let state = i < at ? "done" : i === at ? "current" : "upcoming";
    // A vote nobody took part in was skipped (the time was set directly).
    if (s.id === "voting" && state === "done" && !hasVotes) state = "skipped";
    return { ...s, optional: Boolean(s.optional), state, ...(state === "current" && note ? { note } : {}) };
  });
}
