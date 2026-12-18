<script>
  // Everyone: a quick look at a War Thunder replay without playing it back.
  // A .wrpl file is read in the browser (#lib/replay/replays.js); a server replay
  // (link or battle id, kept in the address as ?server=<id> to share) is
  // read by the API from Gaijin's CDN (routes/replays.js). A replay
  // attached to a match (in its result dialog) opens here with
  // ?t=<event>&m=<match>&r=<replay>, its two players marked; with &play=1
  // (the dialog's links) the flight paths scroll into view and play.
  import PageHeader from "#lib/components/common/PageHeader.svelte";
  import ToolsTabs from "#lib/components/layout/ToolsTabs.svelte";
  import ReplayPicker from "#lib/components/replay/ReplayPicker.svelte";
  import ReplaySummary from "#lib/components/replay/ReplaySummary.svelte";
  import { Button } from "#lib/components/ui/button/index.js";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { API } from "#lib/api.js";
  import { serverReplayId } from "#lib/replay/replays.js";
  import { matchPlayers } from "#lib/replay/replay-labels.js";
  import FilmIcon from "@lucide/svelte/icons/film";

  let summary = $state(null);
  let source = $state(""); // file name or server id
  let loading = $state(false);
  let error = $state("");
  let shownServer = "";
  let shownMatch = "";
  let highlight = $state({});
  let event = $state(""); // the event of a match replay
  // ?play=1 with a match replay: start the playback once it is read.
  let autoplay = $state(false);

  // ?t=&m=&r=: a replay attached to a match
  async function openMatch(t, m, r) {
    loading = true;
    error = "";
    try {
      const res = await API.getMatchReplays(t, m);
      const row = (res.data || []).find((x) => String(x.id) === r);
      if (!row) throw new Error("这场比赛没有这个录像（可能已被移除）");
      const ids = [res.match?.player1_id, res.match?.player2_id].filter(Boolean);
      summary = row.summary;
      highlight = matchPlayers(row.summary, ids);
      source = row.file_name || row.session_id || "";
      event = t;
      autoplay = page.url.searchParams.get("play") === "1";
    } catch (err) {
      error = err?.message || "读取失败";
    } finally {
      loading = false;
    }
  }
  $effect(() => {
    const q = page.url.searchParams;
    const t = q.get("t") || "";
    const m = q.get("m") || "";
    const r = q.get("r") || "";
    const key = `${t}/${m}/${r}`;
    if (t && /^\d+$/.test(m) && /^\d+$/.test(r) && key !== shownMatch) {
      shownMatch = key;
      openMatch(t, m, r);
    }
  });
  const fromMatch = () => ["t", "m", "r", "play", "server"].some((k) => page.url.searchParams.has(k));

  async function openServer(id) {
    if (!id) return;
    loading = true;
    error = "";
    try {
      summary = (await API.getServerReplay(id)).data;
      source = id;
      highlight = {};
      event = "";
      autoplay = false;
    } catch (err) {
      error = err?.message || "读取失败";
    } finally {
      loading = false;
    }
  }

  // ?server=<id>: open it (also when the address changes).
  $effect(() => {
    const id = serverReplayId(page.url.searchParams.get("server") || "");
    if (id && id !== shownServer) {
      shownServer = id;
      openServer(id);
    }
  });

  function onfile(read, name) {
    error = "";
    autoplay = false;
    summary = read.summary;
    source = name;
    highlight = {};
    event = "";
    shownMatch = "";
    if (fromMatch()) goto("/replay", { replaceState: true });
  }

  function onserver(id) {
    if (id === shownServer) return openServer(id);
    goto(`/replay?server=${id}`);
  }

  function clear() {
    summary = null;
    autoplay = false;
    source = "";
    error = "";
    shownServer = "";
    shownMatch = "";
    highlight = {};
    event = "";
    if (fromMatch()) goto("/replay", { replaceState: true });
  }
</script>

<svelte:head><title>录像预览 · Potato Cup</title></svelte:head>

<div class="w-full min-w-0 space-y-4">
  <PageHeader steady title="录像预览" icon={FilmIcon} description="不用开游戏，看一场战争雷霆录像的地图、双方玩家、击杀和载具。">
    {#snippet more()}
      <p><span class="font-semibold text-foreground">客户端录像</span>：游戏里保存的 .wrpl 文件（游戏目录下的 Replays 文件夹）。文件在你的浏览器里读取，不会整个上传。能看出录制者那一方的胜负。</p>
      <p><span class="font-semibold text-foreground">服务器录像</span>：在游戏消息里「查看服务器录像」或官网录像页面的链接，粘贴链接或场次 ID 即可，由网站去战争雷霆服务器读取。服务器录像不记录哪一方获胜。也可以拖入服务器录像的最后一段文件（0000.wrpl、0001.wrpl…… 里编号最大的那个）。</p>
      <p>显示结算数据（每人的击杀、死亡、助攻、得分和载具）；客户端录像还会读出击杀时间线：第几分几秒，谁开什么载具、用什么武器击毁了谁。服务器录像暂时只有结算数据。比赛选手可以在比分弹窗里把录像附到比赛上。</p>
    {/snippet}
  </PageHeader>
  <ToolsTabs />

  {#if summary}
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="flex min-w-0 items-baseline gap-2 text-small text-muted-foreground">
        {#if event}<a href={`/tournament/${encodeURIComponent(event)}`} class="shrink-0 font-semibold text-brand-ink hover:underline">比赛录像 · 回到赛事</a>{/if}
        <span class="truncate">{source}</span>
      </span>
      <Button size="sm" variant="outline" onclick={clear}>换一个录像</Button>
    </div>
    <ReplaySummary {summary} {highlight} {autoplay} />
  {:else}
    <div class="mx-auto max-w-2xl">
      <ReplayPicker {onfile} {onserver} busy={loading} />
    </div>
  {/if}
  {#if error}<p class="mx-auto max-w-2xl rounded-md bg-destructive/10 px-3 py-2 text-small text-destructive" role="alert">{error}</p>{/if}
</div>
