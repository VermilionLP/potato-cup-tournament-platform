<script>
  // 录像预览 and TSS 导出 are tabs of one section (the 工具 item of the main
  // navigation). Each is its own page (/replay, /tss), so old links keep
  // working. Same look as the 排行 and 地图 tabs.
  import { page } from "$app/state";
  import FilmIcon from "@lucide/svelte/icons/film";
  import FileTextIcon from "@lucide/svelte/icons/file-text";

  const TABS = [
    { href: "/replay", label: "录像预览", short: "录像", icon: FilmIcon },
    { href: "/tss", label: "TSS 导出", short: "TSS", icon: FileTextIcon },
  ];
</script>

<nav class="flex gap-1 border-b border-border" aria-label="工具">
  {#each TABS as t (t.href)}
    {@const on = page.url.pathname === t.href}
    <a
      href={t.href}
      aria-current={on ? "page" : undefined}
      class="-mb-px inline-flex shrink-0 items-center gap-1.5 border-b-2 px-2 py-2 text-sm font-semibold transition-colors sm:px-3
        {on ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}"
    >
      <t.icon class="h-4 w-4" /><span class="sm:hidden">{t.short}</span><span class="hidden sm:inline">{t.label}</span>
    </a>
  {/each}
</nav>
