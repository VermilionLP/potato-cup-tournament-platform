<script>
  // Choosing a replay: drop or pick a .wrpl file (read in the browser,
  // #lib/replay/replays.js readReplayFile), or several parts of a server replay
  // (merged here first, `mergeReplayFiles`, and offered for download), or
  // paste a server replay link / battle id. `onfile({ summary, parts }, fileName)` and `onserver(id)` (lower-case
  // hex) are the parent's; `busy` disables both while it works.
  import { Button } from "#lib/components/ui/button/index.js";
  import { mergeReplayFiles, readReplayFile, serverReplayId } from "#lib/replay/replays.js";
  import DownloadIcon from "@lucide/svelte/icons/download";
  import FileUpIcon from "@lucide/svelte/icons/file-up";
  import LinkIcon from "@lucide/svelte/icons/link";

  let { onfile, onserver, busy = false, compact = false } = $props();

  let dragging = $state(false);
  let reading = $state(false);
  let progress = $state(0); // 0–1 while reading
  let step = $state("");
  let error = $state("");
  let link = $state("");
  let input = $state(/** @type {HTMLInputElement | null} */ (null));
  let merged = $state(/** @type {{ url: string, name: string, warnings: string[] } | null} */ (null));

  /** @param {FileList | File[] | null | undefined} picked */
  async function take(picked) {
    const files = [...(picked || [])];
    if (!files.length) return;
    error = "";
    reading = true;
    progress = 0;
    step = "";
    if (merged) URL.revokeObjectURL(merged.url);
    merged = null;
    try {
      let file = files[0];
      // several parts of a server replay: merged first (0–50 %), then read (50–100 %)
      const share = files.length > 1 ? 0.5 : 0;
      if (files.length > 1) {
        const m = await mergeReplayFiles(files, (f, label) => {
          progress = f * share;
          step = label;
        });
        file = new File([m.bytes], m.name);
        merged = { url: URL.createObjectURL(file), name: m.name, warnings: m.warnings };
      }
      const read = await readReplayFile(file, (f, label) => {
        progress = share + f * (1 - share);
        step = label;
      });
      await onfile?.(read, file.name);
    } catch (err) {
      error = err?.message || "读取失败";
    } finally {
      reading = false;
      if (input) input.value = "";
    }
  }

  function drop(e) {
    e.preventDefault();
    dragging = false;
    take(e.dataTransfer?.files);
  }

  async function submitLink(e) {
    e.preventDefault();
    error = "";
    const id = serverReplayId(link);
    if (!id) {
      error = "看不懂这个录像 ID：请粘贴服务器录像链接或场次 ID";
      return;
    }
    await onserver?.(id);
  }
</script>

<div class="space-y-2">
  <label
    class="flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed text-center transition-colors
      {compact ? 'px-3 py-4' : 'px-4 py-8'} {dragging ? 'border-primary bg-primary/5' : 'border-input hover:border-primary/50'}"
    ondragover={(e) => {
      e.preventDefault();
      dragging = true;
    }}
    ondragleave={() => (dragging = false)}
    ondrop={drop}
  >
    <FileUpIcon class="{compact ? 'size-5' : 'size-7'} text-muted-foreground" aria-hidden="true" />
    <span class="text-sm font-bold text-foreground">{reading ? "读取中…" : "拖入或选择 .wrpl 录像文件"}</span>
    {#if !reading}<span class="text-small text-muted-foreground">服务器录像的多个分段可以一起选中，会先合并成一个文件</span>{/if}
    {#if reading}
      <div class="w-full max-w-xs space-y-1" role="progressbar" aria-label="读取进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow={Math.round(progress * 100)}>
        <div class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div class="h-full rounded-full bg-primary transition-[width] duration-150" style="width: {Math.round(progress * 100)}%"></div>
        </div>
        <span class="flex justify-between text-small text-muted-foreground"><span>{step || "读取文件"}</span><span class="num">{`${Math.round(progress * 100)}%`}</span></span>
      </div>
    {:else}
      <span class="text-small text-muted-foreground">在浏览器里读取，文件不会整个上传。客户端录像在游戏目录的 Replays 文件夹里。</span>
    {/if}
    <input bind:this={input} type="file" accept=".wrpl" multiple class="sr-only" disabled={busy || reading} onchange={(e) => take(e.currentTarget.files)} />
  </label>
  <form class="flex gap-2" onsubmit={submitLink}>
    <div class="relative min-w-0 flex-1">
      <LinkIcon class="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <input class="field w-full pl-8" bind:value={link} placeholder="或粘贴服务器录像链接 / 场次 ID" disabled={busy} />
    </div>
    <Button type="submit" size="sm" variant="outline" disabled={busy || !link.trim()}>{busy ? "读取中…" : "读取"}</Button>
  </form>
  {#if merged}
    <div class="space-y-1 rounded-md bg-muted/50 px-3 py-2 text-small">
      <a class="inline-flex items-center gap-1.5 font-bold text-primary hover:underline" href={merged.url} download={merged.name}>
        <DownloadIcon class="h-3.5 w-3.5" aria-hidden="true" />下载合并后的录像（{merged.name}）
      </a>
      {#each merged.warnings as w}<p class="text-muted-foreground">⚠ {w}</p>{/each}
    </div>
  {/if}
  {#if error}<p class="rounded-md bg-destructive/10 px-3 py-2 text-small text-destructive" role="alert">{error}</p>{/if}
</div>
