<script>
  // 「管理小组」 tab of ParticipantsCard for two-stage events (admins, before
  // the start): the groups as the start will make them, like Challonge:
  // admins add and delete groups (two to start with), players are dealt in
  // snake order by seed unless an admin puts them into groups by hand
  // (「分配选手」 or dragging a player onto another group; a draft is run
  // this way, pick by pick); players nobody placed join the smallest
  // group (@potato-cup/shared/group-assign.js). Every change is saved at once
  // (PUT /tournaments/:id/groups) and the bracket preview follows.
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { MAX_GROUP_COUNT, assignedGroupsMessage, deleteGroup, groupsView } from "#lib/group-assign.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import GripVerticalIcon from "@lucide/svelte/icons/grip-vertical";
  import SearchIcon from "@lucide/svelte/icons/search";
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import Flag from "#lib/components/Flag.svelte";
  import WandIcon from "@lucide/svelte/icons/wand-sparkles";
  import PinIcon from "@lucide/svelte/icons/pin";
  import UserPlusIcon from "@lucide/svelte/icons/user-plus";
  import XIcon from "@lucide/svelte/icons/x";
  import PlusIcon from "@lucide/svelte/icons/plus";
  import TrashIcon from "@lucide/svelte/icons/trash-2";

  let { tournament, tid, onreload } = $props();

  let busy = $state(false);
  let players = $derived(tournament?.players || []);
  let byId = $derived(new Map(players.map((p) => [p.id, p])));
  let view = $derived(groupsView(tournament));
  let problem = $derived(assignedGroupsMessage(tournament));
  let editable = $derived(tournament?.status === "registration" || tournament?.status === "voting");
  const nameOf = (id) => byId.get(id)?.display_name || id;

  async function save(groups, done, count = view.count) {
    busy = true;
    try {
      await API.setGroups(tid, { groups, count, rev: tournament?.group_assignment?.rev ?? null });
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
      await onreload?.();
    }
  }

  async function auto() {
    if (!(await askConfirm("清除手动分组，按种子蛇形自动分组？", { danger: true }))) return;
    await save(null, "已改为按种子自动分组");
  }

  // Everyone stays where they are now (automatic players become placed).
  async function pinAll() {
    const groups = {};
    for (const g of view.groups) for (const id of g.members) groups[id] = g.group;
    await save(groups, "已固定当前分组");
  }

  async function addGroup() {
    const label = String.fromCharCode(65 + view.count);
    await save(Object.keys(view.placed).length ? view.placed : null, `已添加 ${label} 组`, view.count + 1);
  }

  async function removeGroup(g) {
    const question = g.members.some((id) => view.placed[id] !== undefined)
      ? `删除 ${g.label} 组？手动分到这一组的选手改为自动分组，后面的组依次前移。`
      : `删除 ${g.label} 组？后面的组依次前移。`;
    if (!(await askConfirm(question, { danger: true }))) return;
    const groups = deleteGroup(view.placed, g.group, view.count);
    await save(Object.keys(groups).length ? groups : null, `已删除 ${g.label} 组`, view.count - 1);
  }

  async function unplace(id) {
    const groups = { ...view.placed };
    delete groups[id];
    await save(groups, `${nameOf(id)} 改为自动分组`);
  }

  // Drag a player onto another group (desktop).
  let dragId = $state(/** @type {string | null} */ (null));
  let dropOn = $state(/** @type {number | null} */ (null));

  async function dropTo(g) {
    const id = dragId;
    dragId = null;
    dropOn = null;
    if (!id || busy || view.groups.find((x) => x.members.includes(id))?.group === g.group) return;
    await save({ ...view.placed, [id]: g.group }, `${nameOf(id)} 分到 ${g.label} 组`);
  }

  // 「分配选手」: pick players for one group (by seed, searchable).
  let assigning = $state(/** @type {any} */ (null));
  let chosen = $state(/** @type {string[]} */ ([]));
  let dialogOpen = $state(false);
  let query = $state("");
  let candidates = $derived.by(() => {
    if (!assigning) return [];
    const q = query.trim().toLowerCase();
    return view.groups
      .filter((g) => g.group !== assigning.group)
      .flatMap((g) => g.members.map((id) => ({ id, from: g, seed: byId.get(id)?.seed ?? Infinity })))
      .filter((c) => !q || nameOf(c.id).toLowerCase().includes(q))
      .sort((a, b) => a.seed - b.seed);
  });

  function openAssign(g) {
    assigning = g;
    chosen = [];
    query = "";
    dialogOpen = true;
  }

  function toggle(id) {
    chosen = chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id];
  }

  async function assign() {
    if (!assigning || !chosen.length) return;
    const groups = { ...view.placed };
    for (const id of chosen) groups[id] = assigning.group;
    dialogOpen = false;
    await save(groups, `已把 ${chosen.length} 名选手分到 ${assigning.label} 组`);
  }
