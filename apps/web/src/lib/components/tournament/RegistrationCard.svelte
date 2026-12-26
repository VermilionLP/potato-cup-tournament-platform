<script>
  // Registration stage: the visitor's own sign-up, and for admins adding
  // other players by ID or (folded) picking several from the player list.
  import { userState } from "#lib/player/user.svelte.js";
  import { openProfile } from "#lib/player/profile-prompt.js";
  import { isRecentlySeen } from "#lib/player/players.js";
  import { API } from "#lib/api.js";
  import { ladderLimitLabel } from "#lib/event/ladder-limit.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import DiscordButton from "#lib/components/discord/DiscordButton.svelte";
  import { discord, markDiscordJoined } from "#lib/notify/discord.svelte.js";
  import CheckIcon from "@lucide/svelte/icons/check";

  // onregister(id): "" registers the visitor; onbatch(ids) registers several.
  let { tournament, isAdmin = false, isRegistered = false, unregisteredPlayers = [], onregister, onunregister, onbatch } = $props();

  // Ladder limit: whether the visitor may sign up, asked before they try
  // (the server checks again). Admins are not limited.
  let limitLabel = $derived(ladderLimitLabel(tournament));
  let eligibility = $state(null);
  $effect(() => {
    const id = userState.id;
    const key = `${tournament?.id}|${limitLabel}|${id}`;
    eligibility = null;
    if (!limitLabel || !id || isAdmin || isRegistered) return;
    API.ladderEligibility(tournament.id, id)
      .then((res) => {
        if (`${tournament?.id}|${limitLabel}|${userState.id}` === key) eligibility = res;
      })
      .catch(() => {});
  });
  let blocked = $derived(Boolean(eligibility?.problem));

  let regInput = $state("");
  let selected = $state([]);
  let showInactive = $state(false);
  let active = $derived(unregisteredPlayers.filter((p) => isRecentlySeen(p.last_seen_at)));
  let inactive = $derived(unregisteredPlayers.filter((p) => !isRecentlySeen(p.last_seen_at)));

  function toggle(id) {
    selected = selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
  }

  async function registerTyped() {
    if (await onregister(regInput.trim())) regInput = "";
  }

  async function registerSelected() {
    const ids = [...selected];
    selected = [];
    await onbatch(ids);
  }

  const seen = (p) => (p.last_seen_at ? `最近活跃: ${new Date(p.last_seen_at).toLocaleDateString("zh-CN")}` : "无登录记录");
</script>

{#snippet chip(p, muted)}
  <button
    type="button"
    onclick={() => toggle(p.id)}
    title={seen(p)}
    class="text-small px-2 py-0.5 rounded border transition-colors cursor-pointer {selected.includes(p.id)
      ? 'bg-primary text-primary-foreground border-primary font-bold'
      : muted
        ? 'bg-muted/70 text-muted-foreground border-border/80 hover:bg-primary/80 hover:text-primary-foreground'
        : 'bg-muted text-foreground border-border/80 hover:bg-primary/80 hover:text-primary-foreground'}"
  >
    {selected.includes(p.id) ? "✓ " : ""}{p.display_name}
  </button>
{/snippet}

