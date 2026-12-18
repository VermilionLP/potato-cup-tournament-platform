<script>
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  // Event page: wires the event's data (#lib/event-data.svelte.js: loading,
  // live updates, templates, players) to its sections and actions
  // (#lib/event-registration.js, #lib/event-stage.js; reporting is
  // MatchReport). What it shows is derived in #lib/event-view.js; the tabs
  // are EventOverviewTab / EventBracketCard / EventPoolTab / RosterCard /
  // EventLiveTab in #lib/components/tournament. Admin-only dialogs load only
  // for admins and the share dialog on first use (#lib/lazy.js).
  import { onMount, tick } from "svelte";
  import { lazy } from "#lib/lazy.js";
  import { toast } from "svelte-sonner";
  import { page } from "$app/state";
  import { pushState } from "$app/navigation";
  import { userState } from "#lib/user.svelte.js";
  import { EventData } from "#lib/event-data.svelte.js";
  import { buildMatchOrder } from "#lib/bracket.js";
  import { overlayStages, pickStage } from "#lib/overlay.js";
  import { suggestedVoteTimes, voteOptionsFrom } from "#lib/votes.js";
  import { activeTabOf, eventTabs, tabFromHash } from "#lib/event-tabs.js";
  import { GROUP_FORMATS, startBlockedMessage } from "#lib/tournament.js";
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
  } from "#lib/event-view.js";
  import EventHeader from "#lib/components/tournament/EventHeader.svelte";
  import StatusControls from "#lib/components/tournament/StatusControls.svelte";
  import PhaseStepper from "#lib/components/tournament/PhaseStepper.svelte";
  import MyMatchCard from "#lib/components/tournament/MyMatchCard.svelte";
  import PlayerActionBar from "#lib/components/tournament/PlayerActionBar.svelte";
  import EventTabBar from "#lib/components/tournament/EventTabBar.svelte";
  import EventOverviewTab from "#lib/components/tournament/EventOverviewTab.svelte";
  import EventBracketCard from "#lib/components/tournament/EventBracketCard.svelte";
  import { bracketShareInput } from "#lib/bracket-share.js";
  import EventPoolTab from "#lib/components/tournament/EventPoolTab.svelte";
  import RosterCard from "#lib/components/tournament/RosterCard.svelte";
  import EventPageStatus from "#lib/components/tournament/EventPageStatus.svelte";
  import MatchReport from "#lib/components/tournament/MatchReport.svelte";
  import { registrationActions } from "#lib/event-registration.js";
  import { stageActions } from "#lib/event-stage.js";
  import { draftStartMessage, usesGroupDraft } from "#lib/group-draft.js";
  import { assignedGroupsMessage, groupCountOf } from "#lib/group-assign.js";
  import { channelOptions, liveElsewhere, savedChannel, savedStreamMode, saveChannel, withChannel } from "#lib/live-channels.js";

  const loadAdminDialogs = lazy(async () => {
    const [wiki, time, finalTime, playerEdit, handoffPart, startCheckin] = await Promise.all([
      import("#lib/components/tournament/WikiExportDialog.svelte"),
      import("#lib/components/tournament/TimeEditDialog.svelte"),
      import("#lib/components/tournament/FinalTimeDialog.svelte"),
      import("#lib/components/tournament/PlayerEditDialog.svelte"),
      import("#lib/components/tournament/LiveHandoff.svelte"),
      import("#lib/components/tournament/StartCheckinDialog.svelte"),
    ]);
    return {
      WikiExportDialog: wiki.default,
      TimeEditDialog: time.default,
      FinalTimeDialog: finalTime.default,
      PlayerEditDialog: playerEdit.default,
      LiveHandoff: handoffPart.default,
      StartCheckinDialog: startCheckin.default,
    };
  });
  const loadShareDialog = lazy(() => import("#lib/components/tournament/ShareDialog.svelte"));
  // Tabs and tools not every visit needs load when first shown or used.
  const loadGuideTab = lazy(() => import("#lib/components/tournament/EventGuideTab.svelte"));
  const loadLiveTab = lazy(() => import("#lib/components/tournament/EventLiveTab.svelte"));
  const loadBracketShare = lazy(() => import("#lib/components/tournament/BracketShareDialog.svelte"));
  // 选人仪式 (group draft): only events that form their groups by it.
  const loadParticipants = lazy(() => import("#lib/components/tournament/ParticipantsCard.svelte"));

  let tid = $derived(page.params.id);
  let isAdmin = $derived(!!userState.adminToken);
  const data = new EventData(() => tid, () => isAdmin);
  let tournament = $derived(data.tournament);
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
  let groupDraft = $derived(usesGroupDraft(tournament));
  let startBlocked = $derived(
    startBlockedMessage(
      tournament?.format,
      tournament?.players?.length || 0,
      tournament?.swiss_rounds,
      isTwoStage
        ? { groupCount: groupDraft ? null : groupCountOf(tournament), perGroup: tournament?.advance_per_group, playoffFormat: tournament?.playoff_format, groupDraft }
        : null,
    ) || (tournament?.status === "registration" ? draftStartMessage(tournament) : null) || assignedGroupsMessage(tournament),
  );

  // Time vote: suggested times (moved by "顺延一周") merged with the votes cast.
  let voteWeekOffset = $state(0);
  let voteOptions = $derived(voteOptionsFrom(tournament?.votes || [], suggestedVoteTimes(data.playTimes, voteWeekOffset)));

  // Dialogs
  let finalTimeDialog = $state(null);
  let timeEditDialog = $state(null);
  let startDialog = $state(null);
  let shareDialog = $state(null);
  let wikiDialog = $state(null);
  let matchReport = $state(null);
  let playerEditor = $state(null);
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
  function needsIdentity() {
    if (userState.qqGroup && userState.id) return false;
    toast.error("此操作需要先填写 QQ / Discord 联系方式与选手 ID。已为您打开配置面板！");
    document.getElementById("header-profile-button")?.click();
    return true;
  }

  onMount(load);

  // Registration and seeds (#lib/event-registration.js).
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

  // Status, playoffs, Swiss rounds, live match, JSON (#lib/event-stage.js).
  const { changeStatus, setCheckin, checkInFor, toggleActiveMatch, startPlayoffs, withdrawPlayoffs, editSwissRounds, downloadJson } = stageActions({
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

  // Tabs (#lib/event-tabs.js), kept in the address hash. Each switch is a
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

  // 分享 → 对阵分享图: what the bracket tab shows, in full (#lib/bracket-image.js).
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

  <!-- 管理选手 / 管理小组 (admins before the start; the 选人仪式 for everyone). -->
  {#snippet participants()}
    {#await loadParticipants() then { default: ParticipantsCard }}
      <ParticipantsCard
        {tournament}
        {tid}
        {isAdmin}
        playerId={userState.id}
        {needsIdentity}
        seedOrder={data.seedOrder}
        {playerName}
        onauto={autoSeed}
        onrandom={randomizeSeed}
        onreorder={reorderSeeds}
        onedit={(p) => playerEditor?.edit(p)}
        onremove={doUnregister}
        onreload={load}
      />
    {:catch e}
      {@render loadFailed(e)}
    {/await}
  {/snippet}

  {#snippet roster()}
    <RosterCard {tournament} {isAdmin} onedit={(p) => playerEditor?.edit(p)} onunregister={doUnregister} oncheckin={checkInFor} />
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

    <!-- 选人仪式 during registration: the groups being picked. -->
    {#if groupDraft && tournament.status === "registration"}
      {@render participants()}
    {/if}

    <!-- Phones: the status chip in the header says the stage. -->
    <div class="hidden sm:block"><PhaseStepper {tournament} /></div>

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
        participants={groupDraft ? null : participants}
        {voteOptions}
        bind:weekOffset={voteWeekOffset}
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
      {:else if groupDraft && tournament.status === "registration" && !(tournament.matches?.length)}
        <EmptyState title="还没有分组" hint="这场赛事用选人仪式分组，选人完成后这里会显示各组的对阵预览。" />
      {:else}
        {@render bracket()}
      {/if}
    {:else if activeTab === "pool"}
      <EventPoolTab bind:tournament={data.tournament} {tid} {isAdmin} template={data.bpTemplate} templates={data.vehicleTemplates} {banpickEnabled} spaded={data.bpSpaded} statshark={data.statshark} onspaded={() => (data.spadedRev += 1)} />
    {:else if activeTab === "players"}
      {#if groupDraft && tournament.status !== "registration" && tournament.group_draft}
        <div class="mb-4">{@render participants()}</div>
      {/if}
      {@render roster()}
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
    canSignUp={tournament.status === "registration" && !tournament.source_url && !(groupDraft && tournament.group_draft)}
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
    <A.PlayerEditDialog bind:this={playerEditor} {tid} {ensureAdmin} onsaved={load} />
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
