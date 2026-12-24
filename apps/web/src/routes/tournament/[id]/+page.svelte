<script>
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  // Event page: wires the event's data (#lib/event/event-data.svelte.js: loading,
  // live updates, templates, players) to its sections and actions
  // (#lib/event/event-registration.js, #lib/event/event-stage.js; reporting is
  // MatchReport). What it shows is derived in #lib/event/event-view.js; the tabs
  // are EventOverviewTab / EventBracketCard / EventPoolTab / RosterCard /
  // EventLiveTab in #lib/components/tournament. Admin-only dialogs load only
  // for admins and the share dialog on first use (#lib/lazy.js).
  import { onMount, tick } from "svelte";
  import { needsProfile } from "#lib/player/profile-prompt.js";
  import { lazy } from "#lib/lazy.js";
  import { API } from "#lib/api.js";
  import { toast } from "svelte-sonner";
  import { page } from "$app/state";
  import { goto, pushState } from "$app/navigation";
  import { userState } from "#lib/player/user.svelte.js";
  import { EventData } from "#lib/event/event-data.svelte.js";
  import { buildMatchOrder } from "#lib/bracket/bracket.js";
  import { overlayStages, pickStage } from "#lib/overlay/overlay.js";
  import { beijingClock, upcomingSuggestions, voteOptionsFrom } from "#lib/event/votes.js";
  import { activeTabOf, eventTabs, tabFromHash } from "#lib/event/event-tabs.js";
  import { GROUP_FORMATS, startBlockedMessage } from "#lib/event/tournament.js";
  import {
    bracketMatchesOf,
    eventStandings,
    eventStatusLabel,
    inPlayoffStage,
    isDoubleElimEvent,
    isTwoStageEvent,
    overlayStageMatches,
    playableInOrder,
    playerNamer,
    podiumOf,
    roundLabeler,
  } from "#lib/event/event-view.js";
  import EventHeader from "#lib/components/tournament/EventHeader.svelte";
  import StatusControls from "#lib/components/tournament/StatusControls.svelte";
  import PhaseStepper from "#lib/components/tournament/PhaseStepper.svelte";
  import MyMatchCard from "#lib/components/tournament/MyMatchCard.svelte";
  import PlayerActionBar from "#lib/components/tournament/PlayerActionBar.svelte";
  import EventTabBar from "#lib/components/tournament/EventTabBar.svelte";
  import EventOverviewTab from "#lib/components/tournament/EventOverviewTab.svelte";
  import EventBracketCard from "#lib/components/tournament/EventBracketCard.svelte";
  import { bracketShareInput } from "#lib/bracket/bracket-share.js";
  import EventPoolTab from "#lib/components/tournament/EventPoolTab.svelte";
  import RosterCard from "#lib/components/tournament/RosterCard.svelte";
  import EventPageStatus from "#lib/components/tournament/EventPageStatus.svelte";
  import MatchReport from "#lib/components/tournament/MatchReport.svelte";
  import { registrationActions } from "#lib/event/event-registration.js";
  import { stageActions } from "#lib/event/event-stage.js";
  import { assignedGroupsMessage, groupCountOf } from "#lib/bracket/group-assign.js";
  import { channelOptions, liveElsewhere, savedChannel, savedStreamMode, saveChannel, withChannel } from "#lib/live/live-channels.js";

  const loadAdminDialogs = lazy(async () => {
    const [wiki, time, finalTime, playerEdit, handoffPart, startCheckin] = await Promise.all([
      import("#lib/components/tournament/WikiExportDialog.svelte"),
      import("#lib/components/tournament/TimeEditDialog.svelte"),
      import("#lib/components/tournament/FinalTimeDialog.svelte"),
      import("#lib/components/players/PlayerProfileDialog.svelte"),
      import("#lib/components/tournament/LiveHandoff.svelte"),
      import("#lib/components/tournament/StartCheckinDialog.svelte"),
    ]);
    return {
      WikiExportDialog: wiki.default,
      TimeEditDialog: time.default,
      FinalTimeDialog: finalTime.default,
      PlayerProfileDialog: playerEdit.default,
      LiveHandoff: handoffPart.default,
      StartCheckinDialog: startCheckin.default,
    };
  });
  const loadShareDialog = lazy(() => import("#lib/components/tournament/ShareDialog.svelte"));
  // Tabs and tools not every visit needs load when first shown or used.
  const loadGuideTab = lazy(() => import("#lib/components/tournament/EventGuideTab.svelte"));
  const loadLiveTab = lazy(() => import("#lib/components/tournament/EventLiveTab.svelte"));
  const loadBracketShare = lazy(() => import("#lib/components/tournament/BracketShareDialog.svelte"));
  // 管理选手 / 管理小组 (admins only).
  const loadParticipants = lazy(() => import("#lib/components/tournament/ParticipantsCard.svelte"));

  let tid = $derived(page.params.id);
  let isAdmin = $derived(!!userState.adminToken);
  const data = new EventData(() => tid, () => isAdmin);
  let tournament = $derived(data.tournament);
  // A ranked ladder period's event (event_kind 'ladder', id ladder-<period id>) is shown on the 天梯赛 tab.
  $effect(() => {
    if (tournament?.event_kind === "ladder") goto(`/ranked?period=${encodeURIComponent(String(tournament.id).replace(/^ladder-/, ""))}`, { replaceState: true });
  });
  const load = () => data.load();

  // Two-stage events: a group stage (Swiss, or single-/double-elimination
  // brackets per group; `format` says which), then an elimination playoff
  // (`playoff_format`). The elimination views and placements only ever see
  // playoff matches.
  let isTwoStage = $derived(isTwoStageEvent(tournament));
  let inPlayoffs = $derived(inPlayoffStage(tournament));
  let bracketMatches = $derived(bracketMatchesOf(tournament));
  // Group stage played as brackets (not Swiss).
  let hasGroupBrackets = $derived(isTwoStage && tournament?.format !== "swiss");
  let groupFormatLabel = $derived(GROUP_FORMATS.find((f) => f.id === tournament?.format)?.label || "瑞士轮");
  let isDoubleElim = $derived(isDoubleElimEvent(tournament));
  let isSwiss = $derived(tournament?.format === "swiss");
  let stageView = $state(null); // "group" | "playoff"; null follows the current stage
  // Before the playoff exists only the group stage can be shown.
  let shownStage = $derived(inPlayoffs ? stageView || "playoff" : "group");
  let playoffBusy = $state(false);

  let matchOrder = $derived(buildMatchOrder(tournament?.matches || []));
  let playerName = $derived(playerNamer(tournament, bracketMatches));
  let matchRoundLabel = $derived(roundLabeler(tournament, bracketMatches));
  let podium = $derived(podiumOf(tournament, bracketMatches));
  let standings = $derived(tournament ? eventStandings(tournament, bracketMatches) : []);
  let banpickEnabled = $derived(tournament?.banpick_enabled !== false);
  let isRegistered = $derived(tournament?.players?.some((p) => p.id === userState.id));

  let swissRoundsLabel = $derived(
    tournament?.swiss_rounds_auto
      ? `${tournament?.swiss_rounds_effective ?? "?"} 轮（自动单循环）`
      : `${tournament?.swiss_rounds ?? "?"} 轮`,
  );
  let startBlocked = $derived(
    startBlockedMessage(
      tournament?.format,
      tournament?.players?.length || 0,
      tournament?.swiss_rounds,
      isTwoStage
        ? { groupCount: groupCountOf(tournament), perGroup: tournament?.advance_per_group, playoffFormat: tournament?.playoff_format }
        : null,
    ) || assignedGroupsMessage(tournament),
  );

  // Time vote: suggested times merged with the votes cast. The clock ticks so a
  // time that starts while the page is open can't be voted for any more.
  let voteNow = $state.raw(beijingClock());
  $effect(() => {
    if (tournament?.status !== "voting") return;
    const timer = setInterval(() => (voteNow = beijingClock()), 30_000);
    return () => clearInterval(timer);
  });
  let voteOptions = $derived(voteOptionsFrom(tournament?.votes || [], upcomingSuggestions(data.playTimes, voteNow), voteNow));

  // Dialogs
  let finalTimeDialog = $state(null);
  let timeEditDialog = $state(null);
  let startDialog = $state(null);
  let shareDialog = $state(null);
  let wikiDialog = $state(null);
  let matchReport = $state(null);
  let playerEditor = $state(null);
  // The full player profile dialog (same as the player list): the roster
  // rows carry only part of the profile, so load the whole record first and
  // keep the team shown in this event. All players feed the merge tool.
  let allPlayers = $state([]);
  async function editPlayer(p) {
    if (!ensureAdmin()) return;
    try {
      const [full, list] = await Promise.all([API.getPlayer(p.id), allPlayers.length ? allPlayers : API.listPlayers()]);
      allPlayers = list;
      playerEditor?.openEdit({ ...full, team: p.team ?? full.team }, { tournamentId: tid });
    } catch (e) {
      toast.error("获取选手资料失败: " + e.message);
    }
  }
  async function playerChanged() {
    allPlayers = [];
    await load();
  }
  // Podium for the results post: champion, runner-up, third place(s).
  let sharePodium = $derived.by(() => {
    if (!podium) return [];
    const thirds = standings.filter((r) => String(r.rank).startsWith("第 3")).map((r) => r.display_name || r.id);
    return [[playerName(podium.champion)], podium.runnerUp ? [playerName(podium.runnerUp)] : [], thirds];
  });

  // Live channel of this console (remembered per event in this browser):
  // the live match and overlay controls act on it; other channels' live
  // matches are shown but left alone. `live` is the event as the channel
  // sees it.
  let liveChannel = $state(1);
  let live = $derived(withChannel(tournament, liveChannel));
  let otherChannels = $derived(liveElsewhere(tournament, liveChannel));
  let channelChoices = $derived(channelOptions(tournament, liveChannel));
  // Overlay controls: round controls need a non-empty list even before a
  // playoff exists; stages as the overlay picks them.
  let overlayMatches = $derived(bracketMatches.length ? bracketMatches : tournament?.matches || []);
  let overlayStageList = $derived(overlayStages(overlayStageMatches(tournament)));
  let overlayShownStage = $derived(pickStage(overlayStageList, live?.overlay_stage || null));

  // "Going live" mode: only this browser forces the next-match flow.
  let handoff = $state(null);
  let streamMode = $state(false);
  $effect(() => {
    liveChannel = savedChannel(tid);
    streamMode = isAdmin && savedStreamMode(tid);
  });
  // Next match to stream: not one already live on another channel.
  let nextMatchCandidates = $derived(
    playableInOrder(tournament?.matches || [], matchOrder).filter((m) => !otherChannels.has(m.id)),
  );

  function changeChannel(channel) {
    handoff?.clearHud();
    liveChannel = channel;
    saveChannel(tid, channel);
  }

  function ensureAdmin() {
    if (isAdmin) return true;
    toast.error("此操作需要管理员权限，请先点击右上角盾牌图标登录");
    return false;
  }

  // Actions that need a player identity first open the profile dialog.
  const needsIdentity = needsProfile;

  onMount(load);

  // Registration and seeds (#lib/event/event-registration.js).
  const { doRegister, doBatchRegister, doUnregister, autoSeed, randomizeSeed, reorderSeeds } = registrationActions({
    tid: () => tid,
    tournament: () => data.tournament,
    setTournament: (t) => (data.tournament = t),
    seedOrder: () => data.seedOrder,
    setSeedOrder: (ids) => (data.seedOrder = ids),
    isAdmin: () => isAdmin,
    load,
    refreshPreview: () => data.refreshPreview(),
    ensureAdmin,
    needsIdentity,
  });

  // Status, playoffs, Swiss rounds, live match, JSON (#lib/event/event-stage.js).
  const { changeStatus, setCheckin, openCheckin, checkInFor, toggleActiveMatch, startPlayoffs, withdrawPlayoffs, editSwissRounds, downloadJson } = stageActions({
    tid: () => tid,
    tournament: () => data.tournament,
    setTournament: (t) => (data.tournament = t),
    bracketMatches: () => bracketMatches,
    live: () => live,
    liveChannel: () => liveChannel,
    setStageView: (v) => (stageView = v),
    setPlayoffBusy: (b) => (playoffBusy = b),
    isAdmin: () => isAdmin,
    load,
    ensureAdmin,
  });

  // Tabs (#lib/event/event-tabs.js), kept in the address hash. Each switch is a
  // history entry (shallow routing), so the back button moves between
  // tabs; back / forward and #guide links are read from the address.
  let chosenTab = $state("");
  const readHash = () => (chosenTab = tabFromHash(window.location.hash));
  onMount(() => {
    readHash();
    window.addEventListener("popstate", readHash);
    window.addEventListener("hashchange", readHash);
    return () => {
      window.removeEventListener("popstate", readHash);
      window.removeEventListener("hashchange", readHash);
    };
  });
  let tabs = $derived(eventTabs(tournament, { hasTemplate: Boolean(data.bpTemplate), isAdmin, banpickEnabled }));
  let activeTab = $derived(activeTabOf(tournament, chosenTab));
  function selectTab(id) {
    if (id === activeTab && chosenTab) return;
    chosenTab = id;
    pushState(`#${id}`, {});
  }

  // Starting an event with check-in goes through the absentees dialog.
  function onStatus(status) {
    if (status === "in_progress" && tournament?.status === "registration" && tournament?.checkin?.enabled) {
      if (ensureAdmin()) startDialog?.start();
      return;
    }
    changeStatus(status);
  }

  // 分享 → 对阵分享图: what the bracket tab shows, in full (#lib/bracket/bracket-image.js).
  let bracketShare = $state(null);
  let shareInput = $derived(
    tournament && !(tournament.status === "registration" && (tournament.players?.length || 0) < (isDoubleElim ? 4 : 2))
      ? bracketShareInput(live, { isSwiss, isTwoStage, hasGroupBrackets, shownStage, bracketMatches, isDoubleElim })
      : null,
  );

  // The bracket picture (image code and dialog) loads on first use.
  let BracketShare = $state(null);
  async function shareBracket() {
    try {
      BracketShare ??= (await loadBracketShare()).default;
    } catch (e) {
      toast.error("加载失败: " + e.message);
      return;
    }
    await tick();
    bracketShare?.generate();
  }

  // The share dialog loads on first use.
  let ShareDialog = $state(null);
  async function openShare() {
    try {
      ShareDialog ??= (await loadShareDialog()).default;
    } catch (e) {
      toast.error("加载失败: " + e.message);
      return;
    }
    await tick();
    shareDialog?.start();
  }

  // After a time dialog saved: show its result, then reload.
  async function savedEvent(t) {
    data.tournament = t;
    await load();
  }

  const openMatch = (m) => matchReport?.openDetails(m);