</script>

<div class="space-y-4">
  <div class="flex flex-wrap items-center gap-2">
    <Badge variant="outline" class="text-label px-1.5 py-0 uppercase tracking-wider
      {view.manual ? 'border-amber-500/30 bg-amber-500/10 text-amber-500' : 'border-primary/30 bg-primary/10 text-brand-ink'}">
      {view.manual ? "手动分组" : "按种子自动分组"}
    </Badge>
    <span class="text-small text-muted-foreground">
      <span>{players.length} 人分 {view.count} 组。</span>
      <span>{view.manual ? "没有手动分配的选手按种子补进人数最少的组。" : "按种子蛇形分配（A B C D D C B A …）。"}</span>
      {#if editable}<span>可以把选手拖到另一组，或用「分配选手」挑人（现场选人也在这里操作）。</span>{/if}
    </span>
  </div>

  {#if editable}
    <div class="flex flex-wrap items-center justify-end gap-2">
      <Button variant="outline" size="sm" onclick={auto} disabled={busy || !view.manual} class="gap-1">
        <WandIcon class="size-3.5" /> 按种子自动分组
      </Button>
      <Button variant="outline" size="sm" onclick={pinAll} disabled={busy || players.length < 2} class="gap-1" title="把现在每个人所在的组都固定下来，之后报名的人仍自动补进人数最少的组">
        <PinIcon class="size-3.5" /> 固定当前分组
      </Button>
      <Button variant="outline" size="sm" onclick={addGroup} disabled={busy || view.count >= MAX_GROUP_COUNT} class="gap-1">
        <PlusIcon class="size-3.5" /> 添加小组
      </Button>
    </div>
  {/if}

  {#if problem}
    <p class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-small text-destructive">{problem}</p>
  {/if}

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 {view.count >= 3 ? 'xl:grid-cols-3' : ''}">
    {#each view.groups as g (g.group)}
      <div
        role="list"
        class="min-w-0 rounded-xl border bg-background/40 p-3 transition-colors {dropOn === g.group ? 'border-primary bg-primary/5' : 'border-border'}"
        ondragover={(e) => {
          if (!dragId) return;
          e.preventDefault();
          dropOn = g.group;
        }}
        ondragleave={() => dropOn === g.group && (dropOn = null)}
        ondrop={(e) => {
          e.preventDefault();
          dropTo(g);
        }}
      >
        <div class="mb-2 flex items-baseline gap-2">
          <span class="font-display text-title leading-none">{g.label}</span>
          <span class="text-small text-emerald-600 dark:text-emerald-400">{g.members.length} 人</span>
          {#if editable && view.count > 1}
            <button type="button" class="ml-auto self-center rounded p-1 text-muted-foreground hover:text-destructive disabled:opacity-50" title="删除小组" disabled={busy} onclick={() => removeGroup(g)}>
              <TrashIcon class="size-3.5" />
            </button>
          {/if}
        </div>
        {#if editable}
          <button
            type="button"
            disabled={busy || view.count < 2}
            onclick={() => openAssign(g)}
            class="mb-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-border px-3 py-2 text-small font-semibold text-muted-foreground transition-colors enabled:cursor-pointer enabled:hover:border-primary enabled:hover:text-brand-ink disabled:opacity-50"
          >
            <UserPlusIcon class="size-3.5" /> 分配选手
          </button>
        {/if}
        {#if !g.members.length}
          <p class="py-1 text-small text-muted-foreground">还没有选手</p>
        {/if}
        <ol class="space-y-1">
          {#each g.members as id, i (id)}
            {@const p = byId.get(id)}
            {@const pinned = view.placed[id] !== undefined}
            <li
              class="flex items-center gap-2 rounded-md border border-border/50 px-1.5 py-1 text-xs {editable ? 'cursor-grab active:cursor-grabbing' : ''} {dragId === id ? 'opacity-40' : ''}"
              draggable={editable && !busy}
              ondragstart={(e) => {
                dragId = id;
                e.dataTransfer?.setData("text/plain", id);
              }}
              ondragend={() => {
                dragId = null;
                dropOn = null;
              }}
            >
              {#if editable}<GripVerticalIcon class="size-3.5 shrink-0 text-muted-foreground/50" />{/if}
              <span class="num w-5 shrink-0 text-small text-muted-foreground">{String(i + 1).padStart(2, "0")}</span>
              <span class="num w-8 shrink-0 text-right text-small text-amber-500" title="种子">{p?.seed ? `#${p.seed}` : "—"}</span>
              <Flag code={p?.flag} size={14} />
              <span class="min-w-0 truncate {pinned ? 'font-semibold' : ''}" title={p?.display_name || id} data-no-i18n>{nameOf(id)}</span>
              {#if view.manual && !pinned}
                <span class="shrink-0 text-small text-muted-foreground">自动</span>
              {/if}
              {#if editable && pinned}
                <button type="button" class="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive disabled:opacity-50" title="改为自动分组" disabled={busy} onclick={() => unplace(id)}>
                  <XIcon class="size-3.5" />
                </button>
              {/if}
            </li>
          {/each}
        </ol>
      </div>
    {/each}
  </div>
</div>

<Dialog.Root bind:open={dialogOpen}>
  <Dialog.Content class="max-w-md bg-card">
    <Dialog.Header>
      <Dialog.Title class="text-base font-bold">分配选手到 {assigning?.label} 组</Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">勾选要移到这一组的选手（按种子排序）。</Dialog.Description>
    </Dialog.Header>
    <label class="relative block">
      <span class="sr-only">搜索选手</span>
      <input class="field w-full pr-8" placeholder="搜索选手" bind:value={query} />
      <SearchIcon class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </label>
    <div class="max-h-[50dvh] space-y-1 overflow-y-auto pr-1">
      {#each candidates as { id, from } (id)}
        {@const p = byId.get(id)}
        <label class="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs hover:bg-muted/40">
          <input type="checkbox" checked={chosen.includes(id)} onchange={() => toggle(id)} />
          <span class="num w-7 shrink-0 text-right text-small text-amber-500">{p?.seed ? `#${p.seed}` : "—"}</span>
          <Flag code={p?.flag} size={14} />
          <span class="min-w-0 flex-1 truncate" data-no-i18n>{nameOf(id)}</span>
          <span class="shrink-0 text-small text-muted-foreground">现在 {from.label} 组</span>
        </label>
      {/each}
    </div>
    <Dialog.Footer class="flex flex-row justify-end gap-2">
      <Button variant="outline" size="sm" onclick={() => (dialogOpen = false)}>取消</Button>
      <Button size="sm" onclick={assign} disabled={busy || !chosen.length}>{chosen.length ? `分配 ${chosen.length} 人` : "分配"}</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
