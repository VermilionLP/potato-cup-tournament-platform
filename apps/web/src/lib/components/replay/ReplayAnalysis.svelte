<script>
  // The replay's analyses in one card with tabs: the duel (range, closing
  // speed, angles), energy against angles, the merges (ReplayDuel with its
  // `view`), and energy manoeuvring (ReplayEnergy). The duel part stays
  // mounted so the pair picked and the work done carry over between its
  // tabs. The tab is remembered in the browser.
  import ReplayDuel from "#lib/components/replay/ReplayDuel.svelte";
  import ReplayEnergy from "#lib/components/replay/ReplayEnergy.svelte";

  let { tracks = [], kills = [], duration = null, at = $bindable(0), highlight = {} } = $props();

  const KEY = "replay-analysis-tab";
  const TABS = [
    { id: "duel", label: "对局态势" },
    { id: "advantage", label: "能量-角度优势" },
    { id: "merges", label: "交会复盘" },
    { id: "pursuit", label: "三种追踪" },
    { id: "energy", label: "能量机动" },
  ];
  const read = () => {
    try {
      const v = localStorage.getItem(KEY);
      return TABS.some((t) => t.id === v) ? v : "duel";
    } catch {
      return "duel";
    }
  };
  let tab = $state(read());
  function pick(id) {
    tab = id;
    try {
      localStorage.setItem(KEY, id);
    } catch {
      // not remembered
    }
  }
  const flying = $derived(tracks.filter((t) => (t.points || []).some(Boolean)).length);
  // with one aircraft only energy manoeuvring has anything to show
  const tabs = $derived(flying >= 2 ? TABS : TABS.filter((t) => t.id === "energy"));
  const shown = $derived(tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id);
</script>

{#if flying}
  <section class="rounded-xl border border-border bg-card/40">
    <div class="flex flex-wrap items-center gap-x-1 gap-y-1 border-b border-border/60 px-2 pt-2" role="tablist" aria-label="录像分析">
      <span class="mr-2 px-1 pb-2 text-sm font-bold text-foreground">录像分析</span>
      {#each tabs as t (t.id)}
        <button
          type="button"
          role="tab"
          aria-selected={shown === t.id}
          class="-mb-px cursor-pointer border-b-2 px-2.5 pb-2 text-sm {shown === t.id ? 'border-primary font-semibold text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}"
          onclick={() => pick(t.id)}>{t.label}</button
        >
      {/each}
    </div>
    {#if shown === "energy"}
      <ReplayEnergy {tracks} {duration} bind:at {highlight} bare />
    {:else}
      <ReplayDuel {tracks} {kills} {duration} bind:at {highlight} view={shown} bare />
    {/if}
  </section>
{/if}
