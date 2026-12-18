<script module>
  // Segmented buttons (one choice of a few), shared with ReplayTracks.svelte.
  export const GROUP = "inline-flex w-fit overflow-hidden rounded-md border border-border";
  export const SEG = "cursor-pointer border-l border-border px-2 py-0.5 first:border-l-0";
  export const SEG_ON = "bg-primary text-primary-foreground";
  export const SEG_OFF = "text-muted-foreground hover:bg-muted hover:text-foreground";
</script>

<script>
  // The flight path view's settings beside the picture (ReplayTracks.svelte):
  // camera (presets, height stretch, following an aircraft), what is shown,
  // and the fields of the labels by each aircraft.
  import { FIELD_GROUPS, FIELD_PRESETS } from "#lib/replay/label-fields.js";

  let {
    tracks = [],
    keyOf,
    nameOf,
    follow = "",
    onFollow,
    chase = $bindable(false),
    playerView = $bindable(true),
    heading = $bindable(false),
    hasView = false,
    onBackToTail,
    onPreset,
    stretch = $bindable(1),
    trail = $bindable(0),
    planeScale = $bindable(1),
    show = $bindable(),
    hasTerrain = false,
    fields = [],
    onFields,
  } = $props();

  // The bright trail behind each aircraft: seconds, 0 = by the view (2 minutes, riding 30 s), −1 = none.
  const TRAILS = [
    [0, "自动"],
    [-1, "不显示"],
    [10, "10 秒"],
    [30, "30 秒"],
    [60, "1 分钟"],
    [120, "2 分钟"],
    [300, "5 分钟"],
    [Infinity, "全程"],
  ];
  const PANES = [
    ["camera", "镜头"],
    ["show", "显示"],
    ["labels", "标签"],
  ];
  let pane = $state("camera");
  const toggleField = (key) => onFields(fields.includes(key) ? fields.filter((k) => k !== key) : [...fields, key]);
</script>

