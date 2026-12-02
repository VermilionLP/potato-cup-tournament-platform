<script>
  // Flight paths of a replay (summary.tracks, from the aircraft's flight
  // state packets: @potato-cup/shared/wrpl.js) seen from above, with a time
  // slider: each aircraft's path so far, where it is at that moment (with
  // height and speed) and the kills up to then (✕ where the victim was).
  // `at` (seconds) is bindable so the kill timeline can move it. No map
  // picture under it: the game's map images and their bounds are not on
  // this site, so the frame fits the paths (x to the right, z up).
  import { onDestroy } from "svelte";
  import { clockLabel } from "#lib/replays.js";
  import PlayIcon from "@lucide/svelte/icons/play";
  import PauseIcon from "@lucide/svelte/icons/pause";

  let { tracks = [], kills = [], duration = null, at = $bindable(0), highlight = {} } = $props();

  const TEAM_STROKE = { 1: "stroke-sky-500", 2: "stroke-rose-500" };
  const TEAM_FILL = { 1: "fill-sky-500", 2: "fill-rose-500" };
  const TEAM_TEXT = { 1: "text-sky-600 dark:text-sky-400", 2: "text-rose-600 dark:text-rose-400" };
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);

  // Pieces: runs of points without a break (null).
  const pieces = $derived(
    tracks.map((t) => {
      const out = [];
      let cur = [];
      for (const p of t.points) {
        if (p) cur.push(p);
        else if (cur.length) (out.push(cur), (cur = []));
      }
      if (cur.length) out.push(cur);
      return out;
    }),
  );
  const all = $derived(pieces.flat(2));
  const end = $derived(Math.max(Number(duration) || 0, ...all.map((p) => p[0])) || 1);

  // The frame: x to the right, z up, square, with a margin.
  const box = $derived.by(() => {
    if (!all.length) return { x: 0, y: 0, size: 1 };
    const xs = all.map((p) => p[1]);
    const zs = all.map((p) => -p[2]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const size = Math.max(x1 - x0, z1 - z0, 1000) * 1.08;
    return { x: (x0 + x1) / 2 - size / 2, y: (z0 + z1) / 2 - size / 2, size };
  });
  const sw = $derived(box.size / 500); // a stroke about 1 px at 500 px wide

  const line = (pts) => pts.map((p) => `${p[1]},${-p[2]}`).join(" ");

  /** Where a track is at `t`: { x, z, alt, speed (km/h) } or null (not flying then). */
  function where(trackPieces, t) {
    for (const piece of trackPieces) {
      if (t < piece[0][0] || t > piece[piece.length - 1][0] + 2) continue;
      let i = piece.findIndex((p) => p[0] > t);
      if (i === -1) i = piece.length - 1;
      const b = piece[i];
      const a = piece[Math.max(0, i - 1)];
      const f = b[0] > a[0] ? Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))) : 1;
      const lerp = (k) => a[k] + (b[k] - a[k]) * f;
      const dt = b[0] - a[0];
      const speed = dt > 0 ? (Math.hypot(b[1] - a[1], b[2] - a[2], b[3] - a[3]) / dt) * 3.6 : null;
      return { x: lerp(1), z: lerp(2), alt: lerp(3), speed };
    }
    return null;
  }
  const now = $derived(tracks.map((t, i) => where(pieces[i], at)));
  const pastKills = $derived(
    kills
      .filter((k) => k.time <= at && k.victim)
      .map((k) => {
        const i = tracks.findIndex((t) => (k.victim.id ? t.id === k.victim.id : t.slot === k.victim.slot));
        const p = i >= 0 ? where(pieces[i], k.time - 0.1) : null;
        return p ? { ...k, x: p.x, z: p.z } : null;
      })
      .filter(Boolean),
  );

  // Playing: 20 battle seconds a second.
  let playing = $state(false);
  let frame = 0;
  let last = 0;
  function step(ts) {
    if (!playing) return;
    if (last) at = Math.min(end, at + ((ts - last) / 1000) * 20);
    last = ts;
    if (at >= end) playing = false;
    else frame = requestAnimationFrame(step);
  }
  function toggle() {
    playing = !playing;
    if (playing) {
      if (at >= end) at = 0;
      last = 0;
      frame = requestAnimationFrame(step);
    } else cancelAnimationFrame(frame);
  }
  onDestroy(() => cancelAnimationFrame(frame));
