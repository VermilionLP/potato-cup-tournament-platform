<script>
  // 「管理选手」 tab of ParticipantsCard (admins, during registration): the
  // seed table. Drag a row by its handle (or use the arrows) to change the
  // seeds, re-seed automatically (ladder MMR, or the season points
  // leaderboard for 选人仪式 events), shuffle similar seeds, edit a player's
  // profile or remove them. Any manual change switches to manual seeding.
  import { gameModeInfo, vehiclePoolLabel } from "#lib/tournament.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  import TierBadge from "#lib/components/TierBadge.svelte";
  import Flag from "#lib/components/Flag.svelte";
  import GripIcon from "@lucide/svelte/icons/grip-vertical";
  import PencilIcon from "@lucide/svelte/icons/pencil";
  import TrashIcon from "@lucide/svelte/icons/trash-2";
  import SearchIcon from "@lucide/svelte/icons/search";
  import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
  import ShuffleIcon from "@lucide/svelte/icons/shuffle";
  import ChevronUpIcon from "@lucide/svelte/icons/chevron-up";
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";

  let { tournament, seedOrder = [], playerName, onauto, onrandom, onreorder, onedit, onremove } = $props();

  // 选人仪式 events seed by the season points leaderboard (年度积分榜), not the ladder.
  let byPoints = $derived(Boolean(tournament.group_draft_enabled && tournament.playoff_format));
  // Seeds can't change once the 选人仪式 has started (its captains are fixed).
  let locked = $derived(Boolean(byPoints && tournament.group_draft));
  let division = $derived(
    gameModeInfo(tournament.game_mode).code + (vehiclePoolLabel(tournament.vehicle_pool) ? ` ${vehiclePoolLabel(tournament.vehicle_pool)}` : ""),
  );
  let playersById = $derived(new Map((tournament.players || []).map((p) => [p.id, p])));

  let query = $state("");
  let shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const rows = seedOrder.map((id, idx) => ({ id, idx, p: playersById.get(id) }));
    if (!q) return rows;
    return rows.filter((r) => r.id.toLowerCase().includes(q) || (r.p?.display_name || "").toLowerCase().includes(q));
  });
  // Dragging needs the whole list in view.
  let canDrag = $derived(!query.trim() && !locked);

  let dragFrom = $state(/** @type {number | null} */ (null));
  let dragOver = $state(/** @type {number | null} */ (null));

  function moveTo(from, to) {
    if (from === to || from === null || to === null) return;
    const order = [...seedOrder];
    const [id] = order.splice(from, 1);
    order.splice(to, 0, id);
    onreorder?.(order);
  }

  function drop(e, idx) {
    e.preventDefault();
    const from = dragFrom;
    dragFrom = null;
    dragOver = null;
    moveTo(from, idx);
  }

  async function remove(id) {
    if (!(await askConfirm(`把 ${playerName(id)} 从这场赛事中移出？`, { danger: true }))) return;
    onremove?.(id);
  }
</script>

