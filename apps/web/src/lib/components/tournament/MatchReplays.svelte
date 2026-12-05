<script>
  // Replays attached to a match (in its result dialog): the list, each
  // opening its summary, and — for the two players and admins — attaching
  // a .wrpl file (only the bytes the summary needs are sent: #lib/replays.js)
  // or a server replay link, and removing one (whoever attached it, or an
  // admin). Folded until opened; loads when opened. Each one also opens on
  // the replay page (/replay?t=&m=&r=), with the 3D playback full width.
  // The match's start time and length (from its replays, worked out by the
  // API) show above.
  import ReplayPicker from "#lib/components/replay/ReplayPicker.svelte";
  import ReplaySummary from "#lib/components/replay/ReplaySummary.svelte";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { attachBody, kindLabel, mapLabel, matchPlayers, matchTimingLabel, outcomeLabel } from "#lib/replays.js";
  import { formatInZone } from "#lib/datetime.js";
  import { toast } from "svelte-sonner";
  import FilmIcon from "@lucide/svelte/icons/film";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
  import ExternalLinkIcon from "@lucide/svelte/icons/external-link";

  let { match, tournamentId, isAdmin = false, viewerId = "", playerName = (id) => id } = $props();

  let open = $state(false);
  let list = $state(/** @type {any[] | null} */ (null));
  let shown = $state(/** @type {number | null} */ (null));
  let adding = $state(false);
  let busy = $state(false);
  let error = $state("");
  // From the match; replaced by what the API returns after an attach / remove.
  let timing = $state(/** @type {any} */ (null));
  let timingText = $derived(matchTimingLabel(timing ?? match, formatInZone));

  let canAttach = $derived(isAdmin || (!!viewerId && (viewerId === match?.player1_id || viewerId === match?.player2_id)));
  let ids = $derived([match?.player1_id, match?.player2_id].filter(Boolean));
  const highlight = (summary) => {
    const marks = matchPlayers(summary, ids);
    return Object.fromEntries(Object.entries(marks).map(([k, id]) => [k, playerName(id)]));
  };

  async function load() {
    error = "";
    try {
      list = (await API.getMatchReplays(tournamentId, match.id)).data || [];
    } catch (err) {
      error = err?.message || "读取失败";
      list = [];
    }
  }

  function toggle() {
    open = !open;
    if (open && list === null) load();
  }

  async function attach(body) {
    busy = true;
    error = "";
    try {
      const res = await API.attachReplay(tournamentId, match.id, body);
      const row = res.data;
      if (res.meta?.timing) timing = res.meta.timing;
      await load();
      shown = row?.id ?? null;
      adding = false;
      toast.success("录像已附到这场比赛");
    } catch (err) {
      error = err?.message || "附加失败";
    } finally {
      busy = false;
    }
  }

  async function remove(r) {
    if (!(await askConfirm("从这场比赛移除这个录像？", { danger: true, confirmText: "移除" }))) return;
    try {
      const res = await API.deleteReplay(tournamentId, match.id, r.id);
      if (res?.meta?.timing) timing = res.meta.timing;
      list = (list || []).filter((x) => x.id !== r.id);
    } catch (err) {
      toast.error(err?.message || "移除失败");
    }
  }
</script>

<section class="rounded-lg border border-border">
  <button type="button" class="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs font-semibold text-foreground hover:bg-muted/40" onclick={toggle} aria-expanded={open}>
    <ChevronRightIcon class="h-3.5 w-3.5 text-muted-foreground transition-transform {open ? 'rotate-90' : ''}" />
    <FilmIcon class="h-3.5 w-3.5 text-muted-foreground" />
    <span>比赛录像</span>
    {#if list?.length}<span class="num text-muted-foreground">{list.length}</span>{/if}
    <span class="ml-auto font-normal text-muted-foreground">{canAttach ? "附上录像，有争议时可以对照" : "查看双方附上的录像"}</span>
  </button>
  {#if timingText}
    <p class="border-t border-border px-3 py-1.5 text-small text-muted-foreground" title="按附上的录像计算：最早一局的开始时间，各局时长相加（同一局的客户端和服务器录像只算一次）">
      <span class="num">{timingText}</span>
    </p>
  {/if}
  {#if open}
    <div class="space-y-2 border-t border-border px-3 py-2">
      {#if list === null}
        <p class="text-small text-muted-foreground">读取中…</p>
      {:else}
        {#if !list.length && !adding}<p class="text-small text-muted-foreground">还没有录像。</p>{/if}
        {#each list as r (r.id)}
          {@const s = r.summary}
          <div class="rounded-md border border-border/60">
            <div class="flex items-center gap-2 px-2 py-1.5 text-small">
              <button type="button" class="flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline gap-x-2 text-left hover:text-brand-ink" onclick={() => (shown = shown === r.id ? null : r.id)}>
                <span class="font-semibold">{mapLabel(s.level) || s.mission}</span>
                <span class="text-muted-foreground">{kindLabel(s.kind)} · {outcomeLabel(s).text}{s.startTime ? ` · ${formatInZone(new Date(s.startTime * 1000))}` : ""}</span>
                {#if r.uploaded_by}<span class="text-muted-foreground">{`由 ${playerName(r.uploaded_by)} 附上`}</span>{/if}
              </button>
              <a
                href={`/replay?t=${encodeURIComponent(tournamentId)}&m=${match.id}&r=${r.id}`}
                target="_blank"
                rel="noopener"
                class="flex shrink-0 items-center gap-1 text-muted-foreground hover:text-brand-ink"
                title="在录像预览页打开（回放更大，可以分享链接）"><ExternalLinkIcon class="h-3.5 w-3.5" /><span class="hidden sm:inline">回放</span></a
              >
              {#if isAdmin || (viewerId && viewerId === r.uploaded_by)}
                <button type="button" class="shrink-0 cursor-pointer text-muted-foreground hover:text-destructive" title="移除" onclick={() => remove(r)}><Trash2Icon class="h-3.5 w-3.5" /></button>
              {/if}
            </div>
            {#if shown === r.id}
              <div class="border-t border-border/60 p-2"><ReplaySummary summary={s} highlight={highlight(s)} compact /></div>
            {/if}
          </div>
        {/each}
        {#if canAttach}
          {#if adding}
            <ReplayPicker compact busy={busy} onfile={(read, name) => attach(attachBody(read, name))} onserver={(id) => attach({ server: id })} />
          {:else}
            <button type="button" class="text-small font-semibold text-brand-ink hover:underline cursor-pointer" onclick={() => (adding = true)}>+ 附上录像</button>
          {/if}
        {/if}
      {/if}
      {#if error}<p class="rounded-md bg-destructive/10 px-3 py-2 text-small text-destructive" role="alert">{error}</p>{/if}
    </div>
  {/if}
</section>