</script>

<section class="rounded-xl border border-border bg-card/40">
  <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 px-3 py-2">
    <span class="text-sm font-bold text-foreground">航迹</span>
    <span class="text-small text-muted-foreground">俯视图，没有地图底图</span>
  </header>
  <div class="grid items-start gap-3 p-3 md:grid-cols-[minmax(0,1fr)_15rem]">
    <svg
      viewBox="{box.x} {box.y} {box.size} {box.size}"
      class="mx-auto aspect-square w-full max-w-[36rem] rounded-lg border border-border/60 bg-muted/30"
      role="img"
      aria-label="航迹俯视图"
    >
      {#each tracks as t, i (t.id ?? `s${t.slot}`)}
        {#each pieces[i] as piece, j (j)}
          <polyline points={line(piece)} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-25" stroke-width={sw} stroke-linejoin="round" />
          {@const done = piece.filter((p) => p[0] <= at)}
          {#if done.length > 1}
            <polyline points={line(done.slice(-120))} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-80" stroke-width={sw * 1.6} stroke-linejoin="round" />
          {/if}
        {/each}
      {/each}
      {#each pastKills as k, i (i)}
        <g transform="translate({k.x} {-k.z})" class="stroke-foreground/70" stroke-width={sw * 1.5}>
          <line x1={-sw * 5} y1={-sw * 5} x2={sw * 5} y2={sw * 5} /><line x1={-sw * 5} y1={sw * 5} x2={sw * 5} y2={-sw * 5} />
        </g>
      {/each}
      {#each tracks as t, i (t.id ?? `s${t.slot}`)}
        {#if now[i]}
          <circle cx={now[i].x} cy={-now[i].z} r={sw * 5} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={sw * 1.5} />
          <text x={now[i].x + sw * 8} y={-now[i].z + sw * 4} font-size={sw * 14} class="fill-foreground font-semibold">{nameOf(t)}</text>
        {/if}
      {/each}
    </svg>
    <div class="space-y-2">
      <div class="flex items-center gap-2">
        <button type="button" class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border hover:bg-muted" onclick={toggle} aria-label={playing ? "暂停" : "播放"}>
          {#if playing}<PauseIcon class="h-4 w-4" />{:else}<PlayIcon class="h-4 w-4" />{/if}
        </button>
        <input type="range" min="0" max={end} step="0.25" bind:value={at} class="min-w-0 flex-1 accent-primary" aria-label="时间" />
        <span class="num w-11 shrink-0 text-right text-small text-muted-foreground">{clockLabel(at)}</span>
      </div>
      <ul class="space-y-1 text-small">
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          <li class="flex items-baseline justify-between gap-2">
            <span class="truncate font-semibold {TEAM_TEXT[t.team] || 'text-foreground'}">{nameOf(t)}</span>
            {#if now[i]}
              {@const metres = Math.round(now[i].alt)}
              {@const kmh = now[i].speed != null ? Math.round(now[i].speed) : null}
              <span class="num shrink-0 text-muted-foreground">{`${metres} 米`}{kmh != null ? ` · ${kmh} km/h` : ""}</span>
            {:else}
              <span class="shrink-0 text-muted-foreground">不在空中</span>
            {/if}
          </li>
        {/each}
      </ul>
      <p class="text-label text-muted-foreground">✕ 是击杀时被击毁一方的位置。点击下面时间线里的一条击杀可以跳到那一刻。</p>
    </div>
  </div>
</section>
