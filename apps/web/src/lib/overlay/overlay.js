// Stream overlay helpers for every format: single elimination, double
// elimination, Swiss and the group stage of two-stage events.
//
// A "stage" is one round of one bracket, keyed "<bracket>:<round>" (e.g.
// "wb:2", "lb:1", "gf:1", "sw:3", "main:1"). Round numbers repeat across the
// winners bracket, losers bracket and grand final, so the overlay must never
// group matches by round number alone.

import { bracketRoundLabel, buildMatchOrder, roundLabel, roundShortLabel } from "../bracket/bracket.js";

export const GROUP_STAGE_BRACKETS = ["sw", "gse", "gwb", "glb"];
const decided = (m) => m.status === "completed" || m.status === "walkover";
const isBye = (m) => decided(m) && m.winner_id && (!m.player1_id || !m.player2_id);

export const stageKey = (m) => `${m.bracket || "main"}:${m.round}`;

function bracketTotals(matches) {
  const totals = {};
  for (const m of matches) {
    const b = m.bracket || "main";
    if (m.round > (totals[b] || 0)) totals[b] = m.round;
  }
  return totals;
}

/** "QF", "SF", "F" or the round number, English (single elimination). */
function mainRoundEn(round, total) {
  if (round === 0) return { en: "Third Place", tag: "3RD" };
  const d = total - round + 1;
  if (d === total) return { en: "Final", tag: "FINAL" };
  if (d === total - 1) return { en: "Semifinals", tag: "SF" };
  if (d === total - 2) return { en: "Quarterfinals", tag: "QF" };
  return { en: `Round ${d}`, tag: `R${d}` };
}

/**
 * English names for the overlays (always English): { en: "Winners Round 2",
 * tag: "WB R2" }.
 */
export function stageEnglish(bracket, round, totals) {
  const total = totals[bracket] || 1;
  const played = total - round + 1;
  switch (bracket) {
    case "sw":
      return { en: `Swiss Round ${round}`, tag: `SWISS R${round}` };
    case "gse": {
      const r = mainRoundEn(round, total);
      return { en: `Group Stage · ${r.en}`, tag: `GROUP ${r.tag}` };
    }
    case "gwb":
      return round === 1 ? { en: "Group · Winners Qualifier", tag: "GROUP WB Q" } : { en: `Group · Winners Round ${played}`, tag: `GROUP WB R${played}` };
    case "glb":
      return round === 1 ? { en: "Group · Losers Qualifier", tag: "GROUP LB Q" } : { en: `Group · Losers Round ${played}`, tag: `GROUP LB R${played}` };
    case "wb":
      return round === 1 ? { en: "Winners Final", tag: "WB FINAL" } : { en: `Winners Round ${played}`, tag: `WB R${played}` };
    case "lb":
      return round === 1 ? { en: "Losers Final", tag: "LB FINAL" } : { en: `Losers Round ${played}`, tag: `LB R${played}` };
    case "gf":
      return { en: "Grand Final", tag: "GRAND FINAL" };
    default:
      return mainRoundEn(round, total);
  }
}

/** { label, short, en, tag } for a stage of `matches` (the matches shown). */
export function stageLabels(bracket, round, totals) {
  return { ...stageLabelsZh(bracket, round, totals), ...stageEnglish(bracket, round, totals) };
}

function stageLabelsZh(bracket, round, totals) {
  const total = totals[bracket] || 1;
  switch (bracket) {
    case "sw":
      return { label: `瑞士轮 第 ${round} 轮`, short: `R${round}` };
    case "gse":
      return { label: `小组赛 · ${roundLabel(round, total)}`, short: `G·${roundShortLabel(round, total)}` };
    case "gwb":
      return { label: `小组赛 · ${round === 1 ? "胜者组出线战" : bracketRoundLabel("wb", round, total)}`, short: `GW${total - round + 1}` };
    case "glb":
      return { label: `小组赛 · ${round === 1 ? "败者组出线战" : bracketRoundLabel("lb", round, total)}`, short: `GL${total - round + 1}` };
    case "wb":
      return { label: bracketRoundLabel("wb", round, total), short: round === 1 ? "WBF" : `WB${total - round + 1}` };
    case "lb":
      return { label: bracketRoundLabel("lb", round, total), short: round === 1 ? "LBF" : `LB${total - round + 1}` };
    case "gf":
      return { label: "总决赛", short: "GF" };
    default:
      return { label: roundLabel(round, total), short: roundShortLabel(round, total) };
  }
}

/**
 * Stages in playing order: [{ key, bracket, round, label, short, matches }].
 * Byes are left out of `matches`; a stage made only of byes is dropped.
 */