</script>

<svelte:head><title>{tournament?.name || "赛事"} · Potato Cup</title></svelte:head>

{#if data.loading || !tournament}
  <EventPageStatus loading={data.loading} />
{:else}
  {#snippet loadFailed(e)}
    <p class="py-12 text-center text-xs text-destructive">加载失败: {e.message}</p>
  {/snippet}
  {#snippet loading()}
    <p class="py-12 text-center text-xs text-muted-foreground">正在加载…</p>
  {/snippet}

  <!-- 管理选手 / 管理小组 (admins, before the start). -->
  {#snippet participants()}
    {#await loadParticipants() then { default: ParticipantsCard }}
      <ParticipantsCard
        {tournament}
        {tid}
        {isAdmin}
        seedOrder={data.seedOrder}
        {playerName}
        onauto={autoSeed}
        onrandom={randomizeSeed}
        onreorder={reorderSeeds}
        onedit={editPlayer}
        onremove={doUnregister}
        onreload={load}
      />
    {:catch e}
      {@render loadFailed(e)}
    {/await}
  {/snippet}

  {#snippet roster(wide = false)}
    <RosterCard {tournament} {isAdmin} {wide} onmore={() => selectTab("players")} onedit={editPlayer} onunregister={doUnregister} oncheckin={checkInFor} />
  {/snippet}

  {#snippet bracket()}
    <EventBracketCard
      tournament={live}
      {tid}
      liveElsewhere={otherChannels}
      {isAdmin}
      {bracketMatches}
      {isTwoStage}
      {inPlayoffs}
      {isSwiss}
      {isDoubleElim}
      {hasGroupBrackets}
      {groupFormatLabel}
      {banpickEnabled}
      {matchOrder}
      {playerName}
      roundLabel={matchRoundLabel}
      {playoffBusy}
      {shownStage}
      bind:stageView
      onopen={openMatch}
      onbanpick={(m) => matchReport?.openBanPick(m)}
      ontoggleactive={toggleActiveMatch}
      oneditrounds={editSwissRounds}
      onstartplayoffs={startPlayoffs}
      onwithdrawplayoffs={withdrawPlayoffs}
    />
  {/snippet}

  <div class="space-y-6">
    <!-- Header: title, tags, time; admin stage controls -->
    <div class="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/60 pb-5">
      <EventHeader
        bind:tournament={data.tournament}
        {tid}
        {isAdmin}
        statusText={eventStatusLabel(tournament.status)}
        {isSwiss}
        {isTwoStage}
        {hasGroupBrackets}
        {swissRoundsLabel}
        {isRegistered}
        onreload={load}
        onedittime={() => timeEditDialog?.start()}
        oncheckinchange={setCheckin}
      />
      {#if isAdmin}
        <StatusControls
          status={tournament.status}
          {startBlocked}
          canStart={!startBlocked}
          consoleHref="/tournament/{encodeURIComponent(tid)}/console"
          checkin={tournament.checkin}
          oncheckin={openCheckin}
          onendvoting={() => finalTimeDialog?.start()}
          onstatus={onStatus}
        />
      {/if}
    </div>

    <!-- The signed-in player's next step: check-in, next match, reports
         (right under the header: it is what a player comes here for). -->
    <MyMatchCard
      {tournament}
      {tid}
      playerId={userState.id}
      {matchOrder}
      banpick={banpickEnabled && Boolean(data.bpTemplate)}
      roundLabel={matchRoundLabel}
      {playerName}
      {needsIdentity}
      onbanpick={(m) => matchReport?.openBanPick(m)}
      onreport={(m) => matchReport?.report(m)}
      onconfirm={(m) => matchReport?.confirmReport(m)}
      ondispute={(m) => matchReport?.disputeReport(m)}
      onwithdraw={(m) => matchReport?.withdrawReport(m)}
      onreload={load}
    />

    <!-- Where the event is: the current step, and every step in its menu. -->
    <PhaseStepper {tournament} />

    <EventTabBar
      {tabs}
      active={activeTab}
      onselect={selectTab}
      onshare={openShare}
      onsharebracket={shareInput ? shareBracket : null}
      finished={tournament.status === "completed"}
    />

    {#if activeTab === "overview"}
      <EventOverviewTab
        {tournament}
        {live}
        {tid}
        {isAdmin}
        {isRegistered}
        unregisteredPlayers={data.unregisteredPlayers}
        {participants}
        {voteOptions}
        {voteNow}
        {podium}
        {standings}
        {isSwiss}
        {isTwoStage}
        {isDoubleElim}
        {matchOrder}
        roundLabel={matchRoundLabel}
        {playerName}
        {bracket}
        {roster}
        onregister={doRegister}
        onunregister={doUnregister}
        onbatch={doBatchRegister}
        onreload={load}
        onexportjson={downloadJson}
        onexportwiki={() => wikiDialog?.start()}
        onopenmatch={openMatch}
      />
    {:else if activeTab === "guide"}
      {#await loadGuideTab()}
        {@render loading()}
      {:then { default: EventGuideTab }}
        <EventGuideTab {tournament} rules={data.bpTemplate?.rules || null} banpickEnabled={banpickEnabled && Boolean(data.bpTemplate)} onselect={selectTab} />
      {:catch e}
        {@render loadFailed(e)}
      {/await}
    {:else if activeTab === "bracket"}
      {#if tournament.status === "registration" && (tournament.players?.length || 0) < (isDoubleElim ? 4 : 2)}
        <EmptyState title="还没有对阵" hint="报名人数够了之后这里会显示对阵预览。" />
      {:else}
        {@render bracket()}
      {/if}
    {:else if activeTab === "pool"}
      <EventPoolTab bind:tournament={data.tournament} {tid} {isAdmin} template={data.bpTemplate} templates={data.vehicleTemplates} {banpickEnabled} spaded={data.bpSpaded} statshark={data.statshark} onspaded={() => (data.spadedRev += 1)} />
    {:else if activeTab === "players"}
      <RosterCard {tournament} {isAdmin} detailed onedit={editPlayer} onunregister={doUnregister} oncheckin={checkInFor} />
    {:else if activeTab === "live"}
      {#await loadLiveTab()}
        {@render loading()}
      {:then { default: EventLiveTab }}
      <EventLiveTab
        {live}
        {tid}
        channel={liveChannel}
        {channelChoices}
        elsewhere={otherChannels}
        {isAdmin}
        {streamMode}
        {matchOrder}
        roundLabel={matchRoundLabel}
        {playerName}
        {overlayMatches}
        {overlayStageList}
        {overlayShownStage}
        onchannel={changeChannel}
        onopenmatch={openMatch}
        onstreamstart={() => handoff?.start()}
        onstreamend={() => handoff?.stop()}
        onclearhud={() => handoff?.clearHud()}
      />
      {:catch e}
        {@render loadFailed(e)}
      {/await}
    {/if}
  </div>

  <!-- Phones: the player's next action, once its own button is out of view. -->
  <PlayerActionBar
    {tournament}
    {tid}
    playerId={userState.id}
    order={matchOrder}
    canSignUp={tournament.status === "registration" && !tournament.source_url}
    {isRegistered}
    banpick={banpickEnabled && Boolean(data.bpTemplate)}
    {needsIdentity}
    onregister={() => doRegister("")}
    onbanpick={(m) => matchReport?.openBanPick(m)}
    onreport={(m) => matchReport?.report(m)}
    onreload={load}
  />
{/if}

<!-- Reporting a match: Ban / Pick, score, walkover, correction -->
<MatchReport
  bind:this={matchReport}
  {tournament}
  {tid}
  {isAdmin}
  {banpickEnabled}
  bpTemplate={data.bpTemplate}
  bpSpaded={data.bpSpaded}
  {playerName}
  {matchRoundLabel}
  {live}
  {liveChannel}
  {handoff}
  {ensureAdmin}
  {needsIdentity}
  onreload={load}
/>

{#if isAdmin}
  {#await loadAdminDialogs() then A}
    <A.TimeEditDialog bind:this={timeEditDialog} {tid} current={tournament?.scheduled_time} {ensureAdmin} onsaved={savedEvent} />
    <A.FinalTimeDialog bind:this={finalTimeDialog} {tid} options={voteOptions} {ensureAdmin} {needsIdentity} onsaved={savedEvent} />
    <A.StartCheckinDialog bind:this={startDialog} {tid} {tournament} onstarted={load} />
    <A.WikiExportDialog bind:this={wikiDialog} {tid} />
    <A.PlayerProfileDialog bind:this={playerEditor} players={allPlayers} {isAdmin} onchanged={playerChanged} />
    <!-- Going live: next-match hand-off, HUD countdown, pre-flight checklist -->
    <A.LiveHandoff
      bind:this={handoff}
      bind:streamMode
      tournament={live}
      {tid}
      channel={liveChannel}
      {isAdmin}
      candidates={nextMatchCandidates}
      {overlayMatches}
      {matchOrder}
      roundLabel={matchRoundLabel}
      {playerName}
      {ensureAdmin}
      onreload={load}
      banpick={banpickEnabled && Boolean(data.bpTemplate)}
    />
  {/await}
{/if}

<!-- Ready-to-paste Discord post (loaded on first use) -->
{#if tournament && shareInput && BracketShare}
  <BracketShare bind:this={bracketShare} tournament={live} {...shareInput} {playerName} />
{/if}
{#if tournament && ShareDialog}
  <ShareDialog bind:this={shareDialog} {tournament} podium={sharePodium} {standings} />
{/if}
