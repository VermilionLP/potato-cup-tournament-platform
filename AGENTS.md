# Potato Cup 赛事平台 — Agent Guide

## Overview

WarThunder Potato Cup 水友赛平台：报名、时间投票、种子、对阵（单败 / 双败 / 瑞士轮 / 小组赛 + 淘汰赛）、Ban/Pick 载具池、比分、OBS overlay、天梯 MMR、年度积分榜、Liquipedia wiki 生成。2022–2026 的历史赛事曾从 Liquipedia 一次性导入（id `lp-...`），导入代码已删除。

前身是星际争霸 2 水友赛工具 S.U.C.K，所以包名（`suck-tournament-*`）、schema `axsuck`、PM2 进程名 `suck-tournament` 和 `suck_*` 存储键沿用旧名；改名会影响部署和已登录用户，不要随手改。天梯段位图标（`static/sc2-icons/league`）是有意保留的。

## Layout

```
apps/
├── api/              # Fastify 5 (ESM), port 3100, PostgreSQL schema axsuck
├── bot/              # QQ bots (Koishi): official QQ bot + NapCat community bot, PM2 potato-bot; see apps/bot/README.md
└── web/              # SvelteKit 3 SPA (ssr=false), port 5175
packages/
└── shared/           # @potato-cup/shared: rules both apps apply (Ban / Pick, vehicle pool templates, ladder Elo, event formats, contacts, replays, mission files …)
```

Code that the server and the website must agree on goes in `packages/shared` (plain ES modules, no dependencies; both apps depend on `"@potato-cup/shared": "workspace:*"` and import `@potato-cup/shared/<file>.js`), not into two copies.

Site sections (main navigation, `SiteNav.svelte`): 赛事大厅 `/` (events, `/tournament/<id>`), 选手 `/players` (finding people; `/player/<id>`), 排行 `/ladder`, `/points`, `/top` and `/hall` (four tabs, `RankingTabs.svelte`, plus a link to 赛季总览 `/season` and `/season/<season>`), 数据 `/stats` (players, vehicles; old `/stats#hall` links go to `/hall`), 我的 `/me` (the signed-in player: reminders, their events and ones open to join (`#lib/player/my-page.js`), profile, MMR, this season, achievements). Phones' bottom bar is 赛事 · 排行 · 数据 · 我的 (the player list is linked from 我的 and the search); wide screens show 选手 too and 我的 from `lg` up. The header search (`SiteSearch.svelte`, `#lib/site-search.js`; Ctrl+K / ⌘K / `/`) finds players (and old IDs via `/players/lookup`), events and pages. Admin tools are in the header's shield menu (`AdminMenu.svelte`): each running / upcoming event's console `/tournament/<id>/console`; the back office is `/admin`, `/log` and `/errors`, tabs of one section for admins (`AdminTabs.svelte`). 工具 is `/replay` 录像预览 and `/tss` TSS → Liquipedia export, tabs of one section for everyone (`ToolsTabs.svelte`): in the main navigation as 「工具」 from 1400px wide up (the header is full below that), and on every screen in the search (the TSS export is also in the shield menu). 地图 (main navigation, lg up) is `/maps` 比赛地图 and `/pools` 载具池模板, tabs of one section for everyone (`MapsTabs.svelte`; editing for admins).

## Stack

| Layer | Technology |
|-------|-----------|
| API | Fastify 5, `@fastify/postgres`, Postgrator migrations, SSE, Swagger |
| Database | PostgreSQL，所有表在 `axsuck` schema |
| Web | Svelte 5 runes, SvelteKit 3 + adapter-static (Vite 8; Node ≥ 22.17), Tailwind CSS v4, shadcn-svelte |

## Checks and deploy

CI（`.github/workflows/ci.yml`）有两个任务：`test`（单元测试 + 前端构建）和 `smoke`（Ubuntu 24.04 + 临时 PostgreSQL：从头跑全部迁移、启动真实服务器、`scripts/smoke.sh` 检查页面 / 静态文件 / API / 文档 / 压缩，再跑 `e2e/` 里的 Playwright 浏览器测试：访客浏览赛事、管理员填报比分、选手报名）。推送 `ci/**` 分支也会跑 CI；`deps/**` 分支由 `lockfile.yml` 在 GitHub 上更新 `pnpm-lock.yaml`（本地连不上 npm 时用）。

数据库每日备份：在服务器上运行一次 `bash /home/admin/suck/scripts/backup-db.sh --install-cron`（每天 04:17，保留 14 份，`--remove-cron` 取消）。

`scripts/deploy.sh` 在构建后先用 `BACKGROUND_JOBS=off PORT=3101` 启动新版本跑 `scripts/smoke.sh`，通过才重启正式进程，重启后再跑一次；构建失败、试运行失败或重启后检查失败都会自动用本次部署前的代码备份回滚（数据库迁移不回滚，脚本会提示 pre-deploy 数据库备份的位置）。

## Commands

```bash
pnpm install
pnpm dev          # api + web
pnpm migrate      # 运行 PostgreSQL 迁移
pnpm build:web    # 生成 apps/web/build
pnpm test         # web + api 单元测试（不需要数据库）
pnpm --filter suck-tournament-web check   # 网页类型检查（svelte-check，CI 要求 0 错误 0 警告；先 build:web）
```

## Hard Rules

- ESM only（`import`/`export`）。
- SQL 只能用参数化查询；表名一律限定为 `axsuck.<table>`。
- Route 是普通 async 函数，不要用 `fastify-plugin` 包裹。
- 数据库通过 `fastify.db.query(...)` 访问。
- API 响应保持 `{ data, meta }` 形状（已有例外除外）。
- 前端只用 Svelte 5 runes（`$state` / `$derived` / `$effect` / `$props`），不要用 `$:` 或 `export let`。
- API 请求统一走 `#lib/api.js`；开发时 `/api` 由 Vite 代理到 `:3100`。
- 凭证只从环境变量读取，绝不提交到仓库；`apps/*/.env` 已被 gitignore。
- 网页是不带类型的 JS，类型检查用非 strict 模式（`apps/web/jsconfig.json`）：推断不出的地方用 JSDoc（`@param`、`/** @type {any} */ (x)`）说明，不要为了过检查改运行逻辑；组件里可不传的 prop 要有默认值（没有就写 `= undefined`）。
- 天梯段位（`apps/api/lib/ladder.js` 的 `assignPercentileTiers`）：前 1% 是宗师（四舍五入，不足 50 人没有），其余按大师 4%、钻石 / 白金 / 黄金 / 白银各 23%、青铜 4% 分。
- 天梯缓存（`apps/api/lib/ladder-cache.js`）：写请求清空缓存并在后台重算；5 分钟过期后先继续返回旧数据、后台重算（stale-while-revalidate），访客不会因为过期等重算。只读或不影响排名的写接口要加进 `CACHE_NEUTRAL_ROUTES`。
- 同一组标签页（排行的 4 个、地图和载具的 2 个）用 `<PageHeader steady>` 和相同的外框，切换标签时标签栏不移动：`steady` 让说明文字在窄屏固定两行（lg 起一行）、没有「说明」也留出那一行。新加的标签页也要这样。
- 根布局里的管理员登录、个人资料、「报名成功」对话框是第一次打开时才加载的（动态 `import()`），新的全局对话框也这样做，别让每个页面都下载它们。

## Credentials

- `apps/api/.env` — `DATABASE_URL`、`PORT`、`ADMIN_TOKEN`、`ES_*`；VAPID keys 可不填（见下面「Reminders」）

选手的 QQ / Discord（`players.battle_tags` 里的 `qq` / `discord`）只发给已登录的选手和管理员（`lib/player-privacy.js` 的 `contactFor` / `canSeeContacts`，用在选手、赛事详情和投票接口）；游客收到的 `battle_tags` 里没有这两项，前端 `ContactBadges` 显示「登录后可见」。

## Site style

全站样式按《Potato Cup 全站外观与组件统一方案》：浅色主题默认（`ModeWatcher defaultMode="light"`），深色保留；页头在两种模式下都是深色条（`header.dark`，白色 POTATO CUP 字标 `static/logo-wordmark-64.webp`）。颜色只用 `src/app.css` 的变量：品牌橙 `primary` #F97316（按钮、选中、进度），浅色背景上的橙色文字用 `text-brand-ink`（不要用 `text-primary`，白底上对比度不够），语义色 `win` / `loss` / `live` / `prize`、A/B 两方 `side-a` 金 / `side-b` 紫。字号只用六档：`text-display` / `text-title` / `text-heading` / `text-body` / `text-small`（12px，中文最小）/ `text-label`（11px，只给大写英文小标签）；表格数字用 `num`（Barlow 等宽数字），标题和大数字用 `font-display`（Barlow Condensed）。中文和正文字体是 HarmonyOS Sans SC：`scripts/fonts.mjs` 在 `pnpm dev` / `pnpm build` 前把按字符拆分的字体从 node_modules 复制到 `static/fonts/`（已 gitignore），`app.html` 非阻塞加载。公共组件：`ui/tag`（胶囊标签，按含义上色，色调表在 `#lib/tags.js`）、`ui/chip`（筛选胶囊）、`ui/empty-state`、`ui/stat-tile`；按钮只有 44px（默认）和 32px（`size="sm"`）两种高度。表单控件按用途只有两种（`src/app.css`）：`.field`（表单、弹窗、筛选栏，32px 高，14px 字，手机 16px 防止 iOS 聚焦放大，不加粗；和 `ui/input` 的 `<Input>` 一样，`<Input>` 不要再加 `text-xs` / `h-8`）和 `.field-compact`（密集表格单元格、OBS 控制台，28px、12px）；表单标签统一 `text-small font-semibold text-muted-foreground`。`cn()` 已教给 tailwind-merge 这六档字号，自定义字号类不会被颜色类吞掉。 页面筛选用 `ui/filter-group`（`FilterBar` + 带小标题的胶囊组 `FilterGroup`），长列表一次显示一页（大厅 8 / 10 场，选手和天梯 30 名）加「再显示 / 全部显示」，颜色要有含义（赛事标记按等级，头像统一灰色）。

