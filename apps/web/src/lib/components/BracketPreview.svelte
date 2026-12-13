<script>
  import { onMount } from "svelte";
  import { roundLabel } from "$lib/bracket.js";
  import { cn } from "$lib/utils.js";
  import { bracketPositions, bracketSpecsFor } from "$lib/bracket-layout.js";
  import RaceIcon from "$lib/components/RaceIcon.svelte";

  // Predicted bracket of one draw candidate, drawn with the same geometry and
  // the same card chrome as the live bracket on the page (both read
  // $lib/bracket-layout.js), plus each side's chance of advancing. A bye keeps
  // its slot so the columns line up, but is not drawn - exactly like the live
  // bracket. Nothing here touches matches or the tournament.
  let { bracket = [], seedOrder = [], players = [], editable = false, onswap = null, dense = false } = $props();
  let dragPid = $state(null);

  /** Row tint by race, matching the live bracket's colours. */
  function raceRowClass(race) {
    // Light and dark use different palettes on purpose: pale tints with dark text
    // read better on white, saturated fills with white text on the dark theme.
    if (race === 'T') return 'bg-sky-100 text-sky-950 dark:bg-sky-900 dark:text-white';
    if (race === 'P') return 'bg-green-200 text-green-950 dark:bg-emerald-800 dark:text-white';
    if (race === 'Z') return 'bg-rose-200 text-rose-950 dark:bg-rose-950 dark:text-white';
    // Same amber the live bracket uses for Random, so the two never disagree.
    if (race === 'R') return 'bg-[#fff7d8] text-amber-900 dark:bg-[#3d331a]/40 dark:text-amber-200';
    return 'bg-neutral-200 text-neutral-600 dark:bg-neutral-700 dark:text-neutral-300';
  }

  /** Main race when the server knows it, otherwise whatever the player record says. */
  function raceOf(pid) {
    const player = playerOf(pid);
    return player?.main_race || player?.race || null;
  }

  /** Country code to flag emoji; unknown codes render nothing. */
  function flagOf(code) {
    const value = String(code || "").trim().toLowerCase();
    if (!/^[a-z]{2}$/.test(value)) return "";
    return String.fromCodePoint(
      ...[...value].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 97),
    );
  }

  const columns = $derived(bracket || []);
  const totalRounds = $derived(
    columns.reduce((max, column) => Math.max(max, column.round), 0),
  );
  // Three 160px columns do not fit a phone, so the cards and the gaps narrow.
  let compact = $state(false);
  onMount(() => {
    const query = window.matchMedia("(max-width: 639px)");
    const update = () => (compact = query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  });
  const specs = $derived(
    bracketSpecsFor(columns[0]?.matches?.length ?? 0, { compact, dense }),
  );
  const layout = $derived(
    bracketPositions(
      columns.map((column) => ({
        round: column.round,
        matches: column.matches.map((match) => ({
          id: `${column.round}:${match.position}`,
        })),
      })),
      specs,
    ),
  );

  // Challonge-style numbering in play order: first round first, position order.
  const matchNumbers = $derived.by(() => {
    const numbers = new Map();
    let next = 0;
    for (const column of columns) {
      for (const match of column.matches) {
        if (match.bye) continue;
        next += 1;
        numbers.set(`${column.round}:${match.position}`, next);
      }
    }
    return numbers;
  });

  function seedOf(pid) {
    if (!pid) return "";
    const index = seedOrder.indexOf(pid);
    return index < 0 ? "" : index + 1;
  }

  function playerOf(pid) {
    return players.find((p) => p.id === pid) || null;
  }

  function nameOf(pid) {
    if (!pid) return "TBD";
    return playerOf(pid)?.display_name || pid;
  }

  function pctLabel(p) {
    return p == null ? "" : `${Math.round(p * 100)}%`;
  }
</script>

{#if columns.length}
  <div class="flex min-w-max items-stretch justify-start py-2 pl-3 {specs.colGap}">
    {#each columns as column, colIdx (column.round)}
      <div class="flex h-full shrink-0 flex-col justify-start {specs.cardWidth}">
        <div
          class="mb-3 shrink-0 rounded-none border border-neutral-700/50 bg-neutral-800/80 px-3 py-1 text-center text-[11px] font-bold tracking-wider text-neutral-200"
        >
          {roundLabel(column.round, totalRounds)}
        </div>

        <div class="relative w-full" style="height: {layout.totalHeight}px">
          {#each column.matches as match, idx (`${column.round}-${match.position}`)}
            {@const key = `${column.round}:${match.position}`}
            {@const pos = layout.positions[key]}
            {@const aAhead = (match.pA ?? 0) >= (match.pB ?? 0)}
            {#if pos}
              <div
                class="absolute left-0 w-full"
                style="top: {pos.top}px; height: {pos.height}px;"
              >
                {#if !match.bye}
                  <span
                    class="absolute -left-2.5 top-1/2 z-10 -translate-y-1/2 rounded border border-neutral-300 bg-white px-1 py-0.5 font-mono text-[11px] font-bold text-neutral-500 shadow-sm dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400"
                    >{matchNumbers.get(key)}</span
                  >
                  <div
                    class="flex h-full w-full flex-col justify-between overflow-hidden rounded-none border border-neutral-300 bg-white text-left text-xs shadow-sm dark:border-neutral-800 dark:bg-[#1c1c1c]"
                  >
                    {#if !dense}
                      <div
                        class="flex shrink-0 items-center justify-between border-b border-neutral-200 bg-neutral-100 px-2 py-1 font-mono text-[8px] text-neutral-500 dark:border-neutral-800/80 dark:bg-neutral-900 dark:text-neutral-400"
                      >
                        <span>场次 {match.position}</span>
                      </div>
                    {/if}

                    {#each [{ pid: match.a, pct: match.pA, ahead: aAhead }, { pid: match.b, pct: match.pB, ahead: !aAhead }] as side, rowIdx}
                      <div
                        class={cn(
                          "flex w-full items-center justify-between",
                          dense ? "h-4" : "h-6",
                          // The row colour is the race, exactly like the live bracket:
                          // Protoss red, Zerg green, Terran blue, unknown grey.
                          raceRowClass(raceOf(side.pid)),
                          rowIdx === 0 &&
                            "border-b border-neutral-200/50 dark:border-neutral-900/40",
                          editable && colIdx === 0 && side.pid && "cursor-grab select-none",
                          editable && dragPid && dragPid !== side.pid && "bg-primary/10",
                        )}
                        draggable={editable && colIdx === 0 && !!side.pid}
                        role={editable && colIdx === 0 ? 'button' : undefined}
                        title={editable && colIdx === 0 ? '拖到另一个选手上直接换位' : undefined}
                        ondragstart={(event) => {
                          dragPid = side.pid;
                          event.dataTransfer?.setData('text/plain', side.pid || '');
                        }}
                        ondragover={(event) => editable && colIdx === 0 && event.preventDefault()}
                        ondrop={(event) => {
                          if (!editable || colIdx !== 0) return;
                          event.preventDefault();
                          const from = dragPid || event.dataTransfer?.getData('text/plain') || null;
                          dragPid = null;
                          if (from && side.pid && from !== side.pid && onswap) onswap(from, side.pid);
                        }}
                        ondragend={() => (dragPid = null)}
                      >
                        <div
                          class="flex h-full min-w-0 flex-1 items-center gap-1.5 truncate pl-1.5"
                        >
                          <span
                            class="w-4 shrink-0 text-right font-mono text-[11px] text-neutral-400 dark:text-neutral-500"
                            >{seedOf(side.pid)}</span
                          >
                          <span
                            class="flex min-w-0 items-center gap-0.5 truncate font-semibold text-[11px] text-neutral-700 dark:text-neutral-300"
                          >
                            {#if side.pid}
                              {#if ["T", "P", "Z", "R"].includes(raceOf(side.pid))}
                                <RaceIcon race={raceOf(side.pid)} size={11} />
                              {:else}
                                <!-- No-show or an unknown race: a neutral chip instead of
                                     guessing Random, which is a real choice in the data. -->
                                <span
                                  class="grid h-3 w-3 shrink-0 place-items-center rounded-sm border border-neutral-400/70 text-[8px] font-bold leading-none text-neutral-400 dark:border-neutral-600 dark:text-neutral-500"
                                  title="种族未知 / 未出战"
                                  >?</span
                                >
                              {/if}
                              {#if flagOf(playerOf(side.pid)?.flag)}
                                <span class="shrink-0 text-[10px] leading-none"
                                  >{flagOf(playerOf(side.pid)?.flag)}</span
                                >
                              {/if}
                            {/if}
                            <span class="truncate">{nameOf(side.pid)}</span>
                          </span>
                        </div>
                        <div
                          class={cn(
                            "flex h-full w-8 shrink-0 items-center justify-center border-l border-neutral-200 bg-neutral-100/60 text-center font-mono text-[11px] dark:border-neutral-900/60 dark:bg-black/40",
                            side.ahead
                              ? "font-black text-primary"
                              : "text-neutral-400 dark:text-neutral-500",
                          )}
                        >
                          {pctLabel(side.pct)}
                        </div>
                      </div>
                    {/each}
                  </div>
                {/if}

                <!-- Connectors, same geometry as the live bracket (no result, so one line colour) -->
                {#if colIdx < columns.length - 1 && idx % 2 === 0}
                  {@const sibling = column.matches[idx + 1]}
                  {#if sibling}
                    {@const center1 = layout.centers[key]}
                    {@const center2 =
                      layout.centers[`${column.round}:${sibling.position}`]}
                    {@const vHeight = center2 - center1}
                    {#if !match.bye}
                      <div
                        class="line-horizontal absolute z-0"
                        style="right: -{specs.connMid}px; width: {specs.connWidth}px; top: {specs.H / 2}px; transform: translateY(-50%);"
                      ></div>
                      <div
                        class="line-vertical absolute z-0"
                        style="right: -{specs.connMid}px; top: {specs.H / 2}px; height: {vHeight / 2 - specs.slotOffset}px;"
                      ></div>
                      <div
                        class="line-horizontal absolute z-0"
                        style="right: -{specs.connGap}px; width: {specs.connWidth}px; top: calc({specs.H / 2}px + {vHeight / 2 - specs.slotOffset}px); transform: translateY(-50%);"
                      ></div>
                    {/if}
                    {#if !sibling.bye}
                      <div
                        class="line-horizontal absolute z-0"
                        style="right: -{specs.connMid}px; width: {specs.connWidth}px; top: {specs.H / 2}px; transform: translateY(calc(-50% + {vHeight}px));"
                      ></div>
                      <div
                        class="line-vertical absolute z-0"
                        style="right: -{specs.connMid}px; top: calc({specs.H / 2}px + {vHeight / 2 + specs.slotOffset}px); height: {vHeight / 2 - specs.slotOffset}px;"
                      ></div>
                      <div
                        class="line-horizontal absolute z-0"
                        style="right: -{specs.connGap}px; width: {specs.connWidth}px; top: calc({specs.H / 2}px + {vHeight / 2 + specs.slotOffset}px); transform: translateY(-50%);"
                      ></div>
                    {/if}
                  {/if}
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/each}
  </div>
{/if}

<!-- Same connector colours the live bracket uses, so the two read alike. -->
<style>
  .line-horizontal {
    background: #a2a9b1;
    opacity: 0.8;
    height: 1.5px !important;
  }

  .line-vertical {
    background: #a2a9b1;
    opacity: 0.8;
    width: 1.5px !important;
  }

  :global(.dark) .line-horizontal {
    background: #475569;
    opacity: 0.4;
    height: 1.5px !important;
  }

  :global(.dark) .line-vertical {
    background: #475569;
    opacity: 0.4;
    width: 1.5px !important;
  }
</style>