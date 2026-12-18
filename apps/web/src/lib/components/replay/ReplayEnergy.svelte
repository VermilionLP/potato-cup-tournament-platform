<script>
  // What each aircraft did with its energy (energySeries in #lib/replay/duel.js):
  // energy height, specific excess power, turn rate and load factor over
  // time; turn rate against speed (an energy-manoeuvrability picture); and
  // a table of energy gained and lost, degrees turned per 100 m lost, and
  // how much of the turning kept the energy. Clicking or dragging on the
  // charts moves the replay's moment (`at`). Multi-round replays show the
  // round the moment is in.
  import { clockLabel } from "#lib/replay/replay-labels.js";
  import { trackRounds } from "#lib/replay/tracks.js";
  import { energySeries, energyTotals, TURNING } from "#lib/replay/duel.js";

  let { tracks = [], duration = null, at = $bindable(0), highlight = {}, bare = false } = $props();

  const STEP = 0.5;
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);
  const TEAM = { 1: ["#0ea5e9", "#6366f1"], 2: ["#f43f5e", "#f59e0b"] };
  const OTHER = ["#10b981", "#a855f7", "#64748b"];

  // up to four aircraft that flew
  const planes = $derived.by(() => {
    const used = { 1: 0, 2: 0 };
    let other = 0;
    return tracks
      .map((t) => ({ t, series: energySeries(t, STEP) }))
      .filter((p) => p.series.length)
      .slice(0, 4)
      .map((p) => {
        const list = TEAM[p.t.team];
        const color = list && used[p.t.team] < list.length ? list[used[p.t.team]++] : OTHER[other++ % OTHER.length];
        return { ...p, color };
      });
  });

  // rounds
  const rounds = $derived(trackRounds(tracks, duration));
  const roundOf = (t) => {
    let hit = rounds[0];
    for (const r of rounds) if (t >= r.start - 1) hit = r;
    return hit;
  };
  const round = $derived(rounds.length > 1 ? roundOf(at) : null);
  const inRound = (r, t) => t >= r.start - 1 && t < r.end;
  const shown = $derived(planes.map((p) => ({ ...p, part: round ? p.series.filter((s) => inRound(round, s.t)) : p.series })));
  let scope = $state("round"); // "round" | "all" (the table)
  const rows = $derived(shown.map((p) => ({ ...p, tot: energyTotals(round && scope === "round" ? p.part : p.series, STEP) })));

  // time axis over what is shown
  const times = $derived(shown.flatMap((p) => (p.part.length ? [p.part[0].t, p.part[p.part.length - 1].t] : [])));
  const t0 = $derived(times.length ? Math.min(...times) : 0);
  const t1 = $derived(times.length ? Math.max(Math.max(...times), t0 + 1) : 1);
  let width = $state(640);
  const PAD = 44;
  const PH = 64;
  const GAP = 22;
  const PANELS = ["es", "ps", "turn", "g"];
  // each panel's name sits above it, clear of the curves
  const topOf = (i) => 16 + i * (PH + GAP);
  const height = topOf(PANELS.length) - GAP + 8;
  const xOf = (t) => PAD + ((t - t0) / (t1 - t0)) * Math.max(1, width - PAD - 8);
  const tOf = (x) => t0 + ((x - PAD) / Math.max(1, width - PAD - 8)) * (t1 - t0);

  const nice = (v) => {
    if (!(v > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    return [1, 2, 2.5, 5, 10].map((k) => k * p).find((k) => k >= v);
  };
  const all = $derived(shown.flatMap((p) => p.part));
  const pct = (list, f) => {
    const v = [...list].sort((a, b) => a - b);
    return v.length ? v[Math.min(v.length - 1, Math.floor(v.length * f))] : 0;
  };
  // ranges: energy height from its lowest to highest; the others from 0 or symmetric, past a few outliers
  const range = $derived.by(() => {
    const es = all.map((s) => s.es);
    const lo = es.length ? Math.floor(Math.min(...es) / 500) * 500 : 0;
    const hi = es.length ? Math.ceil(Math.max(...es) / 500) * 500 : 1000;
    const ps = nice(Math.max(pct(all.map((s) => Math.abs(s.ps)), 0.98), 10));
    return {
      es: [lo, Math.max(hi, lo + 500)],
      ps: [-ps, ps],
      turn: [0, nice(Math.max(pct(all.map((s) => s.turn), 0.99), 10))],
      g: [0, Math.max(4, Math.ceil(pct(all.map((s) => s.g), 0.995)))],
    };
  });
  const LABEL = { es: "能量高度 m", ps: "剩余功率 Ps m/s（正为获得能量）", turn: "转弯率 °/s", g: "过载 G" };

  function line(part, key, i) {
    const [lo, hi] = range[key];
    let d = "";
    let prev = null;
    for (const s of part) {
      const y = topOf(i) + PH - ((Math.max(lo, Math.min(hi, s[key])) - lo) / (hi - lo)) * PH;
      d += `${prev != null && s.t - prev <= STEP * 1.5 ? "L" : "M"}${xOf(s.t).toFixed(1)},${y.toFixed(1)}`;
      prev = s.t;
    }
    return d;
  }
  const ticksOf = (key) => {
    const [lo, hi] = range[key];
    return key === "ps" ? [lo, 0, hi] : [lo, (lo + hi) / 2, hi];
  };

  let dragging = false;
  function seek(e) {
    const box = e.currentTarget.getBoundingClientRect();
    at = Math.max(t0, Math.min(t1, tOf(e.clientX - box.left)));
  }
  const timeTicks = $derived.by(() => {
    const span = t1 - t0;
    const every = [10, 15, 30, 60, 120, 300, 600].find((k) => span / k <= Math.max(3, width / 110)) || 900;
    const out = [];
    for (let t = Math.ceil(t0 / every) * every; t <= t1; t += every) out.push(t);
    return out;
  });

  // the moment's numbers
  const nearest = (list, t) => {
    let lo = 0;
    let hi = list.length - 1;
    if (hi < 0) return null;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (list[mid].t <= t) lo = mid;
      else hi = mid;
    }
    const s = Math.abs(list[hi].t - t) < Math.abs(list[lo].t - t) ? list[hi] : list[lo];
    return Math.abs(s.t - t) <= STEP ? s : null;
  };
  const here = $derived(shown.map((p) => nearest(p.part, at)));

  // turn rate against speed
  const EM = { w: 320, h: 220, l: 40, b: 28 };
  const emSpeed = $derived.by(() => {
    const v = all.map((s) => s.speed);
    return [Math.floor(pct(v, 0.01) / 100) * 100, Math.ceil(pct(v, 0.99) / 100) * 100 || 100];
  });
  const emX = (v) => EM.l + ((v - emSpeed[0]) / Math.max(1, emSpeed[1] - emSpeed[0])) * (EM.w - EM.l - 6);
  const emY = (r) => EM.h - EM.b - (Math.min(r, range.turn[1]) / range.turn[1]) * (EM.h - EM.b - 8);
  const dots = $derived(shown.map((p) => p.part.filter((s, i) => i % 2 === 0 && s.speed >= emSpeed[0] && s.speed <= emSpeed[1])));

  const fmt = (v, d = 0) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(d));