## Vehicle pool templates

Ban / Pick 的载具池是 `axsuck.vehicle_pools` 里的模板（迁移 027）：每个模板属于一种比赛类型（`event_type`，仍是固定的 `prop` / `top-jet` / `legacy-jet` / `proleague`；`top-jet` 顶级喷气是 Weekly #23（2026-05-30）之前的喷气赛事，迁移 030 按日期划分，积分榜计入早期喷气的榜单），可限定游戏模式（`game_modes`，空 = 全部），并带自己的 BP 规则（`rules`：`bansPerPlayer`、`groupRerolls`、`vehicleRerolls`、`drawVehicle`、`skipBansAt`）。`skipBansAt`（默认 3，0 = 关）：一场比赛按 Statshark 黑桃筛选后只剩这么多大组或更少时跳过禁用、直接抽大组：`matchRules(rules, grouped)` 把这场的 `bansPerPlayer` 设为 0 并记 `bansSkipped`（大组数），服务器在第一次操作和重置时按它建状态，存在 `state.rules` 里，撤销重放照旧；网页在服务器还没有记录时（`MatchReport`、`BanPickScene`、模板预览）用同一个函数显示。比赛的 `tournaments.vehicle_template` 为空时自动匹配：同类型按 `sort_order`，先找包含该模式的，再找全部模式的。模板的清理和匹配（`normalizeTemplate`、`resolveTemplate`）在共享包 `packages/shared/vehicle-pools.js`，前后端共用。比赛的 BP 存在服务器（迁移 044 `matches.banpick`：`{ rev, state, log }`，`POST /tournaments/:id/matches/:matchId/banpick {action, group, vehicle, rev}`，规则在共享包 `packages/shared/banpick.js`）：随机抽取由服务器完成；本场两位选手和管理员可以操作，禁用必须轮到自己（管理员可代禁），选手只能撤销自己刚才的禁用，其他撤销和重置只有管理员能做；撤销会标记被撤销的记录并重放，撤销本身也记入操作记录；`rev` 不一致返回 409；对局双方变化时由触发器清空，出结果后保留。服务器和网页用同一套状态转换（`step`；网页的 `#lib/vehicles/banpick.js` 从共享包转出，只加了操作记录的文字），模板预览页用 `localAct` 在本地试抽（`apps/web/test/banpick-server.test.js` 对照两者结果一致）。BP 对话框顶部是引导栏（`banpick/BanPickGuide.svelte`）：步骤、当前要做的事和下一步主按钮（抽大组 → 使用该组 → 抽载具 → 确认抽取结果 → 填报比分），次要操作在旁边；抽取动画在 `BanPickDrawStrip`，引导栏通过它的 `draw(kind)` 抽取。`GET /banpick/stats?tier=&kind=&type=&player=&vehicle=`（`lib/banpick-stats.js`，按比赛类型统计最常被禁的大组、出场最多 / 最常被移出的载具，撤销的步骤不计；带 `player` 时另给该选手的禁用和常用载具，再带 `vehicle` 时给他开这辆载具的战绩 `player.vehicle`）用于统计页、选手页和 BP 遮罩。赛事结束后结算页显示「载具出场与 Ban / Pick 记录」（`#lib/event/event-banpick.js`、`BanPickRecap.svelte`）。BP 轮到某位选手禁用时推送「轮到你禁用了」（`notifyBanTurn`，每轮每人一次）。

## OBS overlays

遮罩页 `routes/tournament/[id]/overlay`，场景组件在 `lib/components/overlay`。

- **样式**：用自己的深色青色风格：海军蓝径向背景 #1B3A63 → #0A1630、强调青色 `cyan-400` #22D3EE、面板 rgba(24,40,70,0.92)、次要文字 #AFC0D8 / #7184A3，A/B 仍是 `side-a` / `side-b`；画面文字全部英文（阶段名用 `stageLabels()` 的 `en` / `tag`，联赛 `tierEnglish()`，赛事标签 `eventTagsEnglish()`，均在 `#lib/overlay/overlay.js`）。公共部件：`OverlayTopBar`（logo、阶段步骤胶囊、右侧插槽）、`LeagueBadge`（段位图标，等级标记画成白色）。
- **场景**：`intro` 开场对阵（胜率和双方输赢的 MMR 变化）、`hybrid` 对阵图 + 侧栏（单败和双败总是画完整的树 `BracketTree`，`layoutSingleTree` / `layoutDoubleTree` 按缩放适配；`treePlacement` 比较侧栏在右边和放到树下面两种布局，哪种让树更大就用哪种，宽的对阵表因此给决赛留出空间；不再分段轮播）、`versus` 对位预告（`MatchupScene.svelte`；原 `intermission` 场间场景已合并进来，旧的 `scene=intermission` 和服务器上存的 `intermission` 都按 `versus` 显示；双方段位、MMR、近 5 场、常用载具、数据对比和历史交手，`#lib/overlay/versus.js` 的 `headToHeadRecent`）、`banpick`、`ingame` 游戏内 HUD（透明底）。带 `scene=` 的浏览器源固定显示那个场景，不跟随控制台。
- **自动模式**：赛事开启了 BP（且有载具池）、直播对局还没开打（没有实时比分）时显示 `banpick`；确认结果后再停留 20 秒展示揭晓画面（从确认那一步的服务器时间算，有实时比分立即结束），然后转到 `ingame`（自动切换脚本在线时先显示 `versus`，进入战斗才 `ingame`，见下面 `tools/wt-autoscene`）；没有直播对局时显示 `hybrid`。
- **Ban / Pick 场景**：三段动画：大组抽取全屏 → 大组面板缩到左侧、载具抽取占主体 → 结果揭晓。揭晓画面用 wiki 大图（`/api/vehicle-images/images/<unit>.png`，拿不到退回 slots 小图），底部选手栏显示双方开这辆载具的战绩（`WITH THIS 3W · 1L`，没打过显示 `FIRST PLAY`），右侧四张数据卡：性能、引擎、武器、襟翼与限速（拿不到数据时显示所在大组的载具和禁用）。载具数据由服务器从 War Thunder wiki 的载具页抓取（`apps/api/lib/vehicle-specs.js` 解析服务端渲染的 `.game-unit_chars-block` 和 `data-feature-popover`，`GET /api/vehicle-specs/:unit`，磁盘缓存 `.cache/vehicle-specs`，一周后后台刷新，失败一小时内不重试；页面结构变了就更新解析器和 `test/fixtures/wiki-*.html`，并把 `SPECS_VERSION` 加一），前端 `#lib/vehicles/vehicle-specs.js` 的 `specCards()` 排成四张卡（按赛事 `game_mode` 取 RB / AB 数值）。
- **比赛开始倒计时**：按频道存（`live_channels.countdown_end`，迁移 045，`POST /tournaments/:id/countdown`，`{ seconds }`、`{ end }` 或 `{ clear: true }`）：HUD 以外的遮盖层顶栏右侧显示，最后 10 秒全屏，归零后自动模式和控制台选的场景都改显示 HUD（`?scene=` 指定的单场景链接不变）；之后在控制台换场景会清掉已结束的倒计时。倒计时按服务器时间算（用 `synced_at` 校正本机时钟）。
- **「我要直播」**：赛事页按阶段带大屏走完一场（`LiveHandoff.svelte`，每个计时阶段 30 秒，可「立即切换」或「延后 +30s」）：选下一场 → `versus` → 开启 BP 时 `banpick` 等结果确认（任何人确认都算，可「跳过 BP」）→ 准备开始游戏（画面不变）→ `ingame`；出结果后（任何途径）→ `hybrid` → 再弹出选下一场；管理员撤销 BP 结果会回到 BP 阶段，在控制台手动选场景会停止阶段。

## Live channels

直播状态按「频道」分（`axsuck.live_channels`，迁移 029）：每场赛事最多 9 个频道，每个频道有自己的当前直播对局（`active_match_id`）和大屏场景 / 阶段（`overlay_*`），同一对局同时只能在一个频道直播（唯一索引，冲突返回 409）。控制台在赛事页选频道（按赛事记在浏览器里，`#lib/live/live-channels.js`），OBS 遮罩用 `/tournament/<id>/overlay?channel=N`，不带参数就是频道 1。`GET /tournaments/:id` 返回 `live_channels`，顶层的 `active_match_id` / `overlay_*` 是频道 1 的值；`tournaments` 表上的同名旧列已在迁移 032 删除；对局被删除时，频道里的直播对局由外键自动清空。前端用 `withChannel(t, n)` 把某个频道的状态放回顶层字段，遮罩和控制台组件因此不用改。

## Check-in, reported results, personal push

迁移 034。**签到**：赛事可开启 `tournaments.checkin_enabled`，开赛前 30 分钟开放（`lib/checkin.js`，北京时间；没有时间就整个报名阶段开放），选手 `POST /tournaments/:id/checkin`，管理员任何时候可代签；开赛走 `POST /tournaments/:id/start {remove, forfeit}`：`remove` 的人移出并重排种子、重新生成对阵，`forfeit` 的人留下但标 `tournament_players.forfeited`，他们碰到的每场比赛自动判对手弃权胜（`lib/match-flow.js` 的 `settleForfeits`，每次出结果后都会跑）。**比分确认**：管理员提交的结果立即生效；选手提交的比分存进 `matches.pending_report`（JSONB），对手确认（或提交相同比分）才生效，提交不同比分或点「有异议」就标为争议，由管理员选一方生效或驳回；没人异议的比分 10 分钟后由 `lib/report-scheduler.js` 自动生效；选手申报对手弃权一律要管理员确认。规则在 `lib/match-reports.js`（纯函数，有测试）。**个人推送**：`push_subscriptions.player_id` 记录订阅者（带设备密钥校验），`lib/push-sender.js` 只推给指定选手；对阵双方确定时推「轮到你了」，对手提交比分时推「请确认比分」，BP 轮到自己禁用时推「轮到你禁用了」，每条只发一次（`push_match_notices`）。

