<script>
  // The player's War Thunder account (WTApi, routes/wtapi.js), in the
  // 关联账号 tab of the profile (the player) and of a player's edit dialog
  // (admins). Binding: type the numeric game UID (where to find it is
  // explained under the box; a Statshark ID is the same number), the WTApi
  // bot sends a code in the game's private chat, type the code here. Admins
  // can also bind straight away by nick or UID. The match-day console opens in-game
  // lobbies only for players with an account.
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import { WT_BIND_OPEN } from "#lib/player/wt-bind.js";

  let { playerId, admin = false } = $props();

  let account = $state(null); // { wt_uid, wt_nick, wt_bound_at }
  let statshark = $state(""); // the Statshark ID: the game UID used until an account is bound
  let enabled = $state(true);
  let loaded = $state(false);
  let nick = $state(""); // the UID (or, for admins binding directly, a nick)
  const isUid = (v) => /^\d{3,20}$/.test(v.trim());
  let code = $state("");
  let sentTo = $state(null); // { uid, nick } a code went to
  let busy = $state(false);

  $effect(() => {
    const id = playerId;
    loaded = false;
    sentTo = null;
    code = "";
    Promise.all([API.getPlayer(id).catch(() => null), API.getWtApiStatus().catch(() => null)]).then(([p, s]) => {
      if (playerId !== id) return;
      account = p?.wt_uid ? { wt_uid: p.wt_uid, wt_nick: p.wt_nick, wt_bound_at: p.wt_bound_at } : null;
      statshark = p?.statshark_id || "";
      enabled = s?.data?.enabled !== false;
      loaded = true;
    });
  });

  async function run(fn) {
    busy = true;
    try {
      await fn();
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
    }
  }

  const sendCode = () =>
    run(async () => {
      const r = await API.sendWtCode(playerId, nick.trim());
      sentTo = r.data;
      code = "";
      toast.success(`验证码已发到 ${r.data.nick} 的游戏私聊`);
    });

  const verify = () =>
    run(async () => {
      const r = await API.verifyWtCode(playerId, code.trim());
      account = r.data;
      sentTo = null;
      nick = "";
      toast.success("游戏账号已绑定");
    });

  const bindDirect = () =>
    run(async () => {
      const typed = nick.trim();
      const r = await API.setWtAccount(playerId, /^\d+$/.test(typed) ? { uid: typed } : { nick: typed });
      account = r.data;
      nick = "";
      toast.success("游戏账号已绑定");
    });

  const unbind = () =>
    run(async () => {
      await API.removeWtAccount(playerId);
      account = null;
      toast.success("已解除绑定");
    });
</script>

<div class="space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-small">
  <div class="text-xs font-bold">战争雷霆游戏账号</div>
  {#if !loaded}
    <p class="text-muted-foreground">正在加载...</p>
  {:else if account}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span>
        <span class="font-semibold">{account.wt_nick || "（昵称未知）"}</span>
        <span class="num text-muted-foreground">UID {account.wt_uid}</span>
      </span>
      <Button variant="ghost" size="sm" class="h-7 text-xs text-muted-foreground" onclick={unbind} disabled={busy}>解除绑定</Button>
    </div>
    <p class="text-muted-foreground">比赛时管理员可以一键开房，机器人会在游戏里直接邀请你进房间。</p>
  {:else if !enabled}
    <p class="text-muted-foreground">网站还没有开启游戏账号绑定。</p>
  {:else}
    {#if statshark}
      <p class="text-win">已按 Statshark ID 使用游戏 UID {statshark}，比赛时可以直接开房；不对的话请改 Statshark ID，或在下面绑定。</p>
    {/if}
    {#if WT_BIND_OPEN}
      <p class="text-muted-foreground">
        绑定后，比赛时管理员可以一键开房，机器人在游戏里直接邀请你。先登录游戏，再输入你的游戏 UID（一串数字），验证码会以游戏私聊发给你（发送者是 WTAPI BOT 一类的账号）。
      </p>
    {/if}
    <div class="flex gap-2">
      <Input bind:value={nick} placeholder={admin ? "游戏 UID（或昵称，仅直接绑定）" : "游戏 UID，例如 67556271"} inputmode={admin ? undefined : "numeric"} class="flex-1 bg-background" />
      {#if WT_BIND_OPEN}
        <Button variant="outline" size="sm" onclick={sendCode} disabled={busy || !isUid(nick)}>发送验证码</Button>
      {/if}
    </div>
    {#if statshark && !nick.trim()}
      <button type="button" class="text-brand-ink underline-offset-2 hover:underline cursor-pointer" onclick={() => (nick = statshark)}>填入我的 Statshark ID（{statshark}）</button>
    {/if}
    <details class="rounded-md border border-border/70 bg-background/60 px-2.5 py-1.5">
      <summary class="cursor-pointer select-none font-semibold text-muted-foreground">在哪里找到我的 UID？</summary>
      <ul class="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
        <li>Statshark：在 <a href="https://statshark.net" target="_blank" rel="noopener noreferrer" class="text-brand-ink underline">statshark.net</a> 搜索自己的游戏昵称，打开个人页，地址 statshark.net/player/ 后面的数字就是 UID（和 Statshark ID 是同一个数）。</li>
        <li>Gaijin 账号页：登录 <a href="https://store.gaijin.net/user.php" target="_blank" rel="noopener noreferrer" class="text-brand-ink underline">store.gaijin.net 的个人页面</a>，上面显示的账号 ID 就是 UID。</li>
        <li>官网录像：在 <a href="https://warthunder.com/en/tournament/replay/" target="_blank" rel="noopener noreferrer" class="text-brand-ink underline">warthunder.com 的录像页</a> 按昵称找一场自己打过的对局，玩家列表里有 ID。</li>
      </ul>
    </details>
    {#if WT_BIND_OPEN && sentTo}
      <div class="flex gap-2">
        <Input bind:value={code} placeholder="游戏私聊里收到的验证码" inputmode="numeric" class="flex-1 bg-background" />
        <Button size="sm" onclick={verify} disabled={busy || !code.trim()}>绑定</Button>
      </div>
      <p class="text-muted-foreground/70">已发给 {sentTo.nick}（UID {sentTo.uid}），10 分钟内有效。</p>
    {/if}
    {#if admin}
      <div class="flex items-center justify-between gap-2 {WT_BIND_OPEN ? 'border-t border-border pt-2' : ''}">
        <span class="text-muted-foreground/70">管理员可以不验证，直接按昵称或 UID 绑定。</span>
        <Button variant="ghost" size="sm" class="h-7 text-xs" onclick={bindDirect} disabled={busy || nick.trim().length < 2}>直接绑定</Button>
      </div>
    {/if}
  {/if}
</div>
