<script>
  // Flight paths of a replay (summary.tracks, from the aircraft's flight
  // state packets: @potato-cup/shared/wrpl.js) in a 3D scene: drag to turn
  // the camera, wheel / pinch buttons to zoom, presets for an angled, side
  // and top view, and the height optionally stretched so climbs and dives
  // stand out. A time slider (with play) shows each aircraft's path so far,
  // where it is then (a line down to the ground marks its height, with
  // height and speed listed) and the kills up to then (✕ where the victim
  // was). `at` (seconds) is bindable so the kill timeline can move it.
  // Drawn as SVG with an orthographic camera; no map picture under it (the
  // game's map images and their bounds are not on this site), only a grid
  // at ground level. Battles played as several rounds (custom duels: all
  // aircraft back at their spawns together, `trackRounds`) can show every
  // round, the round at the slider's time, or picked rounds; the camera can
  // follow one aircraft (and turn with its heading).
  import { onDestroy, untrack } from "svelte";
  import { clockLabel, trackRounds } from "#lib/replays.js";
  import PlayIcon from "@lucide/svelte/icons/play";
  import PauseIcon from "@lucide/svelte/icons/pause";
  import ZoomInIcon from "@lucide/svelte/icons/zoom-in";
  import ZoomOutIcon from "@lucide/svelte/icons/zoom-out";

  let { tracks = [], kills = [], duration = null, at = $bindable(0), highlight = {} } = $props();

  const TEAM_STROKE = { 1: "stroke-sky-500", 2: "stroke-rose-500" };
  const TEAM_FILL = { 1: "fill-sky-500", 2: "fill-rose-500" };
  const TEAM_TEXT = { 1: "text-sky-600 dark:text-sky-400", 2: "text-rose-600 dark:text-rose-400" };
  const nameOf = (t) => (t.name ? (highlight[t.id] && highlight[t.id] !== t.name ? `${t.name}（${highlight[t.id]}）` : t.name) : `#${t.slot}`);

  // Pieces: runs of points [t, x, z, altitude] without a break (null).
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

  // Rounds: which part of the battle is drawn.
  const rounds = $derived(trackRounds(tracks, duration));
  let roundMode = $state("all"); // "all" | "current" | "pick"
  let picked = $state(/** @type {number[]} */ ([]));
  const roundAt = (t) => {
    let hit = rounds[0];
    for (const r of rounds) if (t >= r.start - 1) hit = r;
    return hit;
  };
  const windows = $derived.by(() => {
    if (rounds.length < 2 || roundMode === "all") return null;
    if (roundMode === "current") return [roundAt(at)].filter(Boolean);
    const list = rounds.filter((r) => picked.includes(r.n));
    return list.length ? list : null;
  });
  const shown = (t) => !windows || windows.some((r) => t >= r.start - 1 && t < r.end);
  // The pieces drawn: split where they leave the shown rounds.
  const drawn = $derived(
    pieces.map((list) => {
      if (!windows) return list;
      const out = [];
      for (const piece of list) {
        let cur = [];
        for (const p of piece) {
          if (shown(p[0])) cur.push(p);
          else if (cur.length) (out.push(cur), (cur = []));
        }
        if (cur.length) out.push(cur);
      }
      return out;
    }),
  );
  function pickRound(n) {
    if (roundMode !== "pick") picked = [];
    roundMode = "pick";
    picked = picked.includes(n) ? picked.filter((x) => x !== n) : [...picked, n].sort((a, b) => a - b);
    if (!picked.length) roundMode = "all";
    else if (picked.length === 1) {
      const r = rounds.find((x) => x.n === n);
      if (r && !shown(at)) at = r.start + 1;
    }
  }
  const roundKills = (r) => kills.filter((k) => k.time >= r.start - 1 && k.time < r.end).length;

  // The scene: centred on the paths, the ground at sea level (or lower).
  const scene = $derived.by(() => {
    if (!all.length) return { cx: 0, cz: 0, half: 1000, ground: 0, top: 1000 };
    const xs = all.map((p) => p[1]);
    const zs = all.map((p) => p[2]);
    const alts = all.map((p) => p[3]);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    return {
      cx: (x0 + x1) / 2,
      cz: (z0 + z1) / 2,
      half: Math.max(x1 - x0, z1 - z0, 2000) / 2,
      ground: Math.min(0, ...alts),
      top: Math.max(...alts),
    };
  });

  // Camera: yaw around the vertical, pitch from level (0) to straight down (90°).
  const VIEWS = { angled: [-0.6, 0.5], side: [0, 0], top: [0, Math.PI / 2] };
  let yaw = $state(VIEWS.angled[0]);
  let pitch = $state(VIEWS.angled[1]);
  let zoom = $state(1);
  let stretch = $state(2); // height ×
  let width = $state(500); // drawn width in px (for strokes and text)

  // Following an aircraft: the frame's middle on it; with `heading`, the
  // camera also turns to look along its flight.
  let follow = $state(""); // a track's key, or ""
  let heading = $state(false);
  const keyOf = (t) => t.id ?? `s${t.slot}`;

  /** World [x, altitude, z] → screen [sx, sy] (y down). */
  const project = $derived.by(() => {
    const { cx, cz, ground } = scene;
    const [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    const k = stretch;
    return (x, alt, z) => {
      const X = x - cx;
      const Y = (alt - ground) * k;
      const Z = z - cz;
      const x1 = X * cy - Z * sy;
      const z1 = X * sy + Z * cy;
      return [x1, -(Y * cp + z1 * sp)];
    };
  });
  // A fixed frame (the scene's bounding sphere), so turning does not jump.
  const view = $derived.by(() => {
    const r = Math.hypot(scene.half * Math.SQRT2, ((scene.top - scene.ground) * stretch) / 2) * 1.08;
    const size = (2 * r) / zoom;
    const i = follow ? tracks.findIndex((t) => keyOf(t) === follow) : -1;
    const me = i >= 0 ? now[i] : null;
    // the followed aircraft, or the scene's middle height, in the middle of the frame
    const [mx, my] = me ? project(me.x, me.alt, me.z) : [0, project(scene.cx, scene.ground + (scene.top - scene.ground) / 2, scene.cz)[1]];
    return { x: mx - size / 2, y: my - size / 2, size };
  });
  const px = $derived(view.size / Math.max(200, width)); // one screen pixel in scene units

  const line = (pts) => pts.map((p) => project(p[1], p[3], p[2]).join(",")).join(" ");

  // Ground grid: lines every 1 / 2 / 5 / 10 km, about 8 across.
  const grid = $derived.by(() => {
    const { cx, cz, half, ground } = scene;
    const steps = [1000, 2000, 5000, 10000, 20000];
    const step = steps.find((s) => (2 * half) / s <= 10) || 50000;
    const lo = (c) => Math.floor((c - half) / step) * step;
    const hi = (c) => Math.ceil((c + half) / step) * step;
    const lines = [];
    for (let x = lo(cx); x <= hi(cx); x += step) lines.push([project(x, ground, lo(cz)), project(x, ground, hi(cz))]);
    for (let z = lo(cz); z <= hi(cz); z += step) lines.push([project(lo(cx), ground, z), project(hi(cx), ground, z)]);
    return { lines, step };
  });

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
      return { x: lerp(1), z: lerp(2), alt: lerp(3), speed, dx: b[1] - a[1], dz: b[2] - a[2] };
    }
    return null;
  }
  const now = $derived(tracks.map((t, i) => where(pieces[i], at)));
  const pastKills = $derived(
    kills
      .filter((k) => k.time <= at && k.victim && shown(k.time))
      .map((k) => {
        const i = tracks.findIndex((t) => (k.victim.id ? t.id === k.victim.id : t.slot === k.victim.slot));
        return i >= 0 ? where(pieces[i], k.time - 0.1) : null;
      })
      .filter(Boolean),
  );

  // Heading follow: turn the camera (smoothly) so the aircraft flies into the screen.
  $effect(() => {
    if (!follow || !heading) return;
    const i = tracks.findIndex((t) => keyOf(t) === follow);
    const me = i >= 0 ? now[i] : null;
    if (!me || Math.hypot(me.dx, me.dz) < 1) return;
    const target = Math.atan2(me.dx, me.dz);
    const cur = untrack(() => yaw);
    const diff = Math.atan2(Math.sin(target - cur), Math.cos(target - cur));
    yaw = Math.abs(diff) > 2 || !playing ? target : cur + diff * 0.15;
  });
  function followTrack(key) {
    follow = key;
    if (key && zoom < 2.5) zoom = 2.5;
    if (!key) heading = false;
  }

  // Turning the camera by dragging (mouse or one finger).
  let drag = null;
  function down(e) {
    drag = { x: e.clientX, y: e.clientY, yaw, pitch };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }
  function move(e) {
    if (!drag) return;
    if (heading && Math.abs(e.clientX - drag.x) > 4) heading = false;
    yaw = drag.yaw + (e.clientX - drag.x) * 0.01;
    pitch = Math.min(Math.PI / 2, Math.max(0, drag.pitch + (e.clientY - drag.y) * 0.01));
  }
  const up = () => (drag = null);
  const zoomBy = (f) => (zoom = Math.min(8, Math.max(0.5, zoom * f)));
  function wheel(node) {
    const on = (e) => {
      e.preventDefault();
      zoomBy(Math.pow(1.1, -e.deltaY / 100));
    };
    node.addEventListener("wheel", on, { passive: false });
    return { destroy: () => node.removeEventListener("wheel", on) };
  }
  function preset(name) {
    [yaw, pitch] = VIEWS[name];
    zoom = 1;
  }

  // Playing: `rate` battle seconds a second (1× is real time).
  const RATES = [1, 2, 5, 10, 20];
  let rate = $state(5);
  let playing = $state(false);
  let frame = 0;
  let last = 0;
  function step(ts) {
    if (!playing) return;
    if (last) at = Math.min(end, at + ((ts - last) / 1000) * rate);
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

  const gridKm = $derived(grid.step / 1000);
</script>

<section class="rounded-xl border border-border bg-card/40">
  <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-border/60 px-3 py-2">
    <span class="text-sm font-bold text-foreground">航迹</span>
    <span class="text-small text-muted-foreground">拖动转视角，滚轮缩放；没有地图底图</span>
  </header>
  <div class="grid items-start gap-3 p-3 md:grid-cols-[minmax(0,1fr)_15rem]">
    <div class="relative mx-auto w-full max-w-[40rem]" bind:clientWidth={width}>
      <svg
        viewBox="{view.x} {view.y} {view.size} {view.size}"
        class="aspect-square w-full cursor-grab touch-none select-none rounded-lg border border-border/60 bg-muted/30 active:cursor-grabbing"
        role="img"
        aria-label="航迹立体图"
        onpointerdown={down}
        onpointermove={move}
        onpointerup={up}
        onpointercancel={up}
        use:wheel
      >
        {#each grid.lines as [a, b], i (i)}
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} class="stroke-border" stroke-width={px} />
        {/each}
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          {#each drawn[i] as piece, j (j)}
            <polyline points={line(piece)} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-25" stroke-width={px * 1.2} stroke-linejoin="round" />
            {@const done = piece.filter((p) => p[0] <= at)}
            {#if done.length > 1}
              <polyline points={line(done.slice(-120))} fill="none" class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-90" stroke-width={px * 2} stroke-linejoin="round" />
            {/if}
          {/each}
        {/each}
        {#each pastKills as k, i (i)}
          {@const [x, y] = project(k.x, k.alt, k.z)}
          <g transform="translate({x} {y})" class="stroke-foreground/70" stroke-width={px * 1.5}>
            <line x1={-px * 5} y1={-px * 5} x2={px * 5} y2={px * 5} /><line x1={-px * 5} y1={px * 5} x2={px * 5} y2={-px * 5} />
          </g>
        {/each}
        {#each tracks as t, i (t.id ?? `s${t.slot}`)}
          {#if now[i]}
            {@const [x, y] = project(now[i].x, now[i].alt, now[i].z)}
            {@const [gx, gy] = project(now[i].x, scene.ground, now[i].z)}
            <line x1={x} y1={y} x2={gx} y2={gy} class="{TEAM_STROKE[t.team] || 'stroke-muted-foreground'} opacity-60" stroke-width={px} stroke-dasharray="{px * 4} {px * 3}" />
            <circle cx={gx} cy={gy} r={px * 2} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} opacity-60" />
            <circle cx={x} cy={y} r={px * 5} class="{TEAM_FILL[t.team] || 'fill-muted-foreground'} stroke-background" stroke-width={px * 1.5} />
            <text x={x + px * 8} y={y + px * 4} font-size={px * 13} class="fill-foreground font-semibold">{nameOf(t)}</text>
          {/if}
        {/each}
      </svg>
      <div class="absolute right-2 top-2 flex gap-1">
        <button type="button" class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border bg-card/80 hover:bg-muted" onclick={() => zoomBy(1.25)} aria-label="放大"><ZoomInIcon class="h-3.5 w-3.5" /></button>
        <button type="button" class="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-border bg-card/80 hover:bg-muted" onclick={() => zoomBy(0.8)} aria-label="缩小"><ZoomOutIcon class="h-3.5 w-3.5" /></button>
      </div>
      <span class="pointer-events-none absolute bottom-2 left-2 text-label text-muted-foreground">{`网格 ${gridKm} km`}</span>
    </div>
    <div class="space-y-2">
      <div class="flex items-center gap-2">
        <button type="button" class="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border hover:bg-muted" onclick={toggle} aria-label={playing ? "暂停" : "播放"}>
          {#if playing}<PauseIcon class="h-4 w-4" />{:else}<PlayIcon class="h-4 w-4" />{/if}
        </button>
        <input type="range" min="0" max={end} step="0.25" bind:value={at} class="min-w-0 flex-1 accent-primary" aria-label="时间" />
        <span class="num w-11 shrink-0 text-right text-small text-muted-foreground">{clockLabel(at)}</span>
      </div>
      <div class="flex flex-wrap items-center gap-1 text-small">
        <span class="text-muted-foreground">视角</span>
        {#each [["angled", "斜视"], ["side", "侧视"], ["top", "俯视"]] as [key, label] (key)}
          <button type="button" class="cursor-pointer rounded-md border border-border px-2 py-0.5 hover:bg-muted" onclick={() => preset(key)}>{label}</button>
        {/each}
      </div>
      <div class="flex flex-wrap items-center gap-1 text-small">
        <span class="text-muted-foreground">高度放大</span>
        {#each [1, 2, 4] as k (k)}
          <button
            type="button"
            class="cursor-pointer rounded-md border px-2 py-0.5 hover:bg-muted {stretch === k ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}"
            aria-pressed={stretch === k}
            onclick={() => (stretch = k)}>{`×${k}`}</button
          >
        {/each}
      </div>
      <div class="flex flex-wrap items-center gap-1 text-small">
        <span class="text-muted-foreground">播放速度</span>
        {#each RATES as k (k)}
          <button
            type="button"
            class="cursor-pointer rounded-md border px-2 py-0.5 hover:bg-muted {rate === k ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}"
            aria-pressed={rate === k}
            onclick={() => (rate = k)}>{`${k}×`}</button
          >
        {/each}
      </div>
      {#if rounds.length > 1}
        <div class="space-y-1 text-small">
          <div class="flex flex-wrap items-center gap-1">
            <span class="text-muted-foreground">{`回合（${rounds.length}）`}</span>
            {#each [["all", "全部"], ["current", "当前回合"]] as [key, label] (key)}
              <button
                type="button"
                class="cursor-pointer rounded-md border px-2 py-0.5 hover:bg-muted {roundMode === key ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}"
                aria-pressed={roundMode === key}
                onclick={() => ((roundMode = key), (picked = []))}>{label}</button
              >
            {/each}
          </div>
          <div class="flex flex-wrap gap-1">
            {#each rounds as r (r.n)}
              {@const on = roundMode === "pick" ? picked.includes(r.n) : roundMode === "current" && roundAt(at)?.n === r.n}
              <button
                type="button"
                class="num cursor-pointer rounded-md border px-1.5 py-0.5 hover:bg-muted {on ? 'border-primary text-foreground' : 'border-border text-muted-foreground'}"
                aria-pressed={roundMode === "pick" && picked.includes(r.n)}
                title={`${clockLabel(r.start)}–${clockLabel(r.end)} · 击杀 ${roundKills(r)}`}
                onclick={() => pickRound(r.n)}>{r.n}</button
              >
            {/each}
          </div>
          <p class="text-label text-muted-foreground">点编号只看这几个回合（可多选），再点一次取消。</p>
        </div>
      {/if}
      <div class="flex flex-wrap items-center gap-1 text-small">
        <span class="text-muted-foreground">视角跟随</span>
        <select class="field-compact max-w-[9rem]" value={follow} onchange={(e) => followTrack(e.currentTarget.value)} aria-label="视角跟随">
          <option value="">不跟随</option>
          {#each tracks as t (keyOf(t))}<option value={keyOf(t)}>{nameOf(t)}</option>{/each}
        </select>
        {#if follow}
          <label class="flex cursor-pointer items-center gap-1 text-muted-foreground"><input type="checkbox" bind:checked={heading} class="accent-primary" />跟随机头方向</label>
        {/if}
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
      <p class="text-label text-muted-foreground">虚线是飞机到地面的高度线，✕ 是击杀时被击毁一方的位置。点击下面时间线里的一条击杀可以跳到那一刻。</p>
    </div>
  </div>
</section>
