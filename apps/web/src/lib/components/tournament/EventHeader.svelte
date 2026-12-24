<script>
  // Event page header: title (editable by admins), the stage (PhaseStepper:
  // where the event is, every step in its menu), one line of text on what
  // kind of event it is and the match time (with check-in). Prizes and
  // points are in PrizeCard, the group setup in the 说明 tab. Admins change
  // all of it in EventSettingsDialog (the 设置 button, loaded for admins only).
  import { goto } from "$app/navigation";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { lazy } from "#lib/lazy.js";
  import { eventSummary, tierTagText } from "#lib/event/tournament.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import { Input } from "#lib/components/ui/input/index.js";
  import MatchTime from "#lib/components/common/MatchTime.svelte";
  import PhaseStepper from "./PhaseStepper.svelte";
  import LadderLimitTag from "./LadderLimitTag.svelte";
  import SettingsIcon from "@lucide/svelte/icons/settings";
  import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
  import PencilIcon from "@lucide/svelte/icons/pencil";
  import CalendarIcon from "@lucide/svelte/icons/calendar";
  import ExternalLinkIcon from "@lucide/svelte/icons/external-link";

  let {
    tournament = $bindable(),
    tid,
    isAdmin = false,
    onreload,
    onedittime,
    oncheckinchange,
  } = $props();

  // Admins: the settings dialog (tags, ladder limit, check-in, points).
  const loadSettings = lazy(() => import("./EventSettingsDialog.svelte"));
  let settings = $state(null);
  const openSettings = (section = "") => settings?.open(section);

  // "A 级 · 大型赛事 · RB · 早期喷气 · 双败淘汰"
  let summary = $derived(eventSummary(tournament));
  let line = $derived([tierTagText(tournament), summary.mode, summary.pool, summary.format].filter(Boolean).join(" · "));

  function adminOnly() {
    if (isAdmin) return true;
    toast.error("此操作需要管理员权限，请先点击右上角盾牌图标登录");
    return false;
  }

  // Title
  let editingTitle = $state(false);
  let titleDraft = $state("");
  let savingTitle = $state(false);

  function startTitleEdit() {
    titleDraft = tournament?.name || "";
    editingTitle = true;
  }

  async function saveTitle() {
    if (!adminOnly()) return;
    const name = titleDraft.trim();
    if (!name) return toast.error("赛事标题不能为空");
    savingTitle = true;
    try {
      tournament = await API.updateTournament(tid, { name });
      editingTitle = false;
      toast.success("赛事标题已更新");
    } catch (e) {
      toast.error(e.message);
    } finally {
      savingTitle = false;
    }
  }
</script>

<div class="min-w-0 space-y-2">
  <button
    onclick={() => goto("/")}
    class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-brand-ink transition-colors cursor-pointer"
  >
    <ArrowLeftIcon class="w-3 h-3" /> 返回大厅
  </button>
  <div class="flex items-center gap-3 flex-wrap">
    {#if editingTitle}
      <div class="flex items-center gap-1.5 flex-wrap">
        <Input
          bind:value={titleDraft}
          class="h-9 text-base font-bold w-64 max-w-full bg-background border-border"
          onkeydown={(e) => {
            if (e.key === "Enter") saveTitle();
            if (e.key === "Escape") editingTitle = false;
          }}
        />
        <Button size="sm" onclick={saveTitle} disabled={savingTitle} class="h-9 text-xs">{savingTitle ? "保存中..." : "保存"}</Button>
        <Button variant="ghost" size="sm" onclick={() => (editingTitle = false)} class="h-9 text-xs">取消</Button>
      </div>
    {:else}
      <h1 class="font-display text-[2.25rem] sm:text-[2.5rem] font-extrabold uppercase leading-none text-foreground">{tournament.name}</h1>
      {#if isAdmin}
        <button
          type="button"
          onclick={startTitleEdit}
          title="修改赛事标题"
          aria-label="修改赛事标题"
          class="text-muted-foreground/60 hover:text-brand-ink transition-colors cursor-pointer"
        >
          <PencilIcon class="w-4 h-4" />
        </button>
      {/if}
    {/if}
    <PhaseStepper {tournament} />
  </div>

  <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-muted-foreground">
    <span title={summary.detail || undefined}>{line}</span>
    {#if !tournament.source_url}
      <LadderLimitTag bind:tournament {tid} />
    {/if}
    {#if isAdmin}
      <button
        type="button"
        onclick={() => openSettings()}
        class="inline-flex cursor-pointer items-center gap-1 text-small font-semibold hover:text-brand-ink"
        title="修改等级、模式、类型、天梯限制、签到和奖金积分"
      >
        <SettingsIcon class="h-3.5 w-3.5" />设置
      </button>
    {/if}
  </div>

  {#if tournament.source_url}
    <p class="text-small text-muted-foreground">比赛日期 {tournament.scheduled_time || "未知"}</p>
  {/if}

  {#if tournament.source_url}
    <a
      href={tournament.source_url}
      target="_blank"
      rel="noopener noreferrer"
      class="inline-flex max-w-full items-center gap-1.5 text-small text-muted-foreground hover:text-foreground hover:underline"
      title="历史赛事，赛果来自 Liquipedia（CC-BY-SA 3.0）"
    >
      <ExternalLinkIcon class="w-3.5 h-3.5 shrink-0" />
      <span class="truncate">数据来源：Liquipedia · {tournament.source_title || tournament.name}</span>
    </a>
  {:else if tournament.scheduled_time}
    <MatchTime
      value={tournament.scheduled_time}
      status={tournament.status}
      checkinAt={tournament.status === "registration" && tournament.checkin?.enabled && !tournament.checkin.opened ? tournament.checkin.opens_at : ""}
    >
      {#snippet actions()}
        {#if isAdmin && ["registration", "in_progress"].includes(tournament.status)}
          <button
            type="button"
            onclick={onedittime}
            class="whitespace-nowrap text-small font-semibold text-muted-foreground hover:text-brand-ink cursor-pointer"
            title="调整比赛时间"
          >
            <PencilIcon class="mr-1 inline size-3 align-[-0.125em]" />
            调整
          </button>
        {/if}
        <a
          href={`/api/tournaments/${encodeURIComponent(tournament.id)}/calendar.ics`}
          download={`${tournament.id}.ics`}
          class="whitespace-nowrap text-small font-semibold text-muted-foreground hover:text-brand-ink"
          title="下载 .ics 日历文件，一键导入日历（会按你的时区显示）"
        >
          <CalendarIcon class="mr-1 inline size-3 align-[-0.125em]" />
          添加到日历
        </a>
      {/snippet}
    </MatchTime>
  {/if}
</div>

{#if isAdmin}
  {#await loadSettings() then m}
    <m.default bind:this={settings} bind:tournament {tid} {oncheckinchange} {onreload} />
  {/await}
{/if}
