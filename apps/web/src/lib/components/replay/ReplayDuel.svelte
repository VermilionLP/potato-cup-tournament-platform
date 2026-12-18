<script>
  // Two aircraft against each other over a replay (duelSeries in
  // #lib/replay/duel.js): who sat on whose tail (bands), the range and how fast
  // it closed, and how far each one's flight path pointed off the other.
  // Clicking or dragging on the charts moves the replay's moment (`at`).
  // `view` picks what shows (the tabs of ReplayAnalysis): "duel" the range,
  // closing speed and angles; "advantage" energy against angles; "merges"
  // the merges; "pursuit" lead, pure and lag pursuit. `bare` leaves out the
  // card's frame and title.
  import { clockLabel } from "#lib/replay/replay-labels.js";
  import { trackRounds } from "#lib/replay/tracks.js";
  import { duelMerges, duelPair, duelSeries, duelTotals, energyAngles, energySeries, OFFENSIVE, PURSUIT, pursuitKind, pursuitTotals } from "#lib/replay/duel.js";

  let { tracks = [], kills = [], duration = null, at = $bindable(0), highlight = {}, view = "duel", bare = false } = $props();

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
  // merges: where they passed each other, and who came out of it on the other's tail
  const energyA = $derived(A ? energySeries(A) : []);
  const energyB = $derived(B ? energySeries(B) : []);
  const merges = $derived(A && B && ia !== ib ? duelMerges(full, energyA, energyB) : []);
  // energy against angles, over what is shown
  const ea = $derived(energyAngles(series, energyA, energyB, STEP));
  const shownMerges = $derived(round ? merges.filter((m) => inRound(round, m.t)) : merges);
  const mergeCount = (list) => ({
    one: list.filter((m) => m.kind === "one").length,
    two: list.filter((m) => m.kind === "two").length,
    a: list.filter((m) => m.first === "a").length,
    b: list.filter((m) => m.first === "b").length,
  });
  const mergeAll = $derived(mergeCount(merges));
  const KIND = { one: "单环", two: "双环" };
  const signed = (v) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${Math.round(v)}`);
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
  const H = { bands: 14, range: 90, closure: 70, angle: 90, de: 70, da: 70, pursuit: 120 };
  const GAP = 18;
  const PANELS = { duel: ["range", "closure", "angle"], advantage: ["de", "da"], merges: ["range"], pursuit: ["pursuit"] };
  const panels = $derived(PANELS[view] || PANELS.duel);
  const has = (k) => panels.includes(k);
  // each panel's top, in the order shown
  const top = $derived.by(() => {
    const out = { bands: 0, range: 0, closure: 0, angle: 0, de: 0, da: 0, pursuit: 0 };
    let y = H.bands + GAP;
    for (const k of panels) {
      out[k] = y;
      y += H[k] + GAP;
    }
    return out;
  });
  const height = $derived(top[panels[panels.length - 1]] + H[panels[panels.length - 1]] + 18);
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
  // pursuit: + lead, − lag, around 0 pure (only while chasing)
  const PMAX = 90;
  const pY = (v) => top.pursuit + (H.pursuit / 2) * (1 - Math.max(-PMAX, Math.min(PMAX, v)) / PMAX);
  const leadA = $derived(line((s) => s.a.lead, top.pursuit, H.pursuit, -PMAX, PMAX));
  const leadB = $derived(line((s) => s.b.lead, top.pursuit, H.pursuit, -PMAX, PMAX));
  const pursuitRows = $derived(
    A && B
      ? [
          { who: "a", t: A, color: colorA, tot: pursuitTotals(series, "a", STEP) },
          { who: "b", t: B, color: colorB, tot: pursuitTotals(series, "b", STEP) },
        ]
      : [],
  );
  const PKIND = { lead: "前置追踪", pure: "纯追踪", lag: "滞后追踪" };
  const share = (v, all) => (all ? `${Math.round((v / all) * 100)}%` : "—");
  // a filled curve around 0: above in A's colour, below in B's
  function area(points, key, y0, h, max) {
    const mid = y0 + h / 2;
    let d = "";
    let run = [];
    const flush = () => {
      if (run.length > 1) {
        const pts = run.map((p) => `${xOf(p.t).toFixed(1)},${(mid - (Math.max(-max, Math.min(max, p[key])) / max) * (h / 2)).toFixed(1)}`);
        const close = `L${xOf(run[run.length - 1].t).toFixed(1)},${mid}L${xOf(run[0].t).toFixed(1)},${mid}Z`;
        d += `M${pts.join("L")}${close}`;
      }
      run = [];
    };
    let prev = null;
    for (const p of points) {
      if (prev && p.t - prev.t > STEP * 1.5) flush();
      run.push(p);
      prev = p;
    }
    flush();
    return d;
  }
  // the energy–angle picture: x angle advantage, y energy advantage
  const Q = 240;
  const qx = (da) => Q / 2 + (Math.max(-180, Math.min(180, da)) / 180) * (Q / 2 - 6);
  const qy = (de) => Q / 2 - (Math.max(-deMax, Math.min(deMax, de)) / deMax) * (Q / 2 - 6);
  const qPath = $derived.by(() => {
    let d = "";
    let prev = null;
    for (const p of ea.points) {
      d += `${prev && p.t - prev.t <= STEP * 1.5 ? "L" : "M"}${qx(p.da).toFixed(1)},${qy(p.de).toFixed(1)}`;
      prev = p;
    }
    return d;
  });
  const qNow = $derived.by(() => {
    let best = null;
    for (const p of ea.points) if (Math.abs(p.t - at) <= STEP && (!best || Math.abs(p.t - at) < Math.abs(best.t - at))) best = p;
    return best;
  });
  const eaTotal = $derived(Object.values(ea.time).reduce((a, b) => a + b, 0));
  const deMax = $derived(nice(Math.max(...ea.points.map((p) => Math.abs(p.de)), 200)));
  const deArea = $derived(area(ea.points, "de", top.de, H.de, deMax));
  const daArea = $derived(area(ea.points, "da", top.da, H.da, 180));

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
  <section class={bare ? "" : "rounded-xl border border-border bg-card/40"}>
    {#if !bare || flying.length > 2}
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
      {#if !bare}<span class="text-sm font-bold text-foreground">对局态势</span>{/if}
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
    {/if}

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

      <!-- the padding is outside the measured box, so the chart fits the card -->
      <div class="px-3 pb-1 pt-2">
       <div bind:clientWidth={width}>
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
          {#each shownMerges as m (m.t)}
            <path d="M{xOf(m.t)},{top.bands + H.bands + 6} l-4,-5 h8 z" class="fill-foreground" opacity="0.7"><title>交会 {clockLabel(m.t)}</title></path>
          {/each}

          {#if has("range")}
          <!-- range -->
          {#each [0, 0.5, 1] as f (f)}
            <line x1={PAD} x2={width - 8} y1={top.range + H.range * (1 - f)} y2={top.range + H.range * (1 - f)} class="stroke-border" stroke-width="1" />
            <text x={PAD - 6} y={top.range + H.range * (1 - f) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{+(rangeMax * f).toFixed(2)}</text>
          {/each}
          <text x={width - 8} y={top.range - 4} text-anchor="end" class="fill-muted-foreground text-[10px]">距离 km</text>
          <path d={rangePath} fill="none" class="stroke-foreground" stroke-width="1.5" />
          {/if}

          {#if has("closure")}
          <!-- closure -->
          {#each [-1, 0, 1] as f (f)}
            <line x1={PAD} x2={width - 8} y1={top.closure + (H.closure / 2) * (1 - f)} y2={top.closure + (H.closure / 2) * (1 - f)} class="stroke-border" stroke-width="1" stroke-dasharray={f === 0 ? "" : "2 3"} />
            <text x={PAD - 6} y={top.closure + (H.closure / 2) * (1 - f) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{closeMax * f}</text>
          {/each}
          <text x={width - 8} y={top.closure - 4} text-anchor="end" class="fill-muted-foreground text-[10px]">接近速度 km/h（正为接近）</text>
          <path d={closePath} fill="none" class="stroke-foreground" stroke-width="1.5" />
          {/if}

          {#if has("angle")}
          <!-- angles -->
          {#each [0, OFFENSIVE.nose, 90, 180] as v (v)}
            <line x1={PAD} x2={width - 8} y1={top.angle + H.angle * (1 - v / 180)} y2={top.angle + H.angle * (1 - v / 180)} class="stroke-border" stroke-width="1" stroke-dasharray={v === OFFENSIVE.nose ? "4 3" : ""} />
            <text x={PAD - 6} y={top.angle + H.angle * (1 - v / 180) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{v}°</text>
          {/each}
          <text x={width - 8} y={top.angle - 4} text-anchor="end" class="fill-muted-foreground text-[10px]">机头偏离对方（越低越对准）</text>
          <path d={ataA} fill="none" stroke={colorA} stroke-width="1.5" />
          <path d={ataB} fill="none" stroke={colorB} stroke-width="1.5" />
          {/if}

          {#if has("pursuit")}
          <!-- pursuit: lead above, lag below, the pure band around 0 -->
          <rect x={PAD} y={pY(PURSUIT.pure)} width={Math.max(0, width - PAD - 8)} height={pY(-PURSUIT.pure) - pY(PURSUIT.pure)} class="fill-muted/60" />
          {#each [PMAX, 45, 0, -45, -PMAX] as v (v)}
            <line x1={PAD} x2={width - 8} y1={pY(v)} y2={pY(v)} class="stroke-border" stroke-width="1" stroke-dasharray={v === 0 ? "" : "2 3"} />
            <text x={PAD - 6} y={pY(v) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{v > 0 ? `+${v}°` : `${v}°`}</text>
          {/each}
          <text x={width - 8} y={top.pursuit - 4} text-anchor="end" class="fill-muted-foreground text-[10px]">追踪角（只在追对方时有值）</text>
          <text x={PAD + 4} y={top.pursuit + 11} class="fill-muted-foreground text-[10px]">↑ 前置：指向对方前方</text>
          <text x={PAD + 4} y={pY(0) + 3} class="fill-muted-foreground text-[10px]">纯追踪</text>
          <text x={PAD + 4} y={top.pursuit + H.pursuit - 4} class="fill-muted-foreground text-[10px]">↓ 滞后：指向对方后方</text>
          <path d={leadA} fill="none" stroke={colorA} stroke-width="1.5" />
          <path d={leadB} fill="none" stroke={colorB} stroke-width="1.5" />
          {#each pursuitRows as row (row.who)}
            {#each row.tot.overshoots as t (t)}
              <path d="M{xOf(t)},{top.pursuit + H.pursuit + 2} l-4,6 h8 z" fill={row.color}><title>{`${nameOf(row.t)} 冲前 ${clockLabel(t)}`}</title></path>
            {/each}
          {/each}
          {/if}

          <!-- energy and angle advantage: A's colour above the line, B's below -->
          <defs>
            <clipPath id="duel-up-de"><rect x="0" y={top.de} width={width} height={H.de / 2} /></clipPath>
            <clipPath id="duel-dn-de"><rect x="0" y={top.de + H.de / 2} width={width} height={H.de / 2} /></clipPath>
            <clipPath id="duel-up-da"><rect x="0" y={top.da} width={width} height={H.da / 2} /></clipPath>
            <clipPath id="duel-dn-da"><rect x="0" y={top.da + H.da / 2} width={width} height={H.da / 2} /></clipPath>
          </defs>
          {#each has("de") ? [{ key: "de", d: deArea, max: deMax, label: "能量优势 m", moreA: `${nameOf(A)} 多`, moreB: `${nameOf(B)} 多` }, { key: "da", d: daArea, max: 180, label: "角度优势 °", moreA: `${nameOf(A)} 占优`, moreB: `${nameOf(B)} 占优` }] : [] as { key, d, max, label, moreA, moreB } (key)}
            {#each [-1, 0, 1] as f (f)}
              <line x1={PAD} x2={width - 8} y1={top[key] + (H[key] / 2) * (1 - f)} y2={top[key] + (H[key] / 2) * (1 - f)} class="stroke-border" stroke-width="1" stroke-dasharray={f === 0 ? "" : "2 3"} />
              <text x={PAD - 6} y={top[key] + (H[key] / 2) * (1 - f) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{max * f}</text>
            {/each}
            <path {d} fill={colorA} opacity="0.55" clip-path="url(#duel-up-{key})" />
            <path {d} fill={colorB} opacity="0.55" clip-path="url(#duel-dn-{key})" />
            <!-- which colour is which: A's above the middle line, B's below -->
            <text x={width - 8} y={top[key] - 4} text-anchor="end" class="fill-muted-foreground text-[10px]"
              ><tspan>{label}</tspan><tspan dx="8" fill={colorA}>■</tspan><tspan dx="3">{moreA}</tspan><tspan dx="8" fill={colorB}>■</tspan><tspan dx="3">{moreB}</tspan></text
            >
          {/each}

          <!-- time -->
          {#each ticks as t (t)}
            <text x={xOf(t)} y={height - 4} text-anchor="middle" class="num fill-muted-foreground text-[10px]">{clockLabel(t)}</text>
          {/each}
          {#if at >= t0 && at <= t1}
            <line x1={xOf(at)} x2={xOf(at)} y1="0" y2={height - 14} class="stroke-primary" stroke-width="1.5" />
          {/if}
        </svg>
       </div>
      </div>

      {#if view === "advantage" && ea.points.length}
        <div class="border-t border-border/60 px-3 py-2">
          <div class="mt-1 grid gap-3 sm:grid-cols-[15rem_minmax(0,1fr)]">
            <svg viewBox="0 0 {Q} {Q}" class="block w-full max-w-60" role="img" aria-label="能量-角度优势图">
              <rect x="0" y="0" width={Q / 2} height={Q / 2} fill={colorA} opacity="0.06" />
              <rect x={Q / 2} y="0" width={Q / 2} height={Q / 2} fill={colorA} opacity="0.16" />
              <rect x="0" y={Q / 2} width={Q / 2} height={Q / 2} fill={colorB} opacity="0.16" />
              <rect x={Q / 2} y={Q / 2} width={Q / 2} height={Q / 2} fill={colorB} opacity="0.06" />
              <line x1={Q / 2} x2={Q / 2} y1="0" y2={Q} class="stroke-border" />
              <line y1={Q / 2} y2={Q / 2} x1="0" x2={Q} class="stroke-border" />
              <path d={qPath} fill="none" class="stroke-foreground" stroke-width="1" opacity="0.45" />
              {#if qNow}<circle cx={qx(qNow.da)} cy={qy(qNow.de)} r="5" class="fill-primary" />{/if}
              <text x="4" y="12" class="fill-muted-foreground text-[9px]"><tspan>{`能量 ↑（±${deMax} m）`}</tspan><tspan dx="4" fill={colorA}>{nameOf(A)}</tspan></text>
              <text x={Q - 4} y={Q - 6} text-anchor="end" class="fill-muted-foreground text-[9px]"><tspan>角度 →</tspan><tspan dx="4" fill={colorA}>{nameOf(A)}</tspan></text>
            </svg>
            <div class="space-y-1 text-small text-muted-foreground">
              {#each [
                { k: "both", label: `${nameOf(A)} 能量、角度都占优`, color: colorA },
                { k: "angles", label: `${nameOf(A)} 占角度，${nameOf(B)} 占能量`, color: colorA },
                { k: "energy", label: `${nameOf(A)} 占能量，${nameOf(B)} 占角度`, color: colorB },
                { k: "none", label: `${nameOf(B)} 能量、角度都占优`, color: colorB },
                { k: "even", label: "基本持平", color: "" },
              ] as q (q.k)}
                <div>
                  <div class="flex justify-between gap-2"><span class="truncate">{q.label}</span><span class="num shrink-0 text-foreground">{`${Math.round(ea.time[q.k])} 秒`}</span></div>
                  <div class="h-1.5 rounded bg-muted"><div class="h-1.5 rounded {q.color ? '' : 'bg-muted-foreground/50'}" style="width:{eaTotal ? (ea.time[q.k] / eaTotal) * 100 : 0}%;{q.color ? `background:${q.color}` : ''};opacity:{q.k === 'both' || q.k === 'none' ? 1 : 0.55}"></div></div>
                </div>
              {/each}
              <p class="pt-1">{`角度优势：机头更对准对方、更靠近对方机尾的一方占优，满分 ±180°。能量优势是能量高度差。越往右上越是${nameOf(A)}占优，越往左下越是${nameOf(B)}；另外两格是一方拿能量、一方拿角度，看谁最后把它换成了占位。`}</p>
            </div>
          </div>
        </div>
      {/if}
      <div class="grid gap-x-4 gap-y-0.5 border-t border-border/60 px-3 py-2 text-small text-muted-foreground sm:grid-cols-2">
        {#if here}
          <p class="sm:col-span-2">
            <span class="num text-foreground">{clockLabel(here.t)}</span>
            · 距离 <span class="num text-foreground">{(here.range / 1000).toFixed(2)} km</span>
            · 接近 <span class="num text-foreground">{Math.round(here.closure)} km/h</span>
            · 高度差 <span class="num text-foreground">{here.alt >= 0 ? "+" : ""}{Math.round(here.alt)} m</span>
            · <span class="font-semibold text-foreground">{sideLabel(here)}</span>
          </p>
          {#if view === "pursuit"}
            {#each [{ k: "a", t: A, c: colorA }, { k: "b", t: B, c: colorB }] as p (p.k)}
              {@const lead = here[p.k].lead}
              <p>
                <span style="color:{p.c}">●</span> {nameOf(p.t)}：{#if lead == null}没在追对方{:else}<span class="font-semibold text-foreground">{PKIND[pursuitKind(lead)]}</span>，追踪角 <span class="num text-foreground">{`${lead >= 0 ? "+" : ""}${Math.round(lead)}°`}</span>{/if}
              </p>
            {/each}
          {:else}
            <p><span style="color:{colorA}">●</span> {nameOf(A)}：机头偏离对方 <span class="num text-foreground">{deg(here.a.ata)}</span>，在对方尾后 <span class="num text-foreground">{deg(here.a.aot)}</span></p>
            <p><span style="color:{colorB}">●</span> {nameOf(B)}：机头偏离对方 <span class="num text-foreground">{deg(here.b.ata)}</span>，在对方尾后 <span class="num text-foreground">{deg(here.b.aot)}</span></p>
          {/if}
        {:else}
          <p class="sm:col-span-2">这一刻两架没有同时在飞。</p>
        {/if}
      </div>
      {#if view === "pursuit"}
        <div class="border-t border-border/60">
          <p class="px-3 pt-2 text-small font-bold text-foreground">{round ? `第 ${round.n} 回合的追踪` : "全场的追踪"}</p>
          <div class="overflow-x-auto px-3 pb-2">
            <table class="w-full min-w-[40rem] text-sm">
              <thead class="text-label font-bold uppercase tracking-wider text-muted-foreground">
                <tr>
                  <th class="py-1 text-left">玩家</th>
                  <th class="py-1 text-right">追对方</th>
                  <th class="py-1 text-left pl-4">前置 / 纯 / 滞后</th>
                  <th class="py-1 text-right" title="各种追踪时的平均接近速度，正为接近">平均接近 km/h</th>
                  <th class="py-1 text-right" title="近距离占位后冲到了对方前面">冲前</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border/40">
                {#each pursuitRows as row (row.who)}
                  {@const tot = row.tot}
                  <tr>
                    <td class="py-1.5"><span class="flex items-center gap-1.5"><span class="h-2 w-2 shrink-0 rounded-full" style="background:{row.color}"></span><span class="truncate font-semibold text-foreground">{nameOf(row.t)}</span></span></td>
                    <td class="num py-1.5 text-right">{`${Math.round(tot.time)} 秒`}</td>
                    <td class="py-1.5 pl-4">
                      <div class="flex h-2 w-full min-w-32 overflow-hidden rounded bg-muted">
                        {#each ["lead", "pure", "lag"] as k (k)}
                          <div style="width:{tot.time ? (tot[k] / tot.time) * 100 : 0}%;background:{row.color};opacity:{k === 'lead' ? 1 : k === 'pure' ? 0.6 : 0.3}" title={PKIND[k]}></div>
                        {/each}
                      </div>
                      <div class="num mt-0.5 flex gap-2 text-small text-muted-foreground">
                        {#each ["lead", "pure", "lag"] as k (k)}<span>{`${PKIND[k]} ${share(tot[k], tot.time)}`}</span>{/each}
                      </div>
                    </td>
                    <td class="num py-1.5 text-right text-small">{["lead", "pure", "lag"].map((k) => signed(tot.closure[k])).join(" / ")}</td>
                    <td class="num py-1.5 text-right">
                      {#if tot.overshoots.length}
                        <span class="inline-flex flex-wrap justify-end gap-1">
                          {#each tot.overshoots as t (t)}<button type="button" class="cursor-pointer rounded border border-border px-1 text-small hover:border-primary/50" onclick={() => (at = t)}>{clockLabel(t)}</button>{/each}
                        </span>
                      {:else}0{/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
        <p class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">
          {`追踪角：追对方时航迹方向偏离视线的角度，偏向对方前方（对方要去的地方）为前置，±${PURSUIT.pure}° 以内为纯追踪，偏向对方后方为滞后。前置追踪拉近距离、为射击取提前量，过头了容易冲到对方前面；纯追踪直接对准对方，转弯更费劲；滞后追踪保持距离和能量，等对方犯错再切进去。“追对方”是对方在机头前 ${PURSUIT.nose}° 以内、自己没有超过对方翼尖连线（偏离对方机尾 ${PURSUIT.tail}° 以内）、距离 ${PURSUIT.range / 1000} km 以内。“冲前”是在 1 km 内占位后 3 秒内冲到了对方翼尖连线前面（三角标记）。`}
        </p>
      {/if}
      {#if view === "merges"}
        <div class="border-t border-border/60">
          <div class="flex flex-wrap items-baseline justify-between gap-2 px-3 pt-2">
            <span class="flex flex-wrap gap-x-3 text-small text-muted-foreground">
              <span>{`全场 ${merges.length} 次交会`}</span>
              <span>{`单环 ${mergeAll.one} · 双环 ${mergeAll.two}`}</span>
              <span>交会后先占位：<span style="color:{colorA}">{nameOf(A)} {mergeAll.a}</span> · <span style="color:{colorB}">{nameOf(B)} {mergeAll.b}</span></span>
            </span>
          </div>
          <div class="overflow-x-auto px-3 pb-2">
            <table class="w-full min-w-[44rem] text-sm">
              <thead>
                <tr class="text-label font-bold uppercase tracking-wider text-muted-foreground">
                  <th class="py-1 text-left">时间</th>
                  <th class="py-1 text-right">距离</th>
                  <th class="py-1 text-right" title="两条航迹之间的夹角，180° 是迎头">夹角</th>
                  <th class="py-1 text-right">速度</th>
                  <th class="py-1 text-right" title="交会时的能量高度差（前者减后者）">能量差</th>
                  <th class="py-1 text-center">打法</th>
                  <th class="py-1 text-left">先占位</th>
                  <th class="py-1 text-right" title="从交会到有人占位（或下一次交会）各自损失的能量高度">花费能量</th>
                </tr>
              </thead>
              <tbody class="divide-y divide-border/40">
                {#each shownMerges as m (m.t)}
                  <tr class="cursor-pointer hover:bg-muted/40 {Math.abs(at - m.t) < 3 ? 'bg-primary/10' : ''}" onclick={() => (at = m.t)}>
                    <td class="num py-1">{clockLabel(m.t)}</td>
                    <td class="num py-1 text-right">{Math.round(m.range)} m</td>
                    <td class="num py-1 text-right">{Math.round(m.cross)}°</td>
                    <td class="num py-1 text-right"><span style="color:{colorA}">{m.speed.a == null ? "—" : Math.round(m.speed.a)}</span> / <span style="color:{colorB}">{m.speed.b == null ? "—" : Math.round(m.speed.b)}</span></td>
                    <td class="num py-1 text-right">{m.es.a != null && m.es.b != null ? `${signed(m.es.a - m.es.b)} m` : "—"}</td>
                    <td class="py-1 text-center">{m.kind ? KIND[m.kind] : "—"}</td>
                    <td class="py-1">
                      {#if m.first}<span style="color:{m.first === 'a' ? colorA : colorB}">{nameOf(m.first === "a" ? A : B)}</span> <span class="num text-muted-foreground">{`${Math.round(m.after)} 秒后`}</span>{:else}<span class="text-muted-foreground">无人占位</span>{/if}
                    </td>
                    <td class="num py-1 text-right"><span style="color:{colorA}">{signed(m.spent.a)}</span> / <span style="color:{colorB}">{signed(m.spent.b)}</span> m</td>
                  </tr>
                {:else}
                  <tr><td colspan="8" class="py-2 text-small text-muted-foreground">{round ? "这一回合没有交会。" : "没有交会。"}</td></tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      {/if}
      {#if view === "duel" && perRound.length}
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
      {#if view === "merges"}
        <p class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">交会：两条航迹夹角超过 90°、距离最近处小于 1 km（曲线上方的小三角）。单环是交会后两机朝相反方向转（机头对机头），双环是朝同一方向转（机头追机尾）。点一行跳到那次交会。</p>
      {/if}
    {/if}
  </section>
{/if}
