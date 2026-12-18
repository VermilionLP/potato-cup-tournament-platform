// The fields of the Tacview-style labels by each aircraft in the flight
// path view (ReplayTracks.svelte), and which ones the visitor picked
// (remembered in this browser). In Tacview's groups, order and names (what
// the replay has: no call sign, ATC or fuel; AGL only on maps with terrain
// data, about a contour interval good), then this page's own.

export const FIELD_GROUPS = [
  [
    ["vehicle", "物体名称"],
    ["name", "飞行员名称"],
  ],
  [
    ["speed", "真空速 (TAS)"],
    ["ias", "指示空速 (IAS)"],
    ["mach", "马赫数 (Mach)"],
    ["alt", "海拔高度 (ASL)"],
    ["agl", "离地高度 (AGL)"],
  ],
  [
    ["aoa", "迎角 (AOA)"],
    ["roll", "滚转率 (RRT)"],
    ["turn", "转弯率 (TRT)"],
    ["radius", "转弯半径 (TRD)"],
  ],
  [
    ["g", "过载 (G)"],
    ["latg", "横向过载 (LatG)"],
    ["long", "纵向加速度 (LonG)"],
  ],
  [
    ["ek", "动能 (Ek)"],
    ["ep", "势能 (Ep)"],
    ["em", "机械能 (Em=Ek+Ep)"],
  ],
  [
    ["gs", "地速 (GS)"],
    ["climb", "垂直速度 (VS)"],
    ["hdg", "航向 (HDG)"],
    ["trk", "航迹 (TRK)"],
    ["fpa", "飞行路径角"],
  ],
  [
    ["slip", "侧滑角"],
    ["stall", "失速余量"],
    ["cl", "升力系数"],
    ["energy", "能量高度"],
    ["dist", "离敌机距离"],
    ["stores", "导弹和挂载"],
    ["rounds", "机炮弹药"],
    ["decoys", "诱饵弹"],
    ["controls", "襟翼和减速板"],
    ["limits", "超速提醒"],
  ],
];
const KEYS = FIELD_GROUPS.flat().map((f) => f[0]);

export const DEFAULT_FIELDS = ["name", "vehicle", "alt", "speed", "dist", "stores", "decoys", "limits"];
export const FIELD_PRESETS = [
  ["short", "简洁", ["name", "vehicle"]],
  ["default", "标准", DEFAULT_FIELDS],
  ["fight", "空战", ["name", "vehicle", "alt", "agl", "ias", "mach", "aoa", "g", "em", "stall", "dist", "stores", "rounds", "decoys", "limits"]],
  ["all", "全部", KEYS],
  ["none", "不显示", []],
];

const FIELDS_KEY = "replay-label-fields";

/** The fields picked in this browser, or the defaults. */
export function readFields() {
  try {
    const list = JSON.parse(localStorage.getItem(FIELDS_KEY) || "null");
    if (Array.isArray(list)) return list.filter((k) => KEYS.includes(k));
  } catch {
    // no storage here: the defaults
  }
  return DEFAULT_FIELDS;
}

/** Remembers `list` (in the fields' own order, unknown ones dropped) and returns it. */
export function saveFields(list) {
  const fields = KEYS.filter((k) => list.includes(k));
  try {
    localStorage.setItem(FIELDS_KEY, JSON.stringify(fields));
  } catch {
    // not remembered
  }
  return fields;
}
