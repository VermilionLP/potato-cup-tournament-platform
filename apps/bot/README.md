# Potato Cup QQ / Discord 机器人

一个 Koishi 进程同时运行两个机器人，都只通过网站 API 读写数据，自己不存任何东西：

| | 官方机器人（QQ 开放平台） | 社区机器人（NapCat） |
|---|---|---|
| 角色 | 选手 @ 它时回复；发群通知（填了 `QQ_GROUP_OPENID` 时） | 官方机器人发不出去的通知由它补发，可以不用 |
| 连接 | WebSocket 连 QQ 官方网关 | OneBot v11 正向 WebSocket，`127.0.0.1:3001` |
| 配置 | `.env` 里的 `QQ_*` | `.env` 里的 `ONEBOT_*` |

哪一段配置填了，哪个机器人才会启动，所以可以先只上线其中一个。两个机器人都**不做群管理**（审核、禁言、踢人、撤回由真人管理员负责），社区机器人只在 `ONEBOT_GROUPS` 列出的群里说话，不回私聊。

## 功能

**群通知**（`src/notices.js` 取通知，`src/official-notices.js` 由官方机器人发到 `QQ_GROUP_OPENID` 的群）

官方机器人主动发消息要两个条件：在群里 @它 发「状态」，把回复里的「本群 openid」填进 `QQ_GROUP_OPENID`；**群主**在群里打开它的资料卡，开启「机器人主动在群聊内发言」。QQ 限制每个群每分钟 20 条、每天 1000 条。

**多个群**：`QQ_GROUP_OPENID` 用逗号隔开填多个 openid，第一个是主群。所有群收到同样的通知，管理员提醒只发主群；每个群的群主都要开启上面的开关。某个群发不出去只影响它自己（非主群不重试），社区机器人只在主群补发。非主群只 @ 在那个群里用过机器人的选手（`qq_group_seen`）。指令和按钮在机器人加入的任何群里都能用，不用配置。

发不出去（没填、不在线、QQ 拒发）时由社区机器人补发到 `ONEBOT_NOTICE_GROUP`（默认 `ONEBOT_GROUPS` 的第一个群），补发的没有按钮。没有配置社区机器人（不填 `ONEBOT_*`）时，发不出去的留在队列里再试，超过 30 分钟不再发。

| 通知 | 时机 | @ 谁 |
|---|---|---|
| 比赛就绪（附「打完后 @机器人 发送 报分 2:1」） | 对阵双方确定 | 双方 |
| 请确认比分（「确认比分」「有异议」按钮） | 对手提交比分 | 要确认的一方 |
| 轮到禁用 | Ban/Pick 轮到某人 | 该选手 |
| 赛果 | 比分生效、弃权判负 | 不 @ |
| 开放报名（「报名」按钮） | 管理员创建新赛事时 | 不 @ |
| 签到开始（「签到」按钮） | 开赛前 30 分钟自动发一次；或管理员在赛事页点「开始签到」提前开放，之后可以点「再提醒签到」 | 还没签到的报名选手 |
| 开赛提醒 | 开赛前 1 小时（报名阶段的赛事） | 所有报名选手 |

官方机器人只能用 QQ 给它的 openid @ 人，所以只 @ 用 QQ 登录或绑定过它的选手（`mention_openids`；优先用在群里见过的那个，`POST /api/bot/seen`），其他人只出现名字。「开放报名」「签到开始」「请确认比分」是图片卡片（`src/notice-cards.js`），@ 在图片上方。含 @、图片或按钮的通知用 Markdown 发，被拒时改发纯文字。

社区机器人补发时，@ 的是选手个人资料里填的 QQ 号，只填了 Discord 的选手只出现名字；不在群里的 QQ 号不 @（每 10 分钟读一次群成员列表，日志里会写 `not @-ing …`），因为 NapCat 会拒发 @ 了非群成员的整条消息（retcode 1200）。带 @ 的消息仍然发不出去时，去掉 @ 再发一次。通知由网站排队（`apps/api/lib/bot-notices.js`）：急的先发（管理员处理 → 确认比分、轮到禁用 → 比赛就绪 → 赛果和公告），已经过时的不再发（比赛已经打完的「比赛就绪」、已经处理的「请确认比分」、已经轮过的禁用），同一赛事的「比赛就绪」和「赛果」合并成一条（最多 8 场，@ 所有人）。机器人有积压时连续发送、每条间隔 3–7 秒，没有积压时每 5 秒问一次；一条消息 20 秒没发出去算失败，下一轮再试，连续失败 3 次就跳过它，不挡住后面的；超过 30 分钟的不再发。

