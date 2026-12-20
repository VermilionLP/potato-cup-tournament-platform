// The mission editor's map and logic views (MissionMap, MissionLogic): the
// words and colours for what the shared rules find
// (@potato-cup/shared/mission-areas.js, mission-triggers.js,
// mission-checks.js), and the map's view box.

/** What an area is for: label and colours (stroke / fill classes). */
export const ROLES = {
  spawn: { label: "出生点", stroke: "stroke-primary", fill: "fill-primary/15", text: "fill-brand-ink" },
  battle: { label: "战斗区域", stroke: "stroke-emerald-600 dark:stroke-emerald-400", fill: "fill-emerald-500/5", text: "fill-emerald-700 dark:fill-emerald-300" },
  border: { label: "出界边界", stroke: "stroke-loss", fill: "fill-transparent", text: "fill-loss" },
  capture: { label: "占领区", stroke: "stroke-sky-600 dark:stroke-sky-400", fill: "fill-sky-500/10", text: "fill-sky-700 dark:fill-sky-300" },
  rearm: { label: "补给区", stroke: "stroke-violet-600 dark:stroke-violet-400", fill: "fill-violet-500/10", text: "fill-violet-700 dark:fill-violet-300" },
  other: { label: "其他区域", stroke: "stroke-muted-foreground", fill: "fill-transparent", text: "fill-muted-foreground" },
};
export const ROLE_KEYS = Object.keys(ROLES);

/** Team colours (A gold, B purple, as everywhere on the site). */
export const TEAM = {
  1: { label: "A 队", stroke: "stroke-side-a", fill: "fill-side-a/20", text: "fill-side-a" },
  2: { label: "B 队", stroke: "stroke-side-b", fill: "fill-side-b/20", text: "fill-side-b" },
};

/** An area's colours: a spawn point by its team, the rest by role. */
export const areaStyle = (a) => (a.role === "spawn" && TEAM[a.team]) || ROLES[a.role] || ROLES.other;

/** The size fields an area type has: [key, label]. */
export function sizeFields(type) {
  if (type === "Sphere") return [["rx", "半径（米）"]];
  if (type === "Cylinder") return [["rx", "半径（米）"], ["ry", "半高（米）"]];
  return [["rx", "东西半宽（米）"], ["rz", "南北半宽（米）"], ["ry", "半高（米）"]];
}

/** The size changes for a new size `value` of field `key` (a Sphere keeps its three radii equal, a Cylinder its two). */
export function sizeChange(type, key, value) {
  if (type === "Sphere") return { rx: value, ry: value, rz: value };
  if (type === "Cylinder" && key === "rx") return { rx: value, rz: value };
  return { [key]: value };
}

/**
 * The world box ([x0, z0, x1, z1]) that shows `objects` ({ x, z, rx, rz })
 * with a margin, at least `min` metres across.
 */
export function boxOf(objects, { margin = 0.12, min = 2000 } = {}) {
  if (!objects.length) return [-min / 2, -min / 2, min / 2, min / 2];
  let [x0, z0, x1, z1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const o of objects) {
    const r = Math.max(o.rx || 0, o.rz || 0);
    x0 = Math.min(x0, o.x - r);
    x1 = Math.max(x1, o.x + r);
    z0 = Math.min(z0, o.z - r);
    z1 = Math.max(z1, o.z + r);
  }
  const w = Math.max(min, x1 - x0, z1 - z0) * (1 + margin * 2);
  const [cx, cz] = [(x0 + x1) / 2, (z0 + z1) / 2];
  return [cx - w / 2, cz - w / 2, cx + w / 2, cz + w / 2];
}

/** Compass heading (0 = north) from one point to another. */
export const headingTo = (from, to) => Math.round(((Math.atan2(to.x - from.x, to.z - from.z) * 180) / Math.PI + 360) % 360);

/** A line of points [t, x, z, ...] as an SVG path in map coordinates (x, -z). */
export const linePath = (pts) => pts.map((p, i) => `${i ? "L" : "M"}${Math.round(p[1])},${Math.round(-p[2])}`).join("");

// ---- Logic ----

const secs = (n) => `${Math.round(Number(n) * 100) / 100}`;

/** A check (from missionChecks) in words. */
export function checkText(c) {
  const t = c.trigger || "";
  switch (c.code) {
    case "respawn-screen-wait":
      return `「${t}」：强制回到重生界面前只等了 ${secs(c.seconds)} 秒（建议至少 3 秒），被击落的玩家可能没有重生点`;
    case "next-round-wait":
      return `「${t}」：回到重生界面后 ${secs(c.seconds)} 秒就开始下一回合（建议至少 1 秒）`;
    case "respawn-poll":
      return `「${t}」：每 ${secs(c.seconds)} 秒设置一次重生点，太频繁（建议 1 秒）`;
    case "self-disable-midway":
      return `「${t}」：在动作中途关掉了自己，游戏会立刻停止这个触发器，后面的动作不会执行`;
    case "noop-var-modify":
      return `「${t}」：对变量 ${c.variable} 的修改不会改变它（乘 1 或加 0），可以删掉`;
    case "missing-trigger":
      return `「${t}」：要开关的触发器「${c.name}」不存在`;
    case "missing-area":
      return `「${t}」：用到的区域「${c.name}」不存在`;
    case "undeclared-variable":
      return `「${t}」：变量「${c.name}」没有在 variables 里定义`;
    default:
      return `「${t}」：${c.code}`;
  }
}

/** What a fix does, for its button's tooltip. */
export function fixText(c) {
  switch (c.code) {
    case "respawn-screen-wait":
      return "在它前面等待 3 秒";
    case "next-round-wait":
      return "在开始下一回合前等待 1 秒";
    case "respawn-poll":
      return "改成每 1 秒检查一次";
    case "self-disable-midway":
      return "从关闭列表里去掉它自己";
    case "noop-var-modify":
      return "删掉这个动作";
    default:
      return "";
  }
}

/** Section names of a trigger. */
export const SECTION_LABELS = { events: "事件（什么时候检查）", conditions: "条件", actions: "动作", else_actions: "否则（条件不满足时）" };

/** A trigger's key that stays the same across edits (its categories and name). */
export const triggerKey = (t) => [...(t.path || []), t.name].join("/");

/** Parameters shown as one row each, with repeated keys (target) kept together. */
export function paramRows(params) {
  const rows = [];
  for (const p of params) {
    const last = rows[rows.length - 1];
    if (last && last.key === p.key) last.values.push(p);
    else rows.push({ key: p.key, type: p.type, values: [p] });
  }
  return rows;
}
