<script>
  // Replays attached to a match (in its result dialog): the list and — for
  // the two players and admins — attaching a .wrpl file (only the bytes the
  // summary needs are sent: #lib/replay/replays.js) or a server replay link, and
  // removing one (whoever attached it, or an admin). Folded until opened;
  // loads when opened. The summary is not shown here (too big for the
  // dialog): each row opens the replay page in a new tab
  // (/replay?t=&m=&r=&play=1), which reads it and starts the playback.
  // The match's start time and length (from its replays, worked out by the
  // API) show above.
  import ReplayPicker from "#lib/components/replay/ReplayPicker.svelte";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { attachBody } from "#lib/replay/replays.js";
  import { kindLabel, mapLabel, matchTimingLabel, outcomeLabel } from "#lib/replay/replay-labels.js";
  import { formatInZone } from "#lib/datetime.js";
  import { toast } from "svelte-sonner";
  import FilmIcon from "@lucide/svelte/icons/film";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";
  import PlayIcon from "@lucide/svelte/icons/play";
  import DownloadIcon from "@lucide/svelte/icons/download";

  let { match, tournamentId, isAdmin = false, viewerId = "", playerName = (id) => id } = $props();

  let open = $state(false);
  let list = $state(/** @type {any[] | null} */ (null));
  // The replay just attached: its row gets a big 「打开回放」.
  let fresh = $state(/** @type {number | null} */ (null));
  let adding = $state(false);
  let busy = $state(false);
  let error = $state("");
  // From the match; replaced by what the API returns after an attach / remove.
  let timing = $state(/** @type {any} */ (null));
  let timingText = $derived(matchTimingLabel(timing ?? match, formatInZone));

  let canAttach = $derived(isAdmin || (!!viewerId && (viewerId === match?.player1_id || viewerId === match?.player2_id)));
  const frameUrl = (r) => `/api/tournaments/${encodeURIComponent(tournamentId)}/matches/${match.id}/replays/${r.id}/frame`;
  const playUrl = (r) => `/replay?t=${encodeURIComponent(tournamentId)}&m=${match.id}&r=${r.id}&play=1`;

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
      fresh = row?.id ?? null;
      adding = false;
      toast.success("录像已附到这场比赛", row?.id ? { action: { label: "打开回放", onClick: () => window.open(playUrl(row), "_blank", "noopener") } } : undefined);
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
          <div class="flex items-center gap-2 rounded-md border px-2 py-1.5 text-small {fresh === r.id ? 'border-primary/60 bg-primary/5' : 'border-border/60'}">
            <a href={playUrl(r)} target="_blank" rel="noopener" class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 hover:text-brand-ink" title="在录像回放页打开并开始播放（新标签页）">
              <span class="font-semibold">{mapLabel(s.level) || s.mission}</span>
              <span class="text-muted-foreground">{kindLabel(s.kind)} · {outcomeLabel(s).text}{s.startTime ? ` · ${formatInZone(new Date(s.startTime * 1000))}` : ""}</span>
              {#if r.uploaded_by}<span class="text-muted-foreground">{`由 ${playerName(r.uploaded_by)} 附上`}</span>{/if}
            </a>
            {#if fresh === r.id}
              <a href={playUrl(r)} target="_blank" rel="noopener" class="flex h-8 shrink-0 items-center gap-1 rounded-md bg-primary px-3 font-semibold text-primary-foreground hover:bg-primary/90"><PlayIcon class="h-3.5 w-3.5" />打开回放</a>
            {:else}
              <a href={playUrl(r)} target="_blank" rel="noopener" class="flex shrink-0 items-center gap-1 text-muted-foreground hover:text-brand-ink" title="在录像回放页打开并开始播放（新标签页）"><PlayIcon class="h-3.5 w-3.5" /><span class="hidden sm:inline">回放</span></a>
            {/if}
            {#if r.has_frame}
              <a href={frameUrl(r)} download class="shrink-0 text-muted-foreground hover:text-brand-ink" title="下载 WTApi 发来的原始录像数据（protobuf，zstd 压缩）"><DownloadIcon class="h-3.5 w-3.5" /></a>
            {/if}
            {#if isAdmin || (viewerId && viewerId === r.uploaded_by)}
              <button type="button" class="shrink-0 cursor-pointer text-muted-foreground hover:text-destructive" title="移除" onclick={() => remove(r)}><Trash2Icon class="h-3.5 w-3.5" /></button>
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
