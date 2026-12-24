<script>
  import {
    countdown,
    formatInZone,
    offsetLabel,
    SOURCE_LABEL,
    SOURCE_OFFSET_MINUTES,
    SOURCE_TIME_ZONE,
    toInstant,
    viewerTimeZone,
    zoneOffsetMinutes,
  } from "#lib/datetime.js";

  // value: stored match time (Beijing time); status: tournament status;
  // checkinAt: when check-in opens (ISO), shown in the viewer's time zone.
  let { value = "", status = "", checkinAt = "", actions = undefined } = $props();

  const instant = $derived(toInstant(value));
  const zone = viewerTimeZone();
  let now = $state(new Date());

  const viewerOffset = $derived(instant ? zoneOffsetMinutes(instant, zone) : SOURCE_OFFSET_MINUTES);
  const differs = $derived(viewerOffset !== SOURCE_OFFSET_MINUTES);
  const showCountdown = $derived(Boolean(instant) && status !== "completed");
  const clock = $derived(instant ? countdown(instant, now) : null);

  // While a countdown is shown: tick every second in the last hour,
  // otherwise every half minute (the text shows minutes at most).
  let soon = $derived(Boolean(clock?.soon));
  $effect(() => {
    if (!showCountdown) return;
    const timer = setInterval(() => (now = new Date()), soon ? 1000 : 30_000);
    return () => clearInterval(timer);
  });
  let checkinInstant = $derived(checkinAt ? new Date(checkinAt) : null);
</script>

<div class="flex max-w-full flex-wrap items-baseline gap-x-4 gap-y-1 text-body">
  {#if instant}
    <span class="font-bold text-foreground">
      <span class="num">{formatInZone(instant, zone)}</span>
      {#if differs}<span class="ml-1 text-small font-normal text-muted-foreground">你的时间 · {offsetLabel(viewerOffset)}</span>{:else}<span class="ml-1 text-small font-normal text-muted-foreground">{SOURCE_LABEL}</span>{/if}
    </span>
    {#if differs}
      <span class="text-small text-muted-foreground tabular-nums" title="赛事以北京时间（{SOURCE_TIME_ZONE}）安排">{SOURCE_LABEL} {formatInZone(instant, SOURCE_TIME_ZONE)}</span>
    {/if}
    {#if showCountdown && clock}
      {#if clock.phase === "before"}
        <span class="font-bold tabular-nums {soon ? 'text-live' : 'text-brand-ink'}"><span class="font-normal">距开赛</span> <span>{clock.text}</span></span>
      {:else if status === "in_progress"}
        <span class="font-semibold text-muted-foreground tabular-nums">{clock.text}</span>
      {:else}
        <span class="text-small text-muted-foreground">已过开赛时间</span>
      {/if}
    {/if}
    {#if checkinInstant && !Number.isNaN(checkinInstant.getTime())}
      <span class="text-small text-muted-foreground tabular-nums">签到 {formatInZone(checkinInstant, zone).split(" ").pop()} 开放</span>
    {/if}
  {:else}
    <span class="font-bold text-foreground">比赛时间: {value}</span>
  {/if}
  {@render actions?.()}
</div>
