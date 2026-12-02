<script>
  // What a War Thunder replay shows (a summary from
  // @potato-cup/shared/wrpl.js): the battle (map, mode, time, length, who
  // won), both teams' players with kills, deaths, assists, score and
  // vehicles (a player's row opens their whole lineup), and the kills in
  // order and the flight paths when the replay's packets were read
  // (ReplayTimeline, ReplayTracks, ReplayDuel, ReplayEnergy, ReplayShots; picking a kill moves the paths there). `highlight` marks
  // replay players who are the match's players ({ [replay id]: site id }).
  import Tag from "#lib/components/ui/tag/tag.svelte";
  import ReplayTimeline from "#lib/components/replay/ReplayTimeline.svelte";
  import ReplayTracks from "#lib/components/replay/ReplayTracks.svelte";
  import ReplayShots from "#lib/components/replay/ReplayShots.svelte";
  import ReplayDuel from "#lib/components/replay/ReplayDuel.svelte";
  import ReplayEnergy from "#lib/components/replay/ReplayEnergy.svelte";
  import { formatInZone } from "#lib/datetime.js";
  import { loadUnitIndex, slotImage, slotImageDirect, wikiPage } from "#lib/wt-units.js";
  import {
    conditionsLabel, durationLabel, kindLabel, killsOf, mapLabel, modeLabel, outcomeLabel, unitNames, vehicleTypeLabel,
  } from "#lib/replays.js";
  import { i18n } from "#lib/i18n/locale.svelte.js";
  import TrophyIcon from "@lucide/svelte/icons/trophy";

  let { summary, highlight = {}, compact = false } = $props();

  // Vehicles by the name the wiki gives them (English, as in the game's
  // shop), else a name from the index, else the unit id.
  let names = $state(new Map());
  let titles = $state(/** @type {Record<string, string>} */ ({}));
  $effect(() => {
    const english = i18n.locale === "en";
    loadUnitIndex().then((index) => {
      names = unitNames(index, english);
      titles = index.titles || {};
    });
  });
  const vehicleName = (unit) => titles[unit] || names.get(unit) || unit;

  let open = $state({});
  let at = $state(0); // the flight paths' moment (s)
  const TEAM_DOT = { 1: "bg-sky-500", 2: "bg-rose-500" };
  const outcome = $derived(outcomeLabel(summary));
  const facts = $derived(
    [
      modeLabel(summary),
      conditionsLabel(summary),
      summary.duration != null ? `时长 ${durationLabel(summary.duration)}` : "",
      summary.timeLimit ? `限时 ${summary.timeLimit} 分钟` : "",
    ].filter(Boolean),
  );

  // A player's numbers when their row is open: [label, value], zeros left out
  // (but kills always shown).
  const details = (p) =>
    [
      ["空中击杀", p.airKills, true],
      ["地面击杀", p.groundKills, true],
      ["海上击杀", p.navalKills],
      ["AI 击杀", p.aiKills],
      ["误伤队友", p.teamKills],
      ["占点", p.captures],
    ].filter(([, n, always]) => always || n);
  const killTitle = (p) => details(p).filter(([label]) => label.includes("击杀")).map(([label, n]) => `${label} ${n}`).join(" · ");

  function fallback(e, unit) {
    const img = e.currentTarget;
    if (img.dataset.tried !== "1") {
      img.dataset.tried = "1";
      img.src = slotImageDirect(unit);
    } else img.style.visibility = "hidden";
  }
</script>

