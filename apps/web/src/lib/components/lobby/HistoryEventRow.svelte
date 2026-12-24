<script>
  // One finished event in the lobby's history list: name, one line about it,
  // the day and the player count. One line on wide screens, two on phones.
  import { beijingTitle, startTimeLabel } from "#lib/event/lobby.js";
  import { eventLine } from "#lib/event/tournament.js";
  import DownloadIcon from "@lucide/svelte/icons/download";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";

  let { t, isAdmin = false, ondelete, onexport } = $props();

  let href = $derived(`/tournament/${encodeURIComponent(t.id)}`);
  // The day alone; the time and weekday are on the event page.
  let day = $derived(startTimeLabel(t.scheduled_time).split(" ")[0]);
</script>

<!-- The name is a real link stretched over the whole row (so it opens in a new tab with a middle / Ctrl click); the admin buttons sit above it. -->
<div class="group relative flex items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/40 focus-within:bg-muted/40">
  <div class="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-4">
    <h3 class="truncate text-body font-semibold text-foreground transition-colors group-hover:text-brand-ink sm:w-64 sm:shrink-0 lg:w-80">
      <a {href} class="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">{t.name}</a>
    </h3>
    <p class="min-w-0 truncate text-small text-muted-foreground">{eventLine(t)}</p>
  </div>
  {#if isAdmin}
    <div class="relative z-10 flex shrink-0 items-center transition-opacity focus-within:opacity-100 sm:opacity-0 sm:group-hover:opacity-100">
      <button
        type="button"
        onclick={() => onexport?.(t)}
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground/60 hover:bg-muted hover:text-foreground"
        title="导出"
        aria-label="导出赛事 {t.name}"
      >
        <DownloadIcon class="h-4 w-4" />
      </button>
      <button
        type="button"
        onclick={() => ondelete?.(t)}
        class="flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground/60 hover:bg-red-500/10 hover:text-red-500"
        title="删除赛事"
        aria-label="删除赛事 {t.name}"
      >
        <Trash2Icon class="h-4 w-4" />
      </button>
    </div>
  {/if}
  <div class="num shrink-0 text-right text-small text-muted-foreground sm:flex sm:gap-6">
    <div class="whitespace-nowrap" title={beijingTitle(t.scheduled_time, false)}>{day || "时间未记录"}</div>
    <div class="whitespace-nowrap sm:w-16">{t.player_count || 0} 人</div>
  </div>
</div>
