<script>
  // 「管理小组」 tab of ParticipantsCard for two-stage events (admins, before
  // the start), like Challonge: the groups start empty (two to start with;
  // admins add and delete groups) and every player waits in 「未分配」 until
  // an admin puts them into a group: drag a player onto a group (or back
  // onto 未分配), pick players with 「分配选手」 (a draft is run this way,
  // pick by pick), or deal everyone at once in snake order by seed
  // (「按种子自动分组」). The event can't start until everyone is in a group
  // (@potato-cup/shared/group-assign.js). Every change is saved at once
  // (PUT /tournaments/:id/groups) and the bracket preview follows.
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { MAX_GROUP_COUNT, assignedGroupsMessage, deleteGroup, groupsView, snakeAssignment } from "#lib/group-assign.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import Flag from "#lib/components/Flag.svelte";
  import GripVerticalIcon from "@lucide/svelte/icons/grip-vertical";
  import SearchIcon from "@lucide/svelte/icons/search";
  import WandIcon from "@lucide/svelte/icons/wand-sparkles";
  import EraserIcon from "@lucide/svelte/icons/eraser";
  import UserPlusIcon from "@lucide/svelte/icons/user-plus";
  import XIcon from "@lucide/svelte/icons/x";
  import PlusIcon from "@lucide/svelte/icons/plus";
  import TrashIcon from "@lucide/svelte/icons/trash-2";

  let { tournament, tid, onreload } = $props();

  let busy = $state(false);
  let players = $derived(tournament?.players || []);
  let byId = $derived(new Map(players.map((p) => [p.id, p])));
  let view = $derived(groupsView(tournament));
  let placedCount = $derived(Object.keys(view.placed).length);
  let problem = $derived(assignedGroupsMessage(tournament));
  let editable = $derived(tournament?.status === "registration" || tournament?.status === "voting");
  const nameOf = (id) => byId.get(id)?.display_name || id;

  async function save(groups, done, count = view.count) {
    busy = true;
    try {
      await API.setGroups(tid, { groups: Object.keys(groups).length ? groups : null, count, rev: tournament?.group_assignment?.rev ?? null });
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
      await onreload?.();
    }
  }

  async function auto() {
    if (placedCount && !(await askConfirm("按种子蛇形重新分配所有选手？现在的分组会被覆盖。", { danger: true }))) return;
    await save(snakeAssignment(tournament, view.count), "已按种子蛇形分组");
  }

  async function clearAll() {
    if (!(await askConfirm("清空所有小组？全部选手回到「未分配」。", { danger: true }))) return;
    await save({}, "已清空分组");
  }

  async function addGroup() {
    const label = String.fromCharCode(65 + view.count);
    await save(view.placed, `已添加 ${label} 组`, view.count + 1);
  }

  async function removeGroup(g) {
    const question = g.members.length
      ? `删除 ${g.label} 组？组里的选手回到「未分配」，后面的组依次前移。`
      : `删除 ${g.label} 组？后面的组依次前移。`;
    if (!(await askConfirm(question, { danger: true }))) return;
    await save(deleteGroup(view.placed, g.group, view.count), `已删除 ${g.label} 组`, view.count - 1);
  }

  async function unplace(id) {
    const groups = { ...view.placed };
    delete groups[id];
    await save(groups, `${nameOf(id)} 回到未分配`);
  }

  // Drag a player onto a group, or back onto 未分配 (group 0).
  let dragId = $state(/** @type {string | null} */ (null));
  let dropOn = $state(/** @type {number | null} */ (null));

  async function dropTo(group) {
    const id = dragId;
    dragId = null;
    dropOn = null;
    if (!id || busy || (view.placed[id] ?? 0) === group) return;
    if (!group) return unplace(id);
    await save({ ...view.placed, [id]: group }, `${nameOf(id)} 分到 ${view.groups[group - 1].label} 组`);
  }

  /** @param {DragEvent} e @param {number} group */
  function over(e, group) {
    if (!dragId) return;
    e.preventDefault();
    dropOn = group;
  }

  /** @param {DragEvent} e @param {number} group */
  function drop(e, group) {
    e.preventDefault();
    dropTo(group);
  }

  /** @param {DragEvent} e @param {string} id */
  function start(e, id) {
    dragId = id;
    e.dataTransfer?.setData("text/plain", id);
  }

  function end() {
    dragId = null;
    dropOn = null;
  }

  // 「分配选手」: pick players for one group (未分配 first, then by seed; searchable).
  let assigning = $state(/** @type {any} */ (null));
  let chosen = $state(/** @type {string[]} */ ([]));
  let dialogOpen = $state(false);
  let query = $state("");
  let candidates = $derived.by(() => {
    if (!assigning) return [];
    const q = query.trim().toLowerCase();
    const seed = (id) => byId.get(id)?.seed ?? Infinity;
    const free = view.unplaced.map((id) => ({ id, from: /** @type {any} */ (null) }));
    const others = view.groups
      .filter((g) => g.group !== assigning.group)
      .flatMap((g) => g.members.map((id) => ({ id, from: /** @type {any} */ (g) })))
      .sort((a, b) => seed(a.id) - seed(b.id));
    return [...free, ...others].filter((c) => !q || nameOf(c.id).toLowerCase().includes(q));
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

{#snippet player(id, removable)}
  {@const p = byId.get(id)}
  <Flag code={p?.flag} size={14} />
  <span class="min-w-0 truncate" title={p?.display_name || id} data-no-i18n>{nameOf(id)}</span>
  {#if removable && editable}
    <button type="button" class="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:text-destructive disabled:opacity-50" title="移回未分配" disabled={busy} onclick={() => unplace(id)}>
      <XIcon class="size-3.5" />
    </button>
  {/if}
{/snippet}

<div class="space-y-4">
  <p class="text-small text-muted-foreground">
    <span>{players.length} 人分 {view.count} 组，未分配 {view.unplaced.length} 人。</span>
    {#if editable}<span>把选手拖进小组，或用「分配选手」挑人（现场选人也在这里操作）；所有人分好组后才能开赛。</span>{/if}
  </p>

  {#if editable}
    <div class="flex flex-wrap items-center justify-end gap-2">
      <Button variant="outline" size="sm" onclick={auto} disabled={busy || players.length < 2} class="gap-1">
        <WandIcon class="size-3.5" /> 按种子自动分组
      </Button>
      <Button variant="outline" size="sm" onclick={clearAll} disabled={busy || !placedCount} class="gap-1">
        <EraserIcon class="size-3.5" /> 清空分组
      </Button>
      <Button variant="outline" size="sm" onclick={addGroup} disabled={busy || view.count >= MAX_GROUP_COUNT} class="gap-1">
        <PlusIcon class="size-3.5" /> 添加小组
      </Button>
    </div>
  {/if}

  {#if problem}
    <p class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-small text-destructive">{problem}</p>
  {/if}

  <!-- 未分配: everyone not in a group yet (seed order); drop a player here to take them out of a group. -->
  <div
    role="list"
    class="rounded-xl border border-dashed p-3 transition-colors {dropOn === 0 ? 'border-primary bg-primary/5' : 'border-border bg-muted/20'}"
    ondragover={(e) => over(e, 0)}
    ondragleave={() => dropOn === 0 && (dropOn = null)}
    ondrop={(e) => drop(e, 0)}
  >
    <div class="mb-2 flex items-baseline gap-2">
      <span class="text-small font-semibold text-muted-foreground">未分配</span>
      <span class="text-small text-muted-foreground">{view.unplaced.length} 人</span>
    </div>
    {#if view.unplaced.length}
      <div class="flex flex-wrap gap-1.5">
        {#each view.unplaced as id (id)}
          <div
            role="listitem"
            class="flex max-w-48 items-center gap-1.5 rounded-md border border-border/60 bg-background px-2 py-1 text-xs {editable ? 'cursor-grab active:cursor-grabbing' : ''} {dragId === id ? 'opacity-40' : ''}"
            draggable={editable && !busy}
            ondragstart={(e) => start(e, id)}
            ondragend={end}
          >
            {@render player(id, false)}
          </div>
        {/each}
      </div>
    {:else}
      <p class="text-small text-muted-foreground">所有选手都已分组</p>
    {/if}
  </div>

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 {view.count >= 3 ? 'xl:grid-cols-3' : ''}">
    {#each view.groups as g (g.group)}
      <div
        role="list"
        class="min-w-0 rounded-xl border bg-background/40 p-3 transition-colors {dropOn === g.group ? 'border-primary bg-primary/5' : 'border-border'}"
        ondragover={(e) => over(e, g.group)}
        ondragleave={() => dropOn === g.group && (dropOn = null)}
        ondrop={(e) => drop(e, g.group)}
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
            disabled={busy}
            onclick={() => openAssign(g)}
            class="mb-2 flex w-full items-center justify-center gap-1.5 rounded-full border border-dashed border-border px-3 py-2 text-small font-semibold text-muted-foreground transition-colors enabled:cursor-pointer enabled:hover:border-primary enabled:hover:text-brand-ink disabled:opacity-50"
          >
            <UserPlusIcon class="size-3.5" /> 分配选手
          </button>
        {/if}
        <ol class="space-y-1">
          {#each g.members as id (id)}
            <li
              class="flex items-center gap-2 rounded-md border border-border/50 px-1.5 py-1 text-xs {editable ? 'cursor-grab active:cursor-grabbing' : ''} {dragId === id ? 'opacity-40' : ''}"
              draggable={editable && !busy}
              ondragstart={(e) => start(e, id)}
              ondragend={end}
            >
              {#if editable}<GripVerticalIcon class="size-3.5 shrink-0 text-muted-foreground/50" />{/if}
              {@render player(id, true)}
            </li>
          {/each}
        </ol>
        {#if !g.members.length}
          <p class="py-3 text-center text-small text-muted-foreground">把选手拖到这里</p>
        {/if}
      </div>
    {/each}
  </div>
</div>

<Dialog.Root bind:open={dialogOpen}>
  <Dialog.Content class="max-w-md bg-card">
    <Dialog.Header>
      <Dialog.Title class="text-base font-bold">分配选手到 {assigning?.label} 组</Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">勾选要放进这一组的选手（未分配的在前）。</Dialog.Description>
    </Dialog.Header>
    <label class="relative block">
      <span class="sr-only">搜索选手</span>
      <input class="field w-full pr-8" placeholder="搜索选手" bind:value={query} />
      <SearchIcon class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
    </label>
    <div class="max-h-[50dvh] space-y-1 overflow-y-auto pr-1">
      {#each candidates as { id, from } (id)}
        <label class="flex cursor-pointer items-center gap-2 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs hover:bg-muted/40">
          <input type="checkbox" checked={chosen.includes(id)} onchange={() => toggle(id)} />
          <Flag code={byId.get(id)?.flag} size={14} />
          <span class="min-w-0 flex-1 truncate" data-no-i18n>{nameOf(id)}</span>
          <span class="shrink-0 text-small text-muted-foreground">{from ? `现在 ${from.label} 组` : "未分配"}</span>
        </label>
      {:else}
        <p class="py-4 text-center text-small text-muted-foreground">没有可分配的选手</p>
      {/each}
    </div>
    <Dialog.Footer class="flex flex-row justify-end gap-2">
      <Button variant="outline" size="sm" onclick={() => (dialogOpen = false)}>取消</Button>
      <Button size="sm" onclick={assign} disabled={busy || !chosen.length}>{chosen.length ? `分配 ${chosen.length} 人` : "分配"}</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