<div class="space-y-3">
  <section class="rounded-xl border border-border bg-card/40 px-4 py-3">
    <div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div class="min-w-0 space-y-0.5">
        <h2 class="truncate text-lg font-extrabold text-foreground" title={summary.level}>{mapLabel(summary.level) || "未知地图"}</h2>
        <p class="truncate text-small text-muted-foreground" title={summary.missionFile}>{summary.mission}</p>
      </div>
      <Tag tone={outcome.tone === "win" ? "success" : "neutral"}>
        {#if outcome.tone === "win"}<TrophyIcon class="h-3 w-3" />{/if}{outcome.text}
      </Tag>
    </div>
    <div class="mt-2 flex flex-wrap gap-1.5">
      <Tag tone="info">{kindLabel(summary.kind)}</Tag>
      {#each facts as f (f)}<Tag>{f}</Tag>{/each}
    </div>
    <p class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-small text-muted-foreground">
      {#if summary.startTime}<span>开始于 {formatInZone(new Date(summary.startTime * 1000))}</span>{/if}
      <span>场次 ID <span class="num select-all">{summary.sessionId}</span></span>
      {#if summary.author}
        <span>录制者 <span class="font-semibold text-foreground">{summary.author.name}</span></span>
        {#if summary.author.team}<span>{`队伍 ${summary.author.team}`}</span>{/if}
      {/if}
    </p>
  </section>

  {#if !summary.hasResults}
    <p class="rounded-lg bg-muted/50 px-3 py-2 text-small text-muted-foreground">
      这个文件里没有结算数据。服务器录像分成很多段，只有最后一段带结算；也可以直接粘贴服务器录像链接。
    </p>
  {:else}
    <div class="grid gap-3 {compact ? '' : 'lg:grid-cols-2'}">
      {#each summary.teams as team (team.team)}
        {@const won = summary.winner === team.team}
        <section class="overflow-hidden rounded-xl border {won ? 'border-win/50' : 'border-border'} bg-card/40">
          <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2 {won ? 'bg-win/10' : 'bg-muted/30'}">
            <span class="flex items-center gap-1.5 text-sm font-bold text-foreground">
              {#if summary.kills?.length && TEAM_DOT[team.team]}<span class="h-2 w-2 rounded-full {TEAM_DOT[team.team]}" title="时间线里的颜色"></span>{/if}
              {team.team ? `队伍 ${team.team}` : "未分队"}
              {#if won}<Tag tone="success"><TrophyIcon class="h-3 w-3" />获胜</Tag>{/if}
            </span>
            <span class="num flex gap-2 text-small text-muted-foreground">
              <span>{`${team.players.length} 人`}</span><span>{`击杀 ${team.totals.kills}`}</span><span>{`死亡 ${team.totals.deaths}`}</span><span>{`得分 ${team.totals.score}`}</span>
            </span>
          </header>
          <div class="grid grid-cols-[minmax(0,1fr)_2.25rem_2.25rem_2.25rem_3.25rem] items-center gap-x-1 px-3 py-1 text-label font-bold uppercase tracking-wider text-muted-foreground">
            <span>玩家 / 载具</span><span class="text-right" title="击杀">杀</span><span class="text-right" title="死亡">死</span><span class="text-right" title="助攻">助</span><span class="text-right">得分</span>
          </div>
          <ul class="divide-y divide-border/40">
            {#each team.players as p (p.id)}
              {@const main = p.vehicles[0]}
              {@const mine = highlight[p.id]}
              <li class={mine ? "bg-primary/10" : ""}>
                <button
                  type="button"
                  class="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_2.25rem_2.25rem_2.25rem_3.25rem] items-center gap-x-1 px-3 py-1.5 text-left hover:bg-muted/40"
                  onclick={() => (open = { ...open, [p.id]: !open[p.id] })}
                  aria-expanded={!!open[p.id]}
                >
                  <span class="min-w-0">
                    <span class="flex min-w-0 items-baseline gap-1">
                      {#if p.clan}<span class="shrink-0 text-small text-muted-foreground">{p.clan}</span>{/if}
                      <span class="truncate text-sm font-semibold {mine ? 'text-brand-ink' : 'text-foreground'}">{p.name}</span>
                      {#if mine && mine !== p.name}<span class="shrink-0 text-small text-brand-ink">（{mine}）</span>{/if}
                    </span>
                    {#if main}
                      <span class="flex min-w-0 items-center gap-1 text-small text-muted-foreground">
                        <img src={slotImage(main.unit)} alt="" loading="lazy" class="h-4 w-8 shrink-0 object-contain object-left" onerror={(e) => fallback(e, main.unit)} />
                        <span class="truncate">{vehicleName(main.unit)}</span>
                        {#if p.vehicles.length > 1}<span class="shrink-0">+{p.vehicles.length - 1}</span>{/if}
                      </span>
                    {/if}
                  </span>
                  <span class="num text-right text-sm" title={killTitle(p)}>{killsOf(p)}</span>
                  <span class="num text-right text-sm">{p.deaths}</span>
                  <span class="num text-right text-sm">{p.assists}</span>
                  <span class="num text-right text-sm font-semibold">{p.score}</span>
                </button>
                {#if open[p.id]}
                  <div class="space-y-1.5 px-3 pb-2 text-small text-muted-foreground">
                    <p class="flex flex-wrap gap-x-3">
                      {#each details(p) as [label, n] (label)}<span>{label} <span class="num text-foreground">{n}</span></span>{/each}
                    </p>
                    {#if p.vehicles.length}
                      <div class="flex flex-wrap gap-1.5">
                        {#each p.vehicles as v (v.unit)}
                          <a
                            href={wikiPage(v.unit)}
                            target="_blank"
                            rel="noopener"
                            title={v.main ? "决定分房的载具" : ""}
                            class="flex items-center gap-1 rounded-md border px-1.5 py-0.5 hover:border-primary/50 {v.main ? 'border-primary/50 text-foreground' : 'border-border'}"
                          >
                            <img src={slotImage(v.unit)} alt="" loading="lazy" class="h-5 w-10 object-contain object-left" onerror={(e) => fallback(e, v.unit)} />
                            <span>{vehicleName(v.unit)}</span>
                            {#if v.type}<span class="text-muted-foreground/80">· {vehicleTypeLabel(v.type)}</span>{/if}
                          </a>
                        {/each}
                      </div>
                    {/if}
                  </div>
                {/if}
              </li>
            {/each}
          </ul>
        </section>
      {/each}
    </div>
    {#if summary.tracks?.length}
      <ReplayTracks tracks={summary.tracks} kills={summary.kills || []} weapons={summary.weapons || []} players={(summary.teams || []).flatMap((x) => x.players)} {vehicleName} duration={summary.duration} bind:at {highlight} level={summary.level} />
      <ReplayDuel tracks={summary.tracks} kills={summary.kills || []} duration={summary.duration} bind:at {highlight} />
      <ReplayEnergy tracks={summary.tracks} duration={summary.duration} bind:at {highlight} />
      {#if summary.tracks.some((t) => t.shots || t.hitsTaken != null)}
        <ReplayShots tracks={summary.tracks} author={summary.author} {highlight} />
      {/if}
    {/if}
    {#if summary.kills?.length}
      <ReplayTimeline
        kills={summary.kills}
        duration={summary.duration}
        {highlight}
        {vehicleName}
        onpick={summary.tracks?.length ? (t) => (at = t) : null}
      />
    {/if}
  {/if}
</div>
