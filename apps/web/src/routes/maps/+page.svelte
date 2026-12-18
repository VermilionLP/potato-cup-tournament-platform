<script>
  // 比赛地图: War Thunder mission files players use to make custom battle
  // rooms (自定义战斗 → Missions by URL). Everyone can copy the links and
  // download the files; admins add maps here and edit them on /maps/<id>.
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { userState } from "#lib/player/user.svelte.js";
  import PageHeader from "#lib/components/common/PageHeader.svelte";
  import PageSkeleton from "#lib/components/common/PageSkeleton.svelte";
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import MissionCard from "#lib/components/maps/MissionCard.svelte";
  import MissionThumb from "#lib/components/maps/MissionThumb.svelte";
  import { levelName } from "@potato-cup/shared/mission-blk.js";
  import MissionHowTo from "#lib/components/maps/MissionHowTo.svelte";
  import MissionCreateDialog from "#lib/components/maps/MissionCreateDialog.svelte";
  import MapsTabs from "#lib/components/maps/MapsTabs.svelte";
  import MapIcon from "@lucide/svelte/icons/map";
  import PlusIcon from "@lucide/svelte/icons/plus";

  let isAdmin = $derived(!!userState.adminToken);
  let missions = $state([]);
  let loading = $state(true);
  let creating = $state(false);
  // Maps grouped by place (most share one), in list order: one picture per
  // place instead of the same picture on every card.
  let places = $derived.by(() => {
    const groups = new Map();
    for (const m of missions) {
      const key = m.location || levelName(m.summary?.level) || "";
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }
    return [...groups].map(([place, list]) => ({ place, list }));
  });

  async function load() {
    try {
      missions = (await API.getMissions()).missions || [];
    } catch (e) {
      toast.error("加载比赛地图失败: " + e.message);
    } finally {
      loading = false;
    }
  }
  // Again when signing in or out as admin (hidden maps are for admins).
  let loadedAs = null;
  $effect(() => {
    if (loadedAs === isAdmin) return;
    loadedAs = isAdmin;
    load();
  });
</script>

<svelte:head><title>比赛地图 · Potato Cup</title></svelte:head>

<!-- The same frame as /pools (its tab), so switching tabs moves nothing. -->
<div class="w-full min-w-0 space-y-4">
  <div class="space-y-3">
  <PageHeader steady title="比赛地图" icon={MapIcon} description="复制开房链接，在自定义战斗里用 Missions by URL 创建比赛房间。">
    {#snippet more()}
      <MissionHowTo class="mt-2" />
    {/snippet}
    {#snippet actions()}
      {#if isAdmin}<Button onclick={() => (creating = true)}><PlusIcon class="size-4" />添加地图</Button>{/if}
    {/snippet}
  </PageHeader>
  <MapsTabs />
  </div>

  {#if loading}
    <PageSkeleton />
  {:else if !missions.length}
    <EmptyState icon={MapIcon} title="还没有比赛地图" hint={isAdmin ? "点右上角「添加地图」上传 .blk 文件或从链接导入。" : "管理员添加后会显示在这里。"} />
  {:else}
    {#each places as g (g.place)}
      <section class="space-y-3">
        <div class="flex items-center gap-3">
          <MissionThumb mission={g.list[0]} class="w-28 shrink-0 rounded-lg sm:w-36" />
          <div class="min-w-0">
            <h2 class="truncate text-heading font-bold" data-no-i18n>{g.place || "其他"}</h2>
            <p class="text-small text-muted-foreground">{g.list.length} 张地图</p>
          </div>
        </div>
        <div class="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {#each g.list as m (m.id)}
            <MissionCard mission={m} thumb={false} />
          {/each}
        </div>
      </section>
    {/each}
  {/if}
</div>

{#if isAdmin}<MissionCreateDialog bind:open={creating} />{/if}
