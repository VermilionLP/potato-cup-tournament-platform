<script>
  // One upcoming / running event in the lobby list: name and status, one
  // line about it, then when, how many players and the action.
  import { Tag } from "#lib/components/ui/tag/index.js";
  import { actionLabel, beijingTitle, startTimeLabel, statusLabel, statusTone } from "#lib/event/lobby.js";
  import { eventLine } from "#lib/event/tournament.js";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";

  let { t, isAdmin = false, registered = false, ondelete } = $props();

  let href = $derived(`/tournament/${encodeURIComponent(t.id)}`);
</script>

<!-- The name is a real link stretched over the whole row (so it opens in a new tab with a middle / Ctrl click); the delete button sits above it. -->
<div class="group relative flex flex-col gap-1.5 px-4 py-3.5 transition-colors hover:bg-muted/40 focus-within:bg-muted/40 md:flex-row md:items-center md:gap-6">
  <div class="min-w-0 flex-1">
    <div class="flex items-center gap-2">
      <h3 class="min-w-0 truncate text-heading font-bold text-foreground transition-colors group-hover:text-brand-ink">
        <a {href} class="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none">{t.name}</a>
      </h3>
      <Tag tone={statusTone(t.status)} dot={t.status === "in_progress"}>{statusLabel(t.status)}</Tag>
      {#if registered}<Tag tone="success">已报名</Tag>{/if}
    </div>
    <p class="mt-0.5 truncate text-small text-muted-foreground">{eventLine(t)}</p>
  </div>

  <div class="flex shrink-0 items-center gap-4 text-small text-muted-foreground md:gap-6">
    {#if t.scheduled_time}
      <span class="num whitespace-nowrap" title={beijingTitle(t.scheduled_time)}>{startTimeLabel(t.scheduled_time)}</span>
    {:else if t.status !== "voting"}
      <span>时间待定</span>
    {/if}
    <span class="num whitespace-nowrap md:w-16 md:text-right">
      {#if t.status === "voting"}{t.voter_count || 0} 人投票{:else}{t.player_count || 0} / {t.player_capacity || 128} 人{/if}
    </span>
    {#if isAdmin}
      <button
        type="button"
        onclick={() => ondelete?.(t)}
        class="relative z-10 ml-auto flex h-8 w-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground/60 transition-all hover:bg-red-500/10 hover:text-red-500 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 md:ml-0"
        title="删除赛事"
        aria-label="删除赛事 {t.name}"
      >
        <Trash2Icon class="h-4 w-4" />
      </button>
    {/if}
    <span class="{isAdmin ? '' : 'ml-auto'} pointer-events-none whitespace-nowrap font-bold text-brand-ink md:ml-0 md:w-12 md:text-right">{registered && t.status === "registration" ? "查看" : actionLabel(t)}</span>
  </div>
</div>