<div class="space-y-4">
  <div class="space-y-1.5">
    <div class="flex flex-wrap items-center gap-2">
      <Badge variant="outline" class="text-label px-1.5 py-0 uppercase tracking-wider
        {tournament.seed_mode === 'manual' ? 'border-amber-500/30 bg-amber-500/10 text-amber-500' : 'border-primary/30 bg-primary/10 text-brand-ink'}">
        {tournament.seed_mode === "manual" ? "手动模式" : byPoints ? "自动按年度积分榜排序" : "自动按天梯排序"}
      </Badge>
      <span class="text-small text-muted-foreground">
        {#if byPoints}
          年度积分榜（本场赛季、同类型）靠前的在前，前 4 名当 A–D 组种子；没有积分的按天梯排在后面。
        {:else}
          按 {division} 分榜 MMR，高种子在前，轮空优先给高种子；没有该分榜对局的选手排在最后。
        {/if}
      </span>
    </div>
    {#if locked}
      <p class="text-small text-amber-600 dark:text-amber-400">选人仪式已经开始，种子不能再改（重新开始选人时才会按新的种子确定各组种子）。</p>
    {/if}
  </div>

  <div class="flex flex-wrap items-center gap-2">
    <label class="relative min-w-40 flex-1 sm:max-w-64">
      <span class="sr-only">搜索选手</span>
      <input class="field w-full pr-8" placeholder="搜索选手" bind:value={query} />
      <SearchIcon class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </label>
    <div class="ml-auto flex flex-wrap items-center gap-2">
      <Button variant="outline" size="sm" onclick={onauto} disabled={locked} class="gap-1">
        <RefreshCwIcon class="size-3.5" />
        {byPoints ? "按年度积分榜重排" : "按天梯分重排"}
      </Button>
      {#if !byPoints}
        <Button variant="outline" size="sm" onclick={onrandom} class="gap-1" title="只打乱 MMR 相近的选手，前 2 / 后 2 名不动">
          <ShuffleIcon class="size-3.5" />
          随机微调
        </Button>
      {/if}
    </div>
  </div>

  <div class="overflow-hidden rounded-xl border border-border">
    <div class="grid grid-cols-[2.75rem_1fr_auto] items-center gap-2 bg-muted/60 px-3 py-2 text-small font-semibold text-muted-foreground sm:grid-cols-[2.75rem_1fr_9rem_auto]">
      <span>种子</span>
      <span>选手</span>
      <span class="hidden sm:block">天梯</span>
      <span class="w-24 text-right">操作</span>
    </div>
    <ol class="max-h-120 divide-y divide-border overflow-y-auto">
      {#each shown as { id, idx, p } (id)}
        <li
          class="grid grid-cols-[2.75rem_1fr_auto] items-center gap-2 px-3 py-1.5 text-xs transition-colors sm:grid-cols-[2.75rem_1fr_9rem_auto]
            {dragFrom === idx ? 'opacity-40' : ''} {dragOver === idx && dragFrom !== idx ? (dragFrom !== null && dragFrom < idx ? 'border-b-2 border-b-primary' : 'border-t-2 border-t-primary') : ''} hover:bg-muted/30"
          draggable={canDrag}
          ondragstart={(e) => {
            dragFrom = idx;
            e.dataTransfer?.setData("text/plain", id);
            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
          }}
          ondragover={(e) => {
            if (dragFrom === null) return;
            e.preventDefault();
            dragOver = idx;
          }}
          ondragleave={() => {
            if (dragOver === idx) dragOver = null;
          }}
          ondrop={(e) => drop(e, idx)}
          ondragend={() => {
            dragFrom = null;
            dragOver = null;
          }}
        >
          <span class="flex items-center gap-1">
            <GripIcon class="size-3.5 shrink-0 {canDrag ? 'cursor-grab text-muted-foreground' : 'text-muted-foreground/30'}" />
            <span class="num font-bold text-amber-500">{idx + 1}</span>
          </span>
          <span class="flex min-w-0 items-center gap-2">
            <Flag code={p?.flag} size={14} />
            <a href="/player/{encodeURIComponent(id)}" title={p?.display_name || id} class="truncate font-semibold hover:text-brand-ink hover:underline" data-no-i18n>{playerName(id)}</a>
          </span>
          <span class="hidden items-center gap-1.5 sm:flex">
            <TierBadge tier={p?.ladder_tier} className="text-small" />
            {#if p?.ladder_games}
              <span class="num text-small text-muted-foreground">{p.ladder_mmr}</span>
            {/if}
            {#if p?.ladder_active === false}
              <span class="text-small text-amber-500/80">不活跃</span>
            {/if}
          </span>
          <span class="flex w-24 items-center justify-end">
            <Button variant="ghost" size="icon-xs" title="上移" disabled={!canDrag || idx === 0} onclick={() => moveTo(idx, idx - 1)}>
              <ChevronUpIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="下移" disabled={!canDrag || idx === seedOrder.length - 1} onclick={() => moveTo(idx, idx + 1)}>
              <ChevronDownIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="编辑选手资料" onclick={() => p && onedit?.(p)}>
              <PencilIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="注销此选手" disabled={locked} onclick={() => remove(id)} class="hover:text-red-600 dark:hover:text-red-400">
              <TrashIcon class="size-3.5" />
            </Button>
          </span>
        </li>
      {/each}
    </ol>
    {#if !shown.length}
      <EmptyState compact title={query.trim() ? "没有找到选手" : "暂无选手报名"} />
    {/if}
  </div>
  {#if canDrag && seedOrder.length > 1}
    <p class="text-small text-muted-foreground">拖动左边的把手调整种子顺序，调整后切换为手动模式。</p>
  {/if}
</div>