{#snippet count()}
  <span class="num">已报名 {tournament.players?.length || 0} / {tournament.player_capacity || 0} 人</span>{#if tournament.checkin?.enabled}<span> · 开赛前 30 分钟签到</span>{/if}
{/snippet}

<section id="registration-card" class="space-y-4 rounded-xl border border-border bg-card p-5">
  <div class="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
    <div class="min-w-0">
      <h2 class="text-heading font-bold text-foreground">
        {#if userState.id}<span>{isRegistered ? "已报名：" : "报名选手："}</span><span data-no-i18n>{userState.id}</span>{:else}报名{/if}
      </h2>
      <p class="text-small text-muted-foreground">{@render count()}</p>
      {#if !userState.id}<p class="text-small text-muted-foreground">填写选手 ID 和 QQ / Discord 联系方式后就能报名</p>{/if}
    </div>
    {#if !userState.id}
      <Button onclick={openProfile} class="w-full sm:w-auto">设置选手 ID</Button>
    {:else if isRegistered}
      <div class="flex items-center gap-3">
        <span class="inline-flex items-center gap-1 text-small font-bold text-green-700 dark:text-green-400"><CheckIcon class="h-4 w-4" />已在选手中</span>
        <button type="button" onclick={() => onunregister(userState.id)} class="cursor-pointer text-small text-muted-foreground hover:text-destructive hover:underline">取消报名</button>
      </div>
    {:else}
      <Button onclick={() => onregister("")} disabled={blocked} class="w-full font-bold sm:w-auto cursor-pointer">一键快速报名</Button>
    {/if}
  </div>

  <!-- Registered: the next step is the Discord server. -->
  {#if userState.id && isRegistered && !discord.joined}
    <div class="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center">
      <div class="min-w-0 flex-1">
        <p class="text-body font-bold text-foreground">下一步：加入 Discord 服务器</p>
        <p class="text-small text-muted-foreground">赛事通知、和对手约战、找管理员都在服务器里，比赛前请先加入。</p>
      </div>
      <DiscordButton label="加入服务器" onclick={markDiscordJoined} />
    </div>
  {/if}

  {#if limitLabel}
    <p class="rounded-lg border px-3 py-2 text-xs {blocked ? 'border-destructive/30 bg-destructive/10 text-destructive' : 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300'}">
      {#if blocked}
        {eligibility.problem}
      {:else}
        <span>本场比赛限{limitLabel}的选手报名（按本场比赛的天梯计算，需要已完成定级）。</span>{#if isAdmin}<span>管理员代报不受限制。</span>{:else if eligibility?.mmr != null}<span>你的天梯分 {eligibility.mmr}{eligibility.tier ? ` · ${eligibility.tier}` : ""}。</span>{/if}
      {/if}
    </p>
  {/if}

  {#if isAdmin}
    <div class="space-y-3 border-t border-border pt-4">
      <form
        class="flex gap-2"
        onsubmit={(e) => {
          e.preventDefault();
          registerTyped();
        }}
      >
        <Input id="reg-id-input" bind:value={regInput} placeholder="输入群友 ID，如 Vermilion" aria-label="管理员手动为群友报名" class="flex-1" />
        <Button type="submit" variant="secondary" size="sm" class="cursor-pointer">添加选手</Button>
      </form>

      {#if unregisteredPlayers.length > 0}
        <details>
          <summary class="w-fit cursor-pointer select-none text-small font-semibold text-muted-foreground hover:text-foreground">从选手列表批量添加</summary>
          <div class="mt-3 space-y-3">
            <div class="flex max-h-60 flex-wrap gap-1.5 overflow-y-auto pr-1">
              {#each active as p (p.id)}
                {@render chip(p, false)}
              {:else}
                <span class="px-1 text-small text-muted-foreground">暂无最近一年活跃的未报名选手</span>
              {/each}
              {#if showInactive}
                {#each inactive as p (p.id)}
                  {@render chip(p, true)}
                {/each}
              {/if}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <Button size="sm" onclick={registerSelected} disabled={!selected.length}>批量报名 ({selected.length})</Button>
              {#if selected.length}<Button variant="ghost" size="sm" onclick={() => (selected = [])}>清空</Button>{/if}
              {#if inactive.length > 0}
                <label class="ml-auto inline-flex cursor-pointer items-center gap-1.5 text-small text-muted-foreground">
                  <input type="checkbox" bind:checked={showInactive} />显示一年未登录的选手（{inactive.length}）
                </label>
              {/if}
            </div>
          </div>
        </details>
      {/if}
    </div>
  {/if}
</section>
