<script>
  // The registered players (names link to their pages). Two looks:
  // - compact (overview sidebar): one fixed-height line per player: seed,
  //   flag, name, team, then a check-in mark (admins click it to check the
  //   player in) and, for admins, edit / remove on hover. 「详细信息」 opens
  //   the 选手 tab.
  // - detailed (选手 tab): a searchable table with team, QQ / Discord
  //   (signed-in players and admins only; the server leaves them out for
  //   guests) and check-in; a contact is copied on click.
  import { toast } from "svelte-sonner";
  import { EmptyState } from "#lib/components/ui/empty-state/index.js";
  import * as Card from "#lib/components/ui/card/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import Flag from "#lib/components/common/Flag.svelte";
  import { parseContact } from "#lib/player/contact.js";
  import { userState } from "#lib/player/user.svelte.js";
  import SettingsIcon from "@lucide/svelte/icons/settings";
  import TrashIcon from "@lucide/svelte/icons/trash-2";
  import CheckIcon from "@lucide/svelte/icons/circle-check";
  import CircleIcon from "@lucide/svelte/icons/circle";
  import SearchIcon from "@lucide/svelte/icons/search";
  import ChevronRightIcon from "@lucide/svelte/icons/chevron-right";

  let { tournament, isAdmin = false, detailed = false, wide = false, onmore = undefined, onedit, onunregister, oncheckin } = $props();
  let players = $derived(tournament?.players || []);
  let checkinShown = $derived(Boolean(tournament?.checkin?.enabled) && tournament?.status === "registration");
  let checkedCount = $derived(players.filter((p) => p.checked_in_at).length);
  let canRemove = $derived(isAdmin && tournament?.status === "registration");
  let guest = $derived(!userState.id && !userState.adminToken);

  let query = $state("");
  let rows = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return players
      .map((p) => ({ p, contact: parseContact(p.battle_tags) }))
      .filter(
        ({ p, contact }) =>
          !q ||
          [p.display_name, p.id, p.team, contact.qq, contact.discord].some((v) => String(v || "").toLowerCase().includes(q)),
      );
  });

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(`已复制 ${text}`);
    } catch {
      toast.error("复制失败");
    }
  }
</script>