管理员把赛事标记为「已结束」后，机器人在群里发最终排名：@ 前三名，附一张结果图（前 8 名、积分和金鹰币）。每个赛事只发一次（重新打开后冠军变了才会再发）。

**官方机器人：查询指令**（在群里 @土豆杯机器人 后发送，或者私聊它；英文别名也可以）

| 指令 | 作用 |
|---|---|
| `绑定 123456` / `bind` | 绑定选手。绑定码在网站右上角铃铛 →「QQ 群提醒」里获取，10 分钟有效 |
| `报名` / `register` | 列出正在报名的赛事（带编号、人数、我是否已报名） |
| `报名 1`（或赛事名） | 报名第 1 个赛事，规则和网站一样（联系方式、天梯限制、名额） |
| `取消报名 1` / `withdraw` | 退出报名；只报了一个时可以不写编号；报名截止后要找管理员 |
| `签到` / `checkin` | 签到开放时，一次签到所有需要签到的赛事 |
| `赛程` / `schedule` | 我报名的未结束赛事，以及现在要做的事（确认比分、禁用、开打） |
| `报分 2:1` / `report` | 打完后报比分，自己的在前（`2-1`、`2比1`、`报分2:1` 都可以）；同时有天梯和锦标赛两场时在后面写「天梯」（或「排位」）或赛事名，例如 `报分 3:1 天梯`；Discord 上在那场比赛的子区里发就自动是那一场。规则和网站一样：对手确认或 10 分钟后生效，对手报的不一样就交给管理员 |
| `确认 [天梯/赛事名]` / `confirm` | 确认对手报的比分（同时有两场时同样写「天梯」或赛事名） |
| `有异议 [天梯/赛事名]` / `异议` / `dispute` | 对对手报的结果提出异议，交给管理员 |
| `战绩` / `stats`，`战绩 选手名` | 参赛次数、胜负、小局、冠亚军 |
| `交手 选手名` / `vs`，`交手 A B` | 我和他（或任意两位）的交手记录：比赛和小局比分、最近几场、常打的载具 |
| `天梯` / `ladder` | 天梯前 10 名和我的名次 |
| `积分` / `points` | 本赛季各类型积分榜前 5 名和我的名次 |
| `Top20` / `年度` | 年度 Top20 已揭晓的名单和下一位的揭晓时间 |
| `成就 [选手名]` / `badges` | 成就徽章和进度 |
| `回顾 [选手名]` / `recap` | 赛季回顾图（和网站的回顾图内容一样） |
| `天梯赛` | 本期天梯排位赛：模式、日期、今日载具、接下来几天、等待应战的挑战、奖励 |
| `排位` | 发起排位挑战（BO5，今日载具），15 分钟内有效；群里和 Discord 都能看到，先接受的人打 |
| `接受 12`（或点卡片下的「接受挑战」按钮） | 应战挑战 #12（只有一个挑战在等时可以只发「接受」）；网站建比赛、开游戏房间邀请双方，打完照常「报分 3:1」「确认」 |
| `练习 [飞机名]` | 开一个练习房（练习图、无限重生、不计分），别人「接受 编号」加入；写了飞机名（中英文名或单位 ID，如「练习 Bf 109 F-4」）就发这架，否则用今日载具 |
| `取消排位` | 撤回自己发起的挑战 |
| `重新邀请` / `invite` | 把天梯比赛的房间邀请再发给双方（没收到或退出了房间） |
| `取消比赛` / `cancelmatch` | 一局还没打时取消自己的天梯比赛（对手没来），不计分；游戏因为有人没进房把房间超时关掉时，网站也会自动取消 |
| `解绑` / `unbind` | 解除这个 QQ 的绑定 |
| `帮助` / `help` | 指令列表 |
| `状态` / `status` | 检查机器人和网站是否在线（两个机器人都会回答） |

天梯赛的「天梯赛」「排位」「练习」「接受」回复，以及群里的 Discord 挑战和每天的「今日载具」通知，都是带载具图片的中文卡片（`src/ladder-cards.js`，载具图从网站 `SITE_API_URL` 的 `/api/vehicle-images` 取）；画图失败时发文字。