## Event settings

赛事页的「设置」（`EventSettingsDialog.svelte`）分五块：分类、赛制、补充说明、报名、奖金与积分。赛制（`EventBracketSettings.svelte`）复用创建向导的 `CreateStepFormat` / `CreateStepGroup` / `CreateStepPlayoff`，草稿点「保存赛制」才提交（`bracketFields` / `bracketProblem` in `#lib/event/create-event.js`，向导用同一套）；API 端 `PATCH /tournaments/:id` 带赛制字段时用 `lib/bracket-settings.js` 校验和规范化（`POST /tournaments` 同一套），只在开赛前允许，保存后删掉报名阶段的预览对阵，页面重新加载时按新赛制生成。

## Event guide (说明 tab)

赛事页的「说明」标签（`EventGuideTab.svelte`）由 `#lib/event/event-guide.js` 按赛事设置生成：关键信息、参赛流程（当前所在步骤标「现在」）、赛制规则、Ban / Pick 步骤、报分/异议/弃权、提醒和工具、常见问题。这里引用的规则必须和代码一致：改了报分确认时间（`apps/api/lib/match-reports.js`）、瑞士轮配对和排名（`lib/swiss.js`）、签到时间、联系方式可见范围、机器人指令等，要同步改 `event-guide.js` 和 `test/event-guide.test.js`。管理员在「设置 → 补充说明」写的本场约定（`tournaments.description`，`PATCH description`，最多 4000 字）显示在最上方。

## 管理选手 / 管理小组 (participants and groups)

开赛前赛事页的选手和分组在一张卡片里，像 Challonge 一样分两个标签（`components/tournament/ParticipantsCard.svelte`，懒加载）：「管理选手」（管理员，`ManageParticipants.svelte`）是种子表：拖动把手（或上下箭头）改种子顺序（`#lib/event/event-registration.js` 的 `reorderSeeds` → `PUT /seeds`，切换为手动模式）、搜索、「按天梯分重排」/「按年度积分榜重排」（`POST /seeds/auto {by: ladder | points}`，存成 `seed_mode` `auto` / `points`，之后新报名的人按同样的顺序插入；年度积分榜 = 本场 `points_season`（没有就是当前赛季）、同类型榜单，没有积分的按天梯排在后面，`lib/points-seeds.js`）、随机微调、编辑资料和移出选手；单阶段赛事只有这个标签。两阶段赛事多一个「管理小组」（`ManageGroups.svelte`），像 Challonge 一样：赛制设置里只设每组晋级人数，小组由管理员在这里「添加小组」/「删除小组」（迁移 065 `tournaments.group_count`，新赛事默认 A、B 两组；删除一组时组里的人回到「未分配」、后面的组前移，`deleteGroup`；迁移前还有「每组人数」`swiss_group_size` 的赛事按 ceil(人数 / 每组人数) 算，`eventGroupCount`，迁移 065 已把未开赛赛事的组数固定下来；新赛事不再存 `swiss_group_size`），小组一开始是空的（像 Challonge），所有选手（包括后来报名的）先在「未分配」里，管理员把选手拖进小组（或拖回未分配）、用「分配选手」挑人、「按种子自动分组」（按种子蛇形把所有人分好，`snakeGroups`）或「清空分组」。分组存 `tournaments.group_assignment`（迁移 064，`{ rev, groups: { playerId: 组号 } }`，NULL = 还没人分组），`PUT /tournaments/:id/groups {count, groups | null, rev}`（管理员，报名 / 投票阶段，`rev` 不一致返回 409；`routes/groups.js` + `repositories/group-assign-repo.js`），只有分了组的人才在组里（`packages/shared/group-assign.js` 的 `resolveGroups` / `unplacedIds`，对阵预览和开赛的 `groupsOf` 都用它；预览只画 2 人以上的组）。开赛前必须所有人都分好组，并按实际的组大小检查每组都能打（`lib/group-stage.js` 的 `assignedGroupsProblem`，开赛检查 `assignedStartProblem`；网页 `#lib/bracket/group-assign.js` 的 `assignedGroupsMessage`）。

以前的「选人仪式」模式（迁移 063）已去掉：选人由管理员在「管理小组」里手动操作（拖人 / 分配选手）。迁移 066 把还没开赛的选人仪式赛事转成普通分组（4 组，已选的人写进 `group_assignment`，种子改为 `points`），`group_draft` / `group_draft_enabled` 列保留但不再使用。选手名册（`RosterCard.svelte`）：概览侧栏是单行紧凑列表（种子、国旗、名字、战队、签到图标，管理员悬停出现编辑 / 移出），底部「详细信息」跳到「选手」标签；「选手」标签用 `detailed` 显示可搜索的表格（战队、QQ、Discord（点击复制）、签到；联系方式只对登录选手和管理员下发，游客看到「登录后可见」提示）。

## Games per round (BO)

每一轮打几局存在 `tournaments.round_best_of`（`{ "main:1": 5, "wb:2": 3, "sw:1": 1 }`，键是 bracket + 存储的 round，规则在 `packages/shared/round-format.js`）。管理员在对阵表每一轮的标题上点「+ BO」设置（`RoundBestOf.svelte`，数据经 `EventBracketCard` 的 context 传给单败、双败、瑞士轮、小组赛和手机版轮次列表），`PUT /tournaments/:id/round-best-of`。显示在：轮次标题、比分弹窗（比分不能结束这一轮时提示，但不阻止提交）、「我的比赛」、分享图、「说明」标签、Liquipedia 导出的 `bestof`。小组赛各组同一轮共用一个设置。

## Admin log (操作记录)

管理员（带 admin token）的每次成功写操作记进 `axsuck.admin_log`：`apps/api/lib/admin-log.js` 的 `ACTIONS` 表把路由映射成动作代码，`registerAdminLog` 在 app.js 里挂 preHandler（记下修改前的赛事名、对阵双方和原比分）和 onResponse（成功才写）。请求字段会去掉 token / key / password 一类，长文本截断。「谁」是管理员浏览器发的 `x-player-id`（admin token 是共用的）。比赛日的高频控制（直播场次、倒计时、overlay、实时比分、Ban / Pick 步骤、对阵预览）不记。新增管理员写接口时要在 `ACTIONS` 里加一行，并在网页的 `#lib/admin/admin-log.js` `describeEntry` 里写成中文（再加英文）；`test/admin-log.test.js` 会检查表里的路由都存在。查看：`/log`（管理菜单 → 操作记录；赛事设置里「本场操作记录」→ `/log?event=ID`），`GET /admin/log`。

## Admin panel (/admin)

- **等待处理**：有异议的比分和选手的弃权申报（`apps/api/lib/admin-alerts.js`，`GET /admin/pending`）。网页每 45 秒轮询（`#lib/admin/admin-pending.svelte.js`），盾牌图标显示数量、菜单列出来，新的一条弹提示；出现时（`routes/matches.js` 调 `notifyAdmins`）社区机器人在群里发通知，并给 /admin 里选的管理员（`admin_settings.alert_players`，最多 10 个选手 ID）发浏览器通知、在群里 @ 他们。
- **数据库备份**：`apps/api/lib/backup-status.js` 读 `$BACKUP_DIR/db`（默认 `/home/admin/suck-backups/db`，和 `scripts/backup-db.sh` 一致）里的 dump，`crontab -l` 看每日备份有没有装，`pg_restore --list` 检查能否读回，「立即备份」运行 `scripts/backup-db.sh manual`（同时只跑一个）。超过 36 小时没有新备份显示红色提示。这里不删除、不恢复任何东西。

## Find me on the bracket

已登录的选手在对阵卡片上自己的那一行高亮（`BracketMatchCard` 的 `data-me`），对阵卡片头部「定位到我」跳到下一场（没有就是最近一场，`myFocusMatch`），大对阵会先切到对应的分组 / 决赛阶段（`sectionOfMatch`），手机的按轮次列表切到那一轮。

## Event page loading

赛事页首屏只加载看对阵 / 概览要用的代码。说明、直播标签、对阵分享图（`bracket-image*.js` + `BracketShareDialog`）、比分弹窗（`MatchResultDialog`，比赛进行中会在页面空闲时预加载）、管理员对话框都用 `#lib/lazy.js` 按需加载。页面一开始就要用的小函数放在小模块里（例如 `#lib/bracket/bracket-share.js`），不要为了一个函数把整个大模块拉进首屏。标签切换用 SvelteKit `pushState` 写进浏览记录，返回键回到上一个标签，`popstate` / `hashchange` 时从地址读标签。

## Reminders

