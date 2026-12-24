<script>
  // Voting stage: the leading times, then a calendar of times from this week
  // on (click to vote / unvote, + for any other time of that day).
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { needsProfile } from "#lib/player/profile-prompt.js";
  import { rankedOptions, voteIso, voteTimeLabel, voteWeeks, VOTE_TIME_SLOTS } from "#lib/event/votes.js";
  import {
    formatInZone, SOURCE_LABEL, SOURCE_OFFSET_MINUTES, toInstant, viewerTimeZone, WEEKDAY_HEADERS, zoneOffsetMinutes,
  } from "#lib/datetime.js";
  import * as Card from "#lib/components/ui/card/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ChevronLeftIcon from "@lucide/svelte/icons/chevron-left";
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
  import ClockIcon from "@lucide/svelte/icons/clock";
  import CrownIcon from "@lucide/svelte/icons/crown";
  import PlusIcon from "@lucide/svelte/icons/plus";
  import XIcon from "@lucide/svelte/icons/x";

  let { tid, isAdmin = false, options = [], now, playerName, onchanged = undefined } = $props();

  const LEADERS = 3;
  const PHONE_DAYS = 10;
  const zone = viewerTimeZone();

  let page = $state(0);
  let pending = $state("");
  let quickPick = $state(null);
  let phoneExpanded = $state(false);

  let nowIso = $derived(voteIso(now));
  let days = $derived(voteWeeks(options, now, page).flat());
  let openDays = $derived(days.filter((day) => !day.past));
  // Phones start with the nearest days, plus any later one somebody voted for.
  let phoneDays = $derived(
    phoneExpanded ? openDays : openDays.filter((day, i) => i < PHONE_DAYS || day.options.some((opt) => opt.count > 0)),
  );
  let ranked = $derived(rankedOptions(options));
  let topCount = $derived(ranked[0]?.count ?? 0);
  let voterTotal = $derived(new Set(ranked.flatMap((opt) => opt.voters.map((v) => v.player_id))).size);
  let mine = $derived(options.filter((opt) => !opt.past && isMine(opt)));
  let pastVoted = $derived(options.filter((opt) => opt.past && opt.count > 0));

  const isMine = (opt) => Boolean(userState.id) && opt.voters.some((v) => v.player_id === userState.id);
  // One vote each says nothing about who leads, so a lone vote gets no crown.
  const isLeading = (opt) => opt.count > 1 && opt.count === topCount;
  const names = (opt) => opt.voters.map((v) => playerName(v.player_id)).join("、");
  const hint = (opt) => (opt.count ? `${voteTimeLabel(opt.proposed_time)}：${names(opt)}` : voteTimeLabel(opt.proposed_time));

  /** The time on the viewer's clock; "" when that clock shows Beijing time anyway. */
  function localTime(opt) {
    const instant = toInstant(opt.proposed_time);
    if (!instant || zoneOffsetMinutes(instant, zone) === SOURCE_OFFSET_MINUTES) return "";
    return formatInZone(instant, zone).slice(5);
  }

  async function toggle(time, voted) {
    if (pending || needsProfile()) return;
    pending = time;
    try {
      if (voted) {
        await API.removeVote(tid, userState.id, time);
        toast.success("已取消该时间的投票");
      } else {
        await API.submitVote(tid, userState.id, time);
        toast.success("已投票；若该时间最终当选，会自动为你报名");
      }
      await onchanged?.();
    } catch (e) {
      toast.error(e.message);
    } finally {
      pending = "";
    }
  }

  async function clearPast() {
    try {
      const res = await API.deletePastVotes(tid);
      toast.success(`已清除 ${res.deleted} 条过期投票`);
      await onchanged?.();
    } catch (e) {
      toast.error(e.message);
    }
  }

  function openQuickPick(event, day) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 312; // w-72 plus the panel padding
    const height = 370;
    const below = rect.bottom + 6;
    quickPick = {
      day,
      x: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      // Below the button when there is room, above it otherwise, never past the viewport.
      y: below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6),
    };
  }

  const quickOption = (time) => options.find((opt) => opt.proposed_time === `${quickPick.day.date}T${time}:00`);

  function pick(time) {
    const opt = quickOption(time);
    const iso = `${quickPick.day.date}T${time}:00`;
    quickPick = null;
    toggle(iso, Boolean(opt && isMine(opt)));
  }
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && (quickPick = null)} />