**挑战卡的按钮**（`src/qq-buttons.js`）：群里「排位」「练习」的卡片下面带「接受挑战」/「加入练习」按钮，点一下等于发送「接受 编号」（私聊里只有发起人自己，不带按钮）。Discord 发来的挑战、「开放报名」「签到开始」「请确认比分」通知，以及群里「报名」的列表下面也有按钮；点了等于自己发对应的指令，要先绑定。QQ 只允许 Markdown 消息带按钮，所以卡片先传到 QQ 的素材库（`/v2/media-images`），发完就删。点击靠 INTERACTION 事件（intents `1 << 26`）：QQ 不给这个权限时会直接断开连接，机器人自动去掉它重连，按钮改成把「接受 12」填进输入框，再点发送。带按钮的消息发不出去时照旧发图片卡片，10 分钟内不再尝试按钮，日志里有 `[buttons]` 开头的原因。

指令前面加不加 `/` 都可以（`/赛程` 和 `赛程` 一样）；指令和数字之间的空格也可以省略（`绑定123456`、`报名1`、`取消报名1`、`签到1`、`报分2:1`）；`Top20` 不分大小写。在 QQ 机器人后台登记这些指令后，用户在聊天框输入 `/` 就能看到指令列表（新指令记得也登记上）。

选手名不分大小写，改过名的用旧名也能查到（网站的 `/players/lookup`）；有几个相近的会列出来让人挑。发给机器人的话不是指令时，它会猜最接近的指令（「报命」→「报名」），猜不到就提示发送「帮助」。

`帮助`、`报名`（列表）、`赛程`、`战绩`、`天梯`、`积分`、`Top20`、`成就`、`交手`、`回顾` 的回复是图片卡片（`src/cards.js`，后六个在 `src/cards-more.js`），样子和网站页面一致：黑色顶栏和 POTATO CUP 字标、橙色图标方块的页面标题、浅底白卡片、网站同款标签（级别 · 类型、模式、载具池、赛制、带圆点的状态）和 lucide 图标（`src/icons.js`），底部印网站地址（`.env` 的 `SITE_PUBLIC_URL`）。每张卡片都写明下一步该发什么指令（「发送 报名 1」这样的指令块，主要的一步是橙色）：

- **报名**：每个赛事旁是它自己的指令（报名 N / 取消报名 N / 签到），下面是「怎么报名」步骤条（绑定 → 报名 → 签到 → 比赛），按这位选手的进度标出已完成和当前一步；没绑定时步骤条放在最上面。
- **赛程**：「现在要做」（禁用、确认比分、开打）写明怎么做，并给出这场比赛的网址；每个赛事标出签到状态；没有比赛时给出报名步骤。
- **战绩**：胜率、胜负、冠亚军、天梯段位和 MMR 走势；没有记录时引导报名。
- **帮助**：新手步骤、按用途分组的全部指令（报名参赛、比赛中、战绩和排行、账号）和小贴士（选手名怎么写、私聊怎么绑定）。
- **天梯 / 积分**：排行前几名，我的那一行橙色标出，不在前几名时接在最后。
- **Top20**：下一位的揭晓时间、还没揭晓的名次和已揭晓选手的赛季数据。
- **成就**：12 个徽章两列排开，拿到的彩色，没拿到的灰色带进度条。
- **交手**：比赛比分大字，最近 8 场交手（含载具）。
- **回顾**：积分和排名、参赛、战绩、冠军、最长连胜、最高 MMR、冠军列表、最常交手和最常用载具。

排版用 Satori、生成 PNG 用 resvg；中文用网站同款 HarmonyOS Sans SC，标题和数字用 Barlow Condensed；字标在 `assets/`，国旗和段位图标取自 `apps/web/static`，不需要服务器安装字体。战绩卡另外读取天梯数据，没有天梯记录的选手只显示比赛战绩。生成失败时自动改发文字。每张图生成约 0.2–0.4 秒，机器人内存多占用约 100 MB。

QQ 给官方机器人的用户标识（openid）在群聊和私聊里不一样，所以群里和私聊要分别绑定：同一个绑定码 10 分钟内可以用两次（迁移 053），在群里发一次、私聊再发一次就行。

这两部分都需要 API 和机器人的 `.env` 里有相同的 `BOT_TOKEN`；没有的话只剩 `状态`。

## 文件

