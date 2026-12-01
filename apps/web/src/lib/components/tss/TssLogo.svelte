<script>
  // The event's logo on /tss: TSS's picture (through the API, routes/tss.js
  // GET /tss/:id/logo) and the Liquipedia file name the infobox uses for it.
  // Liquipedia only shows files uploaded to it, so the logo is downloaded
  // under that name and uploaded to Liquipedia Commons; events with the same
  // TSS logo (a weekly series) get the name saved for it and need no upload.
  import { fileUrl, uploadUrl } from "#lib/tss-userspace.js";
  import DownloadIcon from "@lucide/svelte/icons/download";
  import UploadIcon from "@lucide/svelte/icons/upload";
  import ExternalLinkIcon from "@lucide/svelte/icons/external-link";

  /** @type {{ settings: any, id: string | number, logo?: string, uploaded?: any, tssUrl?: string }} */
  let { settings = $bindable(), id, logo = "", uploaded = null, tssUrl = "" } = $props();
  // The file names the uploaded-logos list has for this TSS logo, while the setting is still them.
  let listed = $derived(!!uploaded && withExt(settings.image) === uploaded.image);
  function withExt(s) {
    const n = String(s || "").trim().replace(/^(file|image)\s*:/i, "");
    return !n || /\.(png|jpe?g|gif|svg|webp)$/i.test(n) ? n : `${n}.png`;
  }

  // As the server writes it (lib/tss/settings.js fileName): ".png" when the name has no extension.
  let file = $derived(withExt(settings.image));
  let dark = $derived(withExt(settings.imagedark));
  let downloadHref = $derived(`/api/tss/${encodeURIComponent(id)}/logo?name=${encodeURIComponent(file || logo)}`);

  const field = "field w-full";
  const label = "text-small font-semibold text-muted-foreground";
  const link = "inline-flex items-center gap-1 font-semibold text-brand-ink hover:underline";
</script>

<div class="space-y-2 rounded-lg border border-border/60 p-2.5">
  <div class="flex items-start gap-3">
    {#if logo}
      <img src="/api/tss/{encodeURIComponent(id)}/logo" alt="" class="h-16 w-16 shrink-0 rounded-md border border-border/60 bg-zinc-400 object-contain p-1 dark:bg-zinc-600" loading="lazy" />
    {/if}
    <div class="min-w-0 flex-1 space-y-1">
      <label class="flex items-center gap-2 text-xs text-foreground cursor-pointer">
        <input type="checkbox" class="h-4 w-4 accent-[var(--primary)] cursor-pointer" bind:checked={settings.logo} />
        写入 logo（Infobox 的 image）
      </label>
      <p class="text-small text-muted-foreground">
        {#if listed}<span class="font-semibold text-win">这个 logo 已经上传到 Liquipedia</span>（在「已上传的 logo」清单里），直接用下面的文件名即可。{:else if logo}Liquipedia 只能显示上传到 Liquipedia 的图片：下载 TSS 上的 logo，用下面的文件名上传。同一个 logo 再次导出时会自动沿用这里的文件名。{:else}TSS 上这场比赛没有 logo；如果 Liquipedia 上已有图片，可以直接填它的文件名。{/if}
      </p>
    </div>
  </div>
  {#if settings.logo}
    <label class="block space-y-1"><span class={label}>Liquipedia 文件名</span><input class={field} bind:value={settings.image} placeholder="Series allmode.png" /></label>
    <label class="block space-y-1"><span class={label}>深色模式另用的图片（一般不填）</span><input class={field} bind:value={settings.imagedark} placeholder="Series darkmode.png" /></label>
    {#if file}
      <div class="flex flex-wrap gap-x-4 gap-y-1 text-small">
        {#if logo && !listed}
          <a href={downloadHref} download={file} class={link}><DownloadIcon class="h-3.5 w-3.5" />下载 logo</a>
          <a href={uploadUrl(file, tssUrl)} target="_blank" rel="noopener" class={link}><UploadIcon class="h-3.5 w-3.5" />上传到 Liquipedia</a>
        {/if}
        <a href={fileUrl(file)} target="_blank" rel="noopener" class={link}>查看是否已上传 <ExternalLinkIcon class="h-3.5 w-3.5" /></a>
        {#if dark}<a href={fileUrl(dark)} target="_blank" rel="noopener" class={link}>深色图片 <ExternalLinkIcon class="h-3.5 w-3.5" /></a>{/if}
      </div>
    {/if}
  {/if}
</div>