</script>

{#if planes.length}
  <section class={bare ? "" : "rounded-xl border border-border bg-card/40"}>
    <header class="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
      <span class="text-sm font-bold text-foreground">{bare ? "" : "能量机动"}</span>
      <span class="flex flex-wrap gap-x-3 gap-y-0.5 text-small text-muted-foreground">
        {#each planes as p (p.t.id ?? p.t.slot)}
          <span class="flex items-center gap-1"><span class="h-2 w-2 rounded-full" style="background:{p.color}"></span>{nameOf(p.t)}</span>
        {/each}
        {#if round}<span>{`第 ${round.n} 回合`}</span>{/if}
      </span>
    </header>

    <div class="grid gap-3 px-3 pt-2 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <div class="min-w-0" bind:clientWidth={width}>
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <svg
          {width}
          height={height + 14}
          class="block cursor-crosshair touch-none select-none"
          role="img"
          aria-label="能量机动曲线"
          onpointerdown={(e) => ((dragging = true), e.currentTarget.setPointerCapture(e.pointerId), seek(e))}
          onpointermove={(e) => dragging && seek(e)}
          onpointerup={() => (dragging = false)}
        >
          {#each PANELS as key, i (key)}
            {#each ticksOf(key) as v (v)}
              {@const y = topOf(i) + PH - ((v - range[key][0]) / (range[key][1] - range[key][0])) * PH}
              <line x1={PAD} x2={width - 8} y1={y} y2={y} class="stroke-border" stroke-width="1" stroke-dasharray={key === "ps" && v !== 0 ? "2 3" : ""} />
              <text x={PAD - 6} y={y + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{Math.round(v * 10) / 10}</text>
            {/each}
            {#if key === "turn"}
              {@const y = topOf(i) + PH - (TURNING / range.turn[1]) * PH}
              <line x1={PAD} x2={width - 8} y1={y} y2={y} class="stroke-border" stroke-width="1" stroke-dasharray="4 3" />
            {/if}
            <text x={width - 8} y={topOf(i) - 5} text-anchor="end" class="fill-muted-foreground text-[10px]">{LABEL[key]}</text>
            {#each shown as p (p.t.id ?? p.t.slot)}
              <path d={line(p.part, key, i)} fill="none" stroke={p.color} stroke-width="1.5" />
            {/each}
          {/each}
          {#each timeTicks as t (t)}
            <text x={xOf(t)} y={height + 10} text-anchor="middle" class="num fill-muted-foreground text-[10px]">{clockLabel(t)}</text>
          {/each}
          {#if at >= t0 && at <= t1}
            <line x1={xOf(at)} x2={xOf(at)} y1="0" y2={height} class="stroke-primary" stroke-width="1.5" />
          {/if}
        </svg>
      </div>

      <div>
        <svg viewBox="0 0 {EM.w} {EM.h}" class="block w-full" role="img" aria-label="转弯率和速度">
          {#each [0, range.turn[1] / 2, range.turn[1]] as v (v)}
            <line x1={EM.l} x2={EM.w - 6} y1={emY(v)} y2={emY(v)} class="stroke-border" stroke-width="1" />
            <text x={EM.l - 5} y={emY(v) + 3} text-anchor="end" class="num fill-muted-foreground text-[10px]">{v}</text>
          {/each}
          {#each [emSpeed[0], (emSpeed[0] + emSpeed[1]) / 2, emSpeed[1]] as v (v)}
            <text x={emX(v)} y={EM.h - EM.b + 13} text-anchor="middle" class="num fill-muted-foreground text-[10px]">{Math.round(v)}</text>
          {/each}
          <text x={EM.w - 6} y={EM.h - 3} text-anchor="end" class="fill-muted-foreground text-[10px]">速度 km/h</text>
          <text x={EM.l + 4} y="12" class="fill-muted-foreground text-[10px]">转弯率 °/s</text>
          {#each shown as p, k (p.t.id ?? p.t.slot)}
            {#each dots[k] as s (s.t)}
              <circle cx={emX(s.speed)} cy={emY(s.turn)} r="2" fill={p.color} opacity={s.ps >= -10 ? 0.75 : 0.25} />
            {/each}
          {/each}
          {#each here as s, k (k)}
            {#if s}<circle cx={emX(s.speed)} cy={emY(s.turn)} r="5" fill="none" stroke={shown[k].color} stroke-width="2" />{/if}
          {/each}
        </svg>
        <p class="text-small text-muted-foreground">实心点是没在掉能量的时候（Ps ≥ −10 m/s），淡点是在用能量换转弯。圆圈是当前时刻。</p>
      </div>
    </div>

    <div class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">
      {#each here as s, k (k)}
        {#if s}
          <p>
            <span style="color:{shown[k].color}">●</span> {nameOf(shown[k].t)}：
            <span class="num text-foreground">{Math.round(s.speed)} km/h</span> ·
            <span class="num text-foreground">{Math.round(s.alt)} m</span> · 能量高度 <span class="num text-foreground">{Math.round(s.es)} m</span> · Ps
            <span class="num text-foreground">{s.ps >= 0 ? "+" : ""}{Math.round(s.ps)} m/s</span> · 转弯 <span class="num text-foreground">{fmt(s.turn, 1)}°/s</span> ·
            <span class="num text-foreground">{fmt(s.g, 1)} G</span>
          </p>
        {/if}
      {/each}
    </div>

    <div class="border-t border-border/60">
      <div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-2">
        <span class="text-small font-bold text-foreground">能量效率</span>
        {#if round}
          <span class="flex gap-1 text-small">
            <button type="button" class="cursor-pointer rounded-md border px-2 py-0.5 {scope === 'round' ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground'}" onclick={() => (scope = "round")}>本回合</button>
            <button type="button" class="cursor-pointer rounded-md border px-2 py-0.5 {scope === 'all' ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground'}" onclick={() => (scope = "all")}>全场</button>
          </span>
        {/if}
      </div>
      <div class="overflow-x-auto px-3 pb-2">
        <table class="w-full min-w-[40rem] text-sm">
          <thead>
            <tr class="text-label font-bold uppercase tracking-wider text-muted-foreground">
              <th class="py-1 text-left">玩家</th>
              <th class="py-1 text-right">平均速度</th>
              <th class="py-1 text-right">最大过载</th>
              <th class="py-1 text-right">获得能量</th>
              <th class="py-1 text-right">损失能量</th>
              <th class="py-1 text-right">转过角度</th>
              <th class="py-1 text-right" title="转弯时每损失 100 m 能量高度转过的角度">度 / 100 m</th>
              <th class="py-1 text-right" title="转弯时间里没在掉能量（Ps ≥ −10 m/s）的比例">持续转弯</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-border/40">
            {#each rows as { t, color, tot } (t.id ?? t.slot)}
              <tr>
                <td class="py-1"><span class="flex min-w-0 items-center gap-1.5"><span class="h-2 w-2 shrink-0 rounded-full" style="background:{color}"></span><span class="truncate font-semibold text-foreground">{nameOf(t)}</span></span></td>
                <td class="num py-1 text-right">{fmt(tot.avgSpeed)} km/h</td>
                <td class="num py-1 text-right">{fmt(tot.maxG, 1)} G</td>
                <td class="num py-1 text-right">{fmt(tot.gained)} m</td>
                <td class="num py-1 text-right">{fmt(tot.lost)} m</td>
                <td class="num py-1 text-right">{fmt(tot.turned)}°</td>
                <td class="num py-1 text-right font-semibold">{fmt(tot.efficiency)}°</td>
                <td class="num py-1 text-right">{tot.sustained == null ? "—" : `${Math.round(tot.sustained * 100)}%`}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
      <p class="border-t border-border/60 px-3 py-2 text-small text-muted-foreground">
        能量高度 = 高度 + 速度²/2g，是把速度也折算成高度后的总能量。Ps 是它每秒的变化：正数在攒能量，负数在花能量。转弯率超过 {TURNING}°/s 算在转弯。「度 / 100 m」是转弯时每损失 100 m 能量高度换来多少度转向，越高越省能量。「持续转弯」是转弯时间里没在明显掉能量的比例。都从航迹算出，没有风和燃油的影响，按地速计。
      </p>
    </div>
  </section>
{/if}