| 路径 | 作用 |
|---|---|
| `src/index.js` | 入口：加载适配器、群白名单、`状态` 指令，启动通知和指令 |
| `src/config.js` | 读取并检查 `.env` |
| `src/notices.js` | 取通知、标记已发送；社区机器人补发 |
| `src/official-notices.js` | 官方机器人发群通知（@、图片、按钮） |
| `src/notice-cards.js` | 「开放报名」「签到开始」「请确认比分」通知的图片卡片 |
| `src/qq-buttons.js` | 按钮：键盘、图片上传、点击事件权限 |
| `src/commands.js` | 官方机器人：绑定、赛程、战绩等指令 |
| `src/format.js` | 指令回复的文字（图片失败时的备用） |
| `src/cards.js` | 帮助、报名、赛程、战绩的图片卡片，以及卡片的公用部件 |
| `src/cards-more.js` | 天梯、积分、Top20、成就、交手、回顾的图片卡片 |
| `src/icons.js` | 卡片用的 lucide 图标（和网站同一套） |
| `assets/wordmark.png` | 顶栏的 POTATO CUP 字标（网站 `logo-wordmark-64.webp` 转成 PNG） |
| `src/site.js` | 调用网站 API（带 `BOT_TOKEN`） |
| `napcat/compose.yaml` | NapCat 容器（端口只绑定本机） |
| `ecosystem.config.cjs` | PM2 进程 `potato-bot` |
| `../../scripts/bot-setup.sh` | 服务器一键准备 |

## 上线步骤

### 一、先在服务器外准备好（只能你自己做）

