<script>
  // 「管理选手」 tab of ParticipantsCard (admins, during registration): the
  // seed table. Drag a row by its handle (or use the arrows) to change the
  // seeds; the 重排种子 menu re-seeds automatically (ladder MMR, or the season
  // points leaderboard 年度积分榜: seed_mode 'points') or shuffles similar
  // seeds; edit a player's profile or remove them (the row's buttons show on
  // hover on wide screens). Any manual change switches to manual seeding.
  import { gameModeInfo, vehiclePoolLabel } from "#lib/event/tournament.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import * as Popover from "#lib/components/ui/popover/index.js";
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  import TierBadge from "#lib/components/common/TierBadge.svelte";
  import Flag from "#lib/components/common/Flag.svelte";
  import GripIcon from "@lucide/svelte/icons/grip-vertical";
  import PencilIcon from "@lucide/svelte/icons/pencil";
  import TrashIcon from "@lucide/svelte/icons/trash-2";
  import SearchIcon from "@lucide/svelte/icons/search";
  import ChevronUpIcon from "@lucide/svelte/icons/chevron-up";
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";

  let { tournament, seedOrder = [], playerName, onauto, onrandom, onreorder, onedit, onremove } = $props();

  // seed_mode 'points': seeded by the season points leaderboard (年度积分榜),
  // e.g. for a draft run by hand in 管理小组; 'auto': by the ladder.
  let byPoints = $derived(tournament.seed_mode === "points");
  let division = $derived(
    gameModeInfo(tournament.game_mode).code + (vehiclePoolLabel(tournament.vehicle_pool) ? ` ${vehiclePoolLabel(tournament.vehicle_pool)}` : ""),
  );
  // The 重排种子 menu; the current way is marked.
  let menuOpen = $state(false);
  let ways = $derived([
    { id: "auto", label: "按天梯分重排", hint: `按 ${division} 分榜 MMR，高种子在前，轮空优先给高种子；没有该分榜对局的选手排在最后。`, run: () => onauto?.("ladder") },
    { id: "points", label: "按年度积分榜重排", hint: "年度积分榜（本场赛季、同类型）靠前的在前；没有积分的按天梯排在后面。新报名的选手也按这个顺序插入。", run: () => onauto?.("points") },
    ...(byPoints ? [] : [{ id: "random", label: "随机微调", hint: "只打乱 MMR 相近的选手，前 2 / 后 2 名不动", run: () => onrandom?.() }]),
  ]);
  let mode = $derived(tournament.seed_mode === "manual" ? "manual" : byPoints ? "points" : "auto");

  let playersById = $derived(new Map((tournament.players || []).map((p) => [p.id, p])));

  let query = $state("");
  let shown = $derived.by(() => {
    const q = query.trim().toLowerCase();
    const rows = seedOrder.map((id, idx) => ({ id, idx, p: playersById.get(id) }));
    if (!q) return rows;
    return rows.filter((r) => r.id.toLowerCase().includes(q) || (r.p?.display_name || "").toLowerCase().includes(q));
  });
  // Dragging needs the whole list in view.
  let canDrag = $derived(!query.trim());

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
  <div class="flex flex-wrap items-center gap-2">
    <label class="relative min-w-40 flex-1 sm:max-w-64">
      <span class="sr-only">搜索选手</span>
      <input class="field w-full pr-8" placeholder="搜索选手" bind:value={query} />
      <SearchIcon class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </label>
    <span class="ml-auto text-small text-muted-foreground">{mode === "manual" ? "手动模式" : byPoints ? "自动按年度积分榜排序" : "自动按天梯排序"}</span>
    <Popover.Root bind:open={menuOpen}>
      <Popover.Trigger class="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-border px-3 text-small font-semibold hover:border-primary/50 hover:text-brand-ink">
        重排种子<ChevronDownIcon class="size-3.5" />
      </Popover.Trigger>
      <Popover.Content align="end" class="w-[min(20rem,calc(100vw-1.5rem))] gap-0 p-1.5">
        {#each ways as w (w.id)}
          <button
            type="button"
            onclick={() => {
              menuOpen = false;
              w.run();
            }}
            class="w-full cursor-pointer rounded-md px-2.5 py-2 text-left hover:bg-muted"
          >
            <span class="block text-body font-bold {mode === w.id ? 'text-brand-ink' : ''}">{w.label}</span>
            <span class="block text-small text-muted-foreground">{w.hint}</span>
          </button>
        {/each}
      </Popover.Content>
    </Popover.Root>
  </div>

  <div class="overflow-hidden">
    <div class="grid grid-cols-[2.75rem_1fr_auto] items-center gap-2 border-b border-border px-1 pb-2 text-small font-semibold text-muted-foreground sm:grid-cols-[2.75rem_1fr_9rem_auto]">
      <span>种子</span>
      <span>选手</span>
      <span class="hidden sm:block">天梯</span>
      <span class="w-24"></span>
    </div>
    <ol class="max-h-120 divide-y divide-border/60 overflow-y-auto">
      {#each shown as { id, idx, p } (id)}
        <li
          class="group grid grid-cols-[2.75rem_1fr_auto] items-center gap-2 px-1 py-1.5 text-xs transition-colors sm:grid-cols-[2.75rem_1fr_9rem_auto]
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
            <span class="num font-bold text-muted-foreground">{idx + 1}</span>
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
          <span class="flex w-24 items-center justify-end transition-opacity pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 pointer-fine:group-focus-within:opacity-100">
            <Button variant="ghost" size="icon-xs" title="上移" disabled={!canDrag || idx === 0} onclick={() => moveTo(idx, idx - 1)}>
              <ChevronUpIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="下移" disabled={!canDrag || idx === seedOrder.length - 1} onclick={() => moveTo(idx, idx + 1)}>
              <ChevronDownIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="编辑选手资料" onclick={() => p && onedit?.(p)}>
              <PencilIcon class="size-3.5" />
            </Button>
            <Button variant="ghost" size="icon-xs" title="注销此选手" onclick={() => remove(id)} class="hover:text-red-600 dark:hover:text-red-400">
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
