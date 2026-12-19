<script>
  // The mission editor's 地图 tab: the mission's areas (spawn points, battle
  // area, kill border, capture zones ...) and units drawn on the map's
  // terrain (/wt-maps/<level>.json, the same as the replay viewer's), to
  // move by dragging, resize and turn with the handles of the one picked, or
  // set exactly in the panel. Every change is one edit of the file's text
  // (only the object's tm:m line changes; onedit), which the editor saves
  // as a new version.
  import { untrack } from "svelte";
  import { toast } from "svelte-sonner";
  import { levelName } from "@potato-cup/shared/mission-blk.js";
  import { missionAreas, placeObjects } from "@potato-cup/shared/mission-areas.js";
  import { loadMap, groundAt, terrainLines } from "#lib/replay/terrain.js";
  import { ROLES, ROLE_KEYS, TEAM, areaStyle, boxOf, headingTo, linePath, sizeChange, sizeFields } from "#lib/vehicles/mission-editor.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import LocateIcon from "@lucide/svelte/icons/locate";

  /** @type {{ text: string, onedit: (text: string, label: string) => void, focus?: string | null }} */
  let { text, onedit, focus = null } = $props();

  const data = $derived(missionAreas(text));
  const level = $derived(levelName(data?.level));

  /** @type {any} */
  let terrain = $state(null);
  let terrainFor = "";
  $effect(() => {
    const name = level;
    if (!name || name === terrainFor) return;
    terrainFor = name;
    terrain = null;
    loadMap(name)
      .then((m) => {
        if (terrainFor === name) terrain = m;
      })
      .catch(() => {});
  });
  const lines = $derived.by(() => {
    if (!terrain) return null;
    const l = terrainLines(terrain);
    return {
      contours: l.contours.map((c) => ({ k: c.k, d: c.lines.map(linePath).join("") })),
      water: l.water.map(linePath).join(""),
      runways: l.runways.map((r) => ({ d: linePath(r.pts), w: r.w })),
    };
  });

  let show = $state({ units: false, other: true });
  let groupMove = $state(true);
  /** @type {{ kind: 'area' | 'unit', name: string } | null} */
  let picked = $state(null);

  // Big ones first, so small ones (spawn points) are drawn on top and can be grabbed.
  const areas = $derived((data?.areas || []).filter((a) => show.other || a.role !== "other").sort((a, b) => Math.max(b.rx, b.rz) - Math.max(a.rx, a.rz)));
  const units = $derived(show.units ? data?.units || [] : []);
  /** @type {any} */
  const pickedObj = $derived(picked ? (picked.kind === "area" ? data?.areas : data?.units)?.find((o) => o.name === picked.name) || null : null);

  // The view: centre and width in metres; the picture is 16:10.
  const ASPECT = 0.625;
  let view = $state({ cx: 0, cz: 0, w: 4000 });
  let fittedFor = "";
  function fit(objects) {
    const [x0, z0, x1, z1] = boxOf(objects);
    view = { cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, w: Math.max(x1 - x0, (z1 - z0) / ASPECT) };
  }
  $effect(() => {
    // Fit once per file (not after every edit).
    const key = data ? `${level}|${data.areas.length}` : "";
    if (!data || key === fittedFor) return;
    fittedFor = key;
    const main = data.areas.filter((a) => a.role !== "other");
    untrack(() => fit(main.length ? main : data.areas.length ? data.areas : data.units));
  });
  // Another tab asked to show an area.
  $effect(() => {
    const name = focus;
    if (!name || !data) return;
    const a = data.areas.find((x) => x.name === name);
    if (a) untrack(() => pick("area", a));
  });

  let width = $state(800);
  const px = $derived(view.w / Math.max(1, width)); // metres per screen pixel
  const viewBox = $derived(`${view.cx - view.w / 2} ${-view.cz - (view.w * ASPECT) / 2} ${view.w} ${view.w * ASPECT}`);

  /** @type {SVGSVGElement | undefined} */
  let svg = $state();
  /** A pointer event's place in the world: { x, z }. */
  function world(e) {
    const m = svg?.getScreenCTM();
    if (!m) return { x: 0, z: 0 };
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x: p.x, z: -p.y };
  }

  // Dragging: { mode: 'pan' | 'move' | 'size' | 'turn', start, ... }; `drag`
  // holds the preview (offset, size or heading) until the pointer goes up.
  /** @type {any} */
  let drag = $state(null);
  const moving = (o, kind) => drag?.mode === "move" && drag.kind === kind && drag.names.includes(o.name);

  function members(kind, o) {
    // Spawn points (and other numbered groups) move together.
    if (!groupMove || kind !== "area") return [o.name];
    const same = data.areas.filter((a) => a.group === o.group && a.role === o.role);
    return same.length > 1 ? same.map((a) => a.name) : [o.name];
  }

  function down(e, kind = null, o = null, mode = "move") {
    if (e.button !== 0) return;
    e.stopPropagation();
    svg?.setPointerCapture(e.pointerId);
    const start = world(e);
    if (!o) {
      drag = { mode: "pan", sx: e.clientX, sy: e.clientY, view: { ...view }, moved: false };
      return;
    }
    picked = { kind, name: o.name };
    drag = { mode, kind, obj: o, start, names: members(kind, o), dx: 0, dz: 0, size: null, heading: null, moved: false };
  }
  function move(e) {
    if (!drag) return;
    const p = drag.mode === "pan" ? null : world(e);
    if (drag.mode === "pan") {
      // The map follows the pointer (screen pixels × metres per pixel at the start).
      const k = drag.view.w / Math.max(1, width);
      const [dx, dy] = [e.clientX - drag.sx, e.clientY - drag.sy];
      view = { ...view, cx: drag.view.cx - dx * k, cz: drag.view.cz + dy * k };
      drag.moved ||= Math.hypot(dx, dy) > 3;
      return;
    }
    if (drag.mode === "move") {
      drag.dx = p.x - drag.start.x;
      drag.dz = p.z - drag.start.z;
    } else if (drag.mode === "size") {
      drag.size = Math.max(1, Math.round(Math.hypot(p.x - drag.obj.x, p.z - drag.obj.z)));
    } else if (drag.mode === "turn") {
      drag.heading = headingTo(drag.obj, p);
    }
    drag.moved ||= Math.hypot(p.x - drag.start.x, p.z - drag.start.z) > 2 * px;
  }
  function up() {
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.mode === "pan") {
      if (!d.moved) picked = null;
      return;
    }
    if (!d.moved) return;
    const list = d.kind === "area" ? data.areas : data.units;
    if (d.mode === "move") {
      const round = (n) => Math.round(n * 10) / 10;
      const changes = d.names.map((name) => {
        const o = list.find((x) => x.name === name);
        return { kind: d.kind, name, x: round(o.x + d.dx), z: round(o.z + d.dz) };
      });
      apply(changes, d.names.length > 1 ? `移动 ${d.obj.group}（${d.names.length} 个）` : `移动 ${d.obj.name}`);
    } else if (d.mode === "size" && d.size) {
      apply([{ kind: "area", name: d.obj.name, ...sizeChange(d.obj.type, "rx", d.size) }], `调整 ${d.obj.name} 大小`);
    } else if (d.mode === "turn" && d.heading !== null) {
      const names = d.kind === "area" ? d.names : [d.obj.name];
      apply(names.map((name) => ({ kind: d.kind, name, heading: d.heading })), `转动 ${d.obj.name}`);
    }
  }
  function wheel(e) {
    e.preventDefault();
    const p = world(e);
    const k = Math.exp(Math.sign(e.deltaY) * 0.15);
    const w = Math.min(200000, Math.max(100, view.w * k));
    const s = w / view.w;
    // Zoom about the pointer.
    view = { w, cx: p.x + (view.cx - p.x) * s, cz: p.z + (view.cz - p.z) * s };
  }
  const zoom = (k) => (view = { ...view, w: Math.min(200000, Math.max(100, view.w * k)) });

  function apply(changes, label) {
    try {
      onedit(placeObjects(text, changes), label);
    } catch (err) {
      toast.error(err.message);
    }
  }

  function pick(kind, o) {
    picked = { kind, name: o.name };
    // Bring it into view.
    if (Math.abs(o.x - view.cx) > view.w / 2 || Math.abs(o.z - view.cz) > (view.w * ASPECT) / 2) view = { ...view, cx: o.x, cz: o.z };
  }

  // Drawing helpers (map coordinates are x, -z).
  /** An area's or unit's place during a drag preview. */
  function shown(o, kind) {
    let { x, z, ax, az, heading } = o;
    if (moving(o, kind)) {
      x += drag.dx;
      z += drag.dz;
    }
    if (drag?.mode === "size" && drag.obj.name === o.name && drag.size) {
      const kx = drag.size / (o.rx || 1);
      const kz = o.type === "Box" ? 1 : drag.size / (o.rz || 1);
      ax = [ax[0] * kx, ax[1] * kx];
      az = [az[0] * kz, az[1] * kz];
    }
    if (drag?.mode === "turn" && drag.heading !== null && (drag.obj.name === o.name || (kind === "area" && drag.kind === "area" && drag.names.includes(o.name)))) {
      const t = ((drag.heading - heading) * Math.PI) / 180;
      const rot = (v) => [v[0] * Math.cos(t) + v[1] * Math.sin(t), -v[0] * Math.sin(t) + v[1] * Math.cos(t)];
      ax = rot(ax);
      az = rot(az);
      heading = drag.heading;
    }
    return { x, z, ax, az, heading };
  }
  const matrix = (s) => `matrix(${s.ax[0]} ${-s.ax[1]} ${s.az[0]} ${-s.az[1]} ${s.x} ${-s.z})`;
  const dir = (h) => [Math.sin((h * Math.PI) / 180), Math.cos((h * Math.PI) / 180)];
  const radius = (o) => Math.max(o.rx, o.rz);

  // The panel's inputs (applied on change).
  function setNumber(key, value) {
    const o = pickedObj;
    if (!o) return;
    const n = Number(value);
    if (value === "" || !Number.isFinite(n)) return toast.error("请填写数字");
    if (key === "x" || key === "z" || key === "y") {
      // Moving one spawn point of a group moves the group by the same amount.
      const names = picked.kind === "area" ? members("area", o) : [o.name];
      const list = picked.kind === "area" ? data.areas : data.units;
      const delta = n - o[key];
      const label = key === "y" ? `修改 ${o.name} 高度` : `移动 ${o.name}`;
      apply(names.map((name) => ({ kind: picked.kind, name, [key]: Math.round((list.find((a) => a.name === name)[key] + delta) * 10) / 10 })), label);
    } else if (key === "heading") {
      const names = picked.kind === "area" ? members("area", o) : [o.name];
      apply(names.map((name) => ({ kind: picked.kind, name, heading: n })), `转动 ${o.name}`);
    } else {
      if (n <= 0) return toast.error("大小必须大于 0");
      apply([{ kind: "area", name: o.name, ...sizeChange(o.type, key, n) }], `调整 ${o.name} 大小`);
    }
  }
  const fmt = (n) => Math.round(n * 10) / 10;
  const ground = $derived(pickedObj && terrain ? groundAt(terrain, pickedObj.x, pickedObj.z) : null);
  const byRole = $derived(ROLE_KEYS.map((r) => ({ role: r, list: (data?.areas || []).filter((a) => a.role === r) })).filter((g) => g.list.length));
