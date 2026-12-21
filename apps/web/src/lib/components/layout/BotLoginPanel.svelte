<script>
  // Signing in with QQ or Discord (apps/api routes/login.js): the site
  // shows a 6-digit code, the visitor sends it to the QQ bot ("登录 123456")
  // or the Discord bot (/login 123456), and this panel checks every two
  // seconds until the bot has confirmed it. A known account is signed in at
  // once; a new one first types its in-game name (an existing player ID or
  // a new one) and, for a new player, the nationality. The account is then
  // bound to the player, so nothing else needs binding. `onsignedin` gets
  // { player_id, key, via, first }.
  import { onDestroy } from "svelte";
  import { normalizeStatsharkId } from "@potato-cup/shared/spaded.js";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { copyText } from "#lib/clipboard.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { flagProblem } from "#lib/player/flag-options.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import FlagSelect from "./FlagSelect.svelte";
  import GuestSignInFields from "./GuestSignInFields.svelte";
  import CopyIcon from "@lucide/svelte/icons/copy";
  import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
  import CircleCheckIcon from "@lucide/svelte/icons/circle-check";

  let { onsignedin = undefined, onmanual = undefined } = $props();

  const CHECK_MS = 2000;
  const PLATFORMS = [
    { id: "qq", label: "QQ" },
    { id: "discord", label: "Discord" },
  ];

  let platform = $state("qq");
  let phase = $state("loading"); // loading | waiting | expired | new | error
  let code = $state("");
  let secret = "";
  let expiresAt = $state(0);
  let now = $state(Date.now());
  let error = $state("");
  let account = $state(null); // { platform, name, username } of a new account

  // First sign-in
  let idInput = $state("");
  let lookup = $state(null);
  let flag = $state("");
  let statshark = $state("");
  let finishError = $state("");
  let busy = $state(false);

  let timer = null;
  let clock = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
  };
  onDestroy(() => {
    stop();
    clearInterval(clock);
  });
  clock = setInterval(() => (now = Date.now()), 1000);

  let secondsLeft = $derived(Math.max(0, Math.round((expiresAt - now) / 1000)));
  let command = $derived(platform === "discord" ? `/login ${code}` : `登录 ${code}`);
  // Signed in on this device already: the new account can join that player.
  let current = $derived(userState.id && userState.key ? userState.id : "");
  let existing = $derived(lookup?.name === idInput.trim() ? lookup?.exact : null);

  export async function start() {
    stop();
    phase = "loading";
    error = "";
    finishError = "";
    account = null;
    try {
      const res = await API.createLoginCode();
      code = res.data.code;
      secret = res.data.secret;
      expiresAt = new Date(res.data.expires_at).getTime();
      phase = "waiting";
      timer = setTimeout(check, CHECK_MS);
    } catch (e) {
      phase = "error";
      error = e.message;
    }
  }

  async function check() {
    timer = null;
    if (phase !== "waiting") return;
    if (Date.now() > expiresAt) {
      phase = "expired";
      return;
    }
    try {
      const res = await API.checkLoginCode(code, secret);
      const d = res.data;
      if (d.status === "done") return done(d, false);
      if (d.status === "new") {
        account = d;
        phase = "new";
        idInput = current || "";
        return;
      }
    } catch (e) {
      if (e.status === 404) {
        phase = "expired";
        return;
      }
      // A network hiccup: keep checking.
    }
    if (phase === "waiting") timer = setTimeout(check, CHECK_MS);
  }

  function done(d, first) {
    stop();
    onsignedin?.({ player_id: d.player_id, key: d.key, via: d.via, first });
  }

  async function finish() {
    const id = idInput.trim();
    finishError = "";
    if (!id) {
      finishError = "请输入游戏内昵称（选手 ID）";
      return;
    }
    const isNew = !existing;
    if (isNew && flagProblem(flag)) {
      finishError = flagProblem(flag);
      return;
    }
    if (statshark.trim() && normalizeStatsharkId(statshark.trim()) === null) {
      finishError = "Statshark ID 应为数字，或者粘贴你的 Statshark 个人页面链接";
      return;
    }
    busy = true;
    try {
      const res = await API.finishLogin(code, secret, {
        player_id: id,
        flag: isNew ? flag : undefined,
        statshark_id: isNew && statshark.trim() ? normalizeStatsharkId(statshark.trim()) : undefined,
      });
      done(res.data, true);
    } catch (e) {
      if (e.status === 404) phase = "expired";
      finishError = e.message;
    } finally {
      busy = false;
    }
  }

  async function copyCommand(e) {
    if (await copyText(command, { near: e?.currentTarget })) toast.success("已复制");
  }

  const accountLabel = (a) => (a?.platform === "discord" ? `Discord${a.username ? ` @${a.username}` : ""}` : "QQ");

  start();
