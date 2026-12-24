<script>
  // Admins: the Discord ranked ladder's periods (天梯赛期). A period has a
  // game mode and event type (the MMR division it shares with tournaments),
  // dates (Beijing), the exact vehicle cycle (one vehicle a day, looping;
  // picked from the vehicle pool templates, not drawn), the map of ranked
  // matches and the practice map, and the rewards text the admins decide.
  // Loaded by LadderSeasonCard on first open.
  import { toast } from "svelte-sonner";
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import GlyphText from "#lib/components/common/GlyphText.svelte";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { GAME_MODES, VEHICLE_POOLS } from "#lib/event/tournament.js";
  import { beijingDate, cleanPeriod, periodProblem, MAX_CYCLE } from "@potato-cup/shared/ladder-season.js";
  import ArrowUpIcon from "@lucide/svelte/icons/arrow-up";
  import ArrowDownIcon from "@lucide/svelte/icons/arrow-down";
  import XIcon from "@lucide/svelte/icons/x";
  import PlusIcon from "@lucide/svelte/icons/plus";

  let { open = $bindable(false), periods = [], onsaved = undefined } = $props();

  /** @type {any} */
  let draft = $state(null);
  let editingId = $state(null);
  let saving = $state(false);
  let templates = $state([]);
  let missions = $state([]);
  let templateId = $state("");
  let pick = $state("");

  let template = $derived(templates.find((t) => String(t.id) === String(templateId)) || null);
  let problem = $derived(draft ? periodProblem(cleanPeriod(draft)) : null);

  function blank() {
    const today = beijingDate();
    const [y, m, d] = today.split("-").map(Number);
    const end = new Date(Date.UTC(y, m - 1, d + 27)).toISOString().slice(0, 10);
    return { name: "", game_mode: "rb", vehicle_pool: "prop", starts_on: today, ends_on: end, vehicles: [], mission_id: "", practice_mission_id: "", jet_mission_id: "", practice_jet_mission_id: "", rewards: "" };
  }

  function edit(p) {
    editingId = p?.id ?? null;
    draft = p
      ? { ...p, vehicles: [...(p.vehicles || [])], mission_id: p.mission_id || "", practice_mission_id: p.practice_mission_id || "", jet_mission_id: p.jet_mission_id || "", practice_jet_mission_id: p.practice_jet_mission_id || "", rewards: p.rewards || "" }
      : blank();
  }

  async function loadLists() {
    try {
      const [pools, maps] = await Promise.all([API.getVehiclePools(), API.getMissions()]);
      templates = pools?.templates || [];
      missions = maps?.missions || [];
    } catch (e) {
      toast.error(`加载载具池或地图失败：${e.message}`);
    }
  }

  $effect(() => {
    if (open && !templates.length) loadLists();
    if (open && !draft) edit(null);
  });

  function addVehicle() {
    const v = (template?.vehicles || []).find((x) => x.name === pick);
    if (!v || draft.vehicles.length >= MAX_CYCLE) return;
    draft.vehicles = [...draft.vehicles, { name: v.name, nation: v.nation || null, br: v.br ?? null, unit: v.wiki || null }];
    pick = "";
  }
  function move(i, by) {
    const list = [...draft.vehicles];
    const j = i + by;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    draft.vehicles = list;
  }
  function remove(i) {
    draft.vehicles = draft.vehicles.filter((_, k) => k !== i);
  }

  /** "第 3 天 · 12/22" for the i-th day of the cycle (the first lap). */
  function dayOf(i) {
    const [y, m, d] = String(draft.starts_on || "").split("-").map(Number);
    if (!y) return `第 ${i + 1} 天`;
    const day = new Date(Date.UTC(y, m - 1, d + i));
    return `第 ${i + 1} 天 · ${day.getUTCMonth() + 1}/${day.getUTCDate()}`;
  }

  async function save() {
    if (problem) {
      toast.error(problem);
      return;
    }
    saving = true;
    try {
      const body = cleanPeriod(draft);
      if (editingId) await API.updateLadderSeason(editingId, body);
      else await API.createLadderSeason(body);
      toast.success("已保存天梯赛期");
      draft = null;
      editingId = null;
      await onsaved?.();
      edit(null);
    } catch (e) {
      toast.error(`保存失败：${e.message}`);
    } finally {
      saving = false;
    }
  }

  async function del(p) {
    if (!(await askConfirm(`删除天梯赛期「${p.name}」？已经打完的对局保留并继续计入天梯分。`, { danger: true, confirmText: "删除" }))) return;
    try {
      await API.deleteLadderSeason(p.id);
      toast.success("已删除");
      if (editingId === p.id) edit(null);
      await onsaved?.();
    } catch (e) {
      toast.error(`删除失败：${e.message}`);
    }
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="sm:max-w-[720px] max-h-[90dvh] flex flex-col gap-3 bg-card border border-border">
    <Dialog.Header class="shrink-0">
      <Dialog.Title class="text-base font-bold">天梯赛期</Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        每期由管理员定模式、比赛类型和载具循环：每天（北京时间 0 点换）所有排位对局用同一辆载具，按顺序循环。对局 BO5，和锦标赛共用这个分榜的天梯分。
      </Dialog.Description>
    </Dialog.Header>

    <div class="min-h-0 flex-1 overflow-y-auto space-y-4 pr-1">
      {#if periods.length}
        <div class="space-y-1">
          <div class="text-small font-semibold text-muted-foreground">已有赛期</div>
          {#each periods as p (p.id)}
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-1.5 text-small {editingId === p.id ? 'border-primary/50 bg-primary/5' : ''}">
              <span class="min-w-0 truncate"><b>{p.name}</b> · {p.starts_on} – {p.ends_on} · {(p.vehicles || []).length} 辆</span>
              <span class="flex gap-1">
                <Button size="sm" variant="ghost" onclick={() => edit(p)}>编辑</Button>
                <Button size="sm" variant="ghost" class="text-destructive" onclick={() => del(p)}>删除</Button>
              </span>
            </div>
          {/each}
          {#if editingId}
            <Button size="sm" variant="outline" class="gap-1.5" onclick={() => edit(null)}><PlusIcon class="h-4 w-4" />新建赛期</Button>
          {/if}
        </div>
      {/if}

      {#if draft}
        <div class="space-y-3">
          <div class="text-small font-semibold">{editingId ? "编辑赛期" : "新建赛期"}</div>
          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 sm:col-span-2">
              <span class="text-small font-semibold text-muted-foreground">名称</span>
              <Input bind:value={draft.name} maxlength={60} placeholder="例如 S1 螺旋桨" />
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">游戏模式</span>
              <select class="field w-full" bind:value={draft.game_mode}>
                {#each GAME_MODES as m (m.id)}<option value={m.id}>{m.code} · {m.name}</option>{/each}
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">比赛类型（天梯分榜）</span>
              <select class="field w-full" bind:value={draft.vehicle_pool}>
                {#each VEHICLE_POOLS as p (p.id)}<option value={p.id}>{p.name}</option>{/each}
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">开始日期（北京时间）</span>
              <input type="date" class="field w-full" bind:value={draft.starts_on} />
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">结束日期（含当天）</span>
              <input type="date" class="field w-full" bind:value={draft.ends_on} />
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">螺旋桨排位地图（BO5 决斗图）</span>
              <select class="field w-full" bind:value={draft.mission_id}>
                <option value="">不设置</option>
                {#each missions as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">喷气机排位地图（BO5 决斗图）</span>
              <select class="field w-full" bind:value={draft.jet_mission_id}>
                <option value="">不设置</option>
                {#each missions as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">螺旋桨练习地图</span>
              <select class="field w-full" bind:value={draft.practice_mission_id}>
                <option value="">用螺旋桨排位地图</option>
                {#each missions as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
              </select>
            </label>
            <label class="space-y-1">
              <span class="text-small font-semibold text-muted-foreground">喷气机练习地图</span>
              <select class="field w-full" bind:value={draft.practice_jet_mission_id}>
                <option value="">用喷气机排位地图</option>
                {#each missions as m (m.id)}<option value={m.id}>{m.name}</option>{/each}
              </select>
            </label>
            <p class="text-small text-muted-foreground sm:col-span-2">机器人按当天载具（或练习指定的飞机）是喷气机还是螺旋桨选地图；某一种没设置时用另一种的地图，都没设置就让选手自己开房。</p>
          </div>

          <div class="space-y-2">
            <div class="text-small font-semibold text-muted-foreground">载具循环（{draft.vehicles.length} 辆，一天一辆，按顺序循环）</div>
            <div class="flex flex-wrap gap-2">
              <select class="field min-w-0 flex-1" bind:value={templateId} onchange={() => (pick = "")}>
                <option value="">从载具池模板选…</option>
                {#each templates as t (t.id)}<option value={t.id}>{t.name}</option>{/each}
              </select>
              <select class="field min-w-0 flex-1" bind:value={pick} disabled={!template}>
                <option value="">选载具</option>
                {#each template?.vehicles || [] as v (v.name)}<option value={v.name}>{v.name}{v.br != null ? ` · ${v.br}` : ""}</option>{/each}
              </select>
              <Button size="sm" variant="outline" disabled={!pick} onclick={addVehicle} class="gap-1"><PlusIcon class="h-4 w-4" />加入</Button>
            </div>
            {#if draft.vehicles.length}
              <ol class="space-y-1">
                {#each draft.vehicles as v, i (i)}
                  <li class="flex items-center gap-2 rounded-md border border-border px-2 py-1 text-small">
                    <span class="num w-24 shrink-0 text-muted-foreground">{dayOf(i)}</span>
                    <span class="min-w-0 flex-1 truncate"><GlyphText text={v.name} />{v.br != null ? ` · ${v.br}` : ""}{v.premium ? " · 高级载具（机器人发不了）" : ""}</span>
                    <button type="button" class="p-1 text-muted-foreground hover:text-foreground" title="上移" onclick={() => move(i, -1)}><ArrowUpIcon class="h-3.5 w-3.5" /></button>
                    <button type="button" class="p-1 text-muted-foreground hover:text-foreground" title="下移" onclick={() => move(i, 1)}><ArrowDownIcon class="h-3.5 w-3.5" /></button>
                    <button type="button" class="p-1 text-muted-foreground hover:text-destructive" title="移除" onclick={() => remove(i)}><XIcon class="h-3.5 w-3.5" /></button>
                  </li>
                {/each}
              </ol>
            {:else}
              <p class="text-small text-muted-foreground">还没有载具。先选一个载具池模板，再逐辆加入。</p>
            {/if}
          </div>

          <label class="block space-y-1">
            <span class="text-small font-semibold text-muted-foreground">赛期奖励（管理员决定，显示在天梯页和 Discord /ranked）</span>
            <textarea class="field w-full min-h-20 py-1.5" bind:value={draft.rewards} maxlength={2000} placeholder="例如：第 1 名 5000 金鹰币"></textarea>
          </label>
        </div>
      {/if}
    </div>

    <Dialog.Footer class="shrink-0 flex flex-wrap items-center gap-2">
      {#if problem}<span class="mr-auto text-small text-muted-foreground">{problem}</span>{/if}
      <Button variant="outline" onclick={() => (open = false)}>关闭</Button>
      <Button disabled={saving || !!problem} onclick={save}>{saving ? "保存中…" : "保存赛期"}</Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
