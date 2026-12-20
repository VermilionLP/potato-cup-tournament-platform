<script>
  // The Discord ranked ladder (天梯赛) at the top of the /ranked tab: the
  // running period and how far it is, today's vehicle and a strip of the next
  // days' vehicles with pictures (one vehicle a day, Beijing time,
  // @potato-cup/shared/ladder-season.js), how to play in three steps and the
  // rewards. The tab lists the matches below it. Admins set periods up in
  // LadderSeasonDialog (loaded on first open).
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";
  import * as Card from "#lib/components/ui/card/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import GlyphText from "#lib/components/common/GlyphText.svelte";
  import { API } from "#lib/api.js";
  import { lazy } from "#lib/lazy.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { slotImage, nationName } from "#lib/vehicles/wt-units.js";
  import { GAME_MODES, VEHICLE_POOLS } from "#lib/event/tournament.js";
  import CalendarClockIcon from "@lucide/svelte/icons/calendar-clock";
  import TrophyIcon from "@lucide/svelte/icons/trophy";
  import DumbbellIcon from "@lucide/svelte/icons/dumbbell";
  import SettingsIcon from "@lucide/svelte/icons/settings";

  /** onloaded(data): the season view once loaded (the page picks the running period). */
  let { onloaded = undefined } = $props();

  const loadDialog = lazy(() => import("./LadderSeasonDialog.svelte"));
  let Dialog = $state(null);
  let dialogOpen = $state(false);

  let data = $state(null);
  let isAdmin = $derived(!!userState.adminToken);
  let period = $derived(data?.period || null);
  let division = $derived(
    period
      ? [GAME_MODES.find((m) => m.id === period.game_mode)?.code, VEHICLE_POOLS.find((p) => p.id === period.vehicle_pool)?.name].filter(Boolean).join(" ")
      : "",
  );

  async function load() {
    try {
      data = (await API.getLadderSeason())?.data || null;
      onloaded?.(data);
    } catch (e) {
      console.warn("ladder season failed", e);
    }
  }
  onMount(load);

  async function manage() {
    try {
      Dialog = (await loadDialog()).default;
      dialogOpen = true;
    } catch (e) {
      toast.error(`加载失败：${e.message}`);
    }
  }

  /** "12月20日" from "2026-12-20" (Beijing dates). */
  function dayLabel(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    return y ? `${m}月${d}日` : iso || "";
  }
  /** Days since 1970 of a "2026-12-20" date, or null. */
  const dayNo = (iso) => {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    return y ? Date.UTC(y, m - 1, d) / 86400000 : null;
  };
  let totalDays = $derived(period ? dayNo(period.ends_on) - dayNo(period.starts_on) + 1 : 0);
  let dayIndex = $derived(period && data?.today ? Math.min(totalDays, Math.max(1, dayNo(data.today) - dayNo(period.starts_on) + 1)) : 0);
  let daysLeft = $derived(totalDays - dayIndex);
  let upcomingDays = $derived((data?.rotation || []).slice(1, 7));
  /** 明天 for the first coming day, else "12/22". */
  const comingLabel = (iso, i) => (i === 0 ? "明天" : shortDay(iso));
  const shortDay = (iso) => {
    const [, m, d] = String(iso || "").split("-").map(Number);
    return m ? `${m}/${d}` : "";
  };
</script>