</script>

<div class="space-y-3 py-3">
  {#if phase === "new"}
    <div class="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-small text-emerald-700 dark:text-emerald-300">
      <CircleCheckIcon class="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span>已确认你的 {accountLabel(account)}。第一次登录，请填写你的游戏昵称；以后用这个账号登录就直接进来了，不用再绑定。</span>
    </div>
    {#if current}
      <p class="text-small text-muted-foreground">这台设备已登录「{current}」：保留下面的昵称，就把这个账号关联到「{current}」。</p>
    {/if}
    <GuestSignInFields part="name" bind:idInput bind:lookup players={[]} onsubmit={finish} />
    {#if !existing}
      <div class="space-y-1.5">
        <label for="login-flag-select" class="text-small font-semibold text-muted-foreground">国籍 / 地区（必填）</label>
        <FlagSelect id="login-flag-select" bind:value={flag} />
      </div>
      <div class="space-y-1.5">
        <label for="login-statshark" class="text-small font-semibold text-muted-foreground">Statshark ID（可选）</label>
        <Input id="login-statshark" bind:value={statshark} placeholder="例如: 67556271，或粘贴 statshark.net/player/… 链接" class="bg-background" />
        <p class="text-small text-muted-foreground/70">也可以登录后在个人资料的「关联账号」里填 Statshark ID 或绑定战争雷霆账号。</p>
      </div>
    {/if}
    {#if finishError}<p class="text-small font-medium text-destructive">{finishError}</p>{/if}
    <Button size="sm" onclick={finish} disabled={busy} class="w-full text-xs font-semibold">
      {#if busy}正在登录...{:else}完成登录{/if}
    </Button>
  {:else}
    <div class="flex gap-1 rounded-lg bg-muted p-1" role="tablist" aria-label="登录方式">
      {#each PLATFORMS as p (p.id)}
        <button
          type="button"
          role="tab"
          aria-selected={platform === p.id}
          onclick={() => (platform = p.id)}
          class="flex-1 rounded-md px-2 py-1.5 text-xs font-semibold transition-colors cursor-pointer
            {platform === p.id ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'}"
        >
          用 {p.label} 登录
        </button>
      {/each}
    </div>

    {#if phase === "loading"}
      <p class="py-6 text-center text-small text-muted-foreground">正在获取登录码...</p>
    {:else if phase === "error"}
      <p class="text-small font-medium text-destructive">获取登录码失败: {error}</p>
      <Button variant="outline" size="sm" onclick={start} class="text-xs"><RefreshCwIcon class="h-3.5 w-3.5" />重试</Button>
    {:else if phase === "expired"}
      <p class="text-small text-muted-foreground">登录码已过期。</p>
      <Button variant="outline" size="sm" onclick={start} class="text-xs"><RefreshCwIcon class="h-3.5 w-3.5" />获取新的登录码</Button>
    {:else}
      <ol class="list-decimal space-y-1.5 pl-5 text-small text-muted-foreground">
        {#if platform === "discord"}
          <li>打开 Potato Cup 的 Discord 服务器（任意频道都可以）</li>
          <li>发送下面这条斜杠指令：</li>
        {:else}
          <li>在土豆杯 QQ 群里 @机器人，或者私聊机器人</li>
          <li>发送下面这条消息：</li>
        {/if}
      </ol>
      <div class="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2.5">
        <code data-no-i18n class="flex-1 font-display text-title tracking-wider text-foreground">{command}</code>
        <Button variant="outline" size="sm" onclick={copyCommand} class="text-xs"><CopyIcon class="h-3.5 w-3.5" />复制</Button>
      </div>
      <p class="flex items-center gap-1.5 text-small text-muted-foreground">
        <span class="h-2 w-2 animate-pulse rounded-full bg-primary" aria-hidden="true"></span>
        <span>等待机器人确认…（{Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, "0")} 后过期）</span>
      </p>
      <p class="text-small text-muted-foreground/70">
        登录码只能让这个浏览器登录，发在群里也没关系。不要替别人发送他给你的登录码。
      </p>
    {/if}
  {/if}

  {#if onmanual}
    <div class="border-t border-border pt-2 text-center">
      <button type="button" onclick={() => onmanual?.()} class="text-small text-muted-foreground underline-offset-2 hover:text-foreground hover:underline cursor-pointer">
        没有 QQ / Discord？只填游戏昵称登录
      </button>
    </div>
  {/if}
</div>