1. **社区机器人用的 QQ 号**：用注册较久、有正常使用记录的号，先手动加入 Potato Cup 群。不需要给它管理员。
2. **QQ 开放平台**（[q.qq.com](https://q.qq.com)）：
   - 手机 QQ 扫码登录，未实名的号要先实名，然后创建机器人
   - 「开发设置」里记下 **AppID** 和 **AppSecret**（AppSecret 只显示一次，立刻保存）
   - 「开发设置」的 **IP 白名单** 填服务器公网 IP
   - 「服务范围」里保持"允许被添加到任意群聊"关闭，由你自己把机器人拉进群；不要把群加进"白名单群聊"（那是撤回、禁言、踢人等管理权限）
3. **Docker 镜像加速地址**：阿里云控制台 → 容器镜像服务 → 镜像工具 → 镜像加速器，复制个人加速地址。大陆服务器直连 Docker Hub 通常拉不下来镜像。

### 二、部署代码

把这部分代码合并到 `main` 后，照常部署：

```bash
bash /home/admin/suck/scripts/deploy.sh --git
```

### 三、运行准备脚本

```bash
bash /home/admin/suck/scripts/bot-setup.sh --mirror https://xxxx.mirror.aliyuncs.com
```

它会检查环境、安装 Docker（Alibaba Cloud Linux 3 / CentOS 系）、在 `/home/admin/napcat` 生成 NapCat 配置和随机令牌并启动容器、创建 `apps/bot/.env`。重复运行是安全的：已有的令牌、`.env` 和 Docker 设置都不会被覆盖。

### 四、登录 NapCat

WebUI 只监听服务器本机，要从你自己的电脑开一条 SSH 隧道：

```bash
ssh -L 6099:127.0.0.1:6099 admin@<服务器IP>
```

保持这个窗口不关，浏览器打开 `http://127.0.0.1:6099/webui`，令牌是 `/home/admin/napcat/.env` 里的 `WEBUI_TOKEN`。用机器人 QQ 号扫码登录。登录信息保存在 `/home/admin/napcat/data/qq`，重启后不需要再扫码。

OneBot 的 WebSocket 服务（端口 3001 + 令牌）已经由脚本写好，**不需要**在 WebUI 里再配置网络。

### 五、填写 `.env` 并启动

编辑 `/home/admin/suck/apps/bot/.env`：

```ini
QQ_APP_ID=你的AppID
QQ_APP_SECRET=你的AppSecret
QQ_SANDBOX=false

ONEBOT_SELF_ID=机器人QQ号
ONEBOT_GROUPS=Potato Cup群号,测试群号
# ONEBOT_TOKEN 脚本已经填好，不要改
```

```bash
cd /home/admin/suck/apps/bot
pm2 start ecosystem.config.cjs
pm2 save
pm2 logs potato-bot
```

之后每次 `deploy.sh` 部署都会自动重启 `potato-bot`。

### 六、打开通知和查询（BOT_TOKEN）

生成一个随机令牌，同时写进网站和机器人的配置：

```bash
TOKEN=$(openssl rand -hex 24)
for f in /home/admin/suck/apps/api/.env /home/admin/suck/apps/bot/.env; do
  if grep -q '^BOT_TOKEN=' "$f"; then sed -i "s|^BOT_TOKEN=.*|BOT_TOKEN=$TOKEN|" "$f"; else echo "BOT_TOKEN=$TOKEN" >> "$f"; fi
done
grep -c "^BOT_TOKEN=$TOKEN" /home/admin/suck/apps/api/.env /home/admin/suck/apps/bot/.env   # 两个文件都应显示 1
pm2 restart suck-tournament --update-env
pm2 restart potato-bot
```

### 七、验证

- 在 Potato Cup 群里发 `状态` → 社区机器人回复"社区机器人在线。网站 API：正常"
- 在群里 `@官方机器人 状态` → 官方机器人回复"官方机器人在线。网站 API：正常"

## Discord 机器人

网站的服务器在大陆，连不上 Discord，所以 Discord 机器人跑在一台海外小服务器上（阿里云轻量香港，Ubuntu 24.04，2 核 2G 足够）：同一份 `apps/bot` 代码，`.env` 里只填 `DISCORD_*`，通过 HTTPS 调网站的 `/api/bot` 接口（`SITE_API_URL=https://potatocup-warthunder.com`，带同一个 `BOT_TOKEN`）。它**不连 WTApi**：开房仍由网站服务器上的那条 WebSocket 完成（每个 Key 只能连一条）。

**功能**

- **全英文**：Discord 机器人说的所有话都是英文（`src/discord/`，和 QQ 的中文指令、图片卡片分开）。网站接口返回的中文提示用网页的英文词典（`apps/web/src/lib/i18n/en.js`）加 `src/discord/text.js` 的 `BOT_EN` 翻译；赛事名、选手名原样显示。
- **指令**：斜杠指令 `/help`、`/status`、`/bind`、`/unbind`、`/schedule`、`/stats`、`/register`、`/withdraw`、`/checkin`、`/report`、`/confirm`、`/dispute`、`/banpick`、`/ladder`、`/points`、`/top20`、`/badges`、`/recap`、`/vs`（也可以 @机器人 发 `help` 等）。回复是 Discord 专用的英文图片卡片（深色，`src/discord/cards.js`；和 QQ 的浅色中文卡片用同一个 Satori + resvg 渲染器）：每个带标题的 Embed 画成 `card.png` 发出，按钮照旧在下面，Embed 的链接变成「Open on the site」按钮，卡片里的时间是北京时间，第一个时间另在消息文字里用 Discord 时间标签按看的人所在时区显示。没有标题的短提示（错误、确认）仍是文字；画图失败时发原来的 Embed。没有 @ 它的频道消息一律不理。
- **Ban / Pick 按钮**：`/banpick` 打开自己当前比赛的 Ban/Pick 面板（`GET /api/bot/banpick`）：每个还能禁的大组一个 Ban 按钮，以及 Skip my ban、Undo、Draw group、Use group、Reroll group、Draw vehicle、Confirm vehicle、Reroll vehicle、Back to groups、↻ 刷新、网站链接。按钮是谁点就以谁的绑定身份操作（`POST /api/bot/banpick`，和网页同一套规则 `lib/banpick-action.js`，网页实时同步）；不是你的回合等错误只回给点按钮的人（ephemeral）。按钮带面板版本号（`rev`），面板过期时点击会先刷新。面板本身是一张图（`src/discord/bpcard.js`）：双方（轮到谁禁用就高亮谁）、现在要做什么、抽到的载具大图（wiki 大图，拿不到用槽位图）和 BR、或抽到的大组和其中几辆载具，以及每个大组一个带载具图的方块（禁掉的红色划掉、写明谁禁的，抽中的橙色）。载具图来自网站 `/api/vehicle-images/slots`、`/images`（`GET /api/bot/banpick` 的 `groups[].preview`、`drawn` 带单位 ID 和 BR）；画图失败时发文字版面板。「轮到禁用」通知带 Open Ban / Pick 按钮。
- **绑定**：用网站铃铛里同一个绑定码，在 Discord 里发 `/bind 123456`。网站把 Discord 用户记成 `discord-<用户 ID>`（存在 `qq_bindings`，和 QQ 的 openid 放在一起），一个码 10 分钟内能用 3 次（QQ 群、QQ 私聊、Discord）。
- **赛果对阵图**（`src/discord/duel.js`）：赛果通知按场画一张宽图（Potato Cup 深色橙色风格，一条消息最多 10 张）：胜者在左（橙色高亮、VICTORY）、败者在右（变暗、DEFEAT），圆角方形头像、名字、这场在赛事分组天梯里的 MMR 变化（▲/▼ 和赛后 MMR）、中间大比分（弃权写 W/O）、Ban/Pick 抽到的载具（网站 `/api/vehicle-images/slots` 的图和 BR）、比赛时长（附了录像才有）、赛事名和模式。数据来自 `GET /api/bot/match-card?match_id=`（`apps/api/lib/match-card.js`）。头像是选手绑定的 Discord 账号的头像：机器人用 bot token 读 `GET /users/<id>` 再从 Discord CDN 下载，不存到网站，在内存缓存 1 小时；没绑定 Discord 的显示名字前两个字母。取不到数据或画图失败就发普通赛果卡片。
- **通知**（英文图片卡片，数据来自 `bot_notices.data`，时间用 Discord 时间标签按看的人所在时区显示）：和 QQ 群同样的通知（比赛就绪、确认比分、轮到禁用、赛果、开放报名、开赛提醒、最终排名图、Top20 揭晓、管理员提醒），外加控制台「游戏里开房」成功后的**开房通知**，发到 `DISCORD_NOTICE_CHANNEL`，@ 的是选手绑定过的 Discord 账号（没绑定的只写名字）。两个机器人各自标记已发送（迁移 068 `bot_notices.discord_sent_at`、`mention_players`；`GET /bot/notices?platform=discord`），互不影响。消息间隔 1 秒。
- **每场比赛一个子区**（`src/discord/threads.js`，默认开，`DISCORD_MATCH_THREADS=false` 关掉）：一场比赛的第一条通知到来时，机器人在通知频道发一行「⚔️ A vs B · 赛事」并从它开一个子区，名字是 `#<比赛 ID> · A vs B`。这场比赛的通知（比赛就绪、轮到禁用、确认比分、开房）都发在子区里并 @ 选手；「轮到禁用」直接发 Ban/Pick 面板图和按钮（`GET /api/bot/banpick?match_id=` 不带 openid，看到的是公共视角，按钮仍按点的人的绑定身份操作）。赛果出来后，子区里发一句「Match over」，然后归档并锁定（锁定需要「管理子区」权限，没有就只归档）。重启后按名字找回子区（活跃的和已归档的），不在磁盘上存状态。开子区失败时通知照旧发到频道里。比赛信息来自 `GET /api/bot/match?match_id=`（只返回还没打完的比赛）。Discord 上每条通知只对应一场比赛（不再把同一赛事的多场合并成一条）。
- **赛果频道**（可选，`DISCORD_RESULT_CHANNEL`）：每场的赛果对阵图和赛事最终排名发到这个频道；不填就发到通知频道。最终排名发的是网站「分享到 Discord」里的那张 1080×1350 结果图（`src/discord/result-image.js` 按同样的版式重画：logo、冠军金色卡片、2–8 名、最常用的载具），画不出来时退回普通卡片。
- **天梯排位赛**（`src/discord/ladder.js`，网站 `lib/ladder-queue.js`）：`/queue` 发排位挑战卡片（BO5，今日载具，Accept / Cancel 按钮，15 分钟后自动标为过期），第一个点 Accept 的人和他打：网站在本期的隐藏天梯赛事里建一场比赛、开游戏房间（地图和载具由管理员在网站 /ladder「管理赛期」设置），之后的子区、报分、确认、赛果和锦标赛一样，MMR 共用。`/practice` 开练习房（练习图、无限重生、不计分），`/ranked` 看本期安排。没在网站绑定游戏 UID（或填 Statshark ID）的人不能发挑战。QQ 群里的「排位」「接受 12」「练习」用的是同一个挑战池：QQ 发的挑战作为卡片发到 Discord（可以直接点 Accept），Discord 发的挑战由社区机器人发到 QQ 群（`ladder_challenge` 通知，已被接受或过期的不再发）。每天北京时间 0 点「今日载具」通知（`ladder_day`）两边都发。可选的 `DISCORD_LADDER_CHANNEL` 收天梯的所有消息：今日载具、来自 QQ 的挑战卡片、天梯比赛的子区和赛果图；不填就和锦标赛一样发到通知频道和赛果频道。
- **日志频道**（可选，`DISCORD_LOG_CHANNEL`，`src/discord/log.js`）：机器人做的事发到这个频道（一般是只有管理员能看的频道）：启动 / 重启、每条斜杠指令（谁、在哪个频道、什么参数、成功还是错误）、每次 Ban/Pick 点击（禁了哪个组、抽到什么）、每条发出去的通知、以及控制台日志里的警告（发送失败、画图失败等）。时间是北京时间，2 秒内的几行合成一条消息，用 `<@用户>` 显示名字但不会 @ 到人。设了日志频道时，**管理员提醒**（争议、弃权申报）发到日志频道而不是选手的通知频道。不填就只有 `pm2 logs`。
- 不需要在 Developer Portal 打开任何特权 Intent（只用 GUILDS、GUILD_MESSAGES、DIRECT_MESSAGES：Discord 对 @ 机器人的消息和私聊仍然给出内容）。

**上线步骤**

1. [Discord Developer Portal](https://discord.com/developers/applications) → New Application → 左侧 **Bot** → Reset Token，保存 token（只显示一次，不要发到聊天里）。同一页把 Public Bot 关掉（只有你能邀请）。
2. 左侧 **General Information** 复制 Application ID，打开下面的链接把机器人拉进你的 Discord 服务器（权限：查看频道、发消息、嵌入链接、上传文件、读消息记录）：
   `https://discord.com/oauth2/authorize?client_id=<Application ID>&scope=bot+applications.commands&permissions=326417632256`
   （另含创建公开子区、在子区发消息、管理子区。已经拉进服务器的机器人不用重新邀请，在频道权限里给它加上这三项即可。）
3. Discord 设置 → 高级 → 打开**开发者模式**，右键发通知的频道 →「复制频道 ID」。
4. 在海外服务器上（root，阿里云控制台的「远程连接」即可）：
   ```bash
   curl -fsSL https://raw.githubusercontent.com/VermilionLP/potato-cup-tournament-platform/main/scripts/discord-bot-setup.sh -o setup.sh && bash setup.sh
   ```
   脚本装好 Node 22、pnpm、PM2，把代码放到 `/opt/potato-cup`，创建 `apps/bot/.env`。
5. `nano /opt/potato-cup/apps/bot/.env` 填 `DISCORD_TOKEN`、`DISCORD_NOTICE_CHANNEL`，以及和网站服务器 `apps/api/.env` 相同的 `BOT_TOKEN`（网站上还没有的话先按上面「六」生成）。再运行一次 `bash setup.sh`，它检查网站能否连通、启动 `potato-bot` 并设为开机自启。
6. （可选）日志频道：右键一个只有管理员能看的频道 → 复制频道 ID，填进 `.env` 的 `DISCORD_LOG_CHANNEL`（机器人在那个频道也要有发消息权限），`pm2 restart potato-bot`。
7. （可选）赛果频道：同样复制频道 ID，填 `DISCORD_RESULT_CHANNEL`。
8. （可选）天梯频道：同样复制频道 ID，填 `DISCORD_LADDER_CHANNEL`（今日载具、来自 QQ 的排位挑战、天梯比赛子区和赛果）。
9. （可选）身份组：`DISCORD_LADDER_ROLE` 填天梯身份组 ID，每个新的排位挑战都会 @ 它（身份组要设为「允许任何人 @提及」，或给机器人「提及所有身份组」权限）。玩家自己领取：`/ranked` 卡片和每天的「今日载具」卡片下面有「🔔 Ranked pings on / off」按钮，点一下领取、再点取消（只有点的人能看到回复）；在公告频道发一次 `/ranked` 置顶即可。`DISCORD_EVENT_ROLES` 填比赛类型和身份组，例如 `prop=111…,legacy-jet=222…,proleague=333…`：选手报名某类比赛（网站、QQ、Discord 都算，需已绑定 Discord）时机器人给他加这个身份组，退出报名时收回（他还在同类型其他未结束的比赛里就不收回）。机器人要有「管理身份组」权限，并且它的身份组要排在这些身份组上面。
8. 在 Discord 里输入 `/status`，应回复 “Potato Cup bot online. Site: reachable ✓”。

**更新**：主站部署不会更新这台服务器。代码有改动后在这台服务器上运行 `sudo bash setup.sh --update`（拉取 main、安装依赖、重启）。斜杠指令在机器人启动时重新注册，Discord 客户端可能要几分钟或重开才显示新指令。

| 现象 | 原因和处理 |
|---|---|
| 日志 `fetch https://discord.com/api/v10/gateway/bot failed` | 这台服务器连不上 Discord（大陆服务器会这样），或 token 不对 |
| 日志里有 4014 / disallowed intents | `DISCORD_INTENTS` 被改成了带特权 Intent 的值，删掉这一行 |
| `状态` 回复网站 API 无法连接 | `SITE_API_URL` 不对，或网站服务器的防火墙 / nginx 拦了这台服务器 |
| 指令回复「还没有绑定」 | 在网站铃铛里获取绑定码，在 Discord 发 `绑定 123456` |
| 频道里没有通知 | `DISCORD_NOTICE_CHANNEL` 为空或不是频道 ID；机器人在这个频道没有发消息权限；`BOT_TOKEN` 与网站不一致（日志有 401） |
| 输入 `/` 看不到指令 | 邀请链接缺了 `applications.commands`，或刚启动（全局指令最多要等几分钟才出现）；`DISCORD_SLASH=false` 会关掉 |

## 常见问题

| 现象 | 原因和处理 |
|---|---|
| 日志里获取 AccessToken 报 11298 或 IP 相关错误 | 服务器公网 IP 不在开放平台的 IP 白名单里 |
| 日志里 `[buttons] card with buttons not sent` | QQ 拒发带按钮的消息，后面括号里是 QQ 的错误码；卡片照旧以图片发出 |
| 日志里 `[official] … (40034105)` | 群主没有开启「机器人主动在群聊内发言」；开启后重启机器人（不重启要等 10 分钟） |
| 日志里 `[buttons] QQ closed the connection` | QQ 没给按钮点击事件的权限，按钮改为填入指令；在 QQ 机器人后台开通互动事件后重启机器人 |
| 日志反复出现 `invalid intents` | `QQ_INTENTS` 填错，删掉这一行使用默认值 |
| 连接的是 `sandbox.api.sgroup.qq.com` 且被拒绝 | 新版后台没有沙箱，设置 `QQ_SANDBOX=false` |
| 官方机器人在线但群里 @ 它没反应 | 机器人还没被拉进这个群 |
| `adapter failed to connect to ws://127.0.0.1:3001`，code 1006 | NapCat 没在运行或还没登录：`cd /home/admin/napcat && docker compose ps`，再看 `docker compose logs napcat` |
| 连上后立刻断开、提示鉴权失败 | `apps/bot/.env` 的 `ONEBOT_TOKEN` 与 `/home/admin/napcat/.env` 不一致 |
| 社区机器人在某个群不回复 | 群号不在 `ONEBOT_GROUPS` 里（这是有意的） |
| 日志提示 `BOT_TOKEN is not set` | 按「六」设置 `BOT_TOKEN`，两边要一样 |
| 群里没有比赛通知 | API 的 `.env` 没有 `BOT_TOKEN`（不会排队），或两边不一致（机器人日志有 401） |
| @ 官方机器人「赛程」回复"还没有绑定" | 在网站获取绑定码后 @机器人 发送「绑定 123456」；在私聊用要另外绑定 |
| `pm2 logs` 里不停出现配置错误后进程停止 | 按提示补全 `.env`，再 `pm2 restart potato-bot` |
| NapCat 掉线，需要重新扫码 | 重新开 SSH 隧道进 WebUI 扫码；频繁掉线说明账号被风控，降低发送频率 |
| 拉取镜像失败 | 运行脚本时加 `--mirror`；已有 `/etc/docker/daemon.json` 时要手动加 `registry-mirrors` |

## 日常维护

```bash
# 更新 NapCat（登录数据保留）
cd /home/admin/napcat && docker compose pull && docker compose up -d

# 查看状态
pm2 status
docker compose -f /home/admin/napcat/compose.yaml ps
```

内存参考：NapCat 容器限制为 1 GB，`potato-bot` 超过 500 MB 时 PM2 会自动重启它。

## 开发

```bash
pnpm --filter potato-cup-bot test   # 单元测试，不需要网络
pnpm dev:bot                        # 本地运行，读取 apps/bot/.env
```

Koishi 通过 `require` 加载（它的 ESM 入口在 Node 22 上无法加载，而适配器用的也是 CommonJS 版本），并需要手动加载 `@koishijs/plugin-http`，否则适配器会一直等待 HTTP 服务。
