<script>
  // Every player's record: search, minimum matches, inactive / unrated
  // toggles and sortable columns (desktop table, mobile list). Clicking a
  // player selects them for the detail card.
  import Flag from "#lib/components/common/Flag.svelte";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import { tierBreakdown } from "#lib/event/tournament.js";
  import { getModeCode, getModeName, modeColors, placeText } from "#lib/ranking/stats-view.js";
  import SearchIcon from "@lucide/svelte/icons/search";
  import TrophyIcon from "@lucide/svelte/icons/trophy";
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
  import { userState } from "#lib/player/user.svelte.js";
  import { PAGE_SIZE, scrollToRow, visibleRows } from "#lib/ranking/expand-row.js";
  import ShowMoreRows from "#lib/components/common/ShowMoreRows.svelte";

  // `detail` (snippet, given the player) opens under the selected row;
  // clicking the row again closes it.
  let { players = [], selected = $bindable(null), detail } = $props();

  const toggle = (p) => (selected = selected?.id === p.id ? null : p);
  let me = $derived(userState.id ? players.find((p) => p.id === userState.id) : null);

  // "我的数据": clear what hides the visitor's own row, open it, scroll to it.
  function showMe() {
    statsSearchQuery = "";
    minMatchesFilter = 0;
    if (me.active === false) showInactive = true;
    if (me.rated === false) showUnrated = true;
    selected = me;
    scrollToRow(me.id);
  }

  let statsSearchQuery = $state("");
  // 0 = all, 2, 5, 10. Starts at 10 so the default win-rate sort isn't led
  // by players with one or two games (the hall of fame uses the same bar).
  let minMatchesFilter = $state(10);
  // Phones fold the filters behind one button.
  let showFilters = $state(false);
  // As on the ladder: hide players with no rated game in the last year, and
  // players with no rated game at all (未定级), unless asked for.
  let showInactive = $state(false);
  let showUnrated = $state(false);

  // Sorting Control
  let statsSortField = $state("match_win_rate");
  let statsSortOrder = $state("desc");

  function handleStatsSort(field) {
    if (statsSortField === field) {
      statsSortOrder = statsSortOrder === "asc" ? "desc" : "asc";
    } else {
      statsSortField = field;
      statsSortOrder = "desc";
    }
  }

  // Derived sorted and filtered statistics list
  let sortedStatsPlayers = $derived.by(() => {
    if (!players) return [];

    const query = statsSearchQuery.toLowerCase().trim();
    const filtered = players.filter(p => {
      const matchesSearch = p.id.toLowerCase().includes(query) ||
             p.display_name.toLowerCase().includes(query) ||
             p.team.toLowerCase().includes(query);
      const meetsMinMatches = minMatchesFilter === 0 || p.matches_played >= minMatchesFilter;
      const meetsActivity = (showInactive || p.active !== false) && (showUnrated || p.rated !== false);
      return matchesSearch && meetsMinMatches && meetsActivity;
    });

    return filtered.sort((a, b) => {
      let valA = a[statsSortField];
      let valB = b[statsSortField];

      if (typeof valA === "string") {
        return statsSortOrder === "asc"
          ? valA.localeCompare(valB)
          : valB.localeCompare(valA);
      }

      return statsSortOrder === "asc" ? valA - valB : valB - valA;
    });
  });

  // The first rows only, until asked for more (search shows everything).
  let limit = $state(PAGE_SIZE);
  let shownStatsPlayers = $derived(
    visibleRows(sortedStatsPlayers, limit, { selectedId: selected?.id, searching: statsSearchQuery.trim() !== "" }),
  );
</script>

