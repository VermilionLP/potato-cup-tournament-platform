<script>
  // "奖金与积分": Golden Eagles (金鹰币) and points per placing, from the
  // event's points table (#lib/ranking/points.js), and the season
  // leaderboard the points count for.
  import { placeName, prizeTotal } from "#lib/ranking/points.js";

  let { tournament } = $props();
  let rows = $derived(tournament?.points_table || []);
  let total = $derived(prizeTotal(rows));
</script>

{#if rows.length}
  <section class="space-y-2 rounded-xl border border-border bg-card p-5">
    <h2 class="flex items-baseline justify-between text-heading font-bold">
      <span>奖金与积分</span>
      {#if total}<span class="text-small font-semibold text-muted-foreground">奖金池 {total} 金鹰币</span>{/if}
    </h2>
    <div class="text-small">
      {#each rows as r (r.from)}
        <div class="flex items-center justify-between py-1">
          <span class="font-semibold">{placeName(r)}</span>
          <span class="flex items-center gap-3">
            {#if r.prize}<span class="num font-bold">{r.prize} 金鹰币</span>{/if}
            <span class="num min-w-14 text-right text-muted-foreground">{r.points} 积分</span>
          </span>
        </div>
      {/each}
    </div>
    {#if tournament.points_season}
      <a href="/points?season={tournament.points_season}&pool={tournament.vehicle_pool}" class="inline-block text-small text-muted-foreground hover:text-brand-ink hover:underline" title="年度积分榜">
        <span>计入 {tournament.points_season} 积分榜</span>{#if !tournament.event_kind}<span>{tournament.points_kind === "monthly" ? "（大型赛事）" : "（周赛）"}</span>{/if}{#if tournament.points_invite}<span>· 冠军直邀</span>{/if}
      </a>
    {/if}
  </section>
{/if}