{#if period}
  <Card.Root class="border-primary/30 bg-card/60">
    <Card.Content class="p-3 sm:p-5 space-y-4">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="space-y-1">
          <div class="flex flex-wrap items-center gap-2">
            <h2 class="text-heading font-bold">天梯赛 · {period.name}</h2>
            {#if division}
              <a href="/ladder?mode={encodeURIComponent(period.game_mode)}&pool={encodeURIComponent(period.vehicle_pool)}" class="contents" title="查看这个分榜的天梯 MMR">
                <Badge variant="outline" class="text-xs font-bold border-primary/40 text-brand-ink">{division}</Badge>
              </a>
            {/if}
            <Badge variant="outline" class="text-xs">BO5</Badge>
          </div>
          <p class="text-small text-muted-foreground">
            {dayLabel(period.starts_on)} – {dayLabel(period.ends_on)}（北京时间）· 和锦标赛共用这个分榜的天梯分
          </p>
        </div>
        {#if isAdmin}
          <Button size="sm" variant="outline" class="gap-1.5" onclick={manage}><SettingsIcon class="h-4 w-4" />管理赛期</Button>
        {/if}
      </div>

      {#if totalDays > 0}
        <!-- How far the period is. -->
        <div class="flex items-center gap-3 text-small">
          <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
            <div class="h-full rounded-full bg-primary" style="width: {Math.round((dayIndex / totalDays) * 100)}%"></div>
          </div>
          <span class="num shrink-0 font-semibold">第 {dayIndex} / {totalDays} 天</span>
          <span class="shrink-0 text-muted-foreground">{daysLeft > 0 ? `还剩 ${daysLeft} 天` : "今天是最后一天"}</span>
        </div>
      {/if}

      <div class="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,4fr)]">
        <div class="space-y-3">
          {#if data.vehicle}
            <div class="flex items-center gap-4 rounded-xl border border-primary/30 bg-primary/5 p-3 sm:p-4">
              {#if data.vehicle.unit}
                <img src={slotImage(data.vehicle.unit)} alt="" class="h-14 w-auto shrink-0 sm:h-16" loading="lazy" />
              {/if}
              <div class="min-w-0">
                <div class="text-small font-semibold text-brand-ink">今日载具</div>
                <div class="text-title font-bold truncate"><GlyphText text={data.vehicle.name} /></div>
                <div class="flex flex-wrap items-center gap-x-2 text-small text-muted-foreground">
                  {#if data.vehicle.nation}<span>{nationName(data.vehicle.nation)}</span>{/if}
                  {#if data.vehicle.br != null}<span class="num">BR {Number(data.vehicle.br).toFixed(1)}</span>{/if}
                  <span>北京时间 0 点换下一辆</span>
                </div>
                {#if data.vehicle.premium}
                  <div class="mt-1 text-small text-amber-700 dark:text-amber-400">高级载具：机器人发不了，要用自己的</div>
                {/if}
              </div>
            </div>
          {/if}
          {#if upcomingDays.length}
            <!-- The coming days' vehicles. -->
            <div>
              <div class="mb-1.5 flex items-center gap-1.5 text-small font-semibold text-muted-foreground"><CalendarClockIcon class="h-3.5 w-3.5" />接下来几天</div>
              <ul class="grid grid-cols-3 gap-2 sm:grid-cols-6">
                {#each upcomingDays as r, i (r.date)}
                  <li class="flex min-w-0 flex-col items-center gap-1 rounded-lg border border-border bg-background/60 px-1.5 py-2 text-center" title={r.vehicle.name}>
                    <span class="num text-xs font-semibold {i === 0 ? 'text-brand-ink' : 'text-muted-foreground'}">{comingLabel(r.date, i)}</span>
                    {#if r.vehicle.unit}
                      <img src={slotImage(r.vehicle.unit)} alt="" class="h-9 w-auto" loading="lazy" />
                    {:else}
                      <div class="h-9"></div>
                    {/if}
                    <span class="w-full truncate text-xs font-semibold"><GlyphText text={r.vehicle.name} /></span>
                  </li>
                {/each}
              </ul>
            </div>
          {/if}
          {#if period.rewards}
            <div class="flex gap-2 rounded-xl border border-border bg-muted/30 p-3 text-small">
              <TrophyIcon class="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div class="min-w-0">
                <div class="font-semibold">赛期奖励</div>
                <p class="whitespace-pre-line text-muted-foreground">{period.rewards}</p>
              </div>
            </div>
          {/if}
        </div>

        <!-- How to play: three steps, the commands as chips. -->
        <div class="space-y-2 text-small">
          <div class="font-semibold text-muted-foreground">怎么打</div>
          <ol class="space-y-2">
            <li class="flex gap-2.5">
              <span class="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">1</span>
              <div>先在个人资料「关联账号」绑定游戏账号（或填 Statshark ID）</div>
            </li>
            <li class="flex gap-2.5">
              <span class="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">2</span>
              <div class="space-y-1">
                <div>发起挑战，第一个接受的人和你打 BO5，机器人在游戏里开房</div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-muted-foreground">Discord</span><code class="rounded bg-muted px-1.5 py-0.5">/queue</code>
                  <span class="ml-1 text-muted-foreground">QQ 群 @机器人</span><code class="rounded bg-muted px-1.5 py-0.5">排位</code><code class="rounded bg-muted px-1.5 py-0.5">接受 12</code>
                </div>
              </div>
            </li>
            <li class="flex gap-2.5">
              <span class="num flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">3</span>
              <div class="space-y-1">
                <div>打完报分（自己的比分在前），对手确认后计入天梯分</div>
                <div class="flex flex-wrap items-center gap-1.5">
                  <span class="text-muted-foreground">Discord</span><code class="rounded bg-muted px-1.5 py-0.5">/report 3:1</code>
                  <span class="ml-1 text-muted-foreground">QQ</span><code class="rounded bg-muted px-1.5 py-0.5">报分 3:1</code>
                </div>
              </div>
            </li>
          </ol>
          <div class="text-xs text-muted-foreground">
            没收到房间邀请：<code class="rounded bg-muted px-1">/invite</code> 或「重新邀请」；对手没来、一局没打：<code class="rounded bg-muted px-1">/cancelmatch</code> 或「取消比赛」，不计分。房间超时关闭且一局没打会自动取消。
          </div>
          <div class="flex items-start gap-2 border-t border-border/60 pt-2 text-muted-foreground">
            <DumbbellIcon class="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>想先练练：<code class="rounded bg-muted px-1">/practice</code> 或「练习」开练习房，不计分、无限重生。Discord 和 QQ 是同一个挑战池。</span>
          </div>
        </div>
      </div>
    </Card.Content>
  </Card.Root>
{:else if data && isAdmin}
  <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-border p-3 text-small text-muted-foreground">
    <span>
      现在没有进行中的天梯赛期{data.upcoming ? `（下一期「${data.upcoming.name}」${dayLabel(data.upcoming.starts_on)} 开始）` : ""}。设置后选手可以在 Discord 用 /queue、在 QQ 群用「排位」打排位。
    </span>
    <Button size="sm" variant="outline" class="gap-1.5" onclick={manage}><SettingsIcon class="h-4 w-4" />管理赛期</Button>
  </div>
{/if}

{#if Dialog}
  <Dialog bind:open={dialogOpen} periods={data?.periods || []} onsaved={load} />
{/if}
