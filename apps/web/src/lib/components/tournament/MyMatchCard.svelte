<script>
  // "我的比赛": the signed-in player's window on the event page, right under
  // the header (#lib/event/my-match.js). Everything a player does in the event is
  // here, one step at a time: check-in before the start; during it the next
  // match (round, opponent and their contact), its Ban / Pick (when the
  // event has it), the score report and the opponent's confirmation. A strip
  // of steps shows where the player is; the step to do now is one large
  // button.
  import { bestOfFor } from "#lib/bracket/round-format.js";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { myMatchInfo } from "#lib/event/my-match.js";
  import { formatReport } from "#lib/bracket/match-card.js";
  import { formatInZone } from "#lib/datetime.js";
  import { parseContact } from "#lib/player/contact.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import Flag from "#lib/components/common/Flag.svelte";
  import GlyphText from "#lib/components/common/GlyphText.svelte";
  import ContactBadges from "#lib/components/players/ContactBadges.svelte";
  import SwordsIcon from "@lucide/svelte/icons/swords";
  import CheckIcon from "@lucide/svelte/icons/check";

  let {
    tournament,
    tid,
    playerId = "",
    matchOrder = null,
    banpick = false, // the event has Ban / Pick with a vehicle pool
    roundLabel = () => "",
    playerName = (id) => id,
    needsIdentity = () => false,
    onbanpick,
    onreport,
    onconfirm,
    ondispute,
    onwithdraw,
    onreload,
  } = $props();

  let info = $derived(myMatchInfo(tournament, playerId, { order: matchOrder, banpick }));
  let busy = $state(false);

  const TEXT = {
    checkin: "签到已开放：请现在签到，开赛时没签到的选手可能被移出名单",
    "checked-in": "已签到，等待管理员开赛",
    "checkin-soon": "这场赛事需要签到",
    registered: "已报名，等待开赛",
    play: "轮到你了：联系对手开始比赛，打完后填报比分",
    reported: "你已提交比分，等待对手确认",
    confirm: "对手提交了比分，请确认",
    claimed: "对手申报你弃权；如果不对，请提出异议",
    claim: "你已申报对手弃权，等待管理员确认",
    disputed: "结果有争议，等待管理员处理",
    waiting: "等待对手：上一场比赛还没打完",
    idle: "目前没有你的比赛，等待其他对局结束",
    out: "你已被淘汰，感谢参赛",
    forfeited: "你没有签到，本场赛事的比赛都判为弃权",
  };

  // The headline: Ban / Pick comes first when it isn't done.
  let bpTodo = $derived(info?.state === "play" && info.bp && !info.bp.done);
  let headline = $derived(
    bpTodo ? "轮到你了：先和对手完成 Ban/Pick，决定本场载具" : info?.state === "confirm" && info.report?.bot ? "开房机器人按对局结果提交了比分，请确认" : info ? TEXT[info.state] : "",
  );
  // States where the player has something to do now.
  let urgent = $derived(info && ["checkin", "play", "confirm", "claimed"].includes(info.state));

  // The steps of this stage: before the start (sign-up, check-in, start) or
  // of the current match (Ban / Pick, play and report, confirmation).
  let steps = $derived.by(() => {
    if (!info) return [];
    const s = info.state;
    if (["checkin", "checked-in", "checkin-soon", "registered"].includes(s)) {
      const list = [{ label: "报名", status: "done" }];
      if (s !== "registered") list.push({ label: "签到", status: s === "checked-in" ? "done" : s === "checkin" ? "now" : "next" });
      list.push({ label: "比赛开始", status: "next" });
      return list;
    }
    if (!info.match || !info.opponentId) return [];
    const list = [];
    if (info.bp) list.push({ label: "Ban/Pick", status: info.bp.done ? "done" : "now" });
    const reported = ["reported", "confirm", "claim", "claimed", "disputed"].includes(s);
    list.push({ label: "比赛并填报比分", status: reported ? "done" : bpTodo ? "next" : "now" });
    list.push({ label: "确认结果", status: reported ? (s === "disputed" ? "warn" : "now") : "next" });
    return list;
  });

  async function checkin(undo = false) {
    if (needsIdentity()) return;
    busy = true;
    try {
      if (undo) await API.undoCheckIn(tid, playerId);
      else await API.checkIn(tid, playerId);
      toast.success(undo ? "已取消签到" : "签到成功");
      await onreload?.();
    } catch (e) {
      toast.error(e.message);
    } finally {
      busy = false;
    }
  }

  function copy(text) {
    navigator.clipboard?.writeText(text).then(
      () => toast.success(`已复制 ${text}`),
      () => toast.error("复制失败"),
    );
  }

  let contact = $derived(parseContact(info?.opponent?.battle_tags));
  const big = "h-11 w-full px-6 text-sm font-bold sm:w-auto";
  const danger = "border-destructive/40 text-destructive hover:bg-destructive hover:text-white";
</script>