顶栏铃铛是「提醒中心」（`components/layout/ReminderCenter.svelte`），三种渠道互补：
- **日历订阅**（推荐，国内也能用）：`GET /api/calendar.ics` 是全部未结束赛事，`?player=<id>` 是该选手报名的赛事（旧 ID 经 `player_aliases` 仍有效）。闹钟由手机/电脑日历自己响：全部赛事开赛前 1 小时；个人日历 1 小时 + 10 分钟，需要签到的再加 30 分钟（`lib/calendar.js`，`ALARMS`）。日历每小时自动刷新。
- **浏览器通知**（Web Push）：`.env` 有 `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` 就用它；没有的话第一个浏览器开启通知时服务器自己生成一对存进 `app_secrets`（迁移 046，`lib/push-keys.js`），之后不能再换。`POST /push/test` 给本浏览器发测试通知（每分钟一次）。国内安卓 Chrome 依赖 FCM，常常收不到，所以面板里推荐日历。
- **QQ 群**（`apps/bot`，迁移 047）：社区机器人把比赛就绪、请确认比分、轮到禁用、赛果和开赛前 1 小时提醒发到 QQ 群，并 @ 选手资料里的 QQ 号（`lib/bot-notices.js` 排队，`GET /bot/notices` 取用：急的先发（`NOTICE_PRIORITY`），过时的删掉（迁移 054 的 `match_id`：比赛已打完的就绪、已处理的确认、已轮过的禁用），同一赛事的就绪和赛果合并成一条（`noticeBatches`，`data` 存合并用的字段）；`POST /bot/notices/sent {ids}` 标记。机器人有积压时连续发，单条 20 秒超时，失败 3 次跳过）；新赛事创建时发「开放报名」公告；官方机器人在群里被 @ 或私聊时回答「报名」「取消报名」「签到」「赛程」「战绩」（报名规则和网站共用 `lib/registration.js`），「报分 2:1」「确认」「有异议」（`POST /bot/report`、`/bot/confirm`、`/bot/dispute`，规则和网站共用 `lib/player-reports.js`），以及「交手」（`GET /players/:id/vs/:other`，`lib/head-to-head.js`）「天梯」「积分」「Top20」「成就」「回顾」（读网站已有的公开接口），回复是图片卡片；选手名经 `/players/lookup` 容错，打错的指令会提示最接近的。选手先在提醒中心的「QQ 群提醒」获取绑定码，再 @机器人 发送「绑定 123456」；QQ 给群聊和私聊的 openid 不同，同一个码 10 分钟内可以绑定两次（迁移 053 `qq_bind_codes.uses`）。API 和机器人的 `.env` 都要设置相同的 `BOT_TOKEN`。
- **网页内提醒**：开着网站时每 30 秒轮询 `GET /api/reminders/:playerId`（`lib/attention.js`：确认比分、轮到禁用、轮到比赛、签到开放、1 小时内开赛），页头下方横幅（`AttentionBanner.svelte`）、新提醒提示音、后台标签页标题闪烁（`lib/reminders.svelte.js`）；横幅可按条关闭，偏好存 localStorage。

## Admin tools

**复制上一场**：大厅的「复制上一场」和创建弹窗的「复制已有赛事」用 `#lib/event/create-event.js` 的 `formFromEvent` 把旧赛事的设置（赛制、模式、类型、积分表、签到、等级、载具池模板）填进表单，名称里的数字 +1（`nextEventName`），时间按同一星期几顺延到下一周之后（`nextWeekTime`，北京时间）；直邀名额不复制。**比赛日控制台** `/tournament/<id>/console`（管理员）：直播频道、需要管理员处理的争议和弃权申报、等待确认的比分（含自动生效倒计时）、可开打和等待中的比赛、未签到选手，分类在 `#lib/event/match-day.js`。 `site_settings`（迁移 035，原来给 Discord 播报）已在迁移 036 删除。

## Auto scene switching

`tools/wt-autoscene/` 是在直播电脑上运行的独立小程序（Node 22，无依赖；`build-exe.mjs` 打包成带设置面板的 Windows 窗口程序（无命令行窗口，关掉面板即退出，文件放在旁边的 `PotatoCup-AutoScene` 文件夹），`.github/workflows/autoscene-exe.yml` 在 main 上有改动时发布到 `autoscene` release，直播控制台链接到它；面板 `panel.mjs` + `panel.html` 是只监听 127.0.0.1 的小网页，和命令行 `wt-autoscene.mjs` 共用 `engine.mjs`）：读取战争雷霆本地接口 `localhost:8111` 的 `map_info.json` / `mission.json`，判断机库 / 战斗中，把"从战斗回到机库"当作比赛结束（观战时 `mission.json` 一直是 running；战斗不满 `minBattle` 秒（默认 60）就退出的报告为机库），然后把这个直播频道的游戏状态报给网站（`POST /tournaments/:id/game-state {channel, state: hangar|battle|ended}`，每 10 秒和每次变化；迁移 052 在 `live_channels` 存 `game_state`、对应的直播对局 `game_match_id`、`game_changed_at`、`game_seen_at`、`autoscene_paused`，以及控制台选场景的时间 `overlay_set_at`）。网站大屏据此切换（`#lib/live/game-scene.js`：战斗中 → HUD，本局结束 → 对阵图，只在状态变化晚于控制台最后一次选场景时生效；Auto 模式下 BP 揭晓后先显示对位预告，进入战斗才切 HUD），所以 OBS 里只用一个场景（游戏采集 + 跟随频道的大屏浏览器源），转场由大屏的 stinger 完成。75 秒没有报到算离线，暂停（脚本按 P，或控制台「暂停自动」，`POST /tournaments/:id/autoscene {channel, paused}`）时大屏和以前一样不看游戏状态。控制台显示脚本在线状态，战斗结束时提醒裁判填写比分；「我要直播」的准备阶段在脚本在线时等进入战斗，不再计时。这两个接口在 `CACHE_NEUTRAL_ROUTES` 里，不清天梯缓存；服务器最多每 30 秒推送一次「脚本还在」（`game_state` 消息走增量刷新）。也可以另外切 OBS 场景（obs-websocket v5，可选）。判断规则在 `detect.mjs`（有测试）；`--record` 记录原始数据用于校准。

## Mission files (比赛地图)

比赛地图是战争雷霆的任务文件（.blk 文本），玩家在 自定义战斗 → 创建房间 → Missions by URL 粘贴链接开房：链接是 `http://<站点>/api/missions/<id>.blk`（游戏只接受 http:// 开头的链接；由开房玩家的游戏客户端直接下载，User-Agent `dagor2`，每次下载记日志）。数据在迁移 055：`missions`（当前文本 `content`、`version`、名称、说明、作者、原始链接、隐藏、排序）、`mission_versions`（每次保存的文本，可下载、恢复）、`tournaments.missions`（赛事用的地图 ID，按顺序）；迁移 056：载具池模板的地图 `vehicle_pools.missions`（模板编辑页 `PoolMissions` 选择），地图缩略图 `missions.image`（PNG / JPEG / WebP，最大 2 MB，`GET /missions/:id/image?v=<image_version>` 长期缓存，网页上传前把超过 1280 宽或 1.5 MB 的图缩小）和地点 `location`。赛事的地图 = 赛事自己指定的，没有就用它的载具池模板（`resolveTemplate`，和 Ban / Pick 同一个）的地图（`GET /tournaments/:id/missions` 返回 `source: event | pool | none`），显示在赛事的「载具池」和「说明」标签（`EventMapsCard`，带缩略图 `MissionThumb`；没有图片时按游戏地点卡的样式显示地点名）。`routes/missions.js`：列表、详情（含版本和用到它的赛事）、`.blk`（`?v=N` 取旧版本；数据库里没有时退回 `MISSIONS_DIR`，默认 `~/potato-missions`）；管理员上传或从链接导入（服务器下载，只允许公网地址）、改资料、改设置 / 载具 / 原文（带 `base_version`，过期返回 409）、恢复、删除、设置赛事地图。读写 .blk 的规则在 `packages/shared/mission-blk.js`（天气和时间的取值和游戏自定义战斗菜单一致：`WEATHERS` / `ENVIRONMENTS`，来自游戏的 menu_options.csv，网页 `#lib/vehicles/missions.js` 显示游戏的中文名，英文在 en.js；`missionSummary`、`missionProblems`、`applyMissionEdits` 只改对应那几行，其余字节不变；载具列表在 `customRules → teams → teamA/teamB → unlimitedUnits`；「限制载具」可以关掉：删掉整个 customRules 块，重新开启时放回最近一个有它的版本里的那一块，没有就新建一个 `sharedPool` 规则），前后端共用，`apps/api/test/mission-blk.test.js` 用 `test/fixtures/mission-joust.blk`（TheArena 1v1 Joust 的结构）测试。页面：`/maps`（列表，宽屏导航「地图和载具」，搜索可找到）、`/maps/<id>`（开房链接、设置、载具、赛事；管理员的 `MissionEditor`：比赛设置、载具、原文、版本、资料），赛事「说明」标签的 `EventMapsCard`（管理员选地图）。

决斗地图（社区的 gladiators 模板，比如 Kursk 2x2、1x1 先命中者胜）在「比赛设置」里多一块「决斗规则」（`duelSettings` / `DUEL_FIELDS`，`applyMissionEdits` 的 `duel`）：第一回合和回合间倒计时（触发器里给 `timer` 赋值的 varSetInt：initMission 触发器里的算第一回合）、出生后禁止开火（`shooting_timer`）、缺席判负（`disqualification_timer`）、先命中者胜开关（`first_hit_wins` 组和其中三个触发器的 is_enabled）和跳伞延迟（`hit_timer` 里的 wait）、两队出生点距离和高度（areas 里的 `t1_air_spawn_*` / `t2_air_spawn_*`，各移一半）、战斗区域半径（`battle_area_01`，`battle_area_destr_01` 保持原来的间距）。按内容找，不按触发器名字；文件里没有的项是 null，页面不显示。只改那几个值，没变的数字保持原文。

## Vehicle name marks

战争雷霆的载具名前面可能带一个特殊字符（"▄JAS39C"、"␗MiG-9"）：游戏和 War Thunder Wiki 用自己的字体（WTSymbols）把它画成小机徽（圆形机徽、铁十字、美国星徽、旭日、奖杯……）。网站不用游戏字体，而是自己画的 SVG：`apps/web/src/lib/vehicles/wt-glyphs.js`（字符 → 名称 + 图形），`GlyphText.svelte` 显示任意带这些字符的文字；放不下图标的地方（标题、Ban/Pick 记录这类会被翻译的整句）用 `plainGlyphs()` 去掉字符。载具名称比对（`unitKey`）本来就忽略这些字符。

