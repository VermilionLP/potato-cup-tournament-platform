<script>
  // The kills of a replay in order (summary.kills, read from the packet
  // stream by @potato-cup/shared/wrpl.js): when, who killed whom, with which
  // weapon and vehicle. A strip above marks each kill along the battle, in
  // the killer's team colour. `highlight` as in ReplaySummary. With
  // `onpick`, a kill is a button that passes its time (to move the flight
  // paths' slider there).
  import { clockLabel, weaponLabel } from "#lib/replay/replay-labels.js";
  import SkullIcon from "@lucide/svelte/icons/skull";

  let { kills = [], duration = null, highlight = {}, vehicleName = (unit) => unit, onpick = null } = $props();

  const end = $derived(Math.max(Number(duration) || 0, ...kills.map((k) => k.time)) || 1);
  const TEAM_TEXT = { 1: "text-sky-600 dark:text-sky-400", 2: "text-rose-600 dark:text-rose-400" };
  const TEAM_DOT = { 1: "bg-sky-500", 2: "bg-rose-500" };
  const teamText = (who) => TEAM_TEXT[who?.team] || "text-foreground";
  const nameOf = (who) => (who ? who.name || `#${who.slot}` : "");
</script>

<section class="rounded-xl border border-border bg-card/40">
  <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 px-3 py-2">
    <span class="text-sm font-bold text-foreground">击杀时间线</span>
    <span class="num text-small text-muted-foreground">{`${kills.length} 次`}</span>
  </header>
  <div class="px-3 pt-3" aria-hidden="true">
    <div class="relative h-3 rounded-full bg-muted/60">
      {#each kills as k, i (i)}
        <span
          class="absolute top-0 h-3 w-1 -translate-x-1/2 rounded-full {TEAM_DOT[k.team] || 'bg-muted-foreground'}"
          style="left: {Math.min(100, (k.time / end) * 100)}%"
          title="{clockLabel(k.time)} {nameOf(k.killer)} → {nameOf(k.victim)}"
        ></span>
      {/each}
    </div>
    <div class="num mt-0.5 flex justify-between text-label text-muted-foreground"><span>0:00</span><span>{clockLabel(end)}</span></div>
  </div>
  <ol class="divide-y divide-border/40 px-3 pb-1">
    {#each kills as k, i (i)}
      <li>
        <svelte:element
          this={onpick ? "button" : "div"}
          type={onpick ? "button" : undefined}
          role={onpick ? undefined : "presentation"}
          class="grid w-full grid-cols-[2.75rem_minmax(0,1fr)] items-baseline gap-x-2 py-1.5 text-left text-sm {onpick ? 'cursor-pointer hover:bg-muted/40' : ''}"
          onclick={onpick ? () => onpick(k.time) : undefined}
        >
        <span class="num text-small text-muted-foreground">{clockLabel(k.time)}</span>
        <span class="min-w-0">
          <span class="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
            {#if k.killer}
              <span class="font-semibold {teamText(k.killer)}">{nameOf(k.killer)}</span>
              {#if highlight[k.killer.id] && highlight[k.killer.id] !== k.killer.name}<span class="text-small text-brand-ink">（{highlight[k.killer.id]}）</span>{/if}
              <span class="text-muted-foreground">击毁</span>
            {/if}
            {#if k.victim}
              <span class="font-semibold {teamText(k.victim)}">{nameOf(k.victim)}</span>
              {#if highlight[k.victim.id] && highlight[k.victim.id] !== k.victim.name}<span class="text-small text-brand-ink">（{highlight[k.victim.id]}）</span>{/if}
            {/if}
            {#if !k.killer}<span class="flex items-center gap-1 text-muted-foreground"><SkullIcon class="h-3.5 w-3.5" />阵亡（未计入击杀）</span>{/if}
          </span>
          <span class="block truncate text-small text-muted-foreground">
            {[k.weapon ? weaponLabel(k.weapon) : "", k.killer && k.vehicle ? vehicleName(k.vehicle) : ""].filter(Boolean).join(" · ")}
          </span>
        </span>
        </svelte:element>
      </li>
    {/each}
  </ol>
</section>
