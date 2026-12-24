<script>
  // The event's stage guide, like Challonge's status menu: a small button
  // next to the title with the current step and a dot per step (done / now /
  // to come); it opens every step, numbered, with a line on each, optional
  // ones marked (可选) and a skipped time vote (已跳过). A note next to it
  // only when something waits for the admin. Steps come from
  // #lib/event/event-phases.js.
  import * as Popover from "#lib/components/ui/popover/index.js";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
  import { eventPhases } from "#lib/event/event-phases.js";

  let { tournament } = $props();

  let open = $state(false);
  let steps = $derived(eventPhases(tournament));
  let current = $derived(steps.find((s) => s.state === "current") || steps[0]);
  let finished = $derived(tournament?.status === "completed");

  const dot = (s) =>
    s.state === "current"
      ? finished ? "bg-emerald-500" : "bg-primary"
      : s.state === "done"
        ? "bg-primary/45"
        : s.state === "skipped"
          ? "border border-muted-foreground/40 bg-transparent"
          : "bg-muted-foreground/25";
</script>

{#if current}
  <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-small">
    <Popover.Root bind:open>
      <Popover.Trigger
        class="inline-flex shrink-0 items-center gap-2 rounded-full border border-border bg-card px-3 py-1 font-bold text-foreground hover:border-primary/50 transition-colors cursor-pointer"
        aria-label="赛事阶段：{current.label}，查看全部阶段"
        title={current.hint}
      >
        <span>{current.label}</span>
        <span class="flex items-center gap-[3px]" aria-hidden="true">
          {#each steps as s (s.id)}
            <span class="h-1.5 rounded-full {s.state === 'current' ? 'w-3' : 'w-1.5'} {dot(s)}"></span>
          {/each}
        </span>
        <ChevronDownIcon class="size-3.5 text-muted-foreground transition-transform {open ? 'rotate-180' : ''}" />
      </Popover.Trigger>
      <Popover.Content align="start" class="w-[min(22rem,calc(100vw-1.5rem))] gap-0 p-1.5">
        <p class="label-caps px-2 pb-1 pt-1 text-muted-foreground">赛事阶段</p>
        <ol aria-label="赛事阶段">
          {#each steps as s, i (s.id)}
            {@const now = s.state === "current"}
            <li class="flex gap-2.5 rounded-md px-2 py-1.5 {now ? 'bg-primary/10' : ''}" aria-current={now ? "step" : undefined}>
              <span class="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full text-label font-bold {now ? (finished ? 'bg-emerald-500 text-black' : 'bg-primary text-primary-foreground') : s.state === 'done' ? 'bg-primary/15 text-brand-ink' : 'bg-muted text-muted-foreground'}">
                {#if s.state === "done" || (now && finished)}<CheckIcon class="size-3" />{:else}{i + 1}{/if}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block {now ? 'font-bold text-foreground' : s.state === 'upcoming' ? 'text-foreground' : 'text-muted-foreground'}">
                  {s.label}{#if s.optional}<span class="font-normal text-muted-foreground">（可选）</span>{/if}{#if s.state === "skipped"}<span class="font-normal text-muted-foreground/70">（已跳过）</span>{/if}
                </span>
                <span class="block text-small text-muted-foreground">{s.hint}</span>
              </span>
            </li>
          {/each}
        </ol>
      </Popover.Content>
    </Popover.Root>
    {#if current.note}<span class="min-w-0 text-muted-foreground">{current.note}</span>{/if}
  </div>
{/if}