## Statshark spaded vehicles

选手在个人资料里填 Statshark ID（`players.statshark_id`，数字或 statshark.net/player/ 链接，`@potato-cup/shared/spaded.js` 的 `normalizeStatsharkId`；迁移 058）。赛事开始（`POST /tournaments/:id/start`）时在后台按参赛名单从 Statshark API 拉一次黑桃载具（`apps/api/lib/statshark.js` 的 `syncEventSpaded`），存在 `players.spaded_units`（`unitKey` 后的 id / 名称），下届比赛再拉时覆盖；12 小时内拉过的跳过。每次请求记在 `statshark_usage`（按 UTC 日），离每日上限（`STATSHARK_DAILY_LIMIT`，默认 350）还剩 `RESERVE` 次时自动拉取停下，留给管理员在载具池 tab「现在读取」（`POST /tournaments/:id/spaded/refresh`，不受 12 小时限制）。没配 `STATSHARK_API_KEY` 时什么都不做。接口就是 statshark.net 自己的玩家页用的 `POST https://statshark.net/api/stat/MakeStatRequestById/<id>?update=true`，Statshark 给的 key 放在 `X-Turnstile-Token` 头里（网页放 Turnstile token 的地方；没有或不对返回 406）（key 只放服务器的 `apps/api/.env`，不要提交）。响应的 `SpadeInfo` 是 `{ 国家: { 载具 id: 状态 } }`，状态 2 = 黑桃（1 半黑桃，0 未满）；`Message: "OLD_PROFILE"` / `message: "Failed to retrieve player data"` 记为该选手的错误（`statsharkProblem`）。401/403/406 表示 key 不对，本次拉取停下。选手报名开启 Ban/Pick 的赛事后，「报名成功」对话框（`JoinDiscordDialog`，`#lib/notify/discord.svelte.js`）在提醒加入 Discord 之外，个人资料还没有 Statshark ID 时提醒绑定（「去个人资料绑定」打开个人资料的「关联账号」标签；「不再提醒」记在浏览器）。管理员在选手页编辑选手的「关联账号」标签里看这名选手的读取结果（`GET /players/:id/spaded`：读到的载具 id 列表、时间、错误），也可以只重读这一人（`POST /players/:id/spaded/refresh`，用当天一次，`refreshPlayerSpaded`）。

复制载具在 Ban/Pick 里也一起走（不需要 Statshark）：禁用一个大组、或移除抽到的载具时，这些载具在别的大组里的复制也一起移出抽取（`@potato-cup/shared/banpick.js` 的 `removedNames`，服务器和页面都按它算；服务器的 grouped 带单位 ID，和页面一致）。Ban/Pick 只保留双方都有黑桃的载具：复制载具算同一辆（载具池每辆载具的「复制自」`copy_of`：载具名称或单位 ID，用 ; 或 、 隔开；`vehicleFamilies` 把互相是复制的载具连成一族，`spadedNames` 按族判断），`spadedExcluded` 算出其余要去掉的（任一方没有数据、或两人没有共同的黑桃载具时不过滤），服务器在这场 Ban/Pick 第一次操作（和重置）时把名单固定在 `matches.banpick.excluded`，抽取只在剩下的载具里；页面（`MatchReport`、直播 `BanPickScene`）用同一个名单显示。`GET /tournaments/:id/vehicle-pool` 带每个参赛选手在这个池子里的黑桃载具（`spaded`）；玩家接口只给数量（`spaded_count`），不发整个列表。

## WTApi lobbies (游戏里开房)

WTApi（wtapi.dev，Spectra 的第三方接口，`apps/api/lib/wtapi/`，迁移 067）：选手在个人资料「关联账号」里绑定战争雷霆账号（`WtAccountCard.svelte`）：输入游戏昵称 → 服务器用 `/v1/game/search` 找到 UID（大小写不同但唯一也算）→ `/v1/authservice/otpviachat` 让 WTAPI BOT 在游戏私聊发验证码（选手要在线）→ 填对就存进 `players.wt_uid` / `wt_nick`（唯一，换绑要先解绑；改名、合并跟着走）。验证码只存哈希（`wt_bind_codes`），10 分钟、5 次、每人每分钟一次。管理员在选手编辑的「关联账号」里可以直接按昵称或 UID 绑定（`PUT /players/:id/wt-account`，记操作日志）。没绑定账号的选手用 Statshark ID 当游戏 UID（Statshark 的玩家 ID 就是游戏 UID；`lobby-rules.js` 的 `uidOf`，选手自己填的、未验证，不写进 `wt_uid`），所以填过 Statshark ID 的选手不用再绑定也能开房。比赛日控制台的「游戏里开房」（`MatchLobby.svelte`，`#lib/event/match-lobby.js`）：管理员选地图（本场的比赛地图，发给游戏的是 `http://<SITE_HOST>/api/missions/<id>.blk`；或任务链接 / 内置任务名），点某场比赛的「游戏里开房」→ `POST /tournaments/:id/matches/:matchId/lobby`，机器人经 WebSocket `wss://wtapi.dev/v1/custom/ws`（`lobby-socket.js`，命令按 id 配回复，UID 写成 JSON 整数）发 `create`：选手 1 进 A 队、选手 2 进 B 队，难度按赛事模式，可勾「邀请我观战」；这场 Ban / Pick 已确认载具的，用 `session_settings.slotbar` 把这辆车发给双方（满改、全武器、王牌乘员 100%，`lib/wtapi/match-vehicle.js` 的 `drawnVehicle` / `slotbarFor`：按载具池模板找单位 ID 和国家），房间开着时 BP 结果变了可在两局之间「换成这辆」（`vehicle` 动作，发 `settings`）；之后在控制台重新邀请、开始对局、房间聊天、关闭（`POST /tournaments/:id/lobbies/:lobbyId/:action`）。房间状态存 `match_lobbies`（进房和准备、最近一局的开始 / 结束），由房间事件更新（`lobby-rules.js` 的 `applyLobbyEvent`），SSE `match_lobby` 只让控制台重读房间（`liveSync` 的 `SIDE_TYPES`，不刷新赛事）。比分仍由选手 / 管理员照常填报；房间结束后录像以二进制帧推来（protobuf，`/schemas`），第一版不读，自动回填比分留待用真实对局核对。每个 Key 只能连一条：只在后台任务开启时连（`BACKGROUND_JOBS=off` 的试运行不连），断线 5 秒到 2 分钟退避重连，重连后逐个 `state` 重读开着的房间。配置：`WTAPI_KEY`（要 ws_custom 权限，只放 `.env`）、`SITE_HOST`、`WTAPI_LOBBIES=off`、`WTAPI_URL` / `WTAPI_WS_URL`（测试用）。

## Hall of fame and sharing

`GET /hall-of-fame`（`lib/hall-of-fame.js`）：每场结束赛事的领奖台（`eventPlacements`，预选赛列出但不计冠军）和全部纪录（冠军、登台、参赛、胜场、最长连胜、最高 MMR，后三项来自天梯历史），在排行的「名人堂」标签（`/hall`：上面是全部赛事的生涯榜单（冠军、亚军、胜率、场数、弃权，`RankingBoards`），下面是纪录：登台、最长连胜、历史最高 MMR，另列每个赛季各类型的积分榜第一（链接到赛季总览）；旧链接 `/stats#hall` 会跳转过去）。赛季总览 `/season/<season>`（`GET /season-summary?season=`，`lib/season-summary.js`）：赛事数、选手数、比赛场次、年度 Top20 进度、各积分榜前三、赛季之最（冠军、胜场、胜率至少 10 场）和本赛季每场冠军与亚军（预选赛不算）。统计页的「载具」标签（`/stats#vehicles`，`BanPickStats`）列出每个大组的禁用 / 禁用率 / 抽中 / 出场、每辆出场载具和占比、选手禁用偏好（`banners`：每位禁用过的选手，含场次和最常禁的 5 个大组）。赛事结束后「分享到 Discord」可以生成 1080×1350 的结果图（`#lib/images/result-image.js`，浏览器 canvas 绘制，保存或复制）；赛事链接的预览图是 `static/og-image.png`（`summary_large_image`）。

本场看点、成就和年度 Top20（`apps/api/routes/player-awards.js`，数据和天梯一起缓存）：`GET /tournaments/:id/highlights`（`lib/event-highlights.js`）给结束的赛事算最大爆冷（按赛前该分组天梯分，差 50 以上算爆冷）、最胶着的对决（局数最多、只差 1 局，越靠后的轮次越优先，尽量不和爆冷同一场）和黑马（名次比种子高 2 位以上，`eventPlacements`），显示在赛事概览的结果下面（`EventHighlights`）。`GET /players/:id/achievements`（`lib/player-awards.js` 的 `ACHIEVEMENTS`，12 个徽章：冠军数、大赛冠军、零封夺冠、登台、参赛和场数、连胜、以下克上（赢天梯分高 300 以上的对手）、全勤（参赛 10 场且从未弃权；预选赛不算冠军和名次））显示在选手页（`PlayerAchievements`，没拿到的显示进度）。`GET /players/:id/season-recap?season=`（`buildSeasonRecap`：赛季的赛事 = `points_season` 是这个赛季的，没有就按比赛年份）给选手页「赛季回顾」生成 1080×1350 图片（`#lib/images/season-recap-image.js`，图上文字是英文，和结果图一样）。年度 Top20（迁移 051 `season_top`：名单、开始时间、已公告到第几位；`lib/season-top.js`）：系统按赛季各类型积分之和排名（`seasonPointsRanking`），管理员在 `/top`（排行的第三个标签，`TopAdmin`）调整并设开始时间（北京时间），从开始那一刻揭晓最后一名，之后每天同一时间揭晓一位直到第 1 名；揭晓开始后已揭晓的名次、人数和开始时间不能再改（`changeProblem`）。`GET /seasons/:season/top` 只返回已揭晓的名次（管理员另有完整名单 `admin`），`PUT` 只限管理员（记入操作日志 `season.top`）。每次揭晓由 `lib/bot-scheduler.js` 的 `queueTopReveals` 发 QQ 群公告并 @ 这位选手（`noticeText.topReveal`；先用 `announced` 认领，不重复发；超过 36 小时的揭晓不补发）。

