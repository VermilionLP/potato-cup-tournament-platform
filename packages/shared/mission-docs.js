// What the trigger blocks of a mission do, in words, for the mission
// editor's logic view: each event, condition and action type the
// community maps use, and their common settings. Written for this site (in
// Chinese and English; the page shows one by its language) from the game's
// mission editor and the maps themselves. A type that isn't here is shown
// with its raw settings only.

/** @typedef {{ zh: string, en: string }} Text */

/** How a trigger works, shown above the trigger list. */
export const LOGIC_OVERVIEW = {
  zh: '触发器 = 事件（什么时候检查）→ 条件（是否满足）→ 动作（满足时执行，不满足执行「否则」动作）。「依次执行」时动作按顺序一个接一个运行，「等待」会推迟它后面的所有动作；关掉的触发器不会被检查，要由别的触发器用「启用触发器」打开。',
  en: 'A trigger = event (when it is checked) → conditions (whether they hold) → actions (run when they do; else-actions when not). With "one by one" the actions run in order and a wait delays every action after it. A disabled trigger is never checked until another trigger turns it on with triggerEnable.',
};

/** @type {Record<string, Record<string, Text>>} */
export const TYPE_DOCS = {
  events: {
    initMission: { zh: '任务开始时触发一次。用于开局设置。', en: 'Fires once when the mission starts. For one-time setup.' },
    periodicEvent: { zh: '触发器开启期间，每隔 time 秒检查一次条件。', en: 'While the trigger is on, checks the conditions every `time` seconds.' },
    timeExpires: { zh: '计时到点时触发。', en: 'Fires when a timer runs out.' },
  },
  conditions: {
    varCompareInt: { zh: '比较整数变量：var_value 和 value（或另一个变量 var_value_other）按 comparasion_func 比较（less 小于、more 大于、equal 等于、notEqual 不等于）。', en: 'Compares an integer variable: var_value against value (or another variable, var_value_other) by comparasion_func (less, more, equal, notEqual).' },
    varCompareReal: { zh: '比较小数变量，用法同整数比较。', en: 'Compares a decimal variable, like varCompareInt.' },
    varCompareBool: { zh: '检查是 / 否变量的值。', en: 'Checks a yes/no variable.' },
    missionIsZoneCaptured: { zh: '区域被某一方占领时成立（army：0 中立、1 A 队、2 B 队）。', en: 'True when an area is held by a side (army: 0 neutral, 1 team A, 2 team B).' },
    unitWhenInArea: { zh: '单位（或小队）在区域里（或不在）时成立；math 决定要全部还是任一单位满足。', en: 'True when units (or a squad) are inside (or outside) an area; math says whether all or any must be.' },
    unitWhenStatus: { zh: '单位达到某种状态时成立，例如存活、被摧毁、被标记。', en: 'True when units reach a status, such as alive, destroyed or marked.' },
    unitWhenCountMatches: { zh: '满足条件的单位数量和 value 比较（func）。常用来判断一队是否还有存活的玩家。', en: 'Compares the number of matching units with value (func). Often used to tell whether a team still has a living player.' },
    unitWhenHit: { zh: '单位被命中时成立。', en: 'True when a unit is hit.' },
    playersWhenStatus: { zh: '玩家达到某种状态时成立。', en: 'True when players reach a status.' },
  },
  actions: {
    wait: { zh: '等待 time 秒再执行后面的动作（只在「依次执行」时有效）。', en: 'Waits `time` seconds before the actions after it (only with one-by-one).' },
    triggerEnable: { zh: '开启 target 列出的触发器，让它们开始被检查。', en: 'Turns on the triggers listed in target so they start being checked.' },
    triggerDisable: { zh: '关闭 target 列出的触发器。不要在动作中途关掉自己：游戏会立刻停止该触发器，后面的动作不执行；只运行一次请关掉「运行后保持开启」。', en: 'Turns off the triggers listed in target. Do not turn the trigger itself off midway: the game stops it right there and the actions after it never run; to run once, turn off "stay on after running".' },
    triggerActivate: { zh: '立即运行另一个触发器：activate_type 决定是先检查它的条件还是直接执行动作，after_activation 决定运行后开启还是关闭它。', en: 'Runs another trigger now: activate_type says whether its conditions are checked first, after_activation whether it is left on or off.' },
    varSetInt: { zh: '把整数变量 var 设为 value。', en: 'Sets the integer variable var to value.' },
    varSetReal: { zh: '把小数变量 var 设为 value。', en: 'Sets the decimal variable var to value.' },
    varSetBool: { zh: '把是 / 否变量 var 设为 value。', en: 'Sets the yes/no variable var to value.' },
    varModify: { zh: '用 operator 改变量 var：add 加、mul 乘、subAB 减……；勾选 use_variable 时用另一个变量 var_value 的值。', en: 'Changes the variable var by operator: add, mul, subAB...; with use_variable, by the value of another variable, var_value.' },
    missionMarkAsRespawnPoint: { zh: '把 target 区域设为 team 队的重生点。isStrictSpawn：玩家按顺序分到这些点；loc_name 是重生点在地图上的名字。', en: 'Makes the target areas respawn points for team. isStrictSpawn: players are given the points in order; loc_name is the point\'s name on the map.' },
    missionMarkAsCaptureZone: { zh: '把 target 区域设为占领区（army：开始时属于哪一方；timeMultiplier：占领速度）。决斗图用它在两队进入战斗区域时结束回合。', en: 'Makes the target area a capture zone (army: who holds it at first; timeMultiplier: capture speed). Duel maps use it to end a round once both teams are in the battle area.' },
    missionBattleArea: { zh: '设置战斗区域 area：air / ground 对哪类载具生效，killOutOfBattleArea 出界即摧毁，mapArea 作为地图边界。', en: 'Sets the battle area: air / ground says which vehicles it holds, killOutOfBattleArea destroys those who leave, mapArea makes it the map\'s edge.' },
    playerForceMoveToRespawnScreen: { zh: '把 target 的玩家送回重生（选择载具）界面。之后要等几秒再开始下一回合，否则被击落的玩家可能没有重生点。', en: 'Sends the target players back to the respawn (vehicle choice) screen. Wait a few seconds after it before the next round starts, or players who were shot down may have no respawn point.' },
    gameMPChangeScore: { zh: '改变 team 队的分数（value，可为负数；valueSystem：按数值或百分比）。', en: 'Changes team\'s score (value, may be negative; valueSystem: amount or percentage).' },
    missionSetTimeIndicator: { zh: '在屏幕上用倒计时显示变量 var 的值。', en: 'Shows the variable var on screen as a countdown.' },
    missionSetTargetsIndicator: { zh: '在屏幕上显示目标指示（target 的单位、图标和数量）。', en: 'Shows a target indicator on screen (the target units, an icon and a count).' },
    missionSetTimeSpeed: { zh: '设置游戏时间速度（speed，1 = 正常）。', en: 'Sets game time speed (speed, 1 = normal).' },
    unitSetProperties: { zh: '修改 object 单位的属性，例如 cannotShoot（不能开火）。', en: 'Changes properties of the object units, such as cannotShoot.' },
    unitMark: { zh: '给 target 单位打上标记（target_marking），供其他条件按标记筛选。', en: 'Marks the target units (target_marking) so other conditions can filter by it.' },
    unitPutToSleep: { zh: '让 target 单位休眠（从战斗里拿掉，不再行动）。', en: 'Puts the target units to sleep (out of the battle).' },
    unitRespawn: { zh: '让 target 单位重生。', en: 'Respawns the target units.' },
    missionCompleted: { zh: '结束任务，判定胜利。', en: 'Ends the mission as a win.' },
    missionFailed: { zh: '结束任务，判定失败。', en: 'Ends the mission as a loss.' },
    playHint: { zh: '在屏幕上显示提示文字。', en: 'Shows a hint on screen.' },
  },
};

