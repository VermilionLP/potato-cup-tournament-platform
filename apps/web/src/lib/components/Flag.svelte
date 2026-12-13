<script>
  import { normalizeFlagCode } from "$lib/flags.js";

  let { code = "", size = 14, class: className = "" } = $props();

  const normalized = $derived(normalizeFlagCode(code));
  // flag-icons draws a 4:3 box, so the height follows from the width.
  const height = $derived(Math.max(8, Math.round((size * 3) / 4)));
</script>

{#if normalized}
  <span
    class="fi fi-{normalized} inline-block shrink-0 rounded-[2px] align-middle ring-1 ring-black/10 dark:ring-white/15 {className}"
    style="width:{size}px;height:{height}px;background-size:contain;background-position:center"
    title={normalized.toUpperCase()}
    role="img"
    aria-label={normalized.toUpperCase()}
  ></span>
{:else}
  <span
    class="inline-flex shrink-0 items-center justify-center rounded-[2px] bg-muted text-[9px] font-semibold leading-none text-muted-foreground ring-1 ring-border {className}"
    style="width:{size}px;height:{height}px"
    title="未知国籍"
  ></span>
{/if}
