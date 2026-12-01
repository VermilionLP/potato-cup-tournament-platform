<script>
  // /tss: the logos already uploaded to Liquipedia (api routes/tss.js,
  // axsuck.tss_logos). Everyone sees the list; admins paste lines of
  // "<file name>, <TSS event ID / link or Liquipedia page>" to add to it.
  // The server reads each Liquipedia page's TSS event and each event's TSS
  // logo, so the export writes the listed names for every event with that
  // logo.
  import { API } from "#lib/api.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { toast } from "svelte-sonner";
  import { fileUrl } from "#lib/tss-userspace.js";
  import Trash2Icon from "@lucide/svelte/icons/trash-2";

  let { isAdmin = false } = $props();

  let open = $state(false);
  let list = $state(/** @type {any[]} */ ([]));
  let loaded = $state(false);
  let text = $state("");
  let busy = $state(false);
  let report = $state(/** @type {any} */ (null));

  const STATUS = {
    ok: "已找到 TSS logo",
    no_source: "没有写比赛，只记文件名",
    no_tss: "页面里没有 TSS 比赛链接",
    page_missing: "Liquipedia 上没有这个页面",
    liquipedia_failed: "读不到 Liquipedia，请改写 TSS 比赛 ID",
    tss_missing: "TSS 上没有这场比赛",
    tss_failed: "读不到 TSS，请稍后再添加一次",
    no_logo: "这场比赛在 TSS 上没有 logo",
  };

  async function load() {
    try {
      list = (await API.getTssLogos()).data || [];
    } catch {
      list = [];
    }
    loaded = true;
  }

  function toggle() {
    open = !open;
    if (open && !loaded) load();
  }

  async function add() {
    if (!text.trim()) return;
    busy = true;
    try {
      const { data } = await API.addTssLogos(text);
      report = data;
      const ok = data.results.filter((r) => r.status === "ok").length;
      toast.success(`已添加 ${data.results.length} 个，其中 ${ok} 个对上了 TSS logo`);
      text = "";
      load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
    }
  }

  async function remove(image) {
    if (!confirm(`从清单里删除 ${image}？（不会删除 Liquipedia 上的文件）`)) return;
    try {
      await API.deleteTssLogo(image);
      list = list.filter((l) => l.image !== image);
    } catch (e) {
      toast.error(e.message);
    }
  }

  const label = "text-small font-semibold text-muted-foreground";
</script>

<section class="rounded-xl border border-border bg-card/40">
  <button type="button" class="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-bold cursor-pointer" onclick={toggle} aria-expanded={open}>
    <span class="flex-1">已上传的 logo</span>
    <span class="text-small font-normal text-muted-foreground">{open ? "收起" : "展开"}</span>
  </button>
  {#if open}
    <div class="space-y-3 border-t border-border/60 px-4 py-3 text-xs">
      <p class="text-muted-foreground">这里的文件已经在 Liquipedia 上。导出时，TSS logo 和清单里某一项相同的比赛会自动填上它的文件名，不用再上传。</p>

      {#if isAdmin}
        <label class="block space-y-1">
          <span class={label}>添加：每行「文件名, 来源」，来源写 Liquipedia 页面、TSS 比赛 ID 或 TSS 链接（可以不写）</span>
          <textarea class="field min-h-28 w-full py-1.5" bind:value={text} placeholder={"2026_the_labs_allmode.png, TSS/Season_2026/The_Dino_Labs/4v4_RB\nWtcs_proleague_2026_lightmode.png, 26300\nWtcs_proleague_2026_darkmode.png, 26300"}></textarea>
        </label>
        <div class="flex items-center gap-3">
          <Button size="sm" onclick={add} disabled={busy || !text.trim()} class="h-9 cursor-pointer text-xs font-semibold">{busy ? "正在读取 Liquipedia 和 TSS..." : "添加到清单"}</Button>
          <span class="text-small text-muted-foreground">同一来源的 lightmode / darkmode 会配成一对。</span>
        </div>
        {#if report}
          <div class="space-y-1 rounded-md bg-muted/50 px-2.5 py-2 text-small">
            {#if report.liquipedia_error}<p class="text-amber-700 dark:text-amber-300">{report.liquipedia_error}：写了 Liquipedia 页面的行先只记下文件名，把来源改成 TSS 比赛 ID 再添加一次就能对上。</p>{/if}
            {#each report.results as r (r.image)}
              <p><span class="num">{r.image}</span>{#if r.imagedark} + <span class="num">{r.imagedark}</span>{/if}：<span class={r.status === "ok" ? "text-win" : "text-muted-foreground"}>{STATUS[r.status] || r.status}</span>{#if r.tss_id}（TSS {r.tss_id}）{/if}</p>
            {/each}
            {#each report.problems as p (p.line)}
              <p class="text-loss">第 {p.line} 行：{p.problem}</p>
            {/each}
          </div>
        {/if}
      {/if}

      {#if !loaded}
        <p class="text-muted-foreground">读取中...</p>
      {:else if !list.length}
        <p class="text-muted-foreground">清单还是空的。</p>
      {:else}
        <div class="max-h-80 overflow-y-auto rounded-lg border border-border/60">
          <table class="w-full text-small">
            <thead class="sticky top-0 bg-card text-muted-foreground">
              <tr><th class="px-2 py-1 text-left">文件</th><th class="px-2 py-1 text-left">来源</th><th class="px-2 py-1 text-left">TSS logo</th>{#if isAdmin}<th></th>{/if}</tr>
            </thead>
            <tbody>
              {#each list as l (l.image)}
                <tr class="border-t border-border/40 align-top">
                  <td class="px-2 py-1">
                    <a href={fileUrl(l.image)} target="_blank" rel="noopener" class="num text-brand-ink hover:underline">{l.image}</a>
                    {#if l.imagedark}<br /><a href={fileUrl(l.imagedark)} target="_blank" rel="noopener" class="num text-brand-ink hover:underline">{l.imagedark}</a>{/if}
                  </td>
                  <td class="px-2 py-1 break-all text-muted-foreground">{l.source || "—"}{#if l.tss_id}<br />TSS {l.tss_id}{/if}</td>
                  <td class="px-2 py-1 whitespace-nowrap">{l.icon ? "已对上" : "未对上"}</td>
                  {#if isAdmin}
                    <td class="px-2 py-1 text-right">
                      <button type="button" class="text-muted-foreground hover:text-loss cursor-pointer" title="从清单删除" aria-label="从清单删除" onclick={() => remove(l.image)}><Trash2Icon class="h-3.5 w-3.5" /></button>
                    </td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</section>
