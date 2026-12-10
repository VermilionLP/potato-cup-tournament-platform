<script>
  // 选人仪式 (group draft): the top seeds captain the groups and take turns
  // picking the other players (#lib/group-draft.js; the server keeps the
  // draft, POST /tournaments/:id/group-draft). Only a way of forming the
  // groups: it runs during registration and the start uses its groups. The
  // captain on turn picks here; admins start / restart it, pick for a
  // captain and undo the last pick. Live: every change reloads the event.
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { draftGroupLabel, draftOrderText, draftView } from "#lib/group-draft.js";
  import * as Card from "#lib/components/ui/card/index.js";
  import { Badge } from "#lib/components/ui/badge/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import Flag from "#lib/components/Flag.svelte";
  import UsersIcon from "@lucide/svelte/icons/users";
  import UndoIcon from "@lucide/svelte/icons/undo-2";
  import RotateIcon from "@lucide/svelte/icons/rotate-ccw";

  let { tournament, tid, isAdmin = false, playerId = "", needsIdentity = () => false, onreload } = $props();

  let busy = $state(false);
  let open = $derived(tournament?.status === "registration");
  let players = $derived(tournament?.players || []);
  let byId = $derived(new Map(players.map((p) => [p.id, p])));
  let view = $derived(draftView(tournament));
  // Before it starts: the captains the current seeds would give.
  // Always four groups (players ÷ 4); an older draft keeps its own count.
  let groupCount = $derived(view ? view.groups.length : 4);
  let futureCaptains = $derived(
    [...players].sort((a, b) => (a.seed ?? 1e9) - (b.seed ?? 1e9)).slice(0, groupCount),
  );
  let myTurn = $derived(Boolean(open && view?.turn && playerId && view.turn.captain === playerId));
  let canPick = $derived(Boolean(open && view?.turn && (isAdmin || myTurn)));
  let pickNo = $derived(new Map((view?.picks || []).map((p, i) => [p.player, i + 1])));

  const nameOf = (id) => byId.get(id)?.display_name || id;

  async function send(body, done) {
    busy = true;
    try {
      await API.groupDraft(tid, { ...body, rev: view?.rev ?? null });
      if (done) toast.success(done);
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
      await onreload?.();
    }
  }

  async function start() {
    const question = view
      ? "重新开始选人？已经选好的分组会清空，种子选手按现在的种子排名重新确定。"
      : `开始选人仪式？种子排名前 ${groupCount} 位将作为 ${draftOrderText(groupCount).replaceAll(" → ", "、")} 组的种子选手，开始后报名关闭。`;
    if (!(await askConfirm(question, { danger: Boolean(view) }))) return;
    await send({ action: "start" }, view ? "已重新开始选人" : "选人仪式开始了");
  }

  async function pick(p) {
    if (!canPick || busy) return;
    if (!isAdmin && needsIdentity()) return;
    const label = draftGroupLabel(view.turn.group);
    const question = isAdmin && !myTurn
      ? `替 ${nameOf(view.turn.captain)} 选择 ${p.display_name} 加入 ${label} 组？`
      : `选择 ${p.display_name} 加入 ${label} 组？`;
    if (!(await askConfirm(question))) return;
    await send({ action: "pick", player: p.id }, `${p.display_name} 加入 ${label} 组`);
  }

  async function undo() {
    const last = view?.picks.at(-1);
    if (!last) return;
    if (!(await askConfirm(`撤销上一步：${nameOf(last.player)} 退回待选名单？`))) return;
    await send({ action: "undo" }, "已撤销上一步");
  }
</script>

