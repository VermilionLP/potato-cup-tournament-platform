<script>
  // Match-day console (admins): one screen with the live channels, results
  // to settle (disputes, walkover claims), scores waiting for confirmation,
  // matches ready to play and waiting ones, and check-in before the start.
  // Board maths in #lib/event/match-day.js; reporting goes through MatchReport.
  import { onMount, untrack } from "svelte";
  import { toast } from "svelte-sonner";
  import { page } from "$app/state";
  import { API } from "#lib/api.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { buildMatchOrder } from "#lib/bracket/bracket.js";
  import { eventStatusLabel, playerNamer, roundLabeler, bracketMatchesOf } from "#lib/event/event-view.js";
  import { matchDayBoard } from "#lib/event/match-day.js";
  import { formatReport } from "#lib/bracket/match-card.js";
  import { channelOptions, savedChannel, saveChannel, withChannel } from "#lib/live/live-channels.js";
  import { liveSync } from "#lib/live/live-sync.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import Flag from "#lib/components/common/Flag.svelte";
  import ContactBadges from "#lib/components/players/ContactBadges.svelte";
  import MatchReport from "#lib/components/tournament/MatchReport.svelte";
  import StartCheckinDialog from "#lib/components/tournament/StartCheckinDialog.svelte";
  import MatchLobby from "#lib/components/tournament/MatchLobby.svelte";
  import { lobbiesByMatch, missionChoice, presetBody, presetPick } from "#lib/event/match-lobby.js";
  import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
  import RadioIcon from "@lucide/svelte/icons/radio";

  let tid = $derived(page.params.id);
  let tournament = $state(null);
  let loading = $state(true);
  let isAdmin = $derived(!!userState.adminToken);
  let channel = $state(1);
  let now = $state(Date.now());
  let matchReport = $state(null);
  let startDialog = $state(null);

  let bracketMatches = $derived(bracketMatchesOf(tournament));
  let order = $derived(buildMatchOrder(tournament?.matches || []));
  let playerName = $derived(playerNamer(tournament, bracketMatches));
  let roundLabel = $derived(roundLabeler(tournament, bracketMatches));
  let board = $derived(matchDayBoard(tournament, order, now));
  let live = $derived(withChannel(tournament, channel));
  let channels = $derived(channelOptions(tournament, channel));
  // In-game lobbies (WTApi): the event's lobbies, the bot's state, players
  // without a game account, and the map new lobbies use.
  let lobbies = $state([]);
  let lobbyMeta = $state(null); // { bot: { enabled, connected, error }, unbound: [playerId] }
  let missions = $state([]);
  let missionPick = $state("");
  let missionCustom = $state("");
  let spectate = $state(false);
  // Give both players the Ban / Pick vehicle (lineup slots from the lobby); off = their own lineups.
  let giveVehicle = $state(true);
  // Report the battle's winner as the score (both players confirm, lib/wtapi/auto-score.js).
  let autoScore = $state(true);
  let autoStart = $state(true);
  let roomRules = $state("manual");
  let limitedAmmo = $state(true);
  let limitedFuel = $state(true);
  // Minutes after the lobby opens / a battle ends when the game starts anyway (0 = only when everyone is ready).
  let startMinutes = $state(0);
  // The event's saved defaults (map, the two options, spectators invited to
  // every lobby): applied once per event, then saved on each change.
  let presetSpectators = $state([]); // [{ uid, name, player_id }]
  let presetFor = $state(null); // the event id the defaults were applied for
  let spectatorInput = $state("");
  let presetBusy = $state(false);
  let presetSaved = "";
  let lobbyOf = $derived(lobbiesByMatch(lobbies));
  // Whether the players of matches that can be played are in the game now
  // (WTApi): { playerId: true | false | null }, asked every minute.
  let online = $state({});
  let onlineIds = $derived(
    [...new Set([...board.ready, ...board.live.map((x) => x.match)].flatMap((m) => [m.player1_id, m.player2_id]).filter(Boolean))].slice(0, 64).sort().join(","),
  );
  $effect(() => {
    const ids = onlineIds;
    const id = tid;
    if (!ids || !lobbyMeta?.bot?.enabled || !isAdmin) return;
    const ask = () =>
      API.getOnline(id, ids.split(","))
        .then((r) => {
          if (id === tid) online = r.data || {};
        })
        .catch(() => {});
    ask();
    const timer = setInterval(ask, 60_000);
    return () => clearInterval(timer);
  });
  let mission = $derived(missionChoice(missionPick, missionCustom));
  let lobbyTimer = null;

  async function loadLobbies() {
    try {
      const r = await API.getLobbies(tid);
      lobbies = r.data || [];
      lobbyMeta = r.meta || null;
    } catch {
      lobbyMeta = null;
    }
  }
  // A burst of lobby events (players joining, getting ready) reloads once.
  function lobbiesChanged() {
    clearTimeout(lobbyTimer);
    lobbyTimer = setTimeout(loadLobbies, 400);
  }

  // Saves the map and the two options shortly after they change.
  $effect(() => {
    const body = presetBody({ pick: missionPick, custom: missionCustom, spectate, giveVehicle, autoScore, autoStart, startMinutes, roomRules, limitedAmmo, limitedFuel, spectators: untrack(() => presetSpectators) });
    const key = JSON.stringify(body);
    if (presetFor !== tid || !isAdmin || key === presetSaved) return;
    const id = tid;
    const timer = setTimeout(() => savePreset(id, body).catch((e) => toast.error("保存开房设置失败: " + e.message)), 600);
    return () => clearTimeout(timer);
  });

  async function savePreset(id, body) {
    const r = await API.setLobbyPreset(id, body);
    if (id !== tid) return;
    presetSpectators = r.data?.spectators || [];
    presetSaved = JSON.stringify(presetBody({ pick: missionPick, custom: missionCustom, spectate, giveVehicle, autoScore, autoStart, startMinutes, roomRules, limitedAmmo, limitedFuel, spectators: presetSpectators }));
  }

  async function changeSpectators(next) {
    presetBusy = true;
    try {
      await savePreset(tid, presetBody({ pick: missionPick, custom: missionCustom, spectate, giveVehicle, autoScore, autoStart, startMinutes, roomRules, limitedAmmo, limitedFuel, spectators: next }));
      spectatorInput = "";
    } catch (e) {
      toast.error(e.message);
    } finally {
      presetBusy = false;
    }
  }
  function addSpectator() {
    const text = spectatorInput.trim();
    if (!text) return;
    changeSpectators([...presetSpectators, /^[0-9]+$/.test(text) ? { uid: text } : { nick: text }]);
  }

  let playerOf = (id) => tournament?.players?.find((p) => p.id === id) || { id, display_name: id };

  async function load() {
    try {
      tournament = await API.getTournament(tid);
    } catch (e) {
      toast.error("加载赛事失败: " + e.message);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    const clock = setInterval(() => (now = Date.now()), 30_000);
    return () => clearInterval(clock);
  });

  $effect(() => {
    if (!tid) return;
    const id = tid;
    channel = savedChannel(id);
    load();
    presetFor = null;
    Promise.all([API.getEventMissions(id).catch(() => ({ missions: [] })), loadLobbies()]).then(([r]) => {
      if (id !== tid) return;
      missions = r.missions || [];
      const preset = lobbyMeta?.preset || null;
      const { pick, custom } = presetPick(preset, missions);
      missionPick = pick;
      missionCustom = custom;
      spectate = Boolean(preset?.spectate);
      giveVehicle = preset ? preset.give_vehicle !== false : true;
      autoScore = preset ? preset.auto_score !== false : true;
      autoStart = preset ? preset.auto_start !== false : true;
      startMinutes = Number(preset?.start_minutes) || 0;
      roomRules = preset?.room_rules || "manual";
      limitedAmmo = preset?.limited_ammo !== false;
      limitedFuel = preset?.limited_fuel !== false;
      presetSpectators = preset?.spectators || [];
      presetSaved = JSON.stringify(presetBody({ pick, custom, spectate, giveVehicle, autoScore, autoStart, startMinutes, roomRules, limitedAmmo, limitedFuel, spectators: presetSpectators }));
      presetFor = id;
    });
    return liveSync(id, {
      current: () => untrack(() => tournament),
      apply: (next) => {
        if (id === tid) tournament = next;
      },
      onevent: (message) => {
        if (message?.type === "match_lobby" || message?.type === "match_result_submitted") lobbiesChanged();
      },
    });
  });

  function ensureAdmin() {
    if (isAdmin) return true;
    toast.error("此操作需要管理员权限，请先点击右上角盾牌图标登录");
    return false;
  }

  function changeChannel(c) {
    channel = c;
    saveChannel(tid, c);
  }

  async function goLive(match) {
    if (!ensureAdmin()) return;
    const isActive = live?.active_match_id === match.id;
    try {
      await API.setActiveMatch(tid, isActive ? null : match.id, channel);
      toast.success(isActive ? `已取消频道 ${channel} 的直播` : `频道 ${channel} 开始直播这场`);
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function checkIn(playerId) {
    if (!ensureAdmin()) return;
    try {
      await API.checkIn(tid, playerId);
      toast.success(`已替 ${playerId} 签到`);
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }
</script>

<svelte:head><title>比赛日控制台{tournament?.name ? ` · ${tournament.name}` : ""} · Potato Cup</title></svelte:head>

{#snippet versus(m)}
  <span class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
    {#each [m.player1_id, m.player2_id] as pid, i (i)}
      {#if i === 1}<span class="text-muted-foreground text-small">vs</span>{/if}
      {#if pid}
        <span class="inline-flex items-center gap-1 font-semibold">
          <Flag code={playerOf(pid).flag} size={13} />
          {playerName(pid)}
        </span>
      {:else}
        <span class="italic text-muted-foreground">待定</span>
      {/if}
    {/each}
  </span>
{/snippet}

{#snippet matchRow(m, actions)}
  <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2 text-xs">
    <div class="min-w-0 space-y-0.5">
      <div class="text-small text-muted-foreground">#{order.get(m.id) ?? "?"} · {roundLabel(m)}</div>
      {@render versus(m)}
    </div>
    <div class="flex flex-wrap items-center gap-1.5">{@render actions(m)}</div>
  </div>
{/snippet}

{#snippet lobbyRow(m)}
  {#if lobbyMeta?.bot?.enabled}
    <MatchLobby {tid} match={m} lobby={lobbyOf.get(m.id) || null} {mission} {spectate} {giveVehicle} premiumDrawn={(lobbyMeta.premium || []).includes(m.id)} {online} connected={lobbyMeta.bot.connected} unbound={lobbyMeta.unbound || []} {playerName} onchanged={loadLobbies} />
  {/if}
{/snippet}

{#snippet section(title, count, tone, body)}
  <section class="rounded-xl border bg-card/40 p-4 space-y-2 {tone}">
    <h2 class="text-sm font-bold flex items-center justify-between">
      <span>{title}</span>
      <span class="text-xs num text-muted-foreground">{count}</span>
    </h2>
    {@render body()}
  </section>
{/snippet}

{#if loading}
  <div class="py-20 text-center text-sm text-muted-foreground">正在加载...</div>
{:else if !tournament}
  <div class="py-16 text-center text-sm">赛事不存在</div>
{:else if !isAdmin}
  <div class="py-16 text-center space-y-2">
    <p class="text-sm font-semibold">比赛日控制台只对管理员开放</p>
    <a href="/tournament/{encodeURIComponent(tid)}" class="text-xs text-brand-ink hover:underline">返回赛事页</a>
  </div>
{:else}
  <div class="space-y-4">
    <!-- Header -->
    <div class="flex flex-wrap items-center justify-between gap-3 border-b border-border/60 pb-3">
      <div class="space-y-0.5">
        <a href="/tournament/{encodeURIComponent(tid)}" class="text-small text-muted-foreground hover:text-brand-ink inline-flex items-center gap-1"><ArrowLeftIcon class="w-3 h-3" /> 赛事页</a>
        <h1 class="text-lg font-black">{tournament.name} · 比赛日控制台</h1>
        <div class="text-xs text-muted-foreground">
          {eventStatusLabel(tournament.status)}
          {#if board.total}· 已完成 {board.done} / {board.total} 场{/if}
          {#if tournament.checkin?.enabled && tournament.status === "registration"}· 已签到 {board.checkedIn} / {board.players}{/if}
        </div>
      </div>
      <div class="flex items-center gap-2 text-xs">
        <span class="text-muted-foreground">我的直播频道</span>
        <select value={channel} onchange={(e) => changeChannel(Number(e.currentTarget.value))} class="field cursor-pointer">
          {#each channels as c (c)}
            <option value={c}>频道 {c}</option>
          {/each}
        </select>
        {#if tournament.status === "registration" && tournament.checkin?.enabled}
          <Button size="sm" onclick={() => startDialog?.start()} class="font-bold">结束报名并开赛</Button>
        {/if}
      </div>
    </div>

    <!-- Summary -->
    <div class="grid grid-cols-2 sm:grid-cols-5 gap-2 text-center">
      {#each [["直播中", board.live.length, "text-sky-500"], ["待处理", board.disputed.length, board.disputed.length ? "text-destructive" : ""], ["待确认", board.toConfirm.length, ""], ["可开打", board.ready.length, board.ready.length ? "text-brand-ink" : ""], ["等待中", board.waiting.length, ""]] as [label, n, cls] (label)}
        <div class="rounded-lg border border-border bg-card/40 py-2">
          <div class="text-xl font-black {cls}">{n}</div>
          <div class="text-small text-muted-foreground">{label}</div>
        </div>
      {/each}
    </div>

    {#if lobbyMeta?.bot?.enabled}
      <!-- In-game lobbies (WTApi) -->
      <section class="rounded-xl border border-border bg-card/40 p-4 space-y-2 text-xs">
        <h2 class="text-sm font-bold flex flex-wrap items-center gap-2">
          <span>游戏里开房</span>
          {#if lobbyMeta.bot.connected}
            <span class="rounded bg-win/15 px-1.5 py-0.5 text-small font-semibold text-win">机器人在线</span>
          {:else}
            <span class="rounded bg-loss/15 px-1.5 py-0.5 text-small font-semibold text-loss">机器人没有连上</span>
          {/if}
        </h2>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-small font-semibold text-muted-foreground">比赛地图</span>
          <select bind:value={missionPick} class="field cursor-pointer">
            {#each missions as mi (mi.id)}
              <option value={mi.id}>{mi.name || mi.id}</option>
            {/each}
            <option value="custom">其他：任务链接或内置任务名</option>
          </select>
          {#if missionPick === "custom"}
            <input bind:value={missionCustom} placeholder="http://… 或内置任务名" class="field min-w-56 flex-1" />
          {/if}
          <label class="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" bind:checked={spectate} />
            邀请我观战（需要先绑定我的游戏账号）
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer" title="关掉后选手用自己的阵容进房">
            <input type="checkbox" bind:checked={giveVehicle} />
            把 BP 载具发给双方
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer" title="按录像里的胜负和击落数填报比分，双方任意一人确认或 10 分钟无异议后生效；已经有人报分的比赛不会覆盖">
            <input type="checkbox" bind:checked={autoScore} />
            对局结束后自动填报比分
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer" title="双方选手都在房间里点了准备，机器人几秒后就开始这一局；每局结束后同样处理">
            <input type="checkbox" bind:checked={autoStart} />
            双方准备好后自动开始
          </label>
          {#if autoStart}
            <label class="inline-flex items-center gap-1.5" title="开房或上一局结束后这么多分钟，机器人带着已经准备的人开打（没准备的人不进战斗）；0 = 不强制，双方都准备好才开。房间里一直没人准备，15 分钟后房间会自己关掉">
              强制开打
              <input type="number" min="0" max="15" step="1" bind:value={startMinutes} class="field w-16" />
              分钟后（0 = 不强制）
            </label>
          {/if}
          <label class="inline-flex items-center gap-1.5" title="机器人在地图自带设置之外额外加的规则。和手动开房一样：无限重生、保留残骸、6 小时、不能中途加入；全部：再加上不扣重生点、允许备用机等（地图卡在开局时别用）；只用地图：什么都不加">
            房间规则
            <select bind:value={roomRules} class="field">
              <option value="manual">和手动开房一样</option>
              <option value="full">全部额外规则</option>
              <option value="map">只用地图设置</option>
            </select>
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer" title="房间设置里的「有限弹药」：打光了不会在空中重新装填。改了以后新开的房间和「换成这辆」生效；如果发的载具又不能用，先取消它">
            <input type="checkbox" bind:checked={limitedAmmo} />
            有限弹药
          </label>
          <label class="inline-flex items-center gap-1.5 cursor-pointer" title="房间设置里的「有限燃油」：按载具实际带的油量飞。改了以后新开的房间和「换成这辆」生效">
            <input type="checkbox" bind:checked={limitedFuel} />
            有限燃油
          </label>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-small font-semibold text-muted-foreground">预设观战者</span>
          {#each presetSpectators as s (s.uid)}
            <span class="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5">
              {s.name || s.uid}
              <button type="button" class="text-muted-foreground hover:text-foreground" title="移除" aria-label="移除" disabled={presetBusy} onclick={() => changeSpectators(presetSpectators.filter((x) => x.uid !== s.uid))}>×</button>
            </span>
          {/each}
          <input
            bind:value={spectatorInput}
            placeholder="游戏昵称或 UID"
            class="field w-40"
            onkeydown={(e) => e.key === "Enter" && addSpectator()}
          />
          <Button size="sm" variant="outline" class="h-7 text-xs" disabled={presetBusy || !spectatorInput.trim()} onclick={addSpectator}>添加</Button>
          <span class="text-small text-muted-foreground">每次开房都会邀请他们观战（解说、裁判）。地图和上面的选项也会记住。</span>
        </div>
        <p class="text-small text-muted-foreground">
          在「可以开打」和「直播中」的比赛下点「游戏里开房」：机器人用这张地图开房，把两位选手分别邀请到 A、B 队；Ban / Pick 确认了载具的，双方都拿到这辆（满改、王牌乘员）。对局打完后机器人按录像自动填报比分，等选手确认；也可以照常手动填报。
        </p>
        {#if lobbyMeta.unbound?.length}
          <p class="text-small text-amber-600 dark:text-amber-400">
            还没填 Statshark ID（游戏 UID）的选手（他们的比赛开不了房）：{lobbyMeta.unbound.map((id) => playerName(id)).join("、")}。请他们在「个人资料 → 关联账号」里填写，或由管理员在选手页直接绑定。
          </p>
        {/if}
      </section>
    {/if}

    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div class="space-y-4">
        {#snippet disputedBody()}
          {#each board.disputed as m (m.id)}
            {#snippet acts(m)}
              <Button size="sm" variant="outline" onclick={() => matchReport?.openDetails(m)} class="h-7 text-xs border-destructive/40 text-destructive">处理</Button>
            {/snippet}
            <div class="space-y-1">
              {@render matchRow(m, acts)}
              <div class="px-3 text-small text-muted-foreground">
                {playerName(m.pending_report.by)} 提交：{formatReport(m, m.pending_report, playerName)}
                {#if m.pending_report.counter}· {playerName(m.pending_report.counter.by)} 提交：{formatReport(m, m.pending_report.counter, playerName)}{/if}
              </div>
            </div>
          {:else}
            <p class="text-xs text-muted-foreground italic">没有需要处理的结果</p>
          {/each}
        {/snippet}
        {@render section("需要管理员处理（争议、弃权申报）", board.disputed.length, board.disputed.length ? "border-destructive/40" : "border-border", disputedBody)}

        {#snippet readyBody()}
          {#each board.ready as m (m.id)}
            {#snippet acts(m)}
              <Button size="sm" variant="outline" onclick={() => goLive(m)} class="h-7 text-xs">频道 {channel} 直播</Button>
              <Button size="sm" onclick={() => matchReport?.openDetails(m)} class="h-7 text-xs">填报</Button>
            {/snippet}
            <div class="space-y-1">
              {@render matchRow(m, acts)}
              <div class="flex flex-wrap gap-1 px-3">
                <ContactBadges tags={playerOf(m.player1_id).battle_tags} compact empty="" />
                <ContactBadges tags={playerOf(m.player2_id).battle_tags} compact empty="" />
              </div>
              {@render lobbyRow(m)}
            </div>
          {:else}
            <p class="text-xs text-muted-foreground italic">没有可以开打的比赛</p>
          {/each}
        {/snippet}
        {@render section("可以开打", board.ready.length, "border-border", readyBody)}
      </div>

      <div class="space-y-4">
        {#snippet liveBody()}
          {#each board.live as x (x.channel)}
            {#snippet acts(m)}
              <span class="rounded bg-sky-500/15 px-1.5 py-0.5 text-small font-bold text-sky-500 inline-flex items-center gap-1"><RadioIcon class="w-3 h-3" />频道 {x.channel}</span>
              <Button size="sm" onclick={() => matchReport?.openDetails(m)} class="h-7 text-xs">填报</Button>
            {/snippet}
            <div class="space-y-1">
              {@render matchRow(x.match, acts)}
              {@render lobbyRow(x.match)}
            </div>
          {:else}
            <p class="text-xs text-muted-foreground italic">没有正在直播的比赛</p>
          {/each}
        {/snippet}
        {@render section("直播中", board.live.length, "border-sky-500/30", liveBody)}

        {#snippet confirmBody()}
          {#each board.toConfirm as x (x.match.id)}
            {#snippet acts(m)}
              <span class="text-small text-muted-foreground">{x.minutes ? `约 ${x.minutes} 分钟后自动生效` : "即将自动生效"}</span>
              <Button size="sm" variant="outline" onclick={() => matchReport?.confirmReport(m)} class="h-7 text-xs">直接确认</Button>
            {/snippet}
            <div class="space-y-1">
              {@render matchRow(x.match, acts)}
              <div class="px-3 text-small text-muted-foreground">{playerName(x.match.pending_report.by)} 提交：{formatReport(x.match, x.match.pending_report, playerName)}</div>
            </div>
          {:else}
            <p class="text-xs text-muted-foreground italic">没有待确认的比分</p>
          {/each}
        {/snippet}
        {@render section("等待对手确认", board.toConfirm.length, "border-border", confirmBody)}

        {#snippet waitingBody()}
          {#each board.waiting as m (m.id)}
            {#snippet acts(m)}<span class="text-small text-muted-foreground">等上一场</span>{/snippet}
            {@render matchRow(m, acts)}
          {:else}
            <p class="text-xs text-muted-foreground italic">没有等待中的比赛</p>
          {/each}
        {/snippet}
        {@render section("等待对手（上一场未完）", board.waiting.length, "border-border", waitingBody)}

        {#if tournament.status === "registration" && tournament.checkin?.enabled}
          {#snippet absentBody()}
            <div class="flex flex-wrap gap-1.5">
              {#each board.absent as p (p.id)}
                <button type="button" onclick={() => checkIn(p.id)} title="替该选手签到" class="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-xs hover:border-primary cursor-pointer">
                  <Flag code={p.flag} size={13} />{p.display_name}
                </button>
              {:else}
                <p class="text-xs text-muted-foreground italic">所有选手都已签到</p>
              {/each}
            </div>
          {/snippet}
          {@render section("还没签到", board.absent.length, "border-amber-500/30", absentBody)}
        {/if}
      </div>
    </div>
  </div>

  <MatchReport
    bind:this={matchReport}
    {tournament}
    {tid}
    {isAdmin}
    banpickEnabled={false}
    bpTemplate={null}
    {playerName}
    matchRoundLabel={roundLabel}
    {live}
    liveChannel={channel}
    handoff={null}
    {ensureAdmin}
    needsIdentity={() => false}
    onreload={load}
  />
  <StartCheckinDialog bind:this={startDialog} {tid} {tournament} onstarted={() => load()} />
{/if}
