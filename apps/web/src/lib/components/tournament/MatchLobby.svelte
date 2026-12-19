<script>
  // One match's in-game lobby on the match-day console (WTApi): open it
  // (the WTApi bot invites player 1 to team A and player 2 to team B), see
  // who is in and ready, invite again, start, chat, close. Updates come live
  // from the lobby's events (the console reloads the lobbies).
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { LOBBY_STATUS, lobbyOpen, lobbySides } from "#lib/event/match-lobby.js";
  import { banPickView } from "#lib/event/my-match.js";

  let { tid, match, lobby = null, mission = null, spectate = false, connected = false, unbound = [], playerName, onchanged } = $props();

  let busy = $state(false);
  let chat = $state("");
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
    run(() => API.openLobby(tid, match.id, { ...mission, spectate }), "房间已开好，邀请已发到游戏里");
  };
  const act = (action, done, body) => run(() => API.lobbyAction(tid, lobby.id, action, body), done);
  const sendChat = () => {
    const text = chat.trim();
    if (!text) return;
    act("chat", "已发到房间聊天", { text }).then((ok) => ok && (chat = ""));
  };
</script>

<div class="px-3 text-small space-y-1">
  {#if !open}
    <div class="flex flex-wrap items-center gap-2">
      {#if lobby}
        <span class="text-muted-foreground">
          上一个房间：{LOBBY_STATUS[lobby.status] || lobby.status}{lobby.error ? `（${lobby.error}）` : ""}
        </span>
      {/if}
      {#if drawn}
        <span class="text-muted-foreground">载具：<span class="font-semibold text-foreground">{drawn}</span>（BP 结果，双方同车、满改、王牌乘员）</span>
      {:else if bp.started}
        <span class="text-muted-foreground">BP 还没确认，现在开房就用地图自己的载具设置</span>
      {/if}
      {#if missing.length}
        <span class="text-muted-foreground">{missing.map((id) => playerName(id)).join("、")} 还没绑定游戏账号，开不了房</span>
      {:else}
        <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy || !connected} title={connected ? "" : "开房机器人没有连上"} onclick={openLobby}>
          {lobby ? "重新开房" : "游戏里开房"}
        </Button>
      {/if}
    </div>
  {:else}
    <div class="rounded-md border border-primary/30 bg-primary/5 p-2 space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="font-semibold text-brand-ink">房间 · {LOBBY_STATUS[lobby.status] || lobby.status}</span>
        <span class="flex flex-wrap gap-1">
          <Button size="sm" variant="ghost" class="h-7 text-xs" disabled={busy} onclick={() => act("invite", "已重新发出邀请")}>重新邀请</Button>
          {#if lobby.status === "waiting"}
            <Button size="sm" class="h-7 text-xs" disabled={busy} onclick={() => act("start", "已开始对局")}>开始对局</Button>
          {/if}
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
      {#if drawn && drawn !== lobby.vehicle?.name && lobby.status === "waiting"}
        <div class="flex flex-wrap items-center gap-2">
          <span class="text-muted-foreground">BP 抽到的是 {drawn}</span>
          <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy} onclick={() => act("vehicle", `已换成 ${drawn}`)}>换成这辆</Button>
        </div>
      {/if}
      {#if lobby.session?.started_at && !lobby.session?.ended_at}
        <div class="text-muted-foreground">对局进行中，打完后请照常填报比分。</div>
      {:else if lobby.session?.ended_at}
        <div class="text-muted-foreground">上一局已结束，请填报比分；同一房间可以继续下一局。</div>
      {/if}
      {#if lobby.error}<div class="text-loss">{lobby.error}</div>{/if}
      {#if lobby.status === "waiting"}
        <div class="flex gap-1.5">
          <input bind:value={chat} maxlength="120" placeholder="发到房间聊天" class="field-compact flex-1" onkeydown={(e) => e.key === "Enter" && sendChat()} />
          <Button size="sm" variant="outline" class="h-7 text-xs" disabled={busy || !chat.trim()} onclick={sendChat}>发送</Button>
        </div>
      {/if}
    </div>
  {/if}
</div>
