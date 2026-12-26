<script>
  // Top of the lobby: the event that matters now (featuredEvent in
  // #lib/event/lobby.js) as one big card, with a live countdown, sign-ups,
  // the prize pool and one button for what to do: sign up (one click once
  // the visitor has an ID; their own ladder limit is checked by the
  // server), vote on the time, or follow the bracket.
  import { Tag } from "#lib/components/ui/tag/index.js";
  import { goto } from "$app/navigation";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { discord, markDiscordJoined, promptDiscordAfterRegistering } from "#lib/notify/discord.svelte.js";
  import DiscordButton from "#lib/components/discord/DiscordButton.svelte";
  import { needsProfile } from "#lib/player/profile-prompt.js";
  import { countdown } from "#lib/datetime.js";
  import { beijingTitle, scheduledDateTime, startTimeLabel, statusLabel, statusTone } from "#lib/event/lobby.js";
  import { eventLine } from "#lib/event/tournament.js";
  import { prizeTotal } from "#lib/ranking/points.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ArrowRightIcon from "@lucide/svelte/icons/arrow-right";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";

  // mine: the visitor signed up for this event (the lobby put it on top for that).
  let { t, onchanged, isAdmin = false, mine = false, ondelete } = $props();

  let href = $derived(`/tournament/${encodeURIComponent(t.id)}`);
  // The event's players (to know whether the visitor is in) and matches (live ones).
  let detail = $state(null);
  $effect(() => {
    const id = t.id;
    detail = null;
    API.getTournament(id)
      .then((d) => (detail = d))
      .catch(() => {});
  });
  let registered = $derived(Boolean(userState.id && detail?.players?.some((p) => p.player_id === userState.id || p.id === userState.id)));
  let liveCount = $derived((detail?.matches || []).filter((m) => m.status === "pending" && m.player1_id && m.player2_id).length);

  let now = $state(new Date());
  $effect(() => {
    const timer = setInterval(() => (now = new Date()), 1000);
    return () => clearInterval(timer);
  });
  let start = $derived(scheduledDateTime(t));
  let clock = $derived(start ? countdown(start, now) : null);
  let capacity = $derived(Number(t.player_capacity) || 128);
  let prize = $derived(prizeTotal(t.points_table || []));

  let busy = $state(false);
  async function signUp() {
    if (needsProfile()) return;
    busy = true;
    try {
      await API.register(t.id, userState.id);
      if (!(await promptDiscordAfterRegistering({ name: t.name, checkin: t.checkin_enabled ?? t.checkin?.enabled, banpick: t.banpick_enabled !== false }))) toast.success("报名成功");
      detail = await API.getTournament(t.id).catch(() => detail);
      await onchanged?.();
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
    }
  }
</script>

<section class="rounded-[20px] border border-border bg-card">
  <div class="grid gap-5 p-5 sm:p-6 md:grid-cols-[1fr_auto]">
    <div class="min-w-0 space-y-3">
      <div class="flex flex-wrap items-center gap-2">
        <Tag tone={statusTone(t.status)} dot={t.status === "in_progress"}>{statusLabel(t.status)}</Tag>
        {#if mine}<span class="text-small font-bold text-brand-ink">我报名的赛事</span>{/if}
      </div>
      <a {href} class="block font-display text-[2.25rem] font-extrabold uppercase leading-none text-foreground hover:text-brand-ink sm:text-[2.75rem]">{t.name}</a>
      <p class="text-body text-muted-foreground">{eventLine(t)}</p>
      <!-- One font for the whole row: Barlow and HarmonyOS digits sit at different heights. -->
      <div class="num flex flex-wrap items-baseline gap-x-5 gap-y-1 text-body font-semibold text-foreground">
        {#if t.scheduled_time}
          <span title={beijingTitle(t.scheduled_time)}>{startTimeLabel(t.scheduled_time)}</span>
        {/if}
        {#if t.status === "voting"}
          <span>{t.voter_count || 0} 人投票</span>
        {:else}
          <span>已报名 {t.player_count || 0} / {capacity} 人</span>
        {/if}
        {#if prize > 0}
          <span>奖池 {prize.toLocaleString()} 金鹰币</span>
        {/if}
      </div>
    </div>

    <!-- Countdown and the one action: level with the first and last line on the left -->
    <div class="flex flex-col items-stretch gap-3 md:min-w-56 md:items-end md:justify-between">
      {#if clock}
        <div class="md:pt-0.5 md:text-right">
          <div class="text-small font-bold text-muted-foreground">{clock.phase === "before" ? "距离开赛" : "比赛中"}</div>
          <div class="font-display text-4xl font-extrabold leading-none tabular-nums {clock.soon ? 'text-red-600 dark:text-red-400' : 'text-foreground'}">
            {clock.phase === "before" ? clock.text : clock.text.replace("已开赛 ", "")}
          </div>
        </div>
      {/if}
      {#if t.status === "registration"}
        {#if registered}
          <div class="flex gap-2 md:justify-end">
            <span class="inline-flex h-[44px] items-center gap-1.5 rounded-lg bg-green-100 px-4 text-body font-bold text-green-800 dark:bg-green-950 dark:text-green-200">
              <CheckIcon class="h-4 w-4" />已报名
            </span>
            <Button variant="outline" onclick={() => goto(href)}>查看赛事</Button>
          </div>
          {#if !discord.joined}
            <DiscordButton class="h-[44px] md:self-end" label="下一步：加入 Discord 服务器" onclick={markDiscordJoined} />
          {/if}
        {:else}
          <Button disabled={busy || !detail} onclick={signUp}>
            {busy ? "报名中…" : userState.id ? `以 ${userState.id} 报名` : "立即报名"}
          </Button>
        {/if}
      {:else if t.status === "voting"}
        <Button onclick={() => goto(href)}>去投票 <ArrowRightIcon class="h-4 w-4" /></Button>
      {:else}
        <Button onclick={() => goto(`${href}#bracket`)}>
          看对阵
          {#if liveCount}<span class="font-normal opacity-80">· {liveCount} 场可开打</span>{/if}
        </Button>
      {/if}
      <!-- Admins: a quiet link under the main action, away from it -->
      {#if isAdmin}
        <button
          type="button"
          onclick={() => ondelete?.(t)}
          class="inline-flex items-center gap-1 self-center rounded px-1.5 py-0.5 text-small text-muted-foreground/70 hover:bg-red-500/10 hover:text-red-500 cursor-pointer md:-mr-1.5 md:self-end"
          aria-label="删除赛事 {t.name}"
        >
          <Trash2Icon class="h-3.5 w-3.5" />删除赛事
        </button>
      {/if}
    </div>
  </div>
</section>
