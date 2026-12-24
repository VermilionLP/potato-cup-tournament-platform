<script>
  // One match's in-game lobby on the match-day console (WTApi): open it
  // (the WTApi bot invites player 1 to team A and player 2 to team B), see
  // who is in and ready, invite again or invite someone to watch, start,
  // chat, close, and each battle's result read from its replay. Updates
  // come live from the lobby's events (the console reloads the lobbies).
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { LOBBY_STATUS, battleLength, lobbyBattles, lobbyOpen, lobbySides, lobbySpectators } from "#lib/event/match-lobby.js";
  import { banPickView } from "#lib/event/my-match.js";

  let { tid, match, lobby = null, mission = null, spectate = false, giveVehicle = true, premiumDrawn = false, online = {}, connected = false, unbound = [], playerName, onchanged } = $props();

  let busy = $state(false);
  let chat = $state("");
  let watcher = $state("");
  /** @type {any} */
  let settings = $state(null);
  let spectators = $derived(lobby ? lobbySpectators(lobby) : []);
  let battles = $derived(lobby ? lobbyBattles(lobby, match) : []);
  let open = $derived(lobbyOpen(lobby));
  let sides = $derived(lobby ? lobbySides(lobby, match) : []);
  // The Ban / Pick's drawn vehicle: the lobby gives it to both players.
  let bp = $derived(banPickView(match));
  let drawn = $derived(bp.done ? bp.vehicle : null);
  let missing = $derived([match.player1_id, match.player2_id].filter((id) => unbound.includes(id)));

  async function run(fn, done) {
    busy = true;
    try {
      await fn();
      if (done) toast.success(done);
      return true;
    } catch (e) {
      toast.error(e.message);
      return false;
    } finally {
      busy = false;
      onchanged?.();
    }
  }

  const openLobby = () => {
    if (!mission) {
      toast.error("先在上面选好比赛地图");
      return;
    }
    run(() => API.openLobby(tid, match.id, { ...mission, spectate, ...(giveVehicle ? {} : { vehicle: false }) }), "房间已开好，邀请已发到游戏里");
  };
  const act = (action, done, body) => run(() => API.lobbyAction(tid, lobby.id, action, body), done);
  // What WTApi says the lobby's settings are (to check respawn rules and the like).
  const showSettings = () =>
    run(async () => {
      const res = await API.lobbyAction(tid, lobby.id, "settings", {});
      settings = res?.meta?.settings ?? null;
    });
  const inviteWatcher = (me) => {
    const text = watcher.trim();
    if (!me && !text) return;
    const body = me ? { me: true } : /^[0-9]+$/.test(text) ? { uid: text } : { nick: text };
    act("spectator", "观战邀请已发出", body).then((ok) => ok && !me && (watcher = ""));
  };
  const lineName = (p) => (p.playerId ? playerName(p.playerId) : p.name || p.uid);
  const sendChat = () => {
    const text = chat.trim();
    if (!text) return;
    act("chat", "已发到房间聊天", { text }).then((ok) => ok && (chat = ""));
  };
</script>