/** Common settings of those types, by key. @type {Record<string, Text>} */
export const PARAM_DOCS = {
  time: { zh: '秒数', en: 'Seconds' },
  target: { zh: '对象：触发器、区域、单位或小队的名字；@ 开头是变量里存的名字。可以有多个。', en: 'What it acts on: a trigger, area, unit or squad name; @name is a name held in a variable. May be repeated.' },
  object: { zh: '对象单位或小队的名字。', en: 'The unit or squad.' },
  var: { zh: '变量名（不带 @）。', en: 'Variable name (no @).' },
  var_value: { zh: '要比较或使用的变量名。', en: 'The variable to compare or use.' },
  var_value_other: { zh: '和它比较的另一个变量（设了就不用 value）。', en: 'Another variable to compare with (instead of value).' },
  value: { zh: '数值。', en: 'The value.' },
  comparasion_func: { zh: '比较方式：less 小于、more 大于、equal 等于、notEqual 不等于。', en: 'Comparison: less, more, equal, notEqual.' },
  operator: { zh: '运算：add 加、subAB 减、mul 乘、divAB 除……', en: 'Operation: add, subAB, mul, divAB...' },
  use_variable: { zh: '用变量 var_value 的值代替 value。', en: 'Use the variable var_value instead of value.' },
  team: { zh: '队伍：A 或 B。', en: 'Team: A or B.' },
  army: { zh: '阵营：0 中立、1 A 队、2 B 队。', en: 'Side: 0 neutral, 1 team A, 2 team B.' },
  activate_type: { zh: 'checkConidtions：先检查条件；否则直接执行动作。', en: 'checkConidtions: check its conditions first; otherwise run its actions.' },
  after_activation: { zh: '运行后：disable 关闭它、enable 保持开启。', en: 'Afterwards: disable turns it off, enable leaves it on.' },
  isStrictSpawn: { zh: '按顺序分配重生点（每人一个）。', en: 'Hand out the respawn points in order (one each).' },
  radius: { zh: '半径（米），-1 = 用区域本身的大小。', en: 'Radius (m); -1 = the area\'s own size.' },
  timeMultiplier: { zh: '占领速度倍率。', en: 'Capture speed multiplier.' },
  speed: { zh: '时间速度，1 = 正常。', en: 'Time speed, 1 = normal.' },
  killOutOfBattleArea: { zh: '离开区域的载具被摧毁。', en: 'Vehicles that leave the area are destroyed.' },
  cannotShoot: { zh: '不能开火。', en: 'Can\'t fire.' },
  enableAfterComplete: { zh: '运行完后保持开启，下次还会触发；否则只触发一次。', en: 'Stay on after running, to fire again; otherwise it fires once.' },
  disableAfter: { zh: '多少秒后取消这个重生点（0 = 不取消）。', en: 'Remove the respawn point after this many seconds (0 = never).' },
  valueSystem: { zh: 'amount 按数值、percentage 按百分比。', en: 'amount or percentage.' },
};

/** The text of a doc entry in the page's language ('zh' / 'en'); '' when there is none. */
export const docText = (doc, locale) => (doc ? (locale === 'en' ? doc.en : doc.zh) : '');