{#snippet checkin(p)}
  {#if p.forfeited}
    <span class="text-small font-bold text-destructive" title="未签到，比赛判弃权">弃权</span>
  {:else if checkinShown}
    {#if p.checked_in_at}
      <span class="text-emerald-500" title="已签到"><CheckIcon class="size-4" /></span>
    {:else if isAdmin}
      <button type="button" onclick={() => oncheckin?.(p.id)} class="cursor-pointer text-muted-foreground/50 hover:text-emerald-500" title="未签到，点击替该选手签到">
        <CircleIcon class="size-4" />
      </button>
    {:else}
      <span class="text-muted-foreground/40" title="未签到"><CircleIcon class="size-4" /></span>
    {/if}
  {/if}
{/snippet}

{#snippet actions(p)}
  {#if isAdmin}
    <button type="button" onclick={() => onedit(p)} class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-brand-ink" title="编辑选手资料">
      <SettingsIcon class="size-3.5" />
    </button>
    {#if canRemove}
      <button type="button" onclick={() => onunregister(p.id)} class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-red-600 dark:hover:text-red-400" title="注销此选手">
        <TrashIcon class="size-3.5" />
      </button>
    {/if}
  {/if}
{/snippet}

{#snippet contactCell(value)}
  {#if value}
    <button type="button" onclick={() => copy(value)} class="num block max-w-full cursor-pointer truncate text-left hover:text-brand-ink" title="点击复制" data-no-i18n>{value}</button>
  {:else}
    <span class="text-muted-foreground/40">—</span>
  {/if}
{/snippet}

<Card.Root class="border-border bg-card/40">
  <Card.Header class="p-5 pb-3">
    <Card.Title class="text-sm font-bold flex flex-wrap items-center gap-2">
      <span class="mr-auto">选手名册</span>
      <Badge variant="outline" class="text-small bg-primary/10 text-brand-ink border-primary/20">
        {players.length} / {tournament.player_capacity}
        人
      </Badge>
      {#if checkinShown}
        <Badge variant="outline" class="text-small bg-emerald-500/10 text-emerald-500 border-emerald-500/20">已签到 {checkedCount} / {players.length}</Badge>
      {/if}
    </Card.Title>
  </Card.Header>
  <Card.Content class="p-5 pt-0">
    {#if detailed}
      <div class="mb-3 flex flex-wrap items-center gap-3">
        <label class="relative min-w-40 flex-1 sm:max-w-72">
          <span class="sr-only">搜索选手</span>
          <input class="field w-full pr-8" placeholder="搜索选手、战队、QQ、Discord" bind:value={query} />
          <SearchIcon class="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        </label>
        {#if guest && players.length}
          <span class="text-small text-muted-foreground">选手的 QQ / Discord 登录后可见</span>
        {/if}
      </div>
      <div class="overflow-x-auto rounded-xl border border-border">
        <table class="w-full text-xs {guest ? 'min-w-[24rem]' : 'min-w-[40rem]'}">
          <thead class="bg-muted/60 text-left text-small font-semibold text-muted-foreground">
            <tr>
              <th class="w-12 px-3 py-2 text-right">种子</th>
              <th class="px-3 py-2">选手</th>
              <th class="px-3 py-2">战队</th>
              {#if !guest}<th class="px-3 py-2">QQ</th><th class="px-3 py-2">Discord</th>{/if}
              {#if checkinShown}<th class="w-14 px-3 py-2 text-center">签到</th>{/if}
              {#if isAdmin}<th class="w-16 px-3 py-2"></th>{/if}
            </tr>
          </thead>
          <tbody>
            {#each rows as { p, contact } (p.id)}
              <tr class="border-t border-border/60 transition-colors hover:bg-background/60">
                <td class="num px-3 py-2 text-right font-bold {p.seed ? 'text-amber-500' : 'text-muted-foreground/50'}">{p.seed ? `#${p.seed}` : "—"}</td>
                <td class="max-w-56 px-3 py-2">
                  <div class="flex min-w-0 items-center gap-2">
                    <span class="shrink-0" title={p.flag ? p.flag.toUpperCase() : ""}><Flag code={p.flag} size={16} /></span>
                    <a href="/player/{encodeURIComponent(p.id)}" title={p.display_name} class="truncate font-semibold hover:text-brand-ink hover:underline" data-no-i18n>{p.display_name}</a>
                  </div>
                </td>
                <td class="max-w-32 truncate px-3 py-2 text-muted-foreground" data-no-i18n>{p.team || ""}</td>
                {#if !guest}
                  <td class="max-w-36 px-3 py-2">{@render contactCell(contact.qq)}</td>
                  <td class="max-w-44 px-3 py-2">{@render contactCell(contact.discord)}</td>
                {/if}
                {#if checkinShown}<td class="px-3 py-2"><div class="flex justify-center">{@render checkin(p)}</div></td>{/if}
                {#if isAdmin}<td class="px-3 py-2"><div class="flex justify-end">{@render actions(p)}</div></td>{/if}
              </tr>
            {/each}
          </tbody>
        </table>
        {#if players.length === 0}
          <div class="col-span-full"><EmptyState compact title="暂无选手报名" /></div>
        {:else if rows.length === 0}
          <p class="py-6 text-center text-small text-muted-foreground">没有匹配的选手</p>
        {/if}
      </div>
    {:else}
      <!-- One line per player; a long name is cut with "…" (full name on hover). -->
      <!-- `wide` (the main column of the overview): every player shown in columns, no inner scroll box. -->
      <div class={wide ? "grid gap-x-4 gap-y-0.5 sm:grid-cols-2 xl:grid-cols-3" : "max-h-100 space-y-0.5 overflow-y-auto pr-1"}>
        {#each players as p (p.id)}
          <div class="group flex h-8 items-center gap-2 rounded-md px-2 transition-colors hover:bg-background/80">
            <span class="num w-7 shrink-0 text-right text-small font-bold {p.seed ? 'text-amber-500' : 'text-muted-foreground/50'}">{p.seed ? `#${p.seed}` : "—"}</span>
            <span class="shrink-0" title={p.flag ? p.flag.toUpperCase() : ""}><Flag code={p.flag} size={16} /></span>
            <a href="/player/{encodeURIComponent(p.id)}" title={p.display_name} class="min-w-0 truncate text-xs font-semibold hover:text-brand-ink hover:underline" data-no-i18n>{p.display_name}</a>
            {#if p.team}
              <span class="num min-w-0 max-w-24 shrink truncate text-small text-muted-foreground" title={p.team} data-no-i18n>[{p.team}]</span>
            {/if}
            <span class="ml-auto flex shrink-0 items-center gap-0.5">
              {#if isAdmin}
                <span class="hidden items-center group-hover:flex group-focus-within:flex">{@render actions(p)}</span>
              {/if}
              {@render checkin(p)}
            </span>
          </div>
        {/each}
        {#if players.length === 0}
          <div class="col-span-full"><EmptyState compact title="暂无选手报名" /></div>
        {/if}
      </div>
      {#if onmore && players.length}
        <button type="button" onclick={onmore} class="mt-2 flex w-full cursor-pointer items-center justify-center gap-0.5 rounded-md py-1.5 text-small font-semibold text-muted-foreground transition-colors hover:bg-background/60 hover:text-brand-ink">
          详细信息（战队、联系方式）<ChevronRightIcon class="size-3.5" />
        </button>
      {/if}
    {/if}
  </Card.Content>
</Card.Root>
