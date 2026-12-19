<script>
  // The Discord ranked ladder (天梯赛) on the ladder page: the running
  // period, today's vehicle and the next days (one vehicle a day, Beijing
  // time, @potato-cup/shared/ladder-season.js), the rewards, how to play on
  // Discord and the latest ladder matches. Admins set periods up in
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
  import { slotImage } from "#lib/vehicles/wt-units.js";
  import { GAME_MODES, VEHICLE_POOLS } from "#lib/event/tournament.js";
  import CalendarClockIcon from "@lucide/svelte/icons/calendar-clock";
  import SettingsIcon from "@lucide/svelte/icons/settings";

  let { ondivision = undefined } = $props();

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
  let played = $derived((data?.matches || []).filter((m) => m.status === "completed").slice(0, 5));

  async function load() {
    try {
      data = (await API.getLadderSeason())?.data || null;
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
              <button type="button" class="contents" onclick={() => ondivision?.(period.game_mode, period.vehicle_pool)} title="查看这个分榜">
                <Badge variant="outline" class="text-xs font-bold border-primary/40 text-brand-ink">{division}</Badge>
              </button>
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

      <div class="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div class="space-y-3">
          {#if data.vehicle}
            <div class="flex items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
              {#if data.vehicle.unit}
                <img src={slotImage(data.vehicle.unit)} alt="" class="h-12 w-auto shrink-0" loading="lazy" />
              {/if}
              <div class="min-w-0">
                <div class="text-small font-semibold text-muted-foreground">今日载具（北京时间 0 点换下一辆）</div>
                <div class="text-title font-bold truncate"><GlyphText text={data.vehicle.name} /></div>
                <div class="text-small text-muted-foreground">
                  {[data.vehicle.nation, data.vehicle.br != null ? `BR ${Number(data.vehicle.br).toFixed(1)}` : ""].filter(Boolean).join(" · ")}
                  {#if data.vehicle.premium}· 高级载具：机器人发不了，要用自己的{/if}
                </div>
              </div>
            </div>
          {/if}
          {#if (data.rotation || []).length > 1}
            <div>
              <div class="mb-1 flex items-center gap-1.5 text-small font-semibold text-muted-foreground"><CalendarClockIcon class="h-3.5 w-3.5" />接下来几天</div>
              <ul class="grid grid-cols-2 gap-x-4 gap-y-0.5 text-small">
                {#each data.rotation.slice(1) as r (r.date)}
                  <li class="flex gap-2 min-w-0"><span class="num text-muted-foreground shrink-0">{shortDay(r.date)}</span><span class="truncate"><GlyphText text={r.vehicle.name} /></span></li>
                {/each}
              </ul>
            </div>
          {/if}
        </div>

        <div class="space-y-3 text-small">
          <div>
            <div class="mb-1 font-semibold text-muted-foreground">怎么打</div>
            <p>
              在 Discord 发送 <code class="rounded bg-muted px-1">/queue</code> 发起排位挑战（BO5，用今日载具），第一个点 Accept 的人和你打，机器人自动在游戏里开房并邀请双方；打完用
              <code class="rounded bg-muted px-1">/report 3:1</code> 报分（自己的比分在前）。<code class="rounded bg-muted px-1">/practice</code> 开练习房：不计分、无限重生。QQ 群里 @土豆杯机器人 发送「排位」「接受 12」「练习」也一样，和 Discord 是同一个挑战池。要先在个人资料「关联账号」绑定游戏账号。
            </p>
          </div>
          {#if period.rewards}
            <div>
              <div class="mb-1 font-semibold text-muted-foreground">赛期奖励</div>
              <p class="whitespace-pre-line">{period.rewards}</p>
            </div>
          {/if}
        </div>
      </div>

      {#if played.length}
        <div>
          <div class="mb-1 text-small font-semibold text-muted-foreground">最近的天梯赛对局</div>
          <ul class="space-y-0.5 text-small">
            {#each played as m (m.id)}
              <li class="flex flex-wrap items-center gap-x-2">
                <span class={m.winner_id === m.player1_id ? "font-bold" : ""}>{m.player1_id}</span>
                <span class="num font-bold">{m.score1} : {m.score2}</span>
                <span class={m.winner_id === m.player2_id ? "font-bold" : ""}>{m.player2_id}</span>
                {#if m.vehicle?.name}<span class="text-muted-foreground">· <GlyphText text={m.vehicle.name} /></span>{/if}
              </li>
            {/each}
          </ul>
        </div>
      {/if}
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
