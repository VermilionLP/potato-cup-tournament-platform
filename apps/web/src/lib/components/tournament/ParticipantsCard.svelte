<script>
  // Players and groups of an event before the start, in two tabs like
  // Challonge: 「管理选手」 (the seed table, admins) and, for two-stage events,
  // 「管理小组」 (the groups). The groups tab of a 选人仪式 event is the draft
  // itself (GroupDraftPanel, where captains pick, so everyone sees it); other
  // two-stage events get automatic or hand-placed groups (ManageGroups).
  // Single-stage events only have 「管理选手」. After the start a drafted
  // event keeps the draft here as a record (groups only).
  import * as Card from "#lib/components/ui/card/index.js";
  import ManageParticipants from "./ManageParticipants.svelte";
  import ManageGroups from "./ManageGroups.svelte";
  import GroupDraftPanel from "./GroupDraftPanel.svelte";

  let {
    tournament,
    tid,
    isAdmin = false,
    playerId = "",
    needsIdentity = () => false,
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
  let drafted = $derived(Boolean(twoStage && tournament?.group_draft_enabled));
  let tabs = $derived([
    ...(isAdmin && open ? [{ id: "participants", label: "管理选手" }] : []),
    ...(twoStage && (drafted || (isAdmin && open)) ? [{ id: "groups", label: isAdmin && open ? "管理小组" : "选人仪式" }] : []),
  ]);
  // A 选人仪式 under way opens on the groups.
  let picked = $state(/** @type {string | null} */ (null));
  let active = $derived(
    tabs.some((t) => t.id === picked) ? picked : drafted && tournament?.group_draft ? "groups" : tabs[0]?.id,
  );
</script>

{#if tabs.length}
  <Card.Root class="border-border bg-card/40 {drafted && tournament?.group_draft && open ? 'border-primary/30' : ''}">
    <!-- One tab: the 选人仪式 panel has its own title. -->
    {#if tabs.length > 1 || !drafted}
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
    {/if}
    <Card.Content class="p-5">
      {#if active === "participants"}
        <ManageParticipants {tournament} {seedOrder} {playerName} {onauto} {onrandom} {onreorder} {onedit} {onremove} />
      {:else if drafted}
        <GroupDraftPanel {tournament} {tid} {isAdmin} {playerId} {needsIdentity} {onreload} />
      {:else}
        <ManageGroups {tournament} {tid} {onreload} />
      {/if}
    </Card.Content>
  </Card.Root>
{/if}
