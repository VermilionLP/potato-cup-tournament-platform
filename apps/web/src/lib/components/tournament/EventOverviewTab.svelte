<script>
  // The 概览 tab: the stage's main panel. Registration (sign-up, prizes, and
  // who has signed up: 管理选手 / 管理小组 for admins, the roster for everyone
  // else), voting (the vote board), the results, or what is being played now.
  // Admins see the roster next to it only while check-in is open (that is
  // where they check players in); the bracket preview has its own tab. The
  // vote board loads on first use. `roster` and `participants` are the
  // page's snippets.
  import { lazy } from "#lib/lazy.js";
  import RegistrationCard from "./RegistrationCard.svelte";
  import ResultsPanel from "./ResultsPanel.svelte";
  import LiveNow from "./LiveNow.svelte";
  import PrizeCard from "./PrizeCard.svelte";

  const loadVoteBoard = lazy(() => import("./VoteBoard.svelte"));

  let {
    tournament,
    live, // the event as this console's channel sees it
    tid,
    isAdmin = false,
    isRegistered = false,
    unregisteredPlayers = [],
    voteOptions = [],
    voteNow = undefined,
    podium = null,
    standings = [],
    isSwiss = false,
    isTwoStage = false,
    matchOrder,
    roundLabel,
    playerName,
    roster, // snippet: the roster card
    participants = null, // snippet: 管理选手 / 管理小组 (admins; null when shown above the tabs)
    onregister,
    onunregister,
    onbatch,
    onreload,
    onexportjson,
    onexportwiki,
    onopenmatch,
  } = $props();

  let playerCount = $derived(tournament.players?.length || 0);
</script>

{#if tournament.status === "registration"}
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
    <div class="lg:col-span-2 space-y-6">
      <RegistrationCard {tournament} {isAdmin} {isRegistered} {unregisteredPlayers} {onregister} {onunregister} {onbatch} />
      {#if isAdmin && playerCount >= 1 && participants}
        {@render participants()}
      {:else}
        <!-- Who has signed up, in the wide column so it isn't a little scroll box beside an empty one. -->
        {@render roster(true)}
      {/if}
    </div>
    <div class="space-y-6">
      <PrizeCard {tournament} />
      {#if isAdmin && playerCount >= 1 && participants && tournament.checkin?.open}{@render roster(false)}{/if}
    </div>
  </div>
{:else if tournament.status === "voting"}
  <div class="space-y-6">
    {#await loadVoteBoard() then m}
      <m.default {tid} {isAdmin} options={voteOptions} now={voteNow} {playerName} onchanged={onreload} />
    {/await}
    <PrizeCard {tournament} />
  </div>
{:else if tournament.status === "completed"}
  <ResultsPanel {tournament} {podium} {standings} swissTable={isSwiss && !isTwoStage} {isAdmin} {playerName} {onexportjson} {onexportwiki} />
{:else}
  <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
    <div class="lg:col-span-2">
      <LiveNow tournament={live} order={matchOrder} {roundLabel} {playerName} onopen={onopenmatch} />
    </div>
    <PrizeCard {tournament} />
  </div>
{/if}