{#snippet slotButton(opt, roomy)}
  {@const voted = isMine(opt)}
  <button
    type="button"
    disabled={opt.past || Boolean(pending)}
    aria-pressed={voted}
    title={hint(opt)}
    onclick={() => toggle(opt.proposed_time, voted)}
    class="block rounded-md border px-1.5 text-left transition-colors enabled:cursor-pointer
      {roomy ? 'min-h-10 min-w-[4.25rem] py-1.5 text-small' : 'w-full py-1 text-small'}
      {pending === opt.proposed_time ? 'animate-pulse' : ''}
      {voted
      ? 'border-primary bg-primary text-primary-foreground enabled:hover:bg-primary/90'
      : opt.count > 0
        ? 'border-primary/40 bg-primary/10 text-foreground enabled:hover:border-primary'
        : 'border-dashed border-border text-muted-foreground enabled:hover:border-primary enabled:hover:text-brand-ink'}"
  >
    <span class="flex items-center justify-between gap-1.5">
      <span class="flex items-center gap-1 num {voted || opt.count ? 'font-bold' : ''}">
        {#if voted}<CheckIcon class="size-3 shrink-0" />{/if}
        {opt.proposed_time.slice(11, 16)}
      </span>
      {#if opt.count > 0}
        <span class="flex items-center gap-0.5 whitespace-nowrap font-bold">
          {#if isLeading(opt)}
            <CrownIcon class="size-3 {voted ? '' : 'text-amber-600 dark:text-amber-400'}" />
          {/if}
          {opt.count} 票
        </span>
      {/if}
    </span>
    {#if opt.count > 0}
      <span class="mt-0.5 block truncate text-small {roomy ? 'max-w-44' : ''} {voted ? 'opacity-90' : 'text-muted-foreground'}">
        {names(opt)}
      </span>
    {/if}
  </button>
{/snippet}

{#snippet addButton(day)}
  <button
    type="button"
    onclick={(event) => openQuickPick(event, day)}
    aria-label="在 {day.label} 提一个别的时段"
    title="在这天提一个别的时段"
    class="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-muted hover:text-brand-ink"
  >
    <PlusIcon class="size-3.5" />
  </button>
{/snippet}

<Card.Root class="border-border bg-card">
  <Card.Header class="p-4 pb-2 sm:p-6 sm:pb-2">
    <Card.Title class="flex items-center gap-2 text-base font-bold">
      <ClockIcon class="size-5 text-brand-ink" />
      哪些时间你能来？（可多选）
    </Card.Title>
    <Card.Description class="text-small">
      点时间投票，再点一次取消，票数最高的时间开赛。你投的时间当选后会自动为你报名，不想参赛可在报名阶段取消。
    </Card.Description>
  </Card.Header>
  <Card.Content class="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
    <!-- Leading times -->
    {#if ranked.length > 0}
      <section class="space-y-2" aria-label="目前票数最高">
        <h3 class="text-small font-bold">
          目前票数最高
          <span class="font-normal text-muted-foreground">共 {voterTotal} 人投了接下来的时间</span>
        </h3>
        <div class="grid gap-2 md:grid-cols-3">
          {#each ranked.slice(0, LEADERS) as opt (opt.proposed_time)}
            {@const voted = isMine(opt)}
            {@const local = localTime(opt)}
            <div
              data-leader
              class="flex flex-col gap-2 rounded-xl border p-3 {isLeading(opt)
                ? 'border-prize/60 bg-prize/10'
                : 'border-border bg-background/60'}"
            >
              <div class="flex items-start justify-between gap-2">
                <div>
                  <p class="flex items-center gap-1.5 text-body font-bold">
                    {#if isLeading(opt)}
                      <CrownIcon class="size-4 text-amber-600 dark:text-amber-400" />
                    {/if}
                    {voteTimeLabel(opt.proposed_time)}
                  </p>
                  {#if local}
                    <p class="text-small text-muted-foreground">你的时间 {local}</p>
                  {/if}
                </div>
                <span class="whitespace-nowrap text-body font-bold">{opt.count} 票</span>
              </div>
              <div class="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  class="h-full rounded-full {isLeading(opt) ? 'bg-prize' : 'bg-primary'}"
                  style="width: {(opt.count / voterTotal) * 100}%"
                ></div>
              </div>
              <div class="mt-auto flex items-end justify-between gap-2">
                <p class="line-clamp-2 min-w-0 text-small text-muted-foreground" title={names(opt)}>
                  {names(opt)}
                </p>
                <Button
                  size="sm"
                  variant={voted ? "default" : "outline"}
                  disabled={Boolean(pending)}
                  aria-pressed={voted}
                  onclick={() => toggle(opt.proposed_time, voted)}
                  class="shrink-0"
                >
                  {#if voted}<CheckIcon class="size-3" />已投{:else}我也能来{/if}
                </Button>
              </div>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <!-- My votes -->
    {#if userState.id}
      <p class="text-small text-muted-foreground" data-my-votes>
        {#if mine.length > 0}
          <span class="font-bold text-foreground">你投了 {mine.length} 个时间：</span>
          {mine.map((opt) => voteTimeLabel(opt.proposed_time)).join("、")}
        {:else}
          你还没有投接下来的时间。
        {/if}
      </p>
    {/if}

    <!-- Calendar -->
    <section class="space-y-2" aria-label="全部时间">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={page === 0} onclick={() => (page -= 1)} aria-label="前几周" class="px-2"><ChevronLeftIcon /></Button>
          <span class="min-w-28 text-center num text-small font-medium">{days[0].label} – {days[days.length - 1].label}</span>
          <Button size="sm" variant="outline" onclick={() => (page += 1)} aria-label="后几周" class="px-2"><ChevronRightIcon /></Button>
          <span class="ml-1 text-small text-muted-foreground">{SOURCE_LABEL}</span>
        </div>
        <span class="text-small text-muted-foreground">想要别的时间？点日期旁的 + 选时段。</span>
      </div>

      <div class="hidden overflow-hidden rounded-xl border border-border md:block">
        <div class="grid grid-cols-7 gap-px bg-border">
          {#each WEEKDAY_HEADERS as label (label)}
            <div class="bg-muted py-1.5 text-center text-small font-medium text-muted-foreground">{label}</div>
          {/each}
          {#each days as day, index (day.date)}
            <div class="min-w-0 p-1.5 {day.past ? 'bg-muted' : 'min-h-20 bg-card'}">
              <div class="flex h-6 items-center justify-between">
                <span
                  class="num text-small {day.today
                    ? 'rounded bg-primary px-1.5 font-bold text-primary-foreground'
                    : day.past
                      ? 'text-muted-foreground/60'
                      : day.weekend
                        ? 'font-bold text-foreground'
                        : 'text-muted-foreground'}"
                >
                  {index === 0 || day.dayOfMonth === 1 ? day.label : day.dayOfMonth}{day.today ? " 今天" : ""}
                </span>
                {#if !day.past}{@render addButton(day)}{/if}
              </div>
              {#if !day.past}
                <div class="mt-0.5 space-y-1">
                  {#each day.options.filter((opt) => !opt.past) as opt (opt.proposed_time)}
                    {@render slotButton(opt, false)}
                  {/each}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      </div>

      <!-- Phone: one row per day -->
      <div class="divide-y divide-border rounded-xl border border-border md:hidden">
        {#each phoneDays as day (day.date)}
          <div class="flex items-start gap-2 p-2">
            <div class="w-12 shrink-0 pt-1 text-small leading-tight">
              <p class="num text-small font-bold {day.today ? 'text-brand-ink' : ''}">{day.label}</p>
              <p class={day.weekend ? "font-bold" : "text-muted-foreground"}>
                {day.today ? "今天" : day.weekday}
              </p>
            </div>
            <div class="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {#each day.options.filter((opt) => !opt.past) as opt (opt.proposed_time)}
                {@render slotButton(opt, true)}
              {/each}
            </div>
            <div class="pt-2">{@render addButton(day)}</div>
          </div>
        {/each}
        {#if phoneDays.length < openDays.length}
          <button
            type="button"
            onclick={() => (phoneExpanded = true)}
            class="min-h-10 w-full cursor-pointer text-small font-bold text-brand-ink"
          >
            再显示 {openDays.length - phoneDays.length} 天
          </button>
        {/if}
      </div>

      {#if pastVoted.length > 0}
        <details class="text-small text-muted-foreground">
          <summary class="cursor-pointer">已经过去的 {pastVoted.length} 个时间（不再计入）</summary>
          <ul class="mt-1.5 space-y-0.5 pl-3">
            {#each pastVoted as opt (opt.proposed_time)}
              <li>{voteTimeLabel(opt.proposed_time)}：{names(opt)}</li>
            {/each}
          </ul>
          {#if isAdmin}
            <Button variant="outline" size="sm" onclick={clearPast} class="mt-2">清除过期投票</Button>
          {/if}
        </details>
      {/if}
    </section>

    {#if quickPick}
      <div class="fixed inset-0 z-30" onclick={() => (quickPick = null)} role="presentation"></div>
      <div
        class="fixed z-40 w-72 rounded-xl border border-border bg-card p-3 shadow-xl"
        style="left: {quickPick.x}px; top: {quickPick.y}px"
      >
        <div class="mb-2 flex items-center justify-between text-small text-muted-foreground">
          <span class="font-bold text-foreground">{quickPick.day.label} {quickPick.day.weekday}</span>
          <button type="button" onclick={() => (quickPick = null)} aria-label="关闭" class="grid size-6 cursor-pointer place-items-center hover:text-foreground"><XIcon class="size-4" /></button>
        </div>
        <div class="grid grid-cols-3 gap-1.5 overflow-y-auto">
          {#each VOTE_TIME_SLOTS as time (time)}
            {@const existing = quickOption(time)}
            <button
              type="button"
              disabled={`${quickPick.day.date}T${time}:00` <= nowIso}
              onclick={() => pick(time)}
              class="rounded border px-1 py-1 text-small transition-colors enabled:cursor-pointer disabled:opacity-40 {existing && isMine(existing)
                ? 'border-primary bg-primary font-bold text-primary-foreground'
                : 'border-border enabled:hover:border-primary enabled:hover:text-brand-ink'}"
            >
              {time}
            </button>
          {/each}
        </div>
        <p class="mt-2 text-small text-muted-foreground">点一个时段就直接投票；已投的再点一次取消。</p>
      </div>
    {/if}
  </Card.Content>
</Card.Root>
