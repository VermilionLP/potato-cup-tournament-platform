<script>
  // Voting stage: the leading times, then a calendar of slots from this week on.
  import * as Card from "$lib/components/ui/card/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import { formatInZone, toInstant, zoneOffsetMinutes } from "$lib/datetime.js";
  import { effectiveTimeZone } from "$lib/timezone.svelte.js";
  import { rankedOptions, slotLabel, voteWeeks, weekdayLabel } from "$lib/time-votes.js";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ClockIcon from "@lucide/svelte/icons/clock";
  import CrownIcon from "@lucide/svelte/icons/crown";
  import PlusIcon from "@lucide/svelte/icons/plus";

  let { options, now, playerId, playerName, timeSlots, ontoggle, onpropose } = $props();

  const LEADERS = 3;
  const PHONE_DAYS = 10;

  let page = $state(0);
  let pending = $state(null);
  let quickPick = $state(null);
  let phoneExpanded = $state(false);

  let weeks = $derived(voteWeeks(options, now, page));
  let openDays = $derived(weeks.flat().filter((day) => !day.past));
  // Phones start with the nearest days, plus any later one somebody voted for.
  let phoneDays = $derived(
    phoneExpanded
      ? openDays
      : openDays.filter((day, i) => i < PHONE_DAYS || day.options.some((opt) => opt.count > 0)),
  );
  let ranked = $derived(rankedOptions(options));
  let topCount = $derived(ranked[0]?.count ?? 0);
  let voterTotal = $derived(
    new Set(ranked.flatMap((opt) => opt.voters.map((v) => v.player_id))).size,
  );
  let mySlots = $derived(options.filter((opt) => !opt.past && isMine(opt)));
  let pastVoted = $derived(options.filter((opt) => opt.past && opt.count > 0));
  let rangeLabel = $derived(`${shortDate(weeks[0][0].iso)} – ${shortDate(weeks.at(-1)[6].iso)}`);

  function isMine(opt) {
    return Boolean(playerId) && opt.voters.some((v) => v.player_id === playerId);
  }

  // One vote each says nothing about who leads, so a lone vote gets no crown.
  function isLeading(opt) {
    return !opt.past && opt.count > 1 && opt.count === topCount;
  }

  function shortDate(iso) {
    return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
  }

  const timeOf = (opt) => opt.proposed_time.slice(11);
  const names = (opt) => opt.voters.map((v) => playerName(v.player_id));

  function describe(opt) {
    const who = opt.count ? `${opt.count} 票：${names(opt).join("、")}` : "还没人投票";
    return `${slotLabel(opt.proposed_time)}，${who}${isMine(opt) ? "（你已投，再点取消）" : ""}`;
  }

  /** The slot on the viewer's clock, or "" when that clock already shows Beijing time. */
  function localTime(opt) {
    const instant = toInstant(opt.proposed_time);
    const zone = effectiveTimeZone();
    if (!instant || zoneOffsetMinutes(instant, zone) === 480) return "";
    return formatInZone(instant, zone).slice(5);
  }

  async function toggle(slot, mine) {
    if (pending) return;
    pending = slot;
    try {
      await ontoggle(slot, mine);
    } finally {
      pending = null;
    }
  }

  function openQuickPick(event, iso) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 312; // w-72 plus the panel padding
    const height = 320;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    // Below the button when there is room, above it otherwise, never past the viewport.
    const below = rect.bottom + 6;
    const y =
      below + height <= window.innerHeight - 8 ? below : Math.max(8, rect.top - height - 6);
    quickPick = { iso, x, y };
  }

  function pick(time) {
    const slot = `${quickPick.iso}T${time}`;
    const existing = options.find((opt) => opt.proposed_time === slot);
    quickPick = null;
    toggle(slot, Boolean(existing && isMine(existing)));
  }
</script>

<svelte:window onkeydown={(event) => event.key === "Escape" && (quickPick = null)} />