{#if info}
  <section
    id="my-match-card"
    class="rounded-xl border p-4 space-y-3 sm:p-5
      {urgent ? 'border-primary/60 bg-primary/5 ring-2 ring-primary/25' : info.state === 'disputed' ? 'border-destructive/40 bg-destructive/5' : 'border-border bg-card/40'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <h2 class="flex items-center gap-1.5 text-sm font-bold">
        <SwordsIcon class="h-4 w-4 text-brand-ink" />
        我的比赛
        {#if urgent}<span class="h-2 w-2 animate-pulse rounded-full bg-primary" aria-hidden="true"></span>{/if}
      </h2>
      {#if steps.length}
        <ol class="flex flex-wrap items-center gap-1 text-small" aria-label="步骤">
          {#each steps as st, i (st.label)}
            {#if i}<li class="text-muted-foreground/50" aria-hidden="true">›</li>{/if}
            <li
              class="flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold
                {st.status === 'done' ? 'text-emerald-600 dark:text-emerald-400' : st.status === 'now' ? 'bg-primary text-primary-foreground' : st.status === 'warn' ? 'bg-destructive/15 text-destructive' : 'text-muted-foreground'}"
              aria-current={st.status === "now" ? "step" : undefined}
            >
              {#if st.status === "done"}<CheckIcon class="h-3 w-3" />{/if}{st.label}
            </li>
          {/each}
        </ol>
      {/if}
    </div>

    <p class="text-sm font-semibold {urgent ? 'text-brand-ink' : 'text-muted-foreground'}">{headline}</p>

    {#if info.state === "checkin" || info.state === "checked-in" || info.state === "checkin-soon"}
      <div class="flex flex-wrap items-center gap-3 text-xs">
        {#if info.state === "checkin-soon"}
          <span class="text-muted-foreground">
            签到在开赛前 30 分钟开放{info.checkin?.opens_at ? `（${formatInZone(new Date(info.checkin.opens_at))}）` : ""}，开赛时没签到的选手可能被移出名单。
          </span>
        {:else if info.state === "checkin"}
          <Button disabled={busy} onclick={() => checkin()} class={big}><CheckIcon class="h-4 w-4" />立即签到</Button>
        {:else}
          <span class="flex items-center gap-1 font-semibold text-emerald-500"><CheckIcon class="h-4 w-4" /> 已签到</span>
          <Button size="sm" variant="ghost" disabled={busy} onclick={() => checkin(true)} class="h-7 text-xs text-muted-foreground">取消签到</Button>
        {/if}
      </div>
    {:else if info.match}
      <div class="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
        <div class="min-w-0 space-y-1.5">
          <div class="text-small text-muted-foreground">
            {roundLabel(info.match)}{bestOfFor(tournament, info.match) ? ` · BO${bestOfFor(tournament, info.match)}` : ""}{matchOrder?.get?.(info.match.id) ? ` · 第 ${matchOrder.get(info.match.id)} 场` : ""}
          </div>
          <div class="flex flex-wrap items-center gap-2 text-sm">
            <span class="text-muted-foreground">对手</span>
            {#if info.opponent}
              <a href="/player/{encodeURIComponent(info.opponent.id)}" class="flex items-center gap-1.5 font-bold hover:text-brand-ink">
                <Flag code={info.opponent.flag} size={16} />
                {info.opponent.display_name || info.opponent.id}
              </a>
            {:else}
              <span class="italic text-muted-foreground">待定</span>
            {/if}
          </div>
          {#if info.opponent}
            <div class="flex flex-wrap items-center gap-1.5">
              <ContactBadges tags={info.opponent.battle_tags} compact empty="对手没有填写联系方式" />
              {#if contact.qq}
                <button type="button" class="cursor-pointer text-small text-brand-ink hover:underline" onclick={() => copy(contact.qq)}>复制 QQ</button>
              {/if}
              {#if contact.discord}
                <button type="button" class="cursor-pointer text-small text-brand-ink hover:underline" onclick={() => copy(contact.discord)}>复制 Discord</button>
              {/if}
            </div>
          {/if}
          {#if info.bp?.done && info.bp.vehicle}
            <div class="flex flex-wrap items-center gap-1.5 text-xs">
              <span class="text-muted-foreground">本场载具</span>
              <span class="rounded bg-brand-soft px-1.5 py-0.5 font-bold text-brand-soft-foreground"><GlyphText text={info.bp.vehicle} /></span>
            </div>
          {/if}
          {#if info.report}
            <div class="text-xs">
              <span class="text-muted-foreground">{playerName(info.report.by)} 提交：</span>
              <span class="num font-semibold">{formatReport(info.match, info.match.pending_report, playerName)}</span>
              {#if info.match.pending_report?.counter}
                <span class="text-muted-foreground"> · {playerName(info.match.pending_report.counter.by)} 提交：</span>
                <span class="num font-semibold">{formatReport(info.match, info.match.pending_report.counter, playerName)}</span>
              {/if}
            </div>
          {/if}
        </div>
        <div class="flex flex-wrap gap-2 sm:justify-end">
          {#if info.state === "play"}
            {#if bpTodo}
              <Button onclick={() => onbanpick?.(info.match)} class={big}>{info.bp.started ? "继续 Ban/Pick" : "进行 Ban/Pick"}</Button>
              <Button size="sm" variant="ghost" onclick={() => onreport(info.match)} class="text-muted-foreground">直接填报比分</Button>
            {:else}
              <Button onclick={() => onreport(info.match)} class={big}>填报比分</Button>
              {#if info.bp}
                <Button size="sm" variant="outline" onclick={() => onbanpick?.(info.match)}>查看 Ban/Pick</Button>
              {/if}
            {/if}
          {:else if info.state === "confirm"}
            <Button onclick={() => onconfirm(info.match)} class={big}>确认比分</Button>
            <Button variant="outline" onclick={() => ondispute(info.match)} class="h-11 {danger}">有异议</Button>
          {:else if info.state === "claimed"}
            <Button variant="outline" onclick={() => ondispute(info.match)} class="h-11 {danger}">有异议</Button>
          {:else if info.state === "reported" || info.state === "claim"}
            <Button size="sm" variant="ghost" onclick={() => onwithdraw(info.match)} class="text-muted-foreground">撤回</Button>
            {#if info.state === "reported"}
              <Button size="sm" variant="outline" onclick={() => onreport(info.match)}>修改比分</Button>
            {/if}
          {/if}
        </div>
      </div>
    {/if}
  </section>
{/if}