{#snippet battleList()}
{#if battles.length}
  <div class="space-y-1">
    {#each battles as b (b.sessionId)}
      <div class="rounded border border-border bg-background/60 px-2 py-1">
        <div class="flex flex-wrap items-center gap-x-2">
          <span class="font-semibold">第 {b.n} 局</span>
          {#if b.running}
            <span class="text-muted-foreground">进行中</span>
          {:else if !b.result}
            <span class="text-muted-foreground">已结束，等待录像结算（通常几分钟）</span>
          {:else if b.draw}
            <span>平局</span>
          {:else if b.winnerId}
            <span class="text-win font-semibold">{playerName(b.winnerId)} 胜</span>
          {:else if b.winnerTeam}
            <span>{b.winnerTeam === 1 ? "A 队" : "B 队"}胜</span>
          {/if}
          {#if b.duration}<span class="text-muted-foreground num">{battleLength(b.duration)}</span>{/if}
        </div>
        {#if b.lines.length}
          <div class="text-muted-foreground">
            {#each b.lines as p, i (p.uid || i)}
              <span class="mr-3">{lineName(p)}（{p.team === 1 ? "A" : p.team === 2 ? "B" : "?"}）击落 <span class="num">{p.air_kills + p.ground_kills}</span> · 阵亡 <span class="num">{p.deaths}</span>{#if p.units?.length} · {p.units.join("、")}{/if}</span>
            {/each}
          </div>
        {/if}
        <details class="text-muted-foreground">
          <summary class="cursor-pointer select-none">原始数据</summary>
          <pre class="max-h-60 overflow-auto whitespace-pre-wrap break-all text-label">{JSON.stringify(b.raw, null, 2)}</pre>
        </details>
      </div>
    {/each}
    <div class="text-muted-foreground">胜负来自 WTApi 的录像结算，仅供核对；比分仍需照常填报。</div>
  </div>
{/if}
{/snippet}

<div class="px-3 text-small space-y-1">
  {#if !open}
    <div class="flex flex-wrap items-center gap-2">
      {#if lobby}
        <span class="text-muted-foreground">
          上一个房间：{LOBBY_STATUS[lobby.status] || lobby.status}{lobby.error ? `（${lobby.error}）` : ""}
        </span>
      {/if}
      {#if drawn && premiumDrawn}
        <span class="text-amber-600 dark:text-amber-400">载具：<span class="font-semibold">{drawn}</span> 是高级载具，机器人发不了，选手用自己的阵容（要自己拥有）</span>
      {:else if drawn && !giveVehicle}
        <span class="text-muted-foreground">BP 载具不发，选手用自己的阵容</span>
      {:else if drawn}
        <span class="text-muted-foreground">载具：<span class="font-semibold text-foreground">{drawn}</span>（BP 结果，双方同车、满改、王牌乘员）</span>
      {:else if bp.started}
        <span class="text-muted-foreground">BP 还没确认，现在开房就用地图自己的载具设置</span>
      {/if}
      {#each [match.player1_id, match.player2_id].filter((id) => !missing.includes(id) && online[id] !== undefined && online[id] !== null) as id (id)}
        <span class="inline-flex items-center gap-1 {online[id] ? 'text-win' : 'text-muted-foreground'}" title="WTApi：现在是否登录了游戏（每分钟更新）">
          <span class="inline-block size-2 rounded-full {online[id] ? 'bg-win' : 'bg-muted-foreground/40'}"></span>
          {playerName(id)} {online[id] ? "在线" : "不在线"}
        </span>
      {/each}
      {#if missing.length}
        <span class="text-muted-foreground">{missing.map((id) => playerName(id)).join("、")} 还没填写 Statshark ID（游戏 UID），开不了房</span>
      {:else}
        <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy || !connected} title={connected ? "" : "开房机器人没有连上"} onclick={openLobby}>
          {lobby ? "重新开房" : "游戏里开房"}
        </Button>
      {/if}
    </div>
    {#if lobby}{@render battleList()}{/if}
  {:else}
    <div class="rounded-md border border-primary/30 bg-primary/5 p-2 space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="font-semibold text-brand-ink">房间 · {LOBBY_STATUS[lobby.status] || lobby.status}</span>
        <span class="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" class="h-7 text-xs" disabled={busy} onclick={() => act("invite", "已重新发出邀请")}>重新邀请</Button>
          {#if lobby.status === "waiting"}
            <Button size="sm" class="h-7 text-xs" disabled={busy} onclick={() => act("start", "已开始对局")}>开始对局</Button>
          {/if}
          <Button size="sm" variant="ghost" class="h-7 text-xs text-muted-foreground" disabled={busy} title="从 WTApi 读出这个房间实际的设置" onclick={showSettings}>房间设置</Button>
          <Button size="sm" variant="ghost" class="h-7 text-xs text-muted-foreground" disabled={busy} onclick={() => act("close", "房间已关闭")}>关闭房间</Button>
        </span>
      </div>
      <div class="grid grid-cols-2 gap-2">
        {#each sides as s (s.team)}
          <div class="rounded border border-border bg-background/60 px-2 py-1">
            <div class="font-semibold">{s.team === 1 ? "A 队" : "B 队"} · {playerName(s.playerId)}</div>
            {#if s.member}
              <div class={s.member.ready ? "text-win" : "text-muted-foreground"}>
                {s.member.ready ? "已进房，已准备" : "已进房，未准备"}{#if s.member.team && s.member.team !== s.team}（{s.member.team === 1 ? "在 A 队" : "在 B 队"}）{/if}
              </div>
            {:else if s.invite}
              <div class="text-loss">邀请失败：{s.invite}</div>
            {:else}
              <div class="text-muted-foreground">已邀请，还没进房</div>
            {/if}
          </div>
        {/each}
      </div>
      {#if lobby.vehicle?.name}
        <div class="text-muted-foreground">载具：<span class="font-semibold text-foreground">{lobby.vehicle.name}</span>（双方同车、满改、王牌乘员）</div>
      {/if}
      {#if drawn && !premiumDrawn && drawn !== lobby.vehicle?.name && lobby.status === "waiting"}
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-muted-foreground">BP 抽到的是 {drawn}</span>
          <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy} onclick={() => act("vehicle", `已换成 ${drawn}`)}>换成这辆</Button>
        </div>
      {/if}
      <div class="flex flex-wrap items-center gap-1.5">
        <span class="text-muted-foreground">观战：</span>
        {#each spectators as w (w.uid)}
          <span class={w.invite ? "text-loss" : w.member ? "text-win" : "text-muted-foreground"} title={w.invite || (w.member ? "已进房" : "已邀请，还没进房")}>
            {w.playerId ? playerName(w.playerId) : w.name || w.uid}{w.invite ? "（邀请失败）" : w.member ? "（已进房）" : ""}
          </span>
        {/each}
        <input bind:value={watcher} maxlength="40" placeholder="游戏昵称或 UID" class="field-compact w-36" onkeydown={(e) => e.key === "Enter" && inviteWatcher(false)} />
        <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy || !watcher.trim()} onclick={() => inviteWatcher(false)}>邀请观战</Button>
        <Button size="sm" variant="ghost" class="h-7 text-xs" disabled={busy} title="用你绑定的游戏账号" onclick={() => inviteWatcher(true)}>邀请我</Button>
      </div>
      {#if lobby.session?.started_at && !lobby.session?.ended_at}
        <div class="text-muted-foreground">对局进行中，打完后请照常填报比分。</div>
      {:else if lobby.session?.ended_at}
        <div class="text-muted-foreground">上一局已结束，请填报比分；同一房间可以继续下一局。</div>
      {/if}
      {#if lobby.error}<div class="text-loss">{lobby.error}</div>{/if}
      {#if settings}
        <details open class="text-muted-foreground">
          <summary class="cursor-pointer select-none">房间实际设置（WTApi）</summary>
          <pre class="max-h-60 overflow-auto whitespace-pre-wrap break-all text-label">{JSON.stringify(settings, null, 2)}</pre>
        </details>
      {/if}
      {@render battleList()}
      {#if lobby.status === "waiting"}
        <div class="flex gap-1.5">
          <input bind:value={chat} maxlength="120" placeholder="发到房间聊天" class="field-compact flex-1" onkeydown={(e) => e.key === "Enter" && sendChat()} />
          <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy || !chat.trim()} onclick={sendChat}>发送</Button>
        </div>
      {/if}
    </div>
  {/if}
</div>