<div class="bg-card border border-border rounded-xl shadow-sm overflow-hidden flex flex-col">
  <div class="p-4 border-b border-border/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-muted/5">
    <div>
      <h3 class="text-sm font-bold text-foreground">选手表现总览</h3>
      <p class="hidden sm:block text-small text-muted-foreground mt-0.5">点击选手，在下方展开详细数据</p>
    </div>
    <div class="flex items-center gap-2 flex-wrap sm:flex-nowrap">
      <button type="button" onclick={() => (showFilters = !showFilters)} aria-expanded={showFilters} class="sm:hidden h-7 rounded-md border border-border px-2 text-small font-semibold text-muted-foreground cursor-pointer"><span>筛选</span> · <span>{minMatchesFilter ? `≥ ${minMatchesFilter} 场` : "全部场次"}</span> <span aria-hidden="true">{showFilters ? "▴" : "▾"}</span></button>
      <div class="{showFilters ? 'flex' : 'hidden'} sm:contents w-full flex-wrap items-center gap-2">
      {#if me}
        <button type="button" onclick={showMe} class="h-7 shrink-0 rounded-md border border-primary/40 bg-primary/10 px-2 text-xs font-semibold text-brand-ink hover:bg-primary/20 cursor-pointer">我的数据</button>
      {/if}
      <!-- Min matches filter -->
      <select
        bind:value={minMatchesFilter}
        class="field bg-muted/40 pr-6 cursor-pointer shrink-0"
      >
        <option value={0}>全部场次</option>
        <option value={2}>≥ 2 场</option>
        <option value={5}>≥ 5 场</option>
        <option value={10}>≥ 10 场</option>
      </select>
      <label class="flex items-center gap-1 text-small text-muted-foreground cursor-pointer select-none whitespace-nowrap" title="显示近 365 天没有对局的选手">
        <input type="checkbox" bind:checked={showInactive} class="accent-primary" />
        显示不活跃
      </label>
      <label class="flex items-center gap-1 text-small text-muted-foreground cursor-pointer select-none whitespace-nowrap" title="显示没有任何计分对局的选手">
        <input type="checkbox" bind:checked={showUnrated} class="accent-primary" />
        显示未定级
      </label>
      </div>
      <!-- Search -->
      <div class="relative w-full sm:w-52">
        <SearchIcon class="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-muted-foreground/60" />
        <input
          type="text"
          bind:value={statsSearchQuery}
          placeholder="搜索选手..."
          class="field w-full pl-8 pr-3 bg-muted/40"
        />
      </div>
    </div>
  </div>

  <!-- Table (desktop) -->
  <div class="hidden sm:block overflow-x-auto">
    <table class="w-full text-left border-collapse text-xs">
      <thead>
        <tr class="bg-muted/10 border-b border-border text-muted-foreground text-label uppercase font-bold tracking-wider select-none">
          <th class="py-2.5 px-3 cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors w-36" onclick={() => handleStatsSort("display_name")}>
            <div class="flex items-center gap-1">
              <span>选手</span>
              {#if statsSortField === "display_name"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("main_mode")}>
            <div class="flex items-center justify-center gap-1">
              <span>常玩模式</span>
              {#if statsSortField === "main_mode"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("match_win_rate")}>
            <div class="flex items-center justify-center gap-1">
              <span>胜率 (赛事/单局)</span>
              {#if statsSortField === "match_win_rate"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("matches_won")}>
            <div class="flex items-center justify-center gap-1">
              <span>大场 (W-L)</span>
              {#if statsSortField === "matches_won"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("maps_won")}>
            <div class="flex items-center justify-center gap-1">
              <span>单局 (W-L)</span>
              {#if statsSortField === "maps_won"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("maps_played")}>
            <div class="flex items-center justify-center gap-1">
              <span>局数</span>
              {#if statsSortField === "maps_played"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("tournaments_played")}>
            <div class="flex items-center justify-center gap-1">
              <span>参赛数</span>
              {#if statsSortField === "tournaments_played"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
          <th class="py-2.5 px-2 text-center cursor-pointer hover:bg-muted/20 hover:text-foreground transition-colors" onclick={() => handleStatsSort("honor_score")} title="冠军次数；没有冠军时为最佳名次（不含资格赛）">
            <div class="flex items-center justify-center gap-1">
              <span>冠军 / 最佳</span>
              {#if statsSortField === "honor_score"}
                <span class="text-brand-ink">{statsSortOrder === "asc" ? "▲" : "▼"}</span>
              {/if}
            </div>
          </th>
        </tr>
      </thead>
      <tbody class="divide-y divide-border/60">
        {#each shownStatsPlayers as p (p.id)}
          <tr
            data-row={p.id}
            onclick={() => toggle(p)}
            aria-expanded={selected?.id === p.id}
            class="hover:bg-muted/20 transition-colors cursor-pointer scroll-mt-20 {selected?.id === p.id ? 'bg-primary/5 border-l-2 border-l-primary' : ''} {userState.id === p.id && selected?.id !== p.id ? 'bg-primary/5' : ''}"
          >
            <td class="py-2 px-3 font-semibold max-w-36">
              <div class="flex items-center gap-1 min-w-0">
                 <Flag code={p.flag} size={18} />
                 {#if p.team}
                   <span class="text-small text-muted-foreground font-bold num shrink-0">[{p.team}]</span>
                 {/if}
                 <span class="truncate">{p.display_name}</span>
              </div>
            </td>
            <td class="py-2 px-2 text-center">
              <Badge variant="outline" class="text-label px-1 py-0 uppercase tracking-wider {modeColors(p.main_mode).badge}" title={getModeName(p.main_mode)}>
                {getModeCode(p.main_mode)}
              </Badge>
            </td>
            <td class="py-2 px-2 text-center num font-bold">
              <div class="flex items-center justify-center gap-1">
                <span class="{p.match_win_rate >= 0.6 ? 'text-emerald-500' : p.match_win_rate <= 0.4 ? 'text-rose-500/80' : 'text-foreground'}">
                  {Math.round(p.match_win_rate * 100)}%
                </span>
                <span class="text-muted-foreground font-normal">/</span>
                <span class="text-muted-foreground/80 font-normal">
                  {Math.round(p.map_win_rate * 100)}%
                </span>
              </div>
            </td>
            <td class="py-2 px-2 text-center num text-muted-foreground">
              <span class="font-bold text-foreground">{p.matches_won}</span> - {p.matches_lost}
            </td>
            <td class="py-2 px-2 text-center num text-muted-foreground">
              <span class="font-bold text-foreground">{p.maps_won}</span> - {p.maps_lost}
            </td>
            <td class="py-2 px-2 text-center num font-bold text-muted-foreground">
              {p.maps_played}
            </td>
            <td class="py-2 px-2 text-center num font-bold text-muted-foreground">
              {p.tournaments_played}
            </td>
            <td class="py-2 px-2 text-center whitespace-nowrap">
              {#if p.championships > 0}
                <span class="inline-flex items-center gap-0.5 font-bold text-amber-500" title={tierBreakdown(p.championships_by_tier).map((t) => `${t.name} ×${t.count}`).join(" · ") || `${p.championships} 次冠军`}>
                  <TrophyIcon class="w-3 h-3" />×{p.championships}
                </span>
              {:else if p.best_place}
                <span class="text-small text-muted-foreground" title="最佳名次">{placeText(p.best_place)}</span>
              {:else}
                <span class="text-muted-foreground/50">—</span>
              {/if}
            </td>
          </tr>
          {#if selected?.id === p.id && detail}
            <tr class="bg-muted/10">
              <td colspan="8" class="p-3 cursor-default">{@render detail(p)}</td>
            </tr>
          {/if}
        {/each}
      </tbody>
    </table>
  </div>

  <!-- Mobile player list -->
  <div class="sm:hidden divide-y divide-border/60">
    {#each shownStatsPlayers as p (p.id)}
      <button
        type="button"
        data-row={p.id}
        onclick={() => toggle(p)}
        aria-expanded={selected?.id === p.id}
        class="w-full text-left px-3 py-2.5 flex items-center gap-3 transition-colors cursor-pointer scroll-mt-20
          {selected?.id === p.id ? 'bg-primary/5 border-l-2 border-l-primary' : userState.id === p.id ? 'bg-primary/5' : 'hover:bg-muted/20'}"
      >
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <Flag code={p.flag} size={18} />
            {#if p.team}
              <span class="text-small text-muted-foreground font-bold num shrink-0">[{p.team}]</span>
            {/if}
            <span class="truncate font-semibold text-sm">{p.display_name}</span>
            <Badge variant="outline" class="text-label px-1 py-0 uppercase tracking-wider shrink-0 {modeColors(p.main_mode).badge}" title={getModeName(p.main_mode)}>
              {getModeCode(p.main_mode)}
            </Badge>
          </div>
          <div class="text-small text-muted-foreground mt-1 num truncate">
            {Math.round(p.match_win_rate * 100)}% / {Math.round(p.map_win_rate * 100)}%
            · 大场 {p.matches_won}-{p.matches_lost}
            · 单局 {p.maps_won}-{p.maps_lost}
            · {p.tournaments_played} 届
            {#if p.championships > 0}
              · 🏆 ×{p.championships}
            {:else if p.best_place}
              · 最佳 {placeText(p.best_place)}
            {/if}
          </div>
        </div>
        <div class="text-right shrink-0">
          <div class="num font-black text-sm
            {p.match_win_rate >= 0.6 ? 'text-emerald-500' : p.match_win_rate <= 0.4 ? 'text-rose-500/80' : 'text-foreground'}">
            {Math.round(p.match_win_rate * 100)}%
          </div>
          <div class="text-small text-muted-foreground">胜率</div>
        </div>
        <ChevronDownIcon class="w-4 h-4 shrink-0 text-muted-foreground transition-transform {selected?.id === p.id ? 'rotate-180' : ''}" />
      </button>
      {#if selected?.id === p.id && detail}
        <div class="bg-muted/10 p-2">{@render detail(p)}</div>
      {/if}
    {/each}
  </div>
  {#if sortedStatsPlayers.length === 0}
    <!-- Wide and narrow screens alike; offers to drop the games filter when that is what hides everyone. -->
    <div class="flex flex-col items-center gap-2 py-10 text-center text-xs text-muted-foreground">
      <span class="italic">没有匹配的选手。</span>
      {#if minMatchesFilter}
        <button type="button" onclick={() => (minMatchesFilter = 0)} class="rounded-md border border-border px-2 py-1 font-semibold hover:border-primary/50 hover:text-brand-ink cursor-pointer">显示全部场次</button>
      {/if}
    </div>
  {/if}
  <ShowMoreRows shown={shownStatsPlayers.length} total={sortedStatsPlayers.length} onmore={() => (limit = shownStatsPlayers.length + PAGE_SIZE)} onall={() => (limit = Infinity)} />
</div>