## Event tiers

赛事有等级（`tournaments.tier`：S / A / B / C / D，对应 Liquipedia 的 liquipediatier 1–5）和性质（`event_kind`：major 大型赛事 / weekly 周赛 / qualifier 预选赛；迁移 043 把原来的季度赛、月赛并入大型赛事，「其他」改为未设置，旧值 season / monthly 仍会被认作 major），迁移 031 按 Liquipedia 页面回填导入的赛事，其余按积分榜类型（大型赛事 B、周赛 C）。规则在 `apps/api/lib/event-tier.js`，前端标签在 `#lib/event/tournament.js`（`EVENT_TIERS` / `EVENT_KINDS`）。管理员在赛事页顶部修改；`GET /players/statistics?tier=&kind=` 只统计该等级 / 性质的赛事，并返回按等级的冠军数和亚军数（`championships_by_tier` / `runner_ups_by_tier`，亚军 = 单独第 2 名，榜单 `rankings.by_runner_ups`）；预选赛按 `event_kind` 判断，不计冠亚军。Wiki 导出默认用赛事等级。天梯按性质和等级加权（`packages/shared/ladder-weight.js`，`apps/api/lib/ladder.js` 的 `computeLadder` 和网页 `#lib/ranking/ladder-sim.js` 共用）：每场的 Elo K 乘以赛事权重 = 性质（大型赛事 ×1.5，周赛、预选赛和未设置 ×1）× 等级（S ×2、A ×1.5、B ×1.25、C 和未设置 ×1、D ×0.75）；天梯是按全部对局现算的，所以改权重或改赛事性质、等级会重新计算所有历史分数。已定级选手对上还在定级（不到 10 场）的对手：第一遍 K × `opponentConfidence`（对手 0 场 ×0.25，到 10 场 ×1）；对手定级后第二遍按对手定级后的分数、满 K 重算这场（`computeLadder` 两遍，`history` 里有 `opponent_factor` / `opponent_judged_at`）。定级中的选手自己和两个定级中的选手对局照常算。网页预估（`ladder-sim.js`）只能用第一遍的打折。

## Liquipedia export

赛事页「导出 Wiki」由 `apps/api/lib/liquipedia/export.js` 生成，版式照 Potato Cup 页面：瑞士轮周赛（Potato_Cup_Weekly/12）、双败（Potato_Cup/2026/Aug/Asia_Pacific）、瑞士轮小组 + 双败淘汰（Potato_Cup/2026/June/Europe）、双败小组 + 双败淘汰（Potato_Cup/2026/Fall/Europe，每组晋级 2 人用 `Bracket/8-1Q-U-4L2DSL1D-1Q` 这类模板）。赛制、Bo（按比分推算）、积分（赛事积分表）、参赛者、对阵来自赛事；奖金、直通资格、解说、直播等存在 `tournaments.wiki_meta`（迁移 028，`export-meta.js` 校验），新赛事沿用上一场的解说和直播。双败 4–16 人和每组晋级 2 人的 4–8 人双败小组的模板结构存在 `lib/liquipedia/de-templates.js`（取自 Liquipedia commons 的 TemplateMatch），导出时从决赛倒推、按晋级关系把每场对到模板的 R#M# 上（轮空不占位）；没有存模板的人数按列推算（双败胜者组第 u 轮在第 2u-2 列）并给出提示。

## TSS export (/tss)

任何人都可以把 War Thunder 官方赛事平台 TSS（tss.warthunder.com）上的比赛导出成 Liquipedia 页面（`/tss?id=<TSS 比赛 ID>`；「工具」的第二个标签：主导航 1400px 以上的「工具」、搜索、管理菜单）。页面顶部的「使用说明」（`components/tss/TssGuide.svelte`，折叠状态记在浏览器）讲三步用法、页面信息各项在生成代码里的用途，并引导先把代码放进自己的 Liquipedia 用户空间（`User:<用户名>/<比赛名>/<年>/<月-日>`，用开赛日期区分同名周赛；页面名称留空时默认也是「TSS 名称 + 开赛日期」，`pageTitle()`；`TssDraftLink.svelte` 按用户名生成编辑链接，`#lib/tss-userspace.js`），预览核对后再移到正式页面，不要直接创建主空间页面；生成代码后下方也有同样的提示和链接。服务器直接读 TSS 的 `functions.php` 接口（`apps/api/lib/tss/client.js`：DetailTournament、GetArrayBracketData、GetArraySwissData / GetArrayGroupData、infoTeam、getInfoMatch；不用登录，带内存缓存，15 秒超时，`TSS_URL` 可改地址；连不上返回 502 和中文提示），`lib/tss/wiki.js` 生成页面：Infobox、Format、奖金（金鹰币写成 `freetext1=Golden Eagle`，没有奖励的名次只写 place；`SoloPrizePool` / `TeamPrizePool` 都带 `import=true`，Slot 里不列选手或队伍，由 Liquipedia 从对阵表导入，并列名次写成区间 5-6、7-8、9-12…，没出结果时按 TSS 奖励阶段推算；只列导出的对阵图覆盖的名次，从 8 强开始就只到第 8 名）、MapPoolTable、参赛名单（1v1 `ParticipantTable`，团队赛 `TeamParticipants` 带队员和队长）、单败 `Bracket/N`、双败 `Bracket/{N}U…DSL1D`（和本站导出同一套模板名，按 commons 模板的列对到 R#M#）、瑞士轮 `GroupStandings` + 每轮 `Matchlist`。可从胜者组某一轮开始、按比赛编号 # 或 TSS 比赛 ID 筛选，逐场读取比赛时间。比赛 logo：TSS 的 DetailTournament 带 `icon_name`（图片在 `/icon_tournament/<icon_name>`，`tssLogo`），Infobox 的 `image` 写 Liquipedia 文件名（设置 `logo` / `image` / `imagedark`，默认「系列名 allmode.png」，`suggestedLogoFile`）；Liquipedia 只显示上传到 Liquipedia Commons 的图片，所以页面（`TssLogo.svelte`）提供按这个文件名下载（`GET /tss/:id/logo?name=`，服务器转发 TSS 的图片）、预填文件名的上传链接和「查看是否已上传」；保存时记下 `tssIcon`，以后同一个 TSS logo 的比赛自动沿用已保存的文件名（`TssExportRepo.logoOf`）。已上传的 logo 清单（迁移 060 `tss_logos`：文件名、深色文件名、TSS logo `icon`、来源；`TssLogoList.svelte`，`GET/POST /tss/logos`、`DELETE /tss/logos/:image`，写入只限管理员）：管理员每行粘贴「文件名, 来源」，来源可以是 TSS 比赛 ID / 链接或 Liquipedia 页面，同一来源（或同名）的 lightmode / darkmode 配成一对（`lib/tss/logos.js` 的 `parseLogoList`）；服务器经 Liquipedia API 读页面（`readLiquipediaPages`：一次 50 个标题、两次请求间隔 2 秒、带说明用途的 User-Agent，遵守 Liquipedia API 条款）取 Infobox 的 TSS 链接（`tssIdOfPage`），再读 TSS 取 logo；导出时清单优先于已保存的导出设置。Infobox 另外自动填参赛数（`team_number` / `player_number`）和团队赛的 `server`。管理员的设置按 TSS 比赛存在 `axsuck.tss_exports`（迁移 059，`settings.js` 规范化），新比赛沿用上一场同类（1v1 / 团队）的设置；其他人的设置不存服务器，按比赛记在浏览器里（localStorage `tss-settings:<id>`）；TSS 的数据不写进本站的赛事、天梯或积分。接口：`GET /tss`（最近导出过的）、`GET /tss/:id`（概况、比赛编号表、设置）、`PUT /tss/:id/wiki {settings}`（生成；管理员的同时保存，操作记录 `tss.wiki`，返回 `saved`），都对所有人开放。非管理员限流（`lib/rate-limit.js`）：每个 IP 每分钟生成 6 次、读取 30 次。`apps/api/test/tss-wiki.test.js` 用 `test/fixtures/tss/` 里的三场真实比赛（1v1 单败 23359、团队双败 26300、瑞士轮 24850）对照 Liquipedia 上的页面；TSS 改了接口就更新 `client.js` 和这些样例。

## War Thunder replays (录像预览)