export function overlayStages(matches = []) {
  const order = buildMatchOrder(matches);
  const totals = bracketTotals(matches);
  const byKey = new Map();
  for (const m of matches) {
    const key = stageKey(m);
    if (!byKey.has(key)) byKey.set(key, { key, bracket: m.bracket || "main", round: m.round, all: [] });
    byKey.get(key).all.push(m);
  }
  const firstOrder = (s) => Math.min(...s.all.map((m) => order.get(m.id) ?? Infinity));
  return [...byKey.values()]
    .map((s) => ({
      ...s,
      ...stageLabels(s.bracket, s.round, totals),
      matches: s.all
        .filter((m) => !isBye(m))
        .sort((a, b) => (a.swiss_group || 0) - (b.swiss_group || 0) || a.position - b.position || a.id - b.id),
      first: firstOrder(s),
    }))
    .filter((s) => s.matches.length)
    .sort((a, b) => a.first - b.first)
    .map(({ all, first, ...s }) => s);
}

/**
 * Labels for one match (HUD badge, ticker).
 * @returns {{ label: string, short: string, en?: string, tag?: string }}
 */
export function matchStageLabels(match, matches = []) {
  if (!match) return { label: "", short: "" };
  return stageLabels(match.bracket || "main", match.round, bracketTotals(matches));
}

/**
 * The stage to show: an explicit key (or, for single elimination and Swiss,
 * a plain round number) when it exists; otherwise the first stage with a
 * match ready to play, then the first with players still to play, and once
 * everything is played the last stage that was played.
 */
export function pickStage(stages = [], wanted = null) {
  if (!stages.length) return null;
  if (wanted !== null && wanted !== undefined && wanted !== "") {
    const text = String(wanted);
    const exact = stages.find((s) => s.key === text);
    if (exact) return exact;
    // A bare round number is ambiguous in double elimination: ignored there.
    if (/^-?\d+$/.test(text)) {
      const round = Number(text);
      const legacy = stages.find((s) => s.round === round && ["main", "sw"].includes(s.bracket));
      if (legacy) return legacy;
    }
  }
  const ready = stages.find((s) => s.matches.some((m) => !decided(m) && m.player1_id && m.player2_id));
  if (ready) return ready;
  const waiting = stages.find((s) => s.matches.some((m) => !decided(m) && (m.player1_id || m.player2_id)));
  if (waiting) return waiting;
  const played = stages.filter((s) => s.matches.some(decided));
  return played[played.length - 1] || stages[0];
}

/**
 * Players still in the event, for dimming eliminated players; null when
 * nobody is eliminated by losing a match (Swiss).
 * Single elimination: one loss. Double elimination: a loss in the losers
 * bracket or the grand final, or a winners-bracket loss without a
 * losers-bracket slot.
 */
export function playersStillIn(players = [], matches = [], { swiss = false } = {}) {
  if (swiss) return null;
  const alive = new Set(players.map((p) => p.id));
  const doubleElim = matches.some((m) => m.bracket === "wb" || m.bracket === "gwb");
  const losses = new Map();
  for (const m of matches) {
    if (!decided(m) || !m.winner_id || !m.player1_id || !m.player2_id) continue;
    const loser = m.winner_id === m.player1_id ? m.player2_id : m.player1_id;
    losses.set(loser, (losses.get(loser) || 0) + 1);
    if (!doubleElim || ["lb", "glb", "gf", "main", "gse"].includes(m.bracket)) alive.delete(loser);
  }
  // A grand-final loser before a reset may still be in; the last decided
  // grand final settles it.
  const gf = matches.filter((m) => m.bracket === "gf" && decided(m) && m.winner_id).sort((a, b) => b.position - a.position);
  if (gf.length && gf[0].position === 1 && matches.some((m) => m.bracket === "gf" && m.position === 2 && !decided(m) && m.player1_id && m.player2_id)) {
    const first = gf[0];
    alive.add(first.winner_id === first.player1_id ? first.player2_id : first.player1_id);
  }
  return alive;
}

/** English league name for the overlays: "Diamond III", "Grandmaster", "Unranked". */
export function tierEnglish(tier) {
  const key = String(tier?.key || "");
  if (!key || key === "unrated") return "Unranked";
  if (key === "grandmaster") return "Grandmaster";
  const [group, n] = key.split("-");
  const name = group.charAt(0).toUpperCase() + group.slice(1);
  return n ? `${name} ${["", "I", "II", "III"][Number(n)] || n}` : name;
}

const POOL_EN = { prop: "PROP", "legacy-jet": "EARLY JET", "top-jet": "TOP JET", proleague: "PRO LEAGUE BVR" };
const FORMAT_EN = { single_elim: "SINGLE ELIMINATION", double_elim: "DOUBLE ELIMINATION", swiss: "SWISS" };

/** The event's mode, type and format in English: ["RB", "PROP", "DOUBLE ELIMINATION"]. */
export function eventTagsEnglish(t) {
  if (!t) return [];
  const format = t.loser_advances && t.format === "single_elim" ? "LOSER ADVANCES" : FORMAT_EN[t.format] || String(t.format || "").replace(/_/g, " ").toUpperCase();
  return [String(t.game_mode || "").toUpperCase(), POOL_EN[t.vehicle_pool] || "", format].filter(Boolean);
}

/** "20:00" from a stored Beijing "YYYY-MM-DDTHH:mm" time ("" without one). */
export function startClock(value) {
  const m = String(value || "").match(/[T ](\d{2}:\d{2})/);
  return m ? m[1] : "";
}
