<script>
  // 天梯赛 (排行 tab): the Discord / QQ ranked ladder's periods. The running
  // period's card (today's vehicle, how to play, rewards) on top, then the
  // picked period's table (wins, losses, games) and every match of it
  // (GET /ladder/periods, /ladder/periods/:id; apps/api/lib/ladder-queue.js).
  // Names, flags and current MMR come from the period's division ladder.
  // Admins can call off a match with no result yet (关闭比赛: closes its
  // lobby, deletes it, no MMR; DELETE /ladder/matches/:id).
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";
  import { page } from "$app/state";
  import { replaceState } from "$app/navigation";
  import { API } from "#lib/api.js";
  import { formatInZone } from "#lib/datetime.js";
  import { slotImage } from "#lib/vehicles/wt-units.js";
  import { GAME_MODES, VEHICLE_POOLS } from "#lib/event/tournament.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import PageHeader from "#lib/components/common/PageHeader.svelte";
  import RankingTabs from "#lib/components/rankings/RankingTabs.svelte";
  import PageSkeleton from "#lib/components/common/PageSkeleton.svelte";
  import Flag from "#lib/components/common/Flag.svelte";
  import GlyphText from "#lib/components/common/GlyphText.svelte";
  import TierBadge from "#lib/components/common/TierBadge.svelte";
  import LadderSeasonCard from "#lib/components/ladder/LadderSeasonCard.svelte";
  import * as Card from "#lib/components/ui/card/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  import { FilterBar, FilterGroup } from "#lib/components/ui/filter-group/index.js";
  import SwordsIcon from "@lucide/svelte/icons/swords";
  import ListOrderedIcon from "@lucide/svelte/icons/list-ordered";
  import HistoryIcon from "@lucide/svelte/icons/history";
  import XCircleIcon from "@lucide/svelte/icons/circle-x";

  const STEP = 30;

  let periods = $state([]);
  let periodId = $state(null);
  let record = $state(null);
  let people = $state(new Map());
  let loading = $state(true);
  let shown = $state(STEP);
  let isAdmin = $derived(!!userState.adminToken);
  let cancelling = $state(null);

  /** Today in Beijing, "2026-12-20" (periods run on Beijing dates). */
  const beijingToday = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
  let runningId = $derived(periods.find((p) => p.starts_on <= beijingToday() && beijingToday() <= p.ends_on)?.id ?? null);
  let period = $derived(record?.period || null);
  let division = $derived(
    period
      ? [GAME_MODES.find((m) => m.id === period.game_mode)?.code, VEHICLE_POOLS.find((p) => p.id === period.vehicle_pool)?.name].filter(Boolean).join(" ")
      : "",
  );
  let matches = $derived(record?.matches || []);
  let standings = $derived(record?.standings || []);

  onMount(async () => {
    try {
      periods = (await API.getLadderPeriods())?.data || [];
    } catch (e) {
      toast.error("加载天梯赛期失败: " + e.message);
    }
    const asked = Number(page.url.searchParams.get("period"));
    const today = beijingToday();
    // The asked period, else the running one, else the newest that has begun, else the newest.
    periodId =
      periods.find((p) => p.id === asked)?.id ??
      runningId ??
      periods.find((p) => p.starts_on <= today)?.id ??
      periods[0]?.id ??
      null;
    await load();
  });

  async function load() {
    if (!periodId) {
      loading = false;
      return;
    }
    loading = true;
    try {
      record = (await API.getLadderPeriod(periodId))?.data || null;
      shown = STEP;
      const ladder = await API.getLadder({ includeInactive: true, mode: record?.period?.game_mode, pool: record?.period?.vehicle_pool });
      people = new Map((ladder?.players || []).map((p) => [p.id, p]));
    } catch (e) {
      toast.error("加载天梯赛记录失败: " + e.message);
    } finally {
      loading = false;
    }
  }

  async function pickPeriod(id) {
    if (id === periodId) return;
    periodId = id;
    const url = new URL(page.url.href);
    url.searchParams.set("period", String(id));
    replaceState(url, {});
    await load();
  }

  /** Admins: calls off a ladder match that has no result yet. */
  async function cancelMatch(m) {
    const ok = await askConfirm(`关闭 ${nameOf(m.player1_id)} vs ${nameOf(m.player2_id)} 这场天梯比赛？游戏里的房间会被关掉，比赛会删除，不计分、不影响天梯分，双方可以重新发起排位。`, { danger: true, confirmText: "关闭比赛" });
    if (!ok) return;
    cancelling = m.id;
    try {
      const res = (await API.cancelLadderMatch(m.id))?.data;
      toast.success(res?.lobby_closed ? "已关闭比赛和游戏里的房间" : "已关闭比赛");
      await load();
    } catch (e) {
      toast.error("关闭比赛失败: " + e.message);
    } finally {
      cancelling = null;
    }
  }

  const nameOf = (id) => people.get(id)?.display_name || id;
  const decided = (m) => (m.status === "completed" || m.status === "walkover") && m.winner_id;
  const pct = (r) => (r.played ? `${Math.round((r.wins / r.played) * 100)}%` : "—");
  const diff = (r) => {
    const d = r.games_won - r.games_lost;
    return d > 0 ? `+${d}` : String(d);
  };
  const shortDay = (iso) => {
    const [, m, d] = String(iso || "").split("-").map(Number);
    return m ? `${m}/${d}` : "";
  };
  const when = (d) => (d ? formatInZone(new Date(d)) : "");
  const RANK = { 1: "text-amber-600 dark:text-amber-400", 2: "text-zinc-400", 3: "text-amber-700" };
