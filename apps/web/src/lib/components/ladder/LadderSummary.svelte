<script>
  // Ladder summary: players shown, the leader and the viewer's rank.
  import * as Card from "#lib/components/ui/card/index.js";
  import TrendingUpIcon from "@lucide/svelte/icons/trending-up";
  import SwordsIcon from "@lucide/svelte/icons/swords";
  import CrownIcon from "@lucide/svelte/icons/crown";

  let { count = 0, includeInactive = false, topPlayer = null, myRank = null } = $props();
</script>

<!-- Phones: one line, so the board starts on the first screen. -->
<p class="sm:hidden flex flex-wrap items-center gap-x-3 gap-y-0.5 text-small text-muted-foreground">
  <span>{includeInactive ? "已定级" : "活跃"} <b class="num text-foreground">{count}</b> 人</span>
  {#if topPlayer}<span>第一 <b class="text-foreground">{topPlayer.display_name}</b> <span class="num">{topPlayer.mmr}</span></span>{/if}
  <span>我的 <b class="text-foreground">{myRank ? `#${myRank.rank} · ${myRank.mmr}` : "未上榜"}</b></span>
</p>

<div class="hidden sm:grid grid-cols-3 gap-4">
  <Card.Root class="border-border bg-card/40">
    <Card.Content class="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
      <div class="hidden sm:flex w-9 h-9 rounded-xl bg-primary/10 border border-primary/20 items-center justify-center">
        <SwordsIcon class="w-4 h-4 text-brand-ink" />
      </div>
      <div>
        <div class="text-label sm:text-label text-muted-foreground uppercase tracking-wider">{includeInactive ? "已定级选手" : "活跃选手"}</div>
        <div class="text-lg sm:text-xl font-extrabold num">{count}</div>
      </div>
    </Card.Content>
  </Card.Root>
  <Card.Root class="border-border bg-card/40">
    <Card.Content class="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
      <div class="hidden sm:flex w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 items-center justify-center">
        <CrownIcon class="w-4 h-4 text-amber-500" />
      </div>
      <div>
        <div class="text-label sm:text-label text-muted-foreground uppercase tracking-wider">天梯第一</div>
        <div class="text-xs sm:text-sm font-bold truncate max-w-24 sm:max-w-40">
          {topPlayer ? `${topPlayer.display_name} · ${topPlayer.mmr}` : "—"}
        </div>
      </div>
    </Card.Content>
  </Card.Root>
  <Card.Root class="border-border bg-card/40">
    <Card.Content class="p-2.5 sm:p-4 flex items-center gap-2 sm:gap-3">
      <div class="hidden sm:flex w-9 h-9 rounded-xl bg-sky-500/10 border border-sky-500/20 items-center justify-center">
        <TrendingUpIcon class="w-4 h-4 text-sky-600 dark:text-sky-400" />
      </div>
      <div>
        <div class="text-label sm:text-label text-muted-foreground uppercase tracking-wider">我的排名</div>
        <div class="text-xs sm:text-sm font-bold">
          {#if myRank}
            #{myRank.rank} · {myRank.mmr}
          {:else}
            未上榜
          {/if}
        </div>
      </div>
    </Card.Content>
  </Card.Root>
</div>