</script>

{#if !data}
  <p class="text-sm text-loss">文件读不出来，请在「原文」里修改，或者恢复一个旧版本。</p>
{:else}
  <div class="grid gap-3 lg:grid-cols-[minmax(0,1fr)_17rem]">
    <div class="space-y-2">
      <div class="relative overflow-hidden rounded-lg border border-border bg-muted/30" bind:clientWidth={width}>
        <svg
          bind:this={svg}
          {viewBox}
          class="block aspect-[16/10] w-full touch-none select-none {drag?.mode === 'pan' ? 'cursor-grabbing' : 'cursor-grab'}"
          role="application"
          aria-label="任务地图"
          onpointerdown={(e) => down(e)}
          onpointermove={move}
          onpointerup={up}
          onpointercancel={up}
          onwheel={wheel}
        >
          {#if terrain}
            <rect x={terrain.b[0]} y={-terrain.b[3]} width={terrain.b[2] - terrain.b[0]} height={terrain.b[3] - terrain.b[1]} class="fill-background/60 stroke-border" vector-effect="non-scaling-stroke" />
          {/if}
          {#if lines}
            <path d={lines.water} class="fill-sky-500/10 stroke-sky-500/50" stroke-width="1" vector-effect="non-scaling-stroke" />
            {#each lines.contours as c, i (i)}
              <path d={c.d} fill="none" class="stroke-amber-700 dark:stroke-amber-300" stroke-opacity={0.12 + c.k * 0.3} stroke-width="1" vector-effect="non-scaling-stroke" />
            {/each}
            {#each lines.runways as r, i (i)}
              <path d={r.d} fill="none" class="stroke-foreground/50" stroke-width={Math.max(3 * px, r.w)} />
            {/each}
          {/if}

          {#each areas as a (a.name)}
            {@const s = shown(a, "area")}
            {@const st = areaStyle(a)}
            {@const on = picked?.kind === "area" && picked.name === a.name}
            {@const big = radius(a) > 6 * px}
            <g class="cursor-move" role="button" tabindex="-1" aria-label={a.name} onpointerdown={(e) => down(e, "area", a)}>
              {#if big}
                {#if a.type === "Box"}
                  <rect x="-1" y="-1" width="2" height="2" transform={matrix(s)} class="{st.stroke} {st.fill}" stroke-width={on ? 2.5 : 1.5} vector-effect="non-scaling-stroke" stroke-dasharray={a.role === "border" ? "6 4" : undefined} />
                {:else}
                  <circle r="1" transform={matrix(s)} class="{st.stroke} {st.fill}" stroke-width={on ? 2.5 : 1.5} vector-effect="non-scaling-stroke" stroke-dasharray={a.role === "border" ? "6 4" : undefined} />
                {/if}
              {/if}
              {#if a.role === "spawn" || !big}
                {@const [dx, dz] = dir(s.heading)}
                {@const r = 7 * px}
                <!-- A small arrow in the facing direction, for spawn points and things too small to see. -->
                <polygon
                  points="{s.x + dx * r * 1.4},{-(s.z + dz * r * 1.4)} {s.x - dx * r + dz * r},{-(s.z - dz * r - dx * r)} {s.x - dx * r * 0.4},{-(s.z - dz * r * 0.4)} {s.x - dx * r - dz * r},{-(s.z - dz * r + dx * r)}"
                  class="{st.stroke} {on ? 'fill-foreground' : st.fill}"
                  stroke-width="1.5"
                  vector-effect="non-scaling-stroke"
                />
              {/if}
            </g>
          {/each}

          {#each units as u (u.name)}
            {@const s = shown(u, "unit")}
            {@const on = picked?.kind === "unit" && picked.name === u.name}
            {@const [dx, dz] = dir(s.heading)}
            <g class="cursor-move" role="button" tabindex="-1" aria-label={u.name} onpointerdown={(e) => down(e, "unit", u)}>
              <circle cx={s.x} cy={-s.z} r={4 * px} class="{u.army === 1 ? 'fill-side-a' : u.army === 2 ? 'fill-side-b' : 'fill-muted-foreground'} {on ? 'stroke-foreground' : 'stroke-background'}" stroke-width="1.5" vector-effect="non-scaling-stroke" />
              <line x1={s.x} y1={-s.z} x2={s.x + dx * 10 * px} y2={-(s.z + dz * 10 * px)} class="pointer-events-none stroke-foreground/60" stroke-width="1" vector-effect="non-scaling-stroke" />
            </g>
          {/each}

          <!-- Labels on top; spawn groups once. -->
          {#each areas as a (a.name)}
            {@const s = shown(a, "area")}
            {@const first = a.role !== "spawn" || areas.find((x) => x.group === a.group && x.role === "spawn") === a}
            {#if first}
              <text x={s.x} y={-(s.z + (a.role === "spawn" ? 0 : radius(a))) - 9 * px} text-anchor="middle" font-size={11 * px} class="{areaStyle(a).text} pointer-events-none font-semibold" paint-order="stroke" stroke="var(--background)" stroke-width={3 * px} data-no-i18n>{a.role === "spawn" ? a.group : a.name}</text>
            {/if}
          {/each}

          {#if pickedObj}
            {@const kind = picked.kind}
            {@const s = shown(pickedObj, kind)}
            {@const r = kind === "area" ? Math.max(radius(pickedObj) * (drag?.mode === "size" && drag.size ? drag.size / pickedObj.rx : 1), 10 * px) : 10 * px}
            {@const [dx, dz] = dir(s.heading)}
            {@const tip = { x: s.x + dx * (r + 24 * px), z: s.z + dz * (r + 24 * px) }}
            <line x1={s.x} y1={-s.z} x2={tip.x} y2={-tip.z} class="pointer-events-none stroke-foreground/70" stroke-width="1" stroke-dasharray="3 3" vector-effect="non-scaling-stroke" />
            <circle cx={tip.x} cy={-tip.z} r={6 * px} class="cursor-crosshair fill-background stroke-foreground" stroke-width="1.5" vector-effect="non-scaling-stroke" role="button" tabindex="-1" aria-label="转动" onpointerdown={(e) => down(e, kind, pickedObj, "turn")} />
            {#if kind === "area" && radius(pickedObj) > 6 * px}
              {@const ex = { x: s.x + s.ax[0], z: s.z + s.ax[1] }}
              <rect x={ex.x - 5 * px} y={-ex.z - 5 * px} width={10 * px} height={10 * px} class="cursor-ew-resize fill-primary stroke-background" stroke-width="1.5" vector-effect="non-scaling-stroke" role="button" tabindex="-1" aria-label="调整大小" onpointerdown={(e) => down(e, "area", pickedObj, "size")} />
            {/if}
          {/if}
        </svg>
        <div class="absolute right-2 top-2 flex flex-col gap-1">
          <button type="button" class="size-7 rounded-md border border-border bg-background/90 text-sm font-bold hover:bg-muted" onclick={() => zoom(1 / 1.4)} aria-label="放大">+</button>
          <button type="button" class="size-7 rounded-md border border-border bg-background/90 text-sm font-bold hover:bg-muted" onclick={() => zoom(1.4)} aria-label="缩小">−</button>
        </div>
        <span class="pointer-events-none absolute bottom-1.5 left-2 rounded bg-background/80 px-1.5 text-small text-muted-foreground num">{Math.round((view.w / 1000) * 10) / 10} km 宽{#if !terrain && level} · 没有这张地图的地形{/if}</span>
      </div>
      <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-small text-muted-foreground">
        <span>拖动移动 · 圆点转向 · 方块调大小 · 滚轮缩放 · 拖空白处平移</span>
        <label class="flex items-center gap-1.5"><input type="checkbox" class="size-3.5 accent-primary" bind:checked={groupMove} />同组一起移动（例如一队的几个出生点）</label>
        <label class="flex items-center gap-1.5"><input type="checkbox" class="size-3.5 accent-primary" bind:checked={show.units} />显示单位（{data.units.length}）</label>
        <label class="flex items-center gap-1.5"><input type="checkbox" class="size-3.5 accent-primary" bind:checked={show.other} />显示其他区域</label>
        <Button size="sm" variant="ghost" onclick={() => fit(data.areas.filter((a) => a.role !== "other"))}><LocateIcon class="size-3.5" />回到任务区域</Button>
      </div>
    </div>

    <aside class="space-y-3">
      {#if pickedObj}
        {@const o = pickedObj}
        <div class="space-y-2 rounded-lg border border-border p-3">
          <div>
            <p class="truncate font-mono text-sm font-bold" data-no-i18n>{o.name}</p>
            <p class="text-small text-muted-foreground">
              {#if picked.kind === "area"}{ROLES[o.role].label}{#if TEAM[o.team]} · {TEAM[o.team].label}{/if} · {o.type}{:else}单位 · <span data-no-i18n>{o.unitClass || o.kind}</span>{/if}
            </p>
          </div>
          <div class="grid grid-cols-2 gap-2">
            {#each [["x", "东（X，米）"], ["z", "北（Z，米）"], ["y", "高度（米）"], ["heading", "朝向（度）"]] as [key, label] (key)}
              <div class="space-y-0.5">
                <label class="text-small font-semibold text-muted-foreground" for="mm-{key}">{label}</label>
                <input id="mm-{key}" type="number" step="any" class="field-compact w-full" value={fmt(o[key])} onchange={(e) => setNumber(key, e.currentTarget.value)} />
              </div>
            {/each}
            {#if picked.kind === "area"}
              {#each sizeFields(o.type) as [key, label] (key)}
                <div class="space-y-0.5">
                  <label class="text-small font-semibold text-muted-foreground" for="mm-{key}">{label}</label>
                  <input id="mm-{key}" type="number" step="any" min="0" class="field-compact w-full" value={fmt(o[key])} onchange={(e) => setNumber(key, e.currentTarget.value)} />
                </div>
              {/each}
            {/if}
          </div>
          {#if ground !== null}
            <p class="text-small text-muted-foreground">地面约 {Math.round(ground)} 米，离地约 {Math.round(o.y - ground)} 米</p>
          {/if}
          {#if picked.kind === "area" && o.roles.length}
            <p class="text-small text-muted-foreground">触发器里用作：{o.roles.map((r) => ROLES[r].label).join("、")}</p>
          {/if}
        </div>
      {:else}
        <p class="rounded-lg border border-dashed border-border p-3 text-small text-muted-foreground">点地图上的区域或下面的名字来选中它，可以精确修改位置、高度、大小和朝向。</p>
      {/if}
      <div class="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
        {#each byRole as g (g.role)}
          <div>
            <p class="mb-1 flex items-center gap-1.5 text-small font-semibold text-muted-foreground">
              <svg class="size-3" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" class="{ROLES[g.role].stroke} {ROLES[g.role].fill}" stroke-width="1.5" /></svg>
              {ROLES[g.role].label}（{g.list.length}）
            </p>
            <ul class="space-y-0.5">
              {#each g.list as a (a.name)}
                <li>
                  <button type="button" class="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-small hover:bg-muted {picked?.name === a.name ? 'bg-muted font-semibold' : ''}" onclick={() => pick("area", a)}>
                    {#if TEAM[a.team]}<span class="size-2 shrink-0 rounded-full {a.team === 1 ? 'bg-side-a' : 'bg-side-b'}"></span>{/if}
                    <span class="truncate font-mono" data-no-i18n>{a.name}</span>
                  </button>
                </li>
              {/each}
            </ul>
          </div>
        {/each}
      </div>
    </aside>
  </div>
{/if}
