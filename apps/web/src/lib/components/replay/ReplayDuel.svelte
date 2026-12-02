<script>
  // Two aircraft against each other over a replay (duelSeries in
  // #lib/replays.js): who sat on whose tail (bands), the range and how fast
  // it closed, and how far each one's flight path pointed off the other.
  // Clicking or dragging on the charts moves the replay's moment (`at`).
  import { clockLabel, duelPair, duelSeries, duelTotals, OFFENSIVE, trackRounds } from "#lib/replays.js";

  let { tracks = [], kills = [], duration = null, at = $bindable(0), highlight = {} } = $props();

  const STEP = 0.5;
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);
  const flying = $derived(tracks.map((t, i) => ((t.points || []).some(Boolean) ? i : -1)).filter((i) => i >= 0));
  const start = $derived(duelPair(tracks));
  let pickA = $state(/** @type {number | null} */ (null));
  let pickB = $state(/** @type {number | null} */ (null));
  const ia = $derived(pickA ?? start?.[0] ?? null);
  const ib = $derived(pickB ?? start?.[1] ?? null);
  const A = $derived(ia != null ? tracks[ia] : null);
  const B = $derived(ib != null ? tracks[ib] : null);
  const full = $derived(A && B && ia !== ib ? duelSeries(A, B, STEP) : []);
  // Rounds (custom battles put everyone back at spawn): the charts show one
  // at a time, the one the replay's moment is in (picking one moves there).
  const rounds = $derived(trackRounds(tracks, duration).filter((r) => full.some((s) => s.t >= r.start - 1 && s.t < r.end)));
  const roundOf = (t) => {
    let hit = rounds[0];
    for (const r of rounds) if (t >= r.start - 1) hit = r;
    return hit;
  };
  const round = $derived(rounds.length > 1 ? roundOf(at) : null);
  const inRound = (r, t) => t >= r.start - 1 && t < r.end;
  const series = $derived(round ? full.filter((s) => inRound(round, s.t)) : full);
  const totals = $derived(duelTotals(full, STEP));
  const same = (k, t) => k && t && ((k.id != null && k.id === t.id) || (k.id == null && k.slot != null && k.slot === t.slot));
  // per round: seconds on the tail, closest range, who shot whom down
  const perRound = $derived(
    rounds.length > 1
      ? rounds.map((r) => {
          const tot = duelTotals(full.filter((s) => inRound(r, s.t)), STEP);
          const ks = kills.filter((k) => inRound(r, k.time) && ((same(k.killer, A) && same(k.victim, B)) || (same(k.killer, B) && same(k.victim, A))));
          const winner = ks.length ? (same(ks[0].killer, A) ? "a" : "b") : null;
          return { r, tot, winner };
        })
      : [],
  );
  function showRound(r) {
    if (!inRound(r, at)) at = r.start + 1;
  }
  const flown = $derived(totals.a + totals.b + totals.neutral);
  const pct = (s) => (flown ? `${Math.round((s / flown) * 100)}%` : "—");

  // colours: by team, or sky / amber when both are on one team
  const sameTeam = $derived(A?.team && A.team === B?.team);
  const COLOR = { 1: "#0ea5e9", 2: "#f43f5e" };
  const colorA = $derived(sameTeam ? "#0ea5e9" : COLOR[A?.team] || "#0ea5e9");
  const colorB = $derived(sameTeam ? "#f59e0b" : COLOR[B?.team] || "#f43f5e");

  // the time axis
  const t0 = $derived(series.length ? series[0].t : 0);
  const t1 = $derived(series.length ? Math.max(series[series.length - 1].t, t0 + 1) : 1);
  let width = $state(640);
  const PAD = 44;
  const H = { bands: 14, range: 90, closure: 70, angle: 90 };
  const GAP = 18;
  const top = { bands: 0, range: H.bands + 6, closure: H.bands + 6 + H.range + GAP, angle: H.bands + 6 + H.range + GAP + H.closure + GAP };
  const height = top.angle + H.angle + 18;
  const xOf = (t) => PAD + ((t - t0) / (t1 - t0)) * Math.max(1, width - PAD - 8);
  const tOf = (x) => t0 + ((x - PAD) / Math.max(1, width - PAD - 8)) * (t1 - t0);

  // nice upper bounds
  const nice = (v) => {
    if (!(v > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v);
  };
  const rangeMax = $derived(nice(Math.max(...series.map((s) => s.range / 1000), 0.5)));
  // the 98th percentile, so a jump (a respawn) does not flatten the curve
  const closeMax = $derived.by(() => {
    const v = series.map((s) => Math.abs(s.closure)).sort((a, b) => a - b);
    return nice(Math.max(v[Math.floor(v.length * 0.98)] || 0, 100));
  });

  /** An SVG path through the series' values, broken where samples are missing. */
  function line(get, y0, h, lo, hi) {
    let d = "";
    let prev = null;
    for (const s of series) {
      const v = get(s);
      if (v == null) {
        prev = null;
        continue;
      }
      const y = y0 + h - ((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * h;
      d += `${prev != null && s.t - prev <= STEP * 1.5 ? "L" : "M"}${xOf(s.t).toFixed(1)},${y.toFixed(1)}`;
      prev = s.t;
    }
    return d;
  }
  const rangePath = $derived(line((s) => s.range / 1000, top.range, H.range, 0, rangeMax));
  const closePath = $derived(line((s) => s.closure, top.closure, H.closure, -closeMax, closeMax));
  const ataA = $derived(line((s) => s.a.ata, top.angle, H.angle, 0, 180));
  const ataB = $derived(line((s) => s.b.ata, top.angle, H.angle, 0, 180));

  // the bands: runs of one side
  const bands = $derived.by(() => {
    const out = [];
    for (const s of series) {
      const last = out[out.length - 1];
      if (last && last.side === s.side && s.t - last.to <= STEP * 1.5) last.to = s.t;
      else out.push({ side: s.side, from: s.t, to: s.t });
    }
    return out.filter((b) => b.side !== 0);
  });

  // the moment's numbers
  const here = $derived.by(() => {
    if (!series.length) return null;
    const i = Math.round((at - t0) / STEP);
    const s = series[Math.max(0, Math.min(series.length - 1, i))];
    return s && Math.abs(s.t - at) <= STEP ? s : null;
  });
  const deg = (v) => (v == null ? "—" : `${Math.round(v)}°`);
  const sideLabel = (s) => (!s ? "" : s.side === 1 ? `${nameOf(A)} 占位` : s.side === -1 ? `${nameOf(B)} 占位` : "均势");

  let dragging = false;
  function seek(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const t = tOf(e.clientX - box.left);
    at = Math.max(t0, Math.min(t1, t));
  }
  const ticks = $derived.by(() => {
    const span = t1 - t0;
    const every = [10, 15, 30, 60, 120, 300, 600].find((k) => span / k <= Math.max(3, width / 110)) || 900;
    const out = [];
    for (let t = Math.ceil(t0 / every) * every; t <= t1; t += every) out.push(t);
    return out;
  });
</script>

{#if flying.length >= 2}
  <section class="rounded-xl border border-border bg-card/40">
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
      <span class="text-sm font-bold text-foreground">对局态势</span>
      {#if flying.length > 2}
        <span class="flex flex-wrap items-center gap-1.5 text-small text-muted-foreground">
          <select class="rounded-md border border-border bg-background px-1.5 py-0.5 text-small" value={ia} onchange={(e) => (pickA = Number(e.currentTarget.value))} aria-label="第一架">
            {#each flying as i (i)}<option value={i}>{nameOf(tracks[i])}</option>{/each}
          </select>
          <span>对</span>
          <select class="rounded-md border border-border bg-background px-1.5 py-0.5 text-small" value={ib} onchange={(e) => (pickB = Number(e.currentTarget.value))} aria-label="第二架">
            {#each flying as i (i)}<option value={i}>{nameOf(tracks[i])}</option>{/each}
          </select>
        </span>
      {/if}
    </header>

    {#if !series.length}
      <p class="px-3 py-3 text-small text-muted-foreground">这两架没有同时在飞的时候。</p>
    {:else}
      <div class="flex flex-wrap gap-x-4 gap-y-1 px-3 pt-2 text-small text-muted-foreground">
        <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-full" style="background:{colorA}"></span><span class="font-semibold text-foreground">{nameOf(A)}</span> 占位 <span class="num text-foreground">{Math.round(totals.a)} 秒</span> ({pct(totals.a)})</span>
        <span class="flex items-center gap-1.5"><span class="h-2 w-2 rounded-full" style="background:{colorB}"></span><span class="font-semibold text-foreground">{nameOf(B)}</span> 占位 <span class="num text-foreground">{Math.round(totals.b)} 秒</span> ({pct(totals.b)})</span>
        <span>均势 <span class="num text-foreground">{Math.round(totals.neutral)} 秒</span></span>
        {#if totals.minRange != null}
          <button type="button" class="cursor-pointer hover:text-foreground" onclick={() => (at = totals.minAt)}>
            最近距离 <span class="num text-foreground">{(totals.minRange / 1000).toFixed(2)} km</span>（{clockLabel(totals.minAt)}）
          </button>
        {/if}
      </div>

      {#if perRound.length}
        <div class="flex flex-wrap items-center gap-1 px-3 pt-2 text-small text-muted-foreground">
          <span class="mr-1">回合</span>
          {#each perRound as { r, winner } (r.n)}
            <button
              type="button"
              class="num min-w-7 cursor-pointer rounded-md border px-1.5 py-0.5 {round?.n === r.n ? 'border-primary bg-primary/10 text-foreground' : 'border-border hover:border-primary/50'}"
              style={winner ? `box-shadow: inset 0 -2px 0 ${winner === "a" ? colorA : colorB}` : ""}
              title={winner ? `${nameOf(winner === "a" ? A : B)} 击落对方` : ""}
              onclick={() => showRound(r)}>{r.n}</button
            >
          {/each}
        </div>
      {/if}

      <div class="px-3 pb-1 pt-2" bind:clientWidth={width}>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <svg
          {width}
          {height}
          class="block cursor-crosshair touch-none select-none"
          role="img"
          aria-label="对局态势曲线"
          onpointerdown={(e) => ((dragging = true), e.currentTarget.setPointerCapture(e.pointerId), seek(e))}
          onpointermove={(e) => dragging && seek(e)}
          onpointerup={() => (dragging = false)}
        >
          <!-- who is on whose tail -->
          <rect x={PAD} y={top.bands} width={Math.max(0, width - PAD - 8)} height={H.bands} class="fill-muted/60" rx="3" />
          {#each bands as b (b.from)}
            <rect x={xOf(b.from - STEP / 2)} y={top.bands} width={Math.max(1, xOf(b.to + STEP / 2) - xOf(b.from - STEP / 2))} height={H.bands} fill={b.side === 1 ? colorA : colorB} opacity="0.85" />
          {/each}
          <text x={PAD - 6} y={top.bands + 11} text-anchor="end" class="fill-muted-foreground text-[10px]">占位</text>

          <!-- range -->
          {#each [0, 0.5, 1] as f (f)}
            <line x1={PAD} x2={width - 8} y1={top.range + H.range * (1 - f)} y2={top.range + H.range * (1 - f)} class="stroke-border" stroke-width="1" />
            <text x={PAD - 6} y={top.range + H.range * (1 - f) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{+(rangeMax * f).toFixed(2)}</text>
          {/each}
          <text x={width - 12} y={top.range + 10} text-anchor="end" class="fill-muted-foreground text-[10px]">距离 km</text>
          <path d={rangePath} fill="none" class="stroke-foreground" stroke-width="1.5" />

          <!-- closure -->
          {#each [-1, 0, 1] as f (f)}
            <line x1={PAD} x2={width - 8} y1={top.closure + (H.closure / 2) * (1 - f)} y2={top.closure + (H.closure / 2) * (1 - f)} class="stroke-border" stroke-width="1" stroke-dasharray={f === 0 ? "" : "2 3"} />
            <text x={PAD - 6} y={top.closure + (H.closure / 2) * (1 - f) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{closeMax * f}</text>
          {/each}
          <text x={width - 12} y={top.closure + 10} text-anchor="end" class="fill-muted-foreground text-[10px]">接近速度 km/h（正为接近）</text>
          <path d={closePath} fill="none" class="stroke-foreground" stroke-width="1.5" />

          <!-- angles -->
          {#each [0, OFFENSIVE.nose, 90, 180] as v (v)}
            <line x1={PAD} x2={width - 8} y1={top.angle + H.angle * (1 - v / 180)} y2={top.angle + H.angle * (1 - v / 180)} class="stroke-border" stroke-width="1" stroke-dasharray={v === OFFENSIVE.nose ? "4 3" : ""} />
            <text x={PAD - 6} y={top.angle + H.angle * (1 - v / 180) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{v}°</text>
          {/each}
          <text x={width - 12} y={top.angle + 10} text-anchor="end" class="fill-muted-foreground text-[10px]">机头偏离对方（越低越对准）</text>
          <path d={ataA} fill="none" stroke={colorA} stroke-width="1.5" />
          <path d={ataB} fill="none" stroke={colorB} stroke-width="1.5" />

          <!-- time -->
          {#each ticks as t (t)}
            <text x={xOf(t)} y={height - 4} text-anchor="middle" class="num fill-muted-foreground text-[10px]">{clockLabel(t)}</text>
          {/each}
          {#if at >= t0 && at <= t1}
            <line x1={xOf(at)} x2={xOf(at)} y1="0" y2={height - 14} class="stroke-primary" stroke-width="1.5" />
          {/if}
        </svg>
      </div>

      <div class="grid gap-x-4 gap-y-0.5 border-t border-border/60 px-3 py-2 text-small text-muted-foreground sm:grid-cols-2">
        {#if here}
          <p class="sm:col-span-2">
            <span class="num text-foreground">{clockLabel(here.t)}</span>
            · 距离 <span class="num text-foreground">{(here.range / 1000).toFixed(2)} km</span>
            · 接近 <span class="num text-foreground">{Math.round(here.closure)} km/h</span>
            · 高度差 <span class="num text-foreground">{here.alt >= 0 ? "+" : ""}{Math.round(here.alt)} m</span>
            · <span class="font-semibold text-foreground">{sideLabel(here)}</span>
          </p>
          <p><span style="color:{colorA}">●</span> {nameOf(A)}：机头偏离对方 <span class="num text-foreground">{deg(here.a.ata)}</span>，在对方尾后 <span class="num text-foreground">{deg(here.a.aot)}</span></p>
          <p><span style="color:{colorB}">●</span> {nameOf(B)}：机头偏离对方 <span class="num text-foreground">{deg(here.b.ata)}</span>，在对方尾后 <span class="num text-foreground">{deg(here.b.aot)}</span></p>
        {:else}
          <p class="sm:col-span-2">这一刻两架没有同时在飞。</p>
        {/if}
      </div>
      {#if perRound.length}
        <div class="border-t border-border/60">
          <div class="grid grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_5rem_minmax(0,1fr)] gap-x-2 px-3 py-1 text-label font-bold uppercase tracking-wider text-muted-foreground">
            <span>回合</span><span class="truncate text-right">{nameOf(A)} 占位</span><span class="truncate text-right">{nameOf(B)} 占位</span><span class="text-right">最近距离</span><span class="text-right">击落</span>
          </div>
          <ul class="max-h-64 divide-y divide-border/40 overflow-y-auto">
            {#each perRound as { r, tot, winner } (r.n)}
              <li>
                <button
                  type="button"
                  class="grid w-full cursor-pointer grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)_5rem_minmax(0,1fr)] gap-x-2 px-3 py-1 text-left text-sm hover:bg-muted/40 {round?.n === r.n ? 'bg-primary/10' : ''}"
                  onclick={() => showRound(r)}
                >
                  <span class="num">{r.n}</span>
                  <span class="num text-right" style={tot.a > tot.b ? `color:${colorA};font-weight:600` : ""}>{Math.round(tot.a)} 秒</span>
                  <span class="num text-right" style={tot.b > tot.a ? `color:${colorB};font-weight:600` : ""}>{Math.round(tot.b)} 秒</span>
                  <span class="num text-right">{tot.minRange != null ? `${(tot.minRange / 1000).toFixed(2)} km` : "—"}</span>
                  <span class="truncate text-right" style={winner ? `color:${winner === "a" ? colorA : colorB}` : ""}>{winner ? nameOf(winner === "a" ? A : B) : "—"}</span>
                </button>
              </li>
            {/each}
          </ul>
        </div>
      {/if}
      <p class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">
        “占位”：机头对准对方 {OFFENSIVE.nose}° 以内，并且在对方身后（偏离对方机尾 {OFFENSIVE.tail}° 以内）。角度按航迹方向算，和真实机头差一个迎角。高度差是{nameOf(A)}减去{nameOf(B)}。点击或拖动曲线可以跳到那一刻。
      </p>
    {/if}
  </section>
{/if}
