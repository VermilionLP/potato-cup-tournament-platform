<script>
  // Rounds fired and hits per aircraft of a replay (summary.tracks: shots
  // from the ammunition counts, hitsTaken from the hit effects; see
  // @potato-cup/shared/wrpl.js). The recording player's own ammunition is
  // not updated in a replay, so their rounds fired are unknown. With two
  // aircraft, one's hits are the other's hits taken, which gives a hit rate.
  let { tracks, author = null, highlight = {} } = $props();

  const TEAM_DOT = { 1: "bg-sky-500", 2: "bg-rose-500" };
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);
  const duel = $derived(tracks.length === 2 && tracks.every((t) => t.hitsTaken != null));
  const rows = $derived(
    tracks.map((t, i) => {
      const hits = duel ? tracks[1 - i].hitsTaken : null;
      const rate = hits != null && t.shots ? `${((hits / t.shots) * 100).toFixed(1)}%` : "—";
      const recorder = author?.id != null && t.id === author.id;
      return { t, hits, rate, recorder };
    }),
  );
  const cols = $derived(duel ? "grid-cols-[minmax(0,1fr)_4rem_3.5rem_3.5rem_3.5rem]" : "grid-cols-[minmax(0,1fr)_4rem_3.5rem]");
</script>

<section class="rounded-xl border border-border bg-card/40">
  <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 px-3 py-2">
    <span class="text-sm font-bold text-foreground">开火与命中</span>
    <span class="text-small text-muted-foreground">命中按弹着效果计</span>
  </header>
  <div class="grid {cols} items-center gap-x-1 px-3 py-1 text-label font-bold uppercase tracking-wider text-muted-foreground">
    <span>玩家</span><span class="text-right">开火</span>
    {#if duel}<span class="text-right">命中</span><span class="text-right">命中率</span>{/if}
    <span class="text-right">被命中</span>
  </div>
  <ul class="divide-y divide-border/40">
    {#each rows as { t, hits, rate, recorder } (t.id ?? `s${t.slot}`)}
      <li class="grid {cols} items-center gap-x-1 px-3 py-1.5 text-sm">
        <span class="flex min-w-0 items-center gap-1.5">
          <span class="h-2 w-2 shrink-0 rounded-full {TEAM_DOT[t.team] || 'bg-muted-foreground'}"></span>
          <span class="truncate font-semibold text-foreground">{nameOf(t)}</span>
          {#if recorder}<span class="shrink-0 text-small text-muted-foreground">录制者</span>{/if}
        </span>
        <span class="num text-right">{t.shots ?? "—"}</span>
        {#if duel}<span class="num text-right">{hits}</span><span class="num text-right">{rate}</span>{/if}
        <span class="num text-right">{t.hitsTaken ?? "—"}</span>
      </li>
    {/each}
  </ul>
  <p class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">
    开火是打出去的弹药数（含导弹、火箭）。录制者本人的弹药在录像里不更新，所以读不到；由观战者录的录像里每个人都有。
  </p>
</section>