<Card.Root class="border-primary/30 bg-card/40">
  <Card.Header class="p-5 pb-3">
    <Card.Title class="flex flex-wrap items-center gap-2 text-sm font-bold">
      <UsersIcon class="size-4 text-brand-ink" />
      <span class="mr-auto">选人仪式</span>
      <Badge variant="outline" class="text-small num">{draftOrderText(groupCount)}</Badge>
      {#if !view}
        <Badge variant="outline" class="text-small text-muted-foreground">未开始</Badge>
      {:else if view.complete}
        <Badge variant="outline" class="text-small border-emerald-500/30 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">分组完成</Badge>
      {:else}
        <Badge variant="outline" class="text-small border-primary/30 bg-primary/10 text-brand-ink">进行中</Badge>
      {/if}
    </Card.Title>
    <Card.Description class="text-small">
      {#if tournament?.format === "swiss"}
        种子排名前 {groupCount} 位各当一组的种子，每轮按 {draftOrderText(groupCount)} 的顺序轮流从其余选手中选人，组成自己的小组；之后各组打组内瑞士轮。
      {:else}
        种子排名前 {groupCount} 位各当一组的种子，每轮按 {draftOrderText(groupCount)} 的顺序轮流从其余选手中选人，组成自己的小组；之后各组进行组内比赛。
      {/if}
    </Card.Description>
  </Card.Header>
  <Card.Content class="space-y-4 p-5 pt-0">
    {#if !view}
      <div class="space-y-2">
        <p class="text-small text-muted-foreground">按现在的种子排名，各组种子是：</p>
        <div class="flex flex-wrap gap-2">
          {#each futureCaptains as p, i (p.id)}
            <span class="flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1 text-xs">
              <b class="font-display text-brand-ink">{draftGroupLabel(i + 1)}</b>
              <span class="num text-small text-amber-500">#{p.seed ?? i + 1}</span>
              <span data-no-i18n>{p.display_name}</span>
            </span>
          {/each}
        </div>
        {#if isAdmin && open}
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <Button size="sm" onclick={start} disabled={busy || players.length < groupCount * 2}>开始选人</Button>
            <span class="text-small text-muted-foreground">
              {players.length < groupCount * 2
                ? `至少需要 ${groupCount * 2} 名选手才能选人（当前 ${players.length} 人）`
                : "开始前先在概览里调整好种子；选人开始后报名关闭。"}
            </span>
          </div>
        {:else if open}
          <p class="text-small text-muted-foreground">等待管理员开始选人。</p>
        {/if}
      </div>
    {:else}
      {#if view.missingCaptains.length}
        <p class="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-small text-destructive">
          种子选手 {view.missingCaptains.map(nameOf).join("、")} 已不在赛事中，需要管理员重新开始选人。
        </p>
      {:else if open && view.turn}
        <div class="rounded-lg px-3 py-2 text-sm {myTurn ? 'border border-primary bg-primary/10' : 'bg-muted/40'}">
          <span class="text-small text-muted-foreground">第 {view.turn.round} 轮 · 第 {view.turn.pick} 选</span>
          <span class="ml-2 font-semibold">
            {#if myTurn}
              轮到你了：从下面的待选选手里选一名加入 {draftGroupLabel(view.turn.group)} 组
            {:else}
              {`轮到 ${draftGroupLabel(view.turn.group)} 组的 ${nameOf(view.turn.captain)} 选人`}
            {/if}
          </span>
        </div>
      {:else if view.complete && open}
        <p class="rounded-lg bg-emerald-500/10 px-3 py-2 text-small text-emerald-700 dark:text-emerald-300">
          所有选手都已分组，开赛时按这个分组进行小组赛。
        </p>
      {/if}

      <!-- The groups, in pick order (the captain first). -->
      <div class="grid grid-cols-2 gap-2 sm:gap-3 {view.groups.length >= 4 ? 'xl:grid-cols-4' : ''}">
        {#each view.groups as g (g.group)}
          {@const onTurn = open && view.turn?.group === g.group}
          <div class="min-w-0 rounded-xl border p-2.5 sm:p-3 {onTurn ? 'border-primary bg-primary/5' : 'border-border bg-background/40'}">
            <p class="mb-2 flex items-center gap-2">
              <span class="font-display text-title leading-none {onTurn ? 'text-brand-ink' : ''}">{g.label}</span>
              <span class="text-small text-muted-foreground">{g.members.length} 人</span>
              {#if onTurn}<span class="ml-auto text-small font-semibold text-brand-ink">选人中…</span>{/if}
            </p>
            <ol class="space-y-1">
              {#each g.members as id, i (id)}
                {@const p = byId.get(id)}
                <li class="flex items-center gap-2 text-xs">
                  <span class="num w-6 shrink-0 text-right text-small text-muted-foreground">{i === 0 ? "种子" : pickNo.get(id)}</span>
                  <Flag code={p?.flag} size={14} />
                  <a href="/player/{encodeURIComponent(id)}" class="min-w-0 truncate hover:underline {i === 0 ? 'font-bold' : ''} {id === playerId ? 'text-brand-ink' : ''}" data-no-i18n>{nameOf(id)}</a>
                  {#if p?.seed}<span class="num ml-auto shrink-0 text-small text-amber-500">#{p.seed}</span>{/if}
                </li>
              {/each}
            </ol>
          </div>
        {/each}
      </div>

      {#if view.pool.length}
        <div class="space-y-2">
          <p class="text-small font-semibold text-muted-foreground">
            待选选手（{view.pool.length}）{#if canPick}<span class="font-normal"> · 点名字选人</span>{/if}
          </p>
          <div class="flex flex-wrap gap-1.5">
            {#each view.pool as id (id)}
              {@const p = byId.get(id)}
              <button
                type="button"
                disabled={!canPick || busy}
                onclick={() => pick(p)}
                class="flex items-center gap-1.5 rounded-lg border border-border bg-background/60 px-2.5 py-1 text-xs transition-colors enabled:cursor-pointer enabled:hover:border-primary enabled:hover:bg-primary/10 disabled:cursor-default"
                title={p?.ladder_mmr != null ? `天梯 ${p.ladder_mmr}` : "未定级"}
              >
                <span class="num text-small text-amber-500">#{p?.seed ?? "—"}</span>
                <Flag code={p?.flag} size={14} />
                <span data-no-i18n>{nameOf(id)}</span>
                {#if p?.ladder_mmr != null}<span class="num text-small text-muted-foreground">{p.ladder_mmr}</span>{/if}
              </button>
            {/each}
          </div>
        </div>
      {/if}

      {#if isAdmin && open}
        <div class="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button variant="outline" size="sm" onclick={undo} disabled={busy || !view.picks.length}>
            <UndoIcon class="size-3.5" /> 撤销上一步
          </Button>
          <Button variant="outline" size="sm" onclick={start} disabled={busy}>
            <RotateIcon class="size-3.5" /> 重新开始
          </Button>
          <span class="text-small text-muted-foreground">管理员也可以替轮到的种子点人。</span>
        </div>
      {/if}
    {/if}
  </Card.Content>
</Card.Root>