</script>

<svelte:head><title>天梯赛 · 排行 · Potato Cup</title></svelte:head>

<div class="space-y-6">
  <div class="space-y-3">
    <PageHeader steady title="排行" icon={SwordsIcon} description="天梯赛：在 Discord 和 QQ 群发起 BO5 排位挑战，每一期的战绩和全部对局">
      {#snippet more()}
        <p>管理员定好每一期的模式和载具循环，每天北京时间 0 点换下一辆载具。在 Discord 用 /queue、在 QQ 群用「排位」发起挑战，第一个接受的人和你打。天梯赛和锦标赛共用同一个分榜的天梯分。</p>
        <p>本期战绩按胜场排序，胜场相同看胜率，再看小局净胜。期末奖励由管理员决定。</p>
      {/snippet}
    </PageHeader>
    <RankingTabs />
    {#if periods.length > 1}
      <FilterBar>
        <FilterGroup
          label="赛期"
          value={periodId}
          onpick={pickPeriod}
          options={periods.map((p) => ({ id: p.id, label: p.id === runningId ? `${p.name}（进行中）` : p.name, title: `${p.starts_on} – ${p.ends_on}` }))}
        />
      </FilterBar>
    {/if}
  </div>

  {#if !periodId || periodId === runningId}
    <LadderSeasonCard />
  {/if}

  {#if loading}
    <PageSkeleton kind="table" label="加载中..." rows={8} />
  {:else if !periods.length}
    <EmptyState title="还没有天梯赛期" hint="管理员设置好第一期后，这里会列出每一期的战绩和全部对局。" />
  {:else if record}
    {#if periodId !== runningId}
      <div class="flex flex-wrap items-center gap-2">
        <h2 class="text-heading font-bold">天梯赛 · {period.name}</h2>
        {#if division}<Badge variant="outline" class="text-xs font-bold border-primary/40 text-brand-ink">{division}</Badge>{/if}
        <span class="text-small text-muted-foreground">{shortDay(period.starts_on)} – {shortDay(period.ends_on)}（北京时间）</span>
      </div>
      {#if period.rewards}
        <p class="text-small text-muted-foreground whitespace-pre-line">赛期奖励：{period.rewards}</p>
      {/if}
    {/if}

    {#if !matches.length}
      <EmptyState title="这一期还没有对局" hint="在 Discord 发送 /queue 或在 QQ 群 @土豆杯机器人 发送「排位」，打完的对局会出现在这里。" />
    {:else}
      <Card.Root class="bg-card/60">
        <Card.Header class="flex flex-row items-center gap-2 space-y-0 p-4 pb-3 sm:p-5 sm:pb-3">
          <ListOrderedIcon class="h-4 w-4 text-brand-ink" />
          <Card.Title class="text-base font-bold">本期战绩</Card.Title>
          <span class="text-small text-muted-foreground">{standings.length} 人</span>
        </Card.Header>
        <Card.Content class="p-0">
          <div class="overflow-x-auto">
            <table class="w-full text-left border-collapse text-xs">
              <thead>
                <tr class="text-label uppercase tracking-wider text-muted-foreground bg-muted/20">
                  <th class="py-2.5 px-3 text-center w-10">#</th>
                  <th class="py-2.5 px-3">选手</th>
                  <th class="py-2.5 px-2 text-center">胜 - 负</th>
                  <th class="py-2.5 px-2 text-center">胜率</th>
                  <th class="py-2.5 px-2 text-center" title="赢的小局 - 输的小局">小局</th>
                  <th class="py-2.5 px-2 text-center hidden sm:table-cell" title="这个分榜现在的天梯分">MMR</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border/60">
                {#each standings as r, i (r.player_id)}
                  {@const p = people.get(r.player_id)}
                  <tr class="hover:bg-muted/20 {userState.id === r.player_id ? 'bg-primary/5' : ''}">
                    <td class="py-2.5 px-3 text-center num font-bold {RANK[i + 1] || 'text-muted-foreground'}">{i + 1}</td>
                    <td class="py-2.5 px-3 font-semibold max-w-52">
                      <div class="flex items-center gap-1.5 min-w-0">
                        {#if p?.flag}<Flag code={p.flag} size={18} />{/if}
                        <a href="/player/{encodeURIComponent(r.player_id)}" class="truncate hover:underline">{nameOf(r.player_id)}</a>
                      </div>
                    </td>
                    <td class="py-2.5 px-2 text-center num"><span class="font-bold text-emerald-600 dark:text-emerald-400">{r.wins}</span> - <span class="text-rose-600 dark:text-rose-400">{r.losses}</span></td>
                    <td class="py-2.5 px-2 text-center num">{pct(r)}</td>
                    <td class="py-2.5 px-2 text-center num text-muted-foreground">{r.games_won}:{r.games_lost} <span class="opacity-70">({diff(r)})</span></td>
                    <td class="py-2.5 px-2 text-center hidden sm:table-cell">
                      {#if p}
                        <span class="inline-flex items-center gap-1.5"><span class="num font-bold">{p.mmr}</span><TierBadge tier={p.tier} /></span>
                      {:else}
                        <span class="text-muted-foreground">—</span>
                      {/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </Card.Content>
      </Card.Root>

      <Card.Root class="bg-card/60">
        <Card.Header class="flex flex-row items-center gap-2 space-y-0 p-4 pb-3 sm:p-5 sm:pb-3">
          <HistoryIcon class="h-4 w-4 text-brand-ink" />
          <Card.Title class="text-base font-bold">全部对局</Card.Title>
          <span class="text-small text-muted-foreground">{matches.length} 场</span>
        </Card.Header>
        <Card.Content class="p-0">
          <ul class="divide-y divide-border/60">
            {#each matches.slice(0, shown) as m (m.id)}
              {@const done = decided(m)}
              <!-- Phones: date and vehicle on one line, the players under it; wider: one row. -->
              <li class="px-3 py-2.5 sm:flex sm:items-center sm:gap-3 sm:px-5 text-small">
                <div class="flex items-center justify-between gap-2 text-muted-foreground sm:contents">
                  <span class="num shrink-0 sm:w-36">{when(m.created_at)}</span>
                  {#if m.vehicle?.name}
                    <span class="flex min-w-0 items-center gap-1.5 sm:order-last sm:w-56 sm:shrink-0">
                      {#if m.vehicle.unit}<img src={slotImage(m.vehicle.unit)} alt="" class="h-6 w-auto shrink-0" loading="lazy" />{/if}
                      <span class="truncate"><GlyphText text={m.vehicle.name} /></span>
                    </span>
                  {/if}
                </div>
                <div class="mt-1 grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:mt-0 sm:flex">
                  <a href="/player/{encodeURIComponent(m.player1_id)}" class="truncate text-right hover:underline {done && m.winner_id === m.player1_id ? 'font-bold' : 'text-muted-foreground'}">{nameOf(m.player1_id)}</a>
                  {#if done}
                    <span class="num shrink-0 rounded bg-muted px-1.5 font-bold">{m.score1} : {m.score2}</span>
                  {:else}
                    <Badge variant="outline" class="shrink-0 text-xs">{m.status === "cancelled" ? "已取消" : "进行中"}</Badge>
                  {/if}
                  <a href="/player/{encodeURIComponent(m.player2_id)}" class="truncate hover:underline {done && m.winner_id === m.player2_id ? 'font-bold' : 'text-muted-foreground'}">{nameOf(m.player2_id)}</a>
                </div>
                {#if isAdmin && m.status === "pending"}
                  <button
                    type="button"
                    onclick={() => cancelMatch(m)}
                    disabled={cancelling === m.id}
                    class="mt-1 inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-rose-600 hover:bg-rose-500/10 disabled:opacity-50 sm:order-last sm:mt-0 dark:text-rose-400"
                    title="比赛卡住了或不打了：关掉房间、删除比赛，不计分"
                  >
                    <XCircleIcon class="h-3.5 w-3.5" />关闭比赛
                  </button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if matches.length > shown}
            <div class="flex items-center justify-center gap-3 border-t border-border/60 px-3 py-2.5 text-xs">
              <span class="text-muted-foreground">显示 {shown} / {matches.length} 场</span>
              <button type="button" onclick={() => (shown += STEP)} class="font-semibold text-brand-ink hover:underline cursor-pointer">再显示 {Math.min(STEP, matches.length - shown)} 场</button>
            </div>
          {/if}
        </Card.Content>
      </Card.Root>
    {/if}
  {/if}
</div>