{#snippet slotButton(opt, roomy)}
  {@const mine = isMine(opt)}
  <button
    type="button"
    disabled={opt.past || pending !== null}
    aria-pressed={mine}
    aria-label={describe(opt)}
    title={describe(opt)}
    onclick={() => toggle(opt.proposed_time, mine)}
    class="block rounded-md border px-1.5 text-left transition-colors enabled:cursor-pointer
      {roomy ? 'min-h-10 min-w-[4.25rem] py-1.5 text-xs' : 'w-full py-1 text-[11px]'}
      {pending === opt.proposed_time ? 'animate-pulse' : ''}
      {mine
      ? 'border-primary bg-primary text-primary-foreground enabled:hover:bg-primary/90'
      : opt.count > 0
        ? 'border-primary/40 bg-primary/10 text-foreground enabled:hover:border-primary'
        : 'border-dashed border-border text-muted-foreground enabled:hover:border-primary enabled:hover:text-primary'}"
  >
    <span class="flex items-center justify-between gap-1.5">
      <span class="flex items-center gap-1 font-mono {mine || opt.count ? 'font-bold' : ''}">
        {#if mine}<CheckIcon class="size-3 shrink-0" />{/if}
        {timeOf(opt)}
      </span>
      {#if opt.count > 0}
        <span class="flex items-center gap-0.5 whitespace-nowrap font-bold">
          {#if isLeading(opt)}
            <CrownIcon class="size-3 {mine ? '' : 'text-amber-600 dark:text-amber-400'}" />
          {/if}
          {opt.count} 票
        </span>
      {/if}
    </span>
    {#if opt.count > 0}
      <span class="mt-0.5 block truncate text-[11px] {roomy ? 'max-w-44' : ''} {mine ? 'opacity-90' : 'text-muted-foreground'}">
        {names(opt).join("、")}
      </span>
    {/if}
  </button>
{/snippet}

{#snippet addButton(day)}
  <button
    type="button"
    onclick={(event) => openQuickPick(event, day.iso)}
    aria-label="在 {shortDate(day.iso)} 提一个别的时段"
    title="在这天提一个别的时段"
    class="grid size-6 shrink-0 cursor-pointer place-items-center rounded text-muted-foreground hover:bg-muted hover:text-primary"
  >
    <PlusIcon class="size-3.5" />
  </button>
{/snippet}

<Card.Root class="border-border bg-card">
  <Card.Header class="p-4 pb-2 sm:p-6 sm:pb-2">
    <Card.Title class="flex items-center gap-2 text-base font-bold">
      <ClockIcon class="h-5 w-5 text-primary" />
      哪些时间你能来？（可多选）
    </Card.Title>
    <Card.Description class="text-xs">
      点时间投票，再点一次取消，票数最高的时间开赛。你投的时间当选后会自动为你报名，不想参赛可在报名阶段取消。
    </Card.Description>
  </Card.Header>
  <Card.Content class="space-y-5 p-4 pt-0 sm:p-6 sm:pt-0">
    <!-- Leading times -->
    {#if ranked.length > 0}
      <section class="space-y-2" aria-label="目前票数最高">
        <h3 class="text-xs font-bold">
          目前票数最高
          <span class="font-normal text-muted-foreground">共 {voterTotal} 人投了接下来的时间</span>
        </h3>
        <div class="grid gap-2 md:grid-cols-3">
          {#each ranked.slice(0, LEADERS) as opt (opt.proposed_time)}
            {@const mine = isMine(opt)}
            {@const local = localTime(opt)}
            <div
              data-leader
              class="flex flex-col gap-2 rounded-xl border p-3 {isLeading(opt)
                ? 'border-amber-500/60 bg-amber-500/10'
                : 'border-border bg-background/60'}"
            >
              <div class="flex items-start justify-between gap-2">
                <div>
                  <p class="flex items-center gap-1.5 text-sm font-bold">
                    {#if isLeading(opt)}
                      <CrownIcon class="size-4 text-amber-600 dark:text-amber-400" />
                    {/if}
                    {slotLabel(opt.proposed_time)}
                  </p>
                  {#if local}
                    <p class="text-[11px] text-muted-foreground">你的时间 {local}</p>
                  {/if}
                </div>
                <span class="whitespace-nowrap text-sm font-bold">{opt.count} 票</span>
              </div>
              <div class="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  class="h-full rounded-full {isLeading(opt) ? 'bg-amber-500' : 'bg-primary'}"
                  style="width: {(opt.count / voterTotal) * 100}%"
                ></div>
              </div>
              <div class="mt-auto flex items-end justify-between gap-2">
                <p class="line-clamp-2 min-w-0 text-[11px] text-muted-foreground" title={names(opt).join("、")}>
                  {names(opt).join("、")}
                </p>
                <Button
                  size="sm"
                  variant={mine ? "default" : "outline"}
                  disabled={pending !== null}
                  aria-pressed={mine}
                  onclick={() => toggle(opt.proposed_time, mine)}
                  class="h-7 shrink-0 cursor-pointer text-[11px]"
                >
                  {#if mine}<CheckIcon class="size-3" />已投{:else}我也能来{/if}
                </Button>
              </div>
            </div>
          {/each}
        </div>
      </section>
    {/if}

    <!-- My votes -->
    {#if playerId}
      <p class="text-xs text-muted-foreground" data-my-votes>
        {#if mySlots.length > 0}
          <span class="font-bold text-foreground">你投了 {mySlots.length} 个时间：</span>
          {mySlots.map((opt) => slotLabel(opt.proposed_time)).join("、")}
        {:else}
          你还没有投接下来的时间。
        {/if}
      </p>
    {/if}

    <!-- Calendar -->
    <section class="space-y-2" aria-label="全部时间">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-1">
          <Button size="sm" variant="outline" disabled={page === 0} onclick={() => (page -= 1)} aria-label="前几周" class="h-7 cursor-pointer px-2">‹</Button>
          <span class="min-w-28 text-center font-mono text-xs font-medium">{rangeLabel}</span>
          <Button size="sm" variant="outline" onclick={() => (page += 1)} aria-label="后几周" class="h-7 cursor-pointer px-2">›</Button>
          <span class="ml-1 text-[11px] text-muted-foreground">北京时间</span>
        </div>
        <Button size="sm" variant="outline" onclick={onpropose} class="h-7 cursor-pointer text-[11px]">
          提议别的时间
        </Button>
      </div>

      <div class="hidden overflow-hidden rounded-xl border border-border md:block">
        <div class="grid grid-cols-7 gap-px bg-border">
          {#each ["一", "二", "三", "四", "五", "六", "日"] as label (label)}
            <div class="bg-muted py-1.5 text-center text-[11px] font-medium text-muted-foreground">{label}</div>
          {/each}
          {#each weeks.flat() as day, index (day.iso)}
            <div class="min-w-0 p-1.5 {day.past ? 'bg-muted' : 'min-h-20 bg-card'}">
              <div class="flex h-6 items-center justify-between">
                <span
                  class="font-mono text-[11px] {day.today
                    ? 'rounded bg-primary px-1.5 font-bold text-primary-foreground'
                    : day.past
                      ? 'text-muted-foreground/60'
                      : day.rest
                        ? 'font-bold text-foreground'
                        : 'text-muted-foreground'}"
                >
                  {index === 0 || day.day === 1 ? `${day.month}/${day.day}` : day.day}{day.today ? " 今天" : ""}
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
        {#each phoneDays as day (day.iso)}
          <div class="flex items-start gap-2 p-2">
            <div class="w-12 shrink-0 pt-1 text-[11px] leading-tight">
              <p class="font-mono text-xs font-bold {day.today ? 'text-primary' : ''}">{shortDate(day.iso)}</p>
              <p class={day.rest ? "font-bold" : "text-muted-foreground"}>
                {day.today ? "今天" : weekdayLabel(day.iso)}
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
            class="min-h-10 w-full cursor-pointer text-xs font-bold text-primary"
          >
            再显示 {openDays.length - phoneDays.length} 天
          </button>
        {/if}
      </div>

      {#if pastVoted.length > 0}
        <details class="text-[11px] text-muted-foreground">
          <summary class="cursor-pointer">已经过去的 {pastVoted.length} 个时间（不再计入）</summary>
          <ul class="mt-1.5 space-y-0.5 pl-3">
            {#each pastVoted as opt (opt.proposed_time)}
              <li>{slotLabel(opt.proposed_time)}：{names(opt).join("、")}</li>
            {/each}
          </ul>
        </details>
      {/if}
    </section>

    {#if quickPick}
      <div class="fixed inset-0 z-30" onclick={() => (quickPick = null)} role="presentation"></div>
      <div
        class="fixed z-40 w-72 rounded-xl border border-border bg-card p-3 shadow-xl"
        style="left: {quickPick.x}px; top: {quickPick.y}px"
      >
        <div class="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
          <span class="font-bold text-foreground">{shortDate(quickPick.iso)} {weekdayLabel(quickPick.iso)} 选择时段</span>
          <button type="button" onclick={() => (quickPick = null)} aria-label="关闭" class="cursor-pointer px-1 hover:text-foreground">×</button>
        </div>
        <div class="grid max-h-52 grid-cols-3 gap-1.5 overflow-y-auto">
          {#each timeSlots as time (time)}
            {@const slot = `${quickPick.iso}T${time}`}
            {@const existing = options.find((opt) => opt.proposed_time === slot)}
            <button
              type="button"
              disabled={slot <= now}
              onclick={() => pick(time)}
              class="rounded border px-1 py-1 text-[11px] transition-colors enabled:cursor-pointer disabled:opacity-40 {existing && isMine(existing)
                ? 'border-primary bg-primary font-bold text-primary-foreground'
                : 'border-border enabled:hover:border-primary enabled:hover:text-primary'}"
            >
              {time}
            </button>
          {/each}
        </div>
        <p class="mt-2 text-[11px] text-muted-foreground">点一个时段就直接投票；已投的再点一次取消。</p>
      </div>
    {/if}
  </Card.Content>
</Card.Root>
