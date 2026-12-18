<script>
  // Players and groups of an event before the start (admins), in two tabs like
  // Challonge: 「管理选手」 (the seed table) and, for two-stage events,
  // 「管理小组」 (add / delete groups, assign players; a draft is run by hand
  // here too). Single-stage events only have 「管理选手」.
  import * as Card from "#lib/components/ui/card/index.js";
  import ManageParticipants from "./ManageParticipants.svelte";
  import ManageGroups from "./ManageGroups.svelte";

  let {
    tournament,
    tid,
    isAdmin = false,
    seedOrder = [],
    playerName,
    onauto = undefined,
    onrandom = undefined,
    onreorder = undefined,
    onedit = undefined,
    onremove = undefined,
    onreload,
  } = $props();

  let open = $derived(tournament?.status === "registration" || tournament?.status === "voting");
  let twoStage = $derived(Boolean(tournament?.playoff_format));
  let tabs = $derived(
    isAdmin && open
      ? [{ id: "participants", label: "管理选手" }, ...(twoStage ? [{ id: "groups", label: "管理小组" }] : [])]
      : [],
  );
  let picked = $state(/** @type {string | null} */ (null));
  let active = $derived(tabs.some((t) => t.id === picked) ? picked : tabs[0]?.id);
</script>

{#if tabs.length}
  <Card.Root class="border-border bg-card/40">
    <Card.Header class="p-5 pb-0">
      {#if tabs.length > 1}
        <div class="flex gap-5 border-b border-border" role="tablist">
          {#each tabs as t (t.id)}
            <button
              type="button"
              role="tab"
              aria-selected={active === t.id}
              onclick={() => (picked = t.id)}
              class="-mb-px cursor-pointer border-b-2 pb-2 font-display text-heading font-bold italic transition-colors
                {active === t.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}"
            >
              {t.label}
            </button>
          {/each}
        </div>
      {:else}
        <Card.Title class="font-display text-heading font-bold italic">{tabs[0].label}</Card.Title>
      {/if}
    </Card.Header>
    <Card.Content class="p-5">
      {#if active === "participants"}
        <ManageParticipants {tournament} {seedOrder} {playerName} {onauto} {onrandom} {onreorder} {onedit} {onremove} />
      {:else}
        <ManageGroups {tournament} {tid} {onreload} />
      {/if}
    </Card.Content>
  </Card.Root>
{/if}
