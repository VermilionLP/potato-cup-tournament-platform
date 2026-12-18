# 战争雷霆录像文件（.wrpl）说明

本文写给游戏更新后要修录像预览的人。代码在 `packages/shared/wrpl.js`（网页 `/replay` 和 API 共用），各段的注释是第一手说明；这里把它们串起来，并写下每一项是怎么核对出来的、更新后先查哪里。

格式没有官方文档，以下都来自公开项目和我们自己拿真实录像核对的结果。**仓库里不放真实录像**，测试用的是 `apps/api/test/helpers/wrpl-writer.js` 拼出来的假数据。

参考项目：

- [LivingTheDagor/WrplReplayParser](https://github.com/LivingTheDagor/WrplReplayParser)（BSD-3）：最完整的数据包格式参考，消息名（FMSync、UnitHitEffects 等）都按它的叫法。
- [llama-for3ver/wt_replay_decoder](https://github.com/llama-for3ver/wt_replay_decoder)：文件头的偏移。
- [Warthunder-Open-Source-Foundation/wt_blk](https://github.com/Warthunder-Open-Source-Foundation/wt_blk)（MIT）：二进制 BLK 格式。
- [gszabi99/War-Thunder-Datamine](https://github.com/gszabi99/War-Thunder-Datamine)：机型名称和飞行模型。
- [ShioUmiusi/WT-MAP-ANALYZE](https://github.com/ShioUmiusi/WT-MAP-ANALYZE)（MIT）：地图地形。

## 1. 文件结构

| 位置 | 内容 |
|---|---|
| 0 – 1223 | 固定 1224 字节的文件头（见下表） |
| 之后 2 或 10 字节 | 未知。旧文件 2 字节；2026 年起（版本 101421 及以上）是 10 字节 `3c 00 25 00 00 00 3d 00 02 00` |
| `settingsSize` 字节 | 任务设置，二进制 BLK（服务器录像的分段里为 0） |
| 到 `resultsOffset` | 数据包流，zlib 压缩；新文件是 ZSTD（`streamCompression` 判断） |
| `resultsOffset` 到文件尾 | 战斗结果，二进制 BLK：每个玩家的名字、联队、队伍、击杀、死亡、得分、载具 |

服务器录像（从 Gaijin CDN 下载，`wt-replays-cdnnow.cdn.gaijin.net/0<十六进制 id>/0000.wrpl`、`0001.wrpl`…）分成多段，只有最后一段有结果（其余段 `resultsOffset` 为 0）。

**合并分段**：每段都是完整的 .wrpl（自己的文件头、空的设置、单独压缩的一截数据包流），合并 = 第 0 段的文件头和设置 + 各段流解压后首尾相接、重新压成一条流 + 最后一段的结算，再改写 `resultsOffset`。共用代码是 `replayPart`（按压缩头找流的位置，头后间隔随版本变）、`orderReplayParts`（按文件名编号排序，没有就按文件头 740 字节处的分段号；缺段、末段没结算会给出提示，不同场次的分段直接报错）、`joinReplayParts`（拼文件）；解压和压缩由调用方做，网页是 `#lib/replay/replays.js` 的 `mergeReplayFiles`（fzstd / DecompressionStream 解压，CompressionStream 压成 zlib），在录像预览里一次拖入多个分段就会先合并、再读取，并可下载合并后的文件。不要直接把各段的 ZSTD 帧接起来：ZSTD 允许多帧，但 Node 的 `zstdDecompressSync` 等解码器只读第一帧。

网页预览不上传整个文件：`replayRanges(header)` 算出需要的字节（文件头、设置、结果），流里只挑出需要的包（`eventPackets`）重新编码后发给服务器。

### 文件头（小端序）

| 偏移 | 类型 | 字段 |
|---|---|---|
| 0 | 2 字节 | 魔数 `e5 ac` |
| 4 | u32 | version |
| 8 | 字符串 128 | level（`levels/avg_egypt_sinai.bin`，取文件名作地图名） |
| 136 | 字符串 260 | missionFile |
| 396 | 字符串 128 | mission |
| 524 | 字符串 128 | environment |
| 652 | 字符串 32 | weather |
| 684 | u32 | resultsOffset |
| 724 | u32 | sessionType |
| 732 | u64 | sessionId（转十六进制即服务器录像链接里的 id） |
| 748 | u32 | settingsSize |
| 780 | 字符串 128 | locName |
| 908 | u32 | startTime（unix 秒） |
| 912 / 916 | u32 | timeLimit / scoreLimit |
| 968 | 字符串 128 | battleClass |
| 1096 | 字符串 128 | killStreaks |

**更新后先查**：文件头大小和偏移（`readReplayHeader`），以及头后面的间隔字节（`SETTINGS_GAPS`，现在依次试 2、10、0、8）。设置 BLK 找不到时，`settingsBlk` / `streamStart` 会返回 null。

### 二进制 BLK

`decodeBlk` 按 wt_blk 的说明解码（FAT 格式；FAT_ZSTD 要传 `opts.zstd`，录像里还没见过）。同名块会变成数组（多个 `player {}` → `player: [...]`），有的列表写成 `{ __array: true, array0, array1 }`。结果 BLK 的玩家行由 `playersOf` 读取。客户端录像的 `status` 是录制者自己的结果（success / fail / left），服务器录像的 status 不代表谁赢。

## 2. 数据包流

解压后是一串包：

1. 长度：大端序，第一个字节的高位表示长度占几字节（`1xxxxxxx` 1 字节，`01` 2 字节，`001` 3 字节，`0001` 4 字节，`0000 0000` 后面跟一个 u32）。
2. 一个字节的包类型。如果置了 0x10，时间和上一个包相同；否则后面跟一个字节（0）和 u32 毫秒时间（代码里把这 5 个字节合起来读成 1/256 毫秒）。
3. 数据。

用到的包类型：

| 类型 | 内容 | 读取 |
|---|---|---|
| 2 | 飞机飞行状态（FMSync），每秒约 4 次 | `readFlight` |
| 4 | 游戏事件（MPI 消息），前 4 字节是名字 | 见下 |
| 6 | 实体创建（net ECS），用来区分导弹型号 | `ecsWeapon` |

注意：`readFlight` 拿到的数据的第一个字节属于包头，要跳过。

### 2.1 事件（类型 4）

**击杀** `00 02 58 58`：[4..6] `f0 ?? 00`，然后是压缩 id（现在是 3 字节 `fe ff 07`；101301 是 2 字节 `fe 3f`，后面的字段整体前移 1 字节，`readKill` 按名字的样子找），[10] 击杀者队伍 + 1，[14] 起是长度加击杀者载具名，接着 u16 击杀者槽位、u16 受害者槽位（`ff ff` 表示没有，例如坠毁）、4 字节，最后是武器名（长度 + 名字，**错开 1 位**，不在字节边界上；`killOf` 会试 1–7 位）。只用一份 2026 年的真实录像推出。

**奖励** `00 02 58 2d`：紧跟在击杀后，里面有击杀者的玩家 id（错开 2 位）。`addKills` 靠它把槽位对上玩家，然后再按击杀数补。

**命中** UnitHitEffects（消息 f0e9）：`00`，`ff 07` 加压缩 id，`e9 f0`，载荷以 `?? ?? 02 9b 02` 开头，然后是被击中飞机的槽位。每次命中效果一个，不是每发子弹一个。

**其他 MPI 消息**（u16 对象，再 u16 消息 id，名字见 WrplReplayParser 的 `replay/mpi/mpi.cpp`）：

- `f0db` / `f11a` WeaponSync：飞行中的导弹、火箭、炸弹、鱼雷（`readWeapons`）。之后：变长的位长度；火箭（含导弹）、炸弹、鱼雷的数量（u8）。每个：2 个标志、u32 id、1 位（未压缩时 3 个 f32，否则两个 u32，按 22 / 20 / 22 位存 x、高度、z，范围 ±15 km）……详见代码注释。用一份 F-15J 录像核对：导弹从飞机旁出发，终点在击杀处。
- `d043` ReplayCameraParams：录制者的镜头，约每秒 20 次。4 字节（`3f 00 fe 01`），然后是 f32：四元数（沿 z 看，y 向上）、相对飞机的位置、缩放、飞机自身坐标系里的位置（约 -17、4、0）、瞄准方向。离飞机超过 `CAMERA_NEAR` 米时是击杀镜头之类，会丢掉。
- `f0cc` UnitCameraAngles：观战者录的录像里，每个玩家都有，约每秒 10 次。
- `d04a` ReplayCockpitParams：只有录制者有，u16 键 + f32 值。键没有名字，并且因机型而异（起落架在测试录像里是 `00e1`，在 Yak-3 上不是），所以没用。
- `f144` UnitOnHit、`f118` UnitDamagePartKill、`f07a` MissionProgressData：见过，没解析。

### 2.2 飞行状态（类型 2，FMSync）

位流：每个字节从高位读起；整数值是小端序的字节，但可以从任意位开始。每架飞机：

1. 槽位：1 位（置位时后跟 3 字节内的 varint，取低 11 位；否则等于上一个槽位 + 1）。`0x7ff` 表示结束。
2. 1 位：这架没有数据。2 位标志（都为 1 也跳过）。跳过 1 + 32 + 1 位，再看 1 位（置位：跳 3 位，然后跳 `bits(4)` 位）。
3. **武器列表**：zigzag 个数，每项是 zigzag 弹数，再加 zigzag k 和 k 个值（含义未知）。
4. 位置：3 个 f32（x、高度、z，米）。
5. u32 姿态（Dagor 的 `pack_euler`，见 `unpackEuler`），u32 速度（未用），然后对齐到字节。
6. 7 字节状态：第 0 字节高 4 位是襟翼（0–15），第 2 字节低 4 位是减速板（0–15）。
7. 发动机、传感器、干扰弹、目标等：只读来跳过（`readFlight` 里有上限检查，超了就抛“飞行数据损坏”）。

**旧版录像**的飞行状态布局（`readFlight(data, layout)`；`flightReader` 按包自动选用：先试上一个包成功的布局，失败或读不出飞机时依次换别的）：

| layout | 版本（核对用的录像） | 和现在的区别 |
|---|---|---|
| 0 | 101404 起（2026） | — |
| 1 | 101374（2026，库尔斯克 Ki-84 对决） | 每个武器只有弹数，后面没有 zigzag k 和 k 个值；传感器后面没有干扰弹字节 |
| 2 | 101301（2025，西奈 J2M2 对决） | 同 1，并且发动机后面没有传感器字节 |

101374 设置前的间隔也是 10 字节，但内容是 `3c 00 9f 00 01 00 37 00 02 00`；101301 是 2 字节。

**更新后最容易坏的就是这里**：Gaijin 一加字段，后面整架飞机都读歪，现象是“飞行数据损坏（…）”或航迹乱飞。先拿新录像看 `readFlight` 在哪个检查处失败，再对照 WrplReplayParser 最新的 FMSync。

**武器列表的顺序**（用 F-15J 录像核对：`940, 1, 1, 1, 1, 1, 1, 1, 1, 60, 60, 30, 30, 0`）：

- 先是机炮（每门一项，弹数多），`gunsOf` 只把开头连续的“最大弹数 > 20”当机炮；
- 然后是导弹、炸弹、火箭，**每个挂点一项**，弹数 1（或少量），发射后变 0，重生后回到满；
- 最后是干扰弹发射器（照明弹、箔条），弹数多，`decoysOf` 统计投放。

录制者自己的弹数在录像里有时不变（Yak-3 那份不变，测试录像里会减少），其他人的会减少；观战者录的录像里所有人都有。

**姿态** `pack_euler`：航向 10 位（第 31 位是符号）× 180°，俯仰 9 位（第 30 位）× 90°，滚转 10 位（第 29 位）× 180°。机头是 +x，先绕 x 转滚转，再绕 z 转俯仰，最后绕竖直轴（y）转航向。

**襟翼**按 16 档向下取整：Bf 109 F-4 校准录像里战斗 20% = 3，起飞 33% = 4，降落 100% = 15。

### 2.3 坐标

世界坐标单位是米：x 向东，z 向北，高度是海拔。罗盘方位 = `atan2(x, z)`。依据：WT-MAP-ANALYZE 的地图坐标就是录像坐标（地图的 y = 录像的 z），郑州那份录像的出生点离跑道 339 米，换成 −z 就是 1482 米。

### 2.4 槽位

击杀包里的槽位和飞行包里的槽位不一定是同一套编号（1v1 里出现过对调）。`killSlotsOf` 用“击杀前半秒谁的机头指着谁”投票来对应，录制者的镜头也会参与投票。

### 2.5 导弹型号

类型 6 的实体创建包里，导弹离机时有一个 150–400 字节的包：`00 24`、id、2 字节模板、`05` 或 `06`、`00 02 00`，再加一个字节（在 F-15J 对局里 AIM-120A 是 02，AAM-4 是 03）。这 3 字节相同就是同一种导弹。名字从击杀里学：在击杀前后 1.5 秒内、`KILL_REACH` 米内结束的导弹，就是击杀记录里的武器（`missileNames`）。

## 3. 我们自己的压缩格式

浏览器只发 `eventPackets` 挑出并重新编码的包（不在真实录像里，类型号是我们自己定的）：

| 类型 | 内容 |
|---|---|
| 0x60 `PKT_TRACK` | 每架：u16 槽位（最高位：后面有弹药），f32 x、高度、z，弹药变化时跟 u8 武器数和每项 u16 |
| 0x61 `PKT_TRACK2` | 同上，位置后多一个字节：襟翼（高 4 位）、减速板（低 4 位） |
| 0x63 `PKT_TRACK3` | 同上，再多一个 u32 姿态（pack_euler） |
| 0x62 / 0x65 `PKT_WEAPON(2)` | 每个武器一个包：u32 id、u8 种类（0 导弹 / 火箭，1 炸弹，2 鱼雷），（0x65 多 3 字节实体）u16 点数，每点 u16 百分之一秒 + f32 x、高度、z |
| 0x64 `PKT_CAMERA` | u16 飞行槽位（最高位：录制者自己），每个采样 f32 时间 + i16 航向、俯仰、滚转（0.1°） |

大小上限见 `MAX_EVENTS_SIZE`。改格式时注意 API 端和网页端用的是同一份代码，旧版网页发来的包仍要能读。

## 4. 摘要里有什么

`addKills` 之后，`summary.tracks[]` 每架飞机：

- `points`：`[t, x, z, 高度]`，重生处插入 null；
- `attitude`：`[t, 航向, 俯仰, 滚转]`；
- `shots`、`firing`：机炮发射；`hitsTaken`：被命中次数；
- `rounds` / `stores`：`{ load, left: [[t, 剩余]] }`，机炮弹药和导弹 / 挂载的剩余数（`loadsOf`）；
- `decoys`：`{ load: 每个发射器的弹数, drops: [[t, 投放数]] }`；
- `controls`：`[[t, 襟翼, 减速板]]`；
- `camera`：玩家视角。

`summary.weapons[]`：`{ by, kind, name?, points }`。

## 5. 外部数据（游戏更新后重建）

| 文件 | 生成脚本 | 来源 |
|---|---|---|
| `apps/web/static/wt-units.json` | `node tools/wt-units/build-index.mjs path/to/units.csv` | 数据挖掘仓库 `lang.vromfs.bin_u/lang/units.csv`（`<id>_shop` 的英文名 = wiki 名称） |
| `apps/web/static/wt-flight.json` | `node tools/wt-units/build-flight.mjs path/to/gamedata/flightmodels` | 数据挖掘仓库 `aces.vromfs.bin_u/gamedata/flightmodels`（`<id>.blkx` 的 `fmFile` 指向 `fm/*.blkx`，有新旧两种格式） |
| `apps/web/static/wt-maps/*.json` | `node tools/wt-maps/build-maps.mjs path/to/WT-MAP-ANALYZE/dataset` | WT-MAP-ANALYZE 的 `dataset/contours`（许可证见同目录 `LICENSE.txt`，重建时保留） |

新地图或新飞机没有数据时，页面会退回显示原始 id，或者不画地形，不会报错。

## 6. 游戏更新后的检查顺序

1. 拿一份新录像在 `/replay` 打开，看报错文字：
   - “不是战争雷霆录像文件” / “录像文件不完整”：检查文件头（魔数、大小）。
   - 设置或结果读不出：检查头后间隔字节（`SETTINGS_GAPS`）和 BLK 格式（`decodeBlk`）。
   - 时间线空了：检查流的压缩方式（`streamCompression`）、击杀包签名 `00025858` 和武器名的位偏移。
   - “飞行数据损坏（…）”或航迹异常：FMSync 加了字段，对照 WrplReplayParser 更新 `readFlight`。
2. 跑测试：`cd apps/api && node --test test/wrpl.test.js`，以及 `cd apps/web && node --test test/*.test.js`。改了格式就同步更新 `wrpl-writer.js` 的假数据。
3. 需要校准时，请玩家录一份已知操作的自定义对战（例如在第 1、2、3 分钟分别放襟翼、减速板、起落架，第 4 分钟开火），按 30 秒窗口对比数据。
4. 大版本更新后重建第 5 节的数据文件。
5. 开发提示：改了 `packages/shared/wrpl.js` 后要重启 Vite，并删除 `apps/web/node_modules/.vite`，否则浏览器会继续用旧模块。

## 7. 还不知道的

- 飞行状态里武器项附带的 k 个值是什么；
- 驾驶舱参数 `d04a` 的键名（起落架、油门以外）；
- 地面载具位置（GMSync）、聊天包；
- 带油量、其他玩家的油门（所以能量、升力系数是估算）；
- 挂点对应的具体导弹型号：只有发射过并且被击杀记录命名的才知道。