<div class="flex w-full overflow-hidden rounded-md border border-border" role="tablist" aria-label="设置">
  {#each PANES as [key, label] (key)}
    <button type="button" role="tab" aria-selected={pane === key} class="flex-1 {SEG} {pane === key ? SEG_ON : SEG_OFF}" onclick={() => (pane = key)}>{label}</button>
  {/each}
</div>
{#if pane === "camera"}
  <section class="space-y-2" role="tabpanel">
    <div class="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
      <span class="text-muted-foreground">视角</span>
      <div class={GROUP}>
        {#each [["angled", "斜视"], ["side", "侧视"], ["top", "俯视"]] as [key, label] (key)}
          <button type="button" class="{SEG} {SEG_OFF}" onclick={() => onPreset(key)}>{label}</button>
        {/each}
      </div>
      <span class="text-muted-foreground">高度放大</span>
      <div class={GROUP}>
        {#each [1, 2, 4] as k (k)}
          <button type="button" class="{SEG} {stretch === k ? SEG_ON : SEG_OFF}" aria-pressed={stretch === k} onclick={() => (stretch = k)}>{`×${k}`}</button>
        {/each}
      </div>
      <span class="text-muted-foreground">跟随</span>
      <select class="field-compact w-full" value={follow} onchange={(e) => onFollow(e.currentTarget.value)} aria-label="视角跟随">
        <option value="">不跟随</option>
        {#each tracks as t (keyOf(t))}<option value={keyOf(t)}>{nameOf(t)}</option>{/each}
      </select>
    </div>
    {#if follow}
      <div class="space-y-1.5 rounded-md border border-border/60 p-2">
        <label class="flex cursor-pointer items-center gap-1.5"><input type="checkbox" bind:checked={chase} class="accent-primary" />第一人称视角</label>
        {#if chase}
          {#if hasView}
            <label class="flex cursor-pointer items-center gap-1.5" title="玩家在游戏里的镜头朝向：录制者本人的，观战录像里每位选手的"><input type="checkbox" bind:checked={playerView} class="accent-primary" />跟随玩家镜头</label>
          {/if}
          <button type="button" class="cursor-pointer rounded-md border border-border px-2 py-0.5 hover:bg-muted" onclick={onBackToTail}>回到第一人称视角</button>
        {:else}
          <label class="flex cursor-pointer items-center gap-1.5"><input type="checkbox" bind:checked={heading} class="accent-primary" />跟随机头方向</label>
        {/if}
      </div>
    {/if}
  </section>
{:else if pane === "show"}
  <section class="space-y-2" role="tabpanel">
    <div class="grid grid-cols-[4rem_minmax(0,1fr)] items-center gap-x-2 gap-y-2">
      <span class="text-muted-foreground">尾迹长度</span>
      <select class="field-compact w-full" bind:value={trail} aria-label="尾迹长度">
        {#each TRAILS as [k, label] (k)}<option value={k}>{label}</option>{/each}
      </select>
      <span class="text-muted-foreground">模型大小</span>
      <span class="flex items-center gap-2">
        <input type="range" min="0.5" max="4" step="0.25" bind:value={planeScale} class="min-w-0 flex-1 accent-primary" aria-label="模型大小" />
        <span class="num w-9 shrink-0 text-right text-muted-foreground">{`×${planeScale}`}</span>
      </span>
    </div>
    <label class="flex cursor-pointer items-center gap-1.5" title="整场的航迹用淡色画出（第一人称视角下不画）"><input type="checkbox" bind:checked={show.path} class="accent-primary" />完整航迹（淡色）</label>
    <label class="flex cursor-pointer items-center gap-1.5" title="最近一段航迹每 2 秒一条竖线落到地面，地面上画出航迹的投影"><input type="checkbox" bind:checked={show.drops} class="accent-primary" />航迹到地面的连线</label>
    <label class="flex cursor-pointer items-center gap-1.5" title="实线箭头是速度方向（越快越长），虚线是机头指向"><input type="checkbox" bind:checked={show.vectors} class="accent-primary" />速度矢量和机头指向</label>
    {#if hasTerrain}
      <label class="flex cursor-pointer items-center gap-1.5" title="航迹一带的地面起伏画成网格，坡面按光照深浅；蓝色是水面，灰色粗线是跑道；数据来自 github.com/ShioUmiusi/WT-MAP-ANALYZE（MIT）"><input type="checkbox" bind:checked={show.terrain} class="accent-primary" />地形（起伏、水面、跑道）</label>
      <label class="flex cursor-pointer items-center gap-1.5" title="整张地图的等高线，画在各自的高度上"><input type="checkbox" bind:checked={show.contours} disabled={!show.terrain} class="accent-primary" />等高线</label>
    {/if}
  </section>
{:else}
  <section class="space-y-2" role="tabpanel">
    <div class="flex flex-wrap items-center gap-1">
      <span class="mr-1 text-muted-foreground">预设</span>
      {#each FIELD_PRESETS as [key, label, list] (key)}
        <button type="button" class="cursor-pointer rounded-md border border-border px-1.5 py-0.5 text-label text-muted-foreground hover:bg-muted hover:text-foreground" onclick={() => onFields(list)}>{label}</button>
      {/each}
    </div>
    <div class="rounded-md border border-border/60 py-1">
      {#each FIELD_GROUPS as group, g (g)}
        {#if g}<div class="my-1 border-t border-border/60"></div>{/if}
        {#each group as [key, label] (key)}
          <label class="flex cursor-pointer items-center gap-2 px-2 py-0.5 hover:bg-muted">
            <input type="checkbox" class="accent-primary" checked={fields.includes(key)} onchange={() => toggleField(key)} />
            <span>{label}</span>
          </label>
        {/each}
      {/each}
    </div>
    <p class="text-label text-muted-foreground">IAS、马赫按标准大气换算；质量按空重加半油估算，升力系数和能量是近似值。</p>
  </section>
{/if}
