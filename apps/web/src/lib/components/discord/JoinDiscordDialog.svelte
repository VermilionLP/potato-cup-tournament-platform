<script>
  // After a player registers: "报名成功" and the next steps
  // (#lib/notify/discord.svelte.js): joining the Discord server, and, for events
  // with Ban / Pick, linking their Statshark profile when it isn't. Mounted
  // once in the root layout. Opening the invite or saying they are in
  // already ends the Discord part for good on this browser; 不再提醒 ends the
  // Statshark part; "以后再说" only closes it.
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import { discord, linkStatshark, markDiscordJoined, skipStatshark } from "#lib/notify/discord.svelte.js";
  import LinkIcon from "@lucide/svelte/icons/link";
  import DiscordButton from "./DiscordButton.svelte";
  import DiscordIcon from "./DiscordIcon.svelte";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ClockIcon from "@lucide/svelte/icons/clock";

  const close = () => (discord.prompt.open = false);
</script>

<Dialog.Root open={discord.prompt.open} onOpenChange={(open) => !open && close()}>
  <Dialog.Content class="sm:max-w-[420px] gap-0 overflow-hidden border border-border bg-card p-0">
    <div class="flex flex-col items-center gap-2 px-6 pt-6 pb-4 text-center">
      <span class="flex size-11 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
        <CheckIcon class="size-6" />
      </span>
      <Dialog.Title class="text-lg font-black">报名成功</Dialog.Title>
      {#if discord.prompt.event}
        <Dialog.Description class="text-sm text-muted-foreground">你已报名 <span class="font-semibold text-foreground">{discord.prompt.event}</span></Dialog.Description>
      {:else}
        <Dialog.Description class="sr-only">报名成功</Dialog.Description>
      {/if}
    </div>

    {#if !discord.joined}
    <div class="mx-4 mb-4 rounded-xl border border-[#5865F2]/30 bg-[#5865F2]/8 p-4">
      <div class="flex items-center gap-2.5">
        <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#5865F2] text-white"><DiscordIcon class="size-5" /></span>
        <div class="min-w-0">
          <p class="text-small font-bold text-[#4752C4] dark:text-[#a5acff]">下一步</p>
          <p class="text-sm font-black text-foreground">加入 Potato Cup Discord 服务器</p>
        </div>
      </div>
      <p class="mt-2 text-small leading-relaxed text-muted-foreground">赛事通知、和对手约战、找管理员都在服务器里，比赛前请先加入。</p>
      <DiscordButton class="mt-3 h-10 w-full text-sm" label="加入 Discord 服务器" onclick={markDiscordJoined} />
    </div>
    {/if}

    {#if discord.prompt.statshark}
      <div class="mx-4 mb-4 rounded-xl border border-primary/30 bg-primary/5 p-4">
        <div class="flex items-center gap-2.5">
          <span class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"><LinkIcon class="size-5" /></span>
          <div class="min-w-0">
            <p class="text-small font-bold text-brand-ink">{discord.joined ? "下一步" : "还有一步"}</p>
            <p class="text-sm font-black text-foreground">绑定你的 Statshark</p>
          </div>
        </div>
        <p class="mt-2 text-small leading-relaxed text-muted-foreground">这场比赛有 Ban/Pick：比赛开始时会读取双方在 Statshark 上的黑桃载具，高级载具（金币、礼包、活动载具）只抽你和对手都有黑桃的。没绑定的话，你的比赛不会过滤，可能抽到你没有的高级载具。</p>
        <button type="button" onclick={linkStatshark} class="mt-3 h-10 w-full rounded-md bg-primary text-sm font-bold text-primary-foreground hover:bg-primary/90 cursor-pointer">去个人资料绑定</button>
        <button type="button" onclick={skipStatshark} class="mt-2 w-full text-small text-muted-foreground hover:text-foreground cursor-pointer">我没有 Statshark，不再提醒</button>
      </div>
    {/if}

    {#if discord.prompt.checkin}
      <p class="mx-4 mb-4 flex items-start gap-2 rounded-lg bg-brand-soft px-3 py-2 text-small text-brand-soft-foreground">
        <ClockIcon class="mt-0.5 size-3.5 shrink-0" />
        这场比赛需要签到：开赛前 30 分钟回到赛事页面签到，未签到可能被移出。
      </p>
    {/if}

    <div class="flex items-center justify-between gap-2 border-t border-border bg-muted/30 px-4 py-3">
      {#if !discord.joined}
        <button type="button" onclick={markDiscordJoined} class="text-xs font-semibold text-muted-foreground hover:text-foreground cursor-pointer">我已经在服务器里了</button>
      {:else}
        <span></span>
      {/if}
      <button type="button" onclick={close} class="h-8 rounded-md border border-border bg-background px-3 text-xs font-semibold hover:bg-muted cursor-pointer">以后再说</button>
    </div>
  </Dialog.Content>
</Dialog.Root>
