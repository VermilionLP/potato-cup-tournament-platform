<script>
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { tierBadgeClass } from "$lib/ladder.js";
  import { leagueIcon } from "$lib/sc2-icons.js";

  let { tier = null, className = "", compact = false, mmr = null } = $props();

  // "青铜 II" -> "II": the compact badge keeps the icon and the division only.
  const division = $derived.by(() => {
    const name = tier?.name || "";
    const match = name.match(/\b(I{1,3}|IV|V)\b/);
    return match ? match[1] : "";
  });
</script>

<Badge
  variant="outline"
  class="gap-1 px-1.5 py-0 text-[11px] tracking-wider {tierBadgeClass(tier?.group)} {className}"
>
  {#if leagueIcon(tier?.group)}
    <span class="inline-flex items-end gap-0.5">
      <img
        src={leagueIcon(tier?.group)}
        alt=""
        class="w-3 h-3 shrink-0 object-contain"
        aria-hidden="true"
      />
      {#if compact && division}
        <span class="translate-y-[1px] leading-none">{division}</span>
      {/if}
    </span>
  {/if}
  {#if !compact}
    <span>{tier?.name || "未定级"}</span>
  {:else if !leagueIcon(tier?.group)}
    <span>{division || tier?.name || "未定级"}</span>
  {/if}
  {#if mmr != null}
    <span class="font-mono">{mmr}</span>
  {/if}
</Badge>