`/replay`（所有人；搜索里有入口）不开游戏看一场战争雷霆录像：地图、任务、模式、天气和时间、时长、录制者、双方每位玩家的联队、击杀（空 / 地 / 海 / AI）、死亡、助攻、占点、得分和载具（点一行展开整个阵容，`main` 是决定分房的那辆）。解析在 `packages/shared/wrpl.js`（前后端共用，纯 JS 无依赖）：1224 字节的文件头（`readReplayHeader`）、任务设置和文件末尾的结算数据都是二进制 BLK（`decodeBlk`，按 wt_blk（MIT）的格式说明写的；ZSTD 压缩的 BLK 要传 `opts.zstd`，API 用 node:zlib），`replaySummary` 给出页面用的摘要。中间的数据包流（老文件 zlib、2026 起的新文件 ZSTD；新文件在文件头和设置 BLK 之间多 8 个字节，`replayRanges` 从文件头末尾切、`streamStart` 找 BLK）只读击杀：`eventPackets` 从整条流里挑出击杀包（`00 02 58 58`）和紧随其后的奖励包（`00 02 58 2d`，里面有击杀者的 userId，用来把包里的槽位号对到玩家），`streamEvents` / `addKills` 给摘要加 `kills`（时间、击杀者、被击杀者、击杀者载具、武器 id；武器名错开 1 bit 写在包里）。这些包格式是对着一个真实 2026 客户端录像推出来的，没有公开资料：游戏更新后若时间线消失或对错人，先看这两个包。航迹：类型 2 包是飞机的飞行状态（每秒 4 次），`readFlight` 按 LivingTheDagor/WrplReplayParser（BSD-3）的 FMSync 移植，读出每架飞机的槽位号和位置 [x, 高度, z]（米），槽位号和击杀包里的一致，所以同样对到玩家；`eventPackets` 在浏览器里先读出飞行包，改写成紧凑的自定义包（类型 0x61：每架 u16 槽位 + 3 个 f32 位置 + 襟翼 / 减速板字节，弹药变了才带）一起发给服务器，放得下就保留全部采样（每架飞机约每秒 2 次），超过 1.5 MB 才抽稀；摘要里是 `tracks`（每人 `[[秒, x, z, 高度]]`，复活或断档处为 null；被击落后坠落的那段不要，到重生为止；直线飞行的点按 2 米误差删掉，`simplify`）。断开航迹的条件：击杀包里被击落、超过 4 秒没有采样、跳过 3 km 或快得不可能（`tracksOf`）。注意包头：类型字节后其实是 1 个字节加 u32 毫秒，所以 `readPackets` 给的 data 第一个字节属于包头（`readFlight` 会跳过）。开火和命中：FMSync 里的武器列表是每门武器的剩余弹药，弹药减少的量就是开火数（`shotsOf`，复活补满不算）；录制者的录像里对手的弹药不更新（一直是满的，见下面槽位对应），观战者录的录像里每个人都有。命中是 MPI 消息 f0e9（UnitHitEffects，`hitStart`：`00 ff 07` + 压缩 id + `e9 f0`，负载 `?? ?? 02 9b 02` 之后一个字节是被命中飞机的槽位号），每个弹着效果一条；`eventPackets` 只保留每条的前 16 字节。摘要的 `tracks` 每人多 `shots`（有才有）和 `hitsTaken`，页面 `ReplayShots.svelte` 列出来，只有两架飞机时用对方的被命中数算命中率。襟翼和减速板：FMSync 位置后 u32、u32、对齐，再 7 个状态字节，字节 0 高 4 位是襟翼、字节 2 低 4 位是减速板（0–15，用一个按时间操作的校准录像对出来的）；`controlsOf` 只记变化（某些飞机这几位会 0 ↔ 15 闪，跳变要连续 3 次采样才算），紧凑包改成类型 0x61（多一个字节 襟翼<<4 | 减速板，0x60 仍能读），摘要每人多 `controls` `[[秒, 襟翼, 减速板]]`，页面在列表和第一人称视角里显示百分比（`#lib/replay/tracks.js` `controlsAt`；16 档往下取整，33% 起飞襟翼存成第 4 档，所以第 4 档显示 33%，按 Bf 109 F-4 校准录像：战斗 20% = 3，起飞 33% = 4，着陆 100% = 15）。起落架不在 FMSync 里，只在录制者的座舱参数（MPI d04a，u16 编号 + f32）里，而编号随机型变（校准录像里是 00e1，雅克-3 的录像里同一编号是别的仪表），所以不显示。座舱参数其余编号含义未知和任务进度（f07a，可能是占区），都还没解。地面载具的位置（GMSync，走 MPI）、伤害、聊天还没解。页面 `ReplayTracks.svelte` 把航迹画成可旋转的立体场景（SVG 正交投影，拖动转视角、滚轮缩放、斜视 / 侧视 / 俯视预设、高度放大 ×1 / ×2 / ×4，飞机到地面有高度虚线；飞机画成小模型（朝向用录像自己的姿态：FMSync 位置后的两个 u32 是 Dagor 引擎（GaijinEntertainment/DagorEngine 的 netUtils.cpp）的 `pack_euler`（航向 10 位、俯仰 9 位、滚转 10 位，各带符号位；`unpackEuler`）和 `pack_velocity`；摘要 `tracks[].attitude` = [[秒, 航向, 俯仰, 滚转]]（整度数，变化 3° 或 2 秒才记），紧凑包为类型 0x63（多一个 u32）；页面 `eulerAxes` / `attitudeAt`；没有姿态时退回 `attitude`：按速度方向定机头、按转弯速率算协调转弯的滚转，`planeModel` 给机翼、尾翼、机身侧面和截面的轮廓，总览里约 26 像素宽，第一人称视角里按真实大小）；没有地图底图，网站没有地图图片和坐标范围），可播放、拖动时间，点时间线里的击杀跳到那一刻。一局里打多个回合的比赛（决斗图：回合结束时所有飞机一起回到出生点）按航迹分回合（`#lib/replay/tracks.js` 的 `trackRounds`：大多数飞机 3 秒内同时开始新的一段航迹 = 新回合），可以看全部、当前回合或选几个回合；「视角跟随」把画面中心放在一架飞机上，可选跟随机头方向转视角，或「第一人称视角」（界面上的名字；其实是跟在机尾的第三人称相机）：透视相机跟在飞机后方沿飞行方向看（像游戏里的第三人称），拖动环视、滚轮调距离，画面外的飞机在边缘用箭头指出。跟随录制者时可勾「跟随玩家镜头」：MPI d043（ReplayCameraParams，只有录制者，每秒约 20 次）是录制者在游戏里的镜头：4 字节头后 f32 四元数（镜头沿自身 z 轴看、y 朝上，x = 上 × 前）、镜头相对飞机的位置（世界轴）、缩放、同一位置在飞机自身轴（机头、上、侧，默认约 -17, 4, 0）、瞄准方向；`readCamera` / `cameraEuler`，`cameraOf` 用「世界位置转到飞机轴」对出是哪架飞机、去掉离飞机 100 米以上的（击杀镜头之类），存成紧凑包 0x64，摘要 `tracks[].camera` = [[秒, 航向, 俯仰, 滚转]]（3° 或 1 秒），页面 `cameraAt`（超过 1.5 秒没有采样就退回普通跟随）。导弹型号：类型 6 包是网络 ECS 实体创建（WrplReplayParser 用游戏模板读，没移植），导弹发射时有一个 150–400 字节的创建包（`00 24`、id、2 字节模板、`05/06 00 02 00`、1 字节；F-15J 对局里 02 = AIM-120A、03 = AAM-4），`ecsWeapon` 取这 3 个字节，紧凑包 0x65（0x62 多 3 字节）带着；`missileNames` 用击杀认型号（击杀前 1.5 秒内、离被击杀者 300 米内结束的导弹 = 击杀包里的武器名），同一实体的其他导弹同名，认不出的页面写「导弹」，旁边是离最近敌机的距离。观战者录的录像没有 d043，但有 MPI f0cc（UnitCameraAngles）：每位选手各一路（每秒约 10 次，对象是选手的飞机，压缩 id，重生后换新 id），同样 4 字节头 + 四元数 + 世界轴位置 + 瞄准方向，没有飞机轴位置，所以按「瞄准方向和哪架飞机的机头平均最接近」分给航迹（鼠标瞄准时机头跟着瞄准走）。注意：飞行包的槽位号和击杀包的槽位号不是同一套（1v1 里两份真实录像都是对调的），`killSlotsOf` 用「击杀前 0.5 秒谁的机头对准谁」（18° 以内、1.5 km 内）给击杀者 / 被击杀者投票，每次命中（f0e9）也给「此刻在别人机头前的那架」= 被命中者投票（击杀太少时靠它：2026-12-06 一份真实 1v1 观战录像 5 次击杀 2 : 2 平票，117 次命中 117 : 57 指向对调，最后一次击杀后被击落的飞机坠地也证实了），再加上录制者镜头所在的航迹 = 录制者，得出飞行槽位 → 击杀槽位，1v1 剩下的一对互相配上；名字、命中（f0e9 用击杀包的编号）、导弹发射者和击落后剪掉坠落段都经过这个对应。之前「录制者自己的弹药不变」是名字对调造成的误判：实际是录制者的客户端收不到对手的弹药，对手的弹药一直是满的；观战录像里每个人的都会变。两次采样之间按曲线插值（`#lib/replay/tracks.js` 的 `trackAt` / `smoothPiece`，Catmull-Rom），画线和飞机移动都是平滑的。浏览器用 `fzstd`（动态加载）或 `DecompressionStream` 解压，失败就不显示时间线。页面的 `ReplayTimeline.svelte` 显示时间线，`weaponLabel` 把武器 id 变成 AIM-120A / 机炮 AP-I-T。服务器录像分段太多，链接读取时暂不读时间线；把下载的分段一起拖进 `/replay` 会先在浏览器里合并（`mergeReplayFiles`，见 `docs/wrpl-format.md`），合并后的文件有完整时间线。胜负：客户端录像的 `status` 是录制者的（success 胜 / fail 负 / left 离开），据此推出获胜队伍；服务器录像的 status 不说明谁赢，`winner` 为 null，页面如实写「服务器录像不记录胜负」。.wrpl 文件在浏览器里读（`#lib/replay/replays.js` `readReplayFile` 只读文件头、设置和结算那几段，`replayRanges`），不上传。服务器录像（链接或场次 ID，`serverReplayId`，页面地址 `?server=<hex>` 可分享）由 API 读：Gaijin CDN 上按场次分段 `https://wt-replays-cdnnow.cdn.gaijin.net/0<hex>/0000.wrpl`、`0001.wrpl`…，只有最后一段有结算；`apps/api/lib/server-replays.js` 用 HEAD 翻倍加二分找到最后一段，再用 HTTP Range 只读它的文件头和结尾，结果在内存缓存（`WT_REPLAY_CDN` 可改地址；`GET /replays/server/:id`，每 IP 每分钟 10 次）。

