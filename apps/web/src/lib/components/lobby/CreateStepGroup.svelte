<script>
  // Create-event wizard, two-stage events: the group stage.
  import { GROUP_FORMATS } from "#lib/tournament.js";
  import { groupPreview, groupProblem } from "#lib/create-event.js";
  import Segmented from "./Segmented.svelte";
  import SwissRoundsPicker from "./SwissRoundsPicker.svelte";
  import ToggleCard from "./ToggleCard.svelte";
  import UsersIcon from "@lucide/svelte/icons/users";

  let { form = $bindable() } = $props();
  let problem = $derived(groupProblem(form));
  let preview = $derived(groupPreview(form));
</script>

<section class="space-y-4">
  <div class="space-y-1.5">
    <span class="block text-xs text-foreground/80">小组赛赛制</span>
    <Segmented
      options={GROUP_FORMATS.map((f) => ({ id: f.id, label: f.label, title: f.hint }))}
      value={form.groupFormat}
      onpick={(id) => (form.groupFormat = id)}
    />
    <p class="text-small text-muted-foreground">
      {GROUP_FORMATS.find((f) => f.id === form.groupFormat)?.hint}
      {#if form.groupFormat === "double_elim"}
        ；每组晋级 2 人 = 胜者组冠军 + 败者组冠军（可选 2、3、4、8 人）
      {:else if form.groupFormat === "single_elim"}
        ；晋级 3 人及以上时加打三四名决赛
      {/if}
    </p>
  </div>
  <ToggleCard
    bind:checked={form.groupDraft}
    icon={UsersIcon}
    title="选人仪式分组"
    description="不按种子蛇形分组，固定分 4 组（每组人数 = 参赛人数 ÷ 4）：年度积分榜排名前 4 位各当一组的种子，在报名阶段按 A→D→C→B 的顺序轮流从其余选手中选人组成自己的小组。选人开始后报名关闭。"
  />
  <div class="flex flex-wrap items-end gap-3">
    <label class="space-y-1.5" for="new-advance">
      <span class="block text-xs text-foreground/80">每组晋级</span>
      <input
        id="new-advance"
        type="number"
        min="1"
        max="64"
        bind:value={form.advancePerGroup}
        class="field w-24 text-center"
      />
    </label>
    {#if !form.groupDraft}
      <p class="min-w-0 flex-1 pb-1 text-small text-muted-foreground">
        小组像 Challonge 一样在赛事页的「管理小组」里添加、删除和分配选手（新赛事默认 A、B 两组，按种子蛇形分组）。
      </p>
    {/if}
  </div>
  {#if problem}
    <p class="text-small font-semibold text-amber-600 dark:text-amber-400">⚠ {problem}</p>
  {:else if preview && form.groupDraft}
    <p class="rounded-lg bg-muted/40 px-2.5 py-1.5 text-small text-foreground/80">
      若报满 {preview.players} 人：分 {preview.groups} 组（每组 {preview.smallest === preview.largest ? preview.smallest : `${preview.smallest}–${preview.largest}`} 人），共 <b>{preview.qualifiers}</b> 人进入淘汰赛。
    </p>
  {/if}
  {#if form.groupFormat === "swiss"}
    <SwissRoundsPicker bind:form />
  {:else}
    <p class="text-small leading-relaxed text-muted-foreground">
      每组各打一个{form.groupFormat === "double_elim" ? "双败（组内不打总决赛）" : "单败"}对阵，各组独立进行。
    </p>
  {/if}
</section>