录像文件格式和游戏更新后的维护步骤见 `docs/wrpl-format.md`。网页端的录像代码在 `src/lib/replay/`：`replays.js` 读文件和附上，`replay-labels.js` 文字和单位换算，`tracks.js` 航迹、回合、姿态和镜头，`plane-models.js` 飞机模型，`duel.js` 对局态势、能量和追踪分析，`terrain.js` 地形，`label-fields.js` 标签字段。飞机模型是 `apps/web/src/lib/replay/plane-models.js` 的 `PLANE_MODELS`（27 种常见机型和通用战斗机，米为单位的平面轮廓 + 侧面 + 截面；螺旋桨战斗机用 `prop()` 按翼展、机长、翼弦生成），`modelFor(单位 id)` 按 `MODEL_RULES` 的正则选用；加新机型就在这里加一项和一条规则。 对局态势（`ReplayDuel.svelte`）用 `duelSeries` 每 0.5 秒算两架之间的距离、接近速度、航迹偏离对方的角度和偏离对方机尾的角度，“占位”的阈值是 `OFFENSIVE`；多回合的录像按 `trackRounds` 一回合一屏。 能量机动（`ReplayEnergy.svelte`）用 `energySeries`：位置和速度是 ±1 s 内原始采样点的直线拟合（采样时间有抖动，直接用曲线斜率会出尖峰），能量高度 = 高度 + v²/2g，Ps、转弯率、过载由 ±1 s 的速度差分得出；`energyTotals` 算获得/损失能量、转弯时每损失 100 m 能量转过的角度和持续转弯占比。 交会复盘用 `duelMerges`（航迹夹角 > 90°、最近距离 < 1 km；交会后 8 秒内两机转向同号为双环、异号为单环；之后谁先占位、各花多少能量），能量-角度优势用 `energyAngles`（能量高度差和 `angleAdvantage`，分四个象限计时）。 录像分析卡片 `ReplayAnalysis.svelte` 用标签切换：对局态势、能量-角度优势、交会复盘、三种追踪（都是 ReplayDuel，按 `view` 只画对应的面板，`bare` 去掉外框）和能量机动（ReplayEnergy）；选中的标签存在 localStorage。三种追踪：`pursuitAngle`（追方航迹偏离视线、在视线和目标横向运动所在平面里的角度，正为前置、±5° 内为纯追踪、负为滞后；只在对方在机头前 90°、偏离对方机尾 120° 内、3 km 内时有值，`PURSUIT`），`pursuitTotals` 统计各种追踪的时间、平均接近速度和冲前（1 km 内占位后 3 秒内超过对方翼尖连线、两机同向）。

诱饵弹和机型数据：FMSync 的武器列表按种类排序，机炮在最前，然后是导弹 / 炸弹 / 火箭（每个 1 发），最后是干扰弹发射器（F-15J：940、8 个 1、60、60、30、30），导弹 / 挂载每个挂点一项（`loadsOf` → `tracks[].stores` / `rounds` = { load, left: [[秒, 剩余]] }），所以 `gunsOf` 只把开头那一串「弹数大于 20」的当机炮，之后弹数多的是诱饵弹（`decoysOf`，摘要 `tracks[].decoys` = { load: 每个发射器的弹数, drops: [[秒, 放出数]] }）。飞机旁的标签（`ReplayTracks.svelte`，Tacview 式方框，字段可选（`#lib/replay/label-fields.js`，设置面板 `ReplayTrackSettings.svelte`），存在浏览器 localStorage `replay-label-fields`）：IAS / 马赫按标准大气（`airData`），HDG 用录像姿态、TRK 用运动方向（罗盘角 `atan2(x, z)`：+z 是北、+x 是东），迎角 / 侧滑 / 过载分量用机体轴；失速余量、升力系数、能量（MJ）、超速提醒（VNE、MNE、襟翼损坏速度，`flapsLimit`）用 `apps/web/static/wt-flight.json`：`tools/wt-units/build-flight.mjs` 从数据挖掘仓库（gszabi99/War-Thunder-Datamine）的 `aces.vromfs.bin_u/gamedata/flightmodels`（`<机型id>.blkx` 的 `fmFile` 指向 `fm/*.blkx`，两种格式：新的在 `Aerodynamics.WingPlane`，旧的在顶层 `Areas` / `Aerodynamics.NoFlaps`）抽出空重、满油、翼面积、临界迎角、最大升力系数、限速、机翼破坏载荷和内置诱饵弹数（`cm`，和录像里的发射器对上才显示诱饵弹）。质量按空重加半油估算（带油量不在录像里）。机型名用 wiki 的英文名：`wt-units.json` 的 `titles`（单位 id → units.csv 的 `<id>_shop` 英文名，去掉游戏的标记符号）。

地形：`apps/web/static/wt-maps/<地图名>.json`（地图名 = 录像摘要的 `level`）由 `tools/wt-maps/build-maps.mjs` 从 github.com/ShioUmiusi/WT-MAP-ANALYZE 的 `dataset/contours`（MIT，地形取自游戏文件，归 Gaijin）抽出：最多 8 层等高线、水面轮廓、跑道，线条简化到每张图约 6000 点，坐标是整数米、首点后存差值。它的坐标就是录像的世界坐标：x 向东，地图的 y 就是录像的 z（向北；郑州那张录像的出生点离跑道 339 米，换成 −z 是 1482 米）。读取和网格计算在 `#lib/replay/terrain.js`（`loadMap`、`groundAt`、`terrainMesh`）。另有地面高度网格 `h`（每边最多 160 格，一格一字节），由等高线还原（离最近等高线的远近插值），离地高度 AGL、连地线和起伏网格（`meshWorld` / `meshDrawn`：航迹一带 56×56 格，跟随时机身周围 40×40 格并在近平面裁切，按坡度对西北光照分 12 档深浅 `tb0`–`tb11`，由远到近画；等高线改为可选，默认关）用它；拿各图跑道高度核对，误差中位数约 0.7 个等高距（平原图几米，山地图可到上百米）。没有数据的地图就不画地形、也没有 AGL。许可证（MIT，需保留版权声明）在 `apps/web/static/wt-maps/LICENSE.txt`，重建时保留它；页面上地形开关和航迹标题也注明了来源。

比赛附录像（迁移 061 `axsuck.wt_replays`：只存摘要 `summary`，不存文件；同一场次同一种录像在一场比赛里只存一份）：比分弹窗底部的「比赛录像」（`MatchReplays.svelte`）只列出录像（弹窗里不展开摘要，太大），每一行和「回放」都在新标签页打开录像预览页并自动开始播放（`&play=1`：航迹滚到可见处、开始播放；刚附上的那条有醒目的「打开回放」按钮，成功提示里也有）；本场两位选手和管理员可以附上（`POST /tournaments/:id/matches/:matchId/replays`，`{ parts: { header, settings, results, events }（base64；events 是 `eventPackets` 挑出的击杀和飞行包，最多约 2.3 MB，这个接口 bodyLimit 8 MB）, file_name }` 或 `{ server }`，服务器用同一个解析器重新读，存的摘要一定和文件一致；每场最多 20 个，每 IP 每分钟 10 次），附上的人或管理员可以移除（`DELETE …/replays/:replayId`）；`GET /tournaments/:id/replays` 给每场的录像数。录像预览页 `/replay?t=<赛事>&m=<比赛>&r=<录像>[&play=1]`（读 `GET …/matches/:matchId/replays`，它同时返回 `match` 的两位选手，和本场选手同名的玩家高亮，`matchPlayers`；可以分享链接）。两个写接口在操作记录（`match.replay_add` / `match.replay_delete`）和 `CACHE_NEUTRAL_ROUTES` 里。比赛的开始时间和时长（迁移 062 `matches.started_at` / `duration_seconds`）由录像算出：最早一局文件头的 `startTime`、各局结算 `timePlayed`（摘要的 `duration`）相加，同一场次（session id）的客户端和服务器录像只算一次；附上或移除录像后 `ReplayRepo.syncTiming` 重算（两个写接口在 `meta.timing` 返回，并发 `match_timing` 增量刷新），比分弹窗的「比赛录像」上方显示，Liquipedia 导出里有开始时间的比赛用它作 `|date=`（北京时间，`matchStart`），没有的仍用赛事时间。测试用 `apps/api/test/helpers/wrpl-writer.js` 生成的假录像（`encodeBlk` / `buildReplay`，虚构玩家），不提交真实录像。

## History

2026-10 重写过公开历史，移除了真实录像、玩家 Battle.net 数据和旧凭证。见 `HISTORY.md`。同月移除了 SC2 录像上传/解析功能（`match_replays` 表已丢弃）。同月把选手资料里的 Battle.net 服务器标签换成 QQ / Discord 联系方式（`battle_tags` 新键 `qq` / `discord`，迁移 008），国籍改用 `apps/web/static/flags/<iso>.svg` 本地国旗，不再依赖 emoji。之后移除了 Battle.net 账号关联（`players.bnet_ids`、`tournament_player_accounts`，迁移 026）和种族字段；`battle_tags` 列名保留，现在只存联系方式。2026-11 移除了时间投票里的自定义选项投票（服务器 / 地图等），`custom_votes` 表在迁移 039 删除，时间投票不受影响。
