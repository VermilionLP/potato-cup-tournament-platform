<script>
  // Identity dialog behind the header's profile button: sign in for
  // visitors (with QQ / Discord through the bots, BotLoginPanel; or by
  // hand: player ID plus a required QQ / Discord contact), profile editing
  // and the device key for signed-in players. Open it with openDialog().
  import { normalizeStatsharkId } from "@potato-cup/shared/spaded.js";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { userState } from "#lib/player/user.svelte.js";
  import { ensurePlayerKey } from "#lib/player/player-session.js";
  import { buildContact, contactInputProblem, parseContact, requiredContactProblem, splitContactInput } from "#lib/player/contact.js";
  import { flagProblem } from "#lib/player/flag-options.js";
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import UserRoundIcon from "@lucide/svelte/icons/user-round";
  import GuestSignInFields from "./GuestSignInFields.svelte";
  import ProfileFields from "./ProfileFields.svelte";
  import DeviceKeyCard from "./DeviceKeyCard.svelte";
  import BotLoginPanel from "./BotLoginPanel.svelte";
  import { lazy } from "#lib/lazy.js";
  import IdCardIcon from "@lucide/svelte/icons/id-card";
  import LinkIcon from "@lucide/svelte/icons/link";
  import KeyRoundIcon from "@lucide/svelte/icons/key-round";
  import UsersIcon from "@lucide/svelte/icons/users";
  import MessageCircleIcon from "@lucide/svelte/icons/message-circle";

  // A signed-in player's profile in three tabs, so the dialog stays short:
  // basic profile, linked accounts (optional), device key. A dot marks a tab
  // that needs a look (a failed Statshark read, no device key here).
  const TABS = [
    { id: "basic", label: "基本资料", Icon: IdCardIcon },
    { id: "accounts", label: "关联账号", Icon: LinkIcon },
    { id: "key", label: "设备密钥", Icon: KeyRoundIcon },
  ];
  let tab = $state("basic");
  // Self-service game-account binding needs WTApi's in-game code endpoint,
  // which our key doesn't have (2026-12-24): players fill in the Statshark ID
  // (= game UID) meanwhile; admins can still bind directly on the players page.
  const WT_BIND_OPEN = false;
  const loadWtAccount = lazy(() => import("#lib/components/players/WtAccountCard.svelte"));

  const needsLook = (id) => (id === "accounts" ? Boolean(spaded?.error) : id === "key" ? !userState.key : false);

  let open = $state(false);
  let busy = $state(false);
  let idInput = $state("");

  // Visitor sign-in
  let contactInput = $state("");
  let contactError = $state("");
  let flagError = $state("");
  let existingPlayers = $state([]);
  let lookup = $state(null); // GuestSignInFields: is the typed ID already a player
  let guestStatshark = $state(""); // optional; empty leaves the profile's as it is
  let statsharkError = $state("");

  // Profile of the signed-in player
  let flag = $state("");
  let team = $state("");
  let link = $state("");
  let contactBase = $state({}); // untouched battle_tags keys kept across saves
  let qq = $state("");
  let discord = $state("");
  let statshark = $state("");
  let spaded = $state(null); // { count, fetched_at, error } of the saved Statshark id

  // A visitor's sign-in in the same kind of tabs: the in-game name (with
  // what /players/lookup says about it), a quick pick of existing players,
  // then country and contact. The window stays short on phones.
  const GUEST_TABS = [
    { id: "name", label: "游戏昵称", Icon: IdCardIcon },
    { id: "pick", label: "已有选手", Icon: UsersIcon },
    { id: "contact", label: "国籍与联系", Icon: MessageCircleIcon },
  ];
  let guestTab = $state("name");
  // Visitors sign in with QQ / Discord unless they choose to type a name.
  let manual = $state(false);
  let loginKey = $state(0); // a fresh login code each time the dialog opens
  let guestTabs = $derived(GUEST_TABS.filter((t) => t.id !== "pick" || existingPlayers.length > 0));
  const guestNeedsLook = (id) =>
    id === "contact" ? Boolean(flagError || contactError || statsharkError) || !flag || !contactInput.trim() : id === "name" ? !idInput.trim() : false;
  // On the name or pick tab while country / contact are still empty, the
  // main button moves on to that tab instead of failing the save.
  let guestNext = $derived(guestTab !== "contact" && Boolean(idInput.trim()) && (!flag || !contactInput.trim()));

  const statsharkProblem = (v) => (normalizeStatsharkId(v) === null ? "Statshark ID 应为数字，或者粘贴你的 Statshark 个人页面链接" : "");

  export async function openDialog(startTab = "basic") {
    idInput = userState.id || "";
    contactInput = userState.qqGroup || "";
    contactError = "";
    flagError = "";
    flag = "";
    guestStatshark = "";
    statsharkError = "";
    guestTab = "name";
    manual = false;
    loginKey += 1;
    // A device without this ID's key opens on the key tab.
    tab = userState.id && userState.keyConflict ? "key" : startTab;
    open = true;

    if (userState.id) {
      try {
        const p = await API.getPlayer(userState.id);
        if (p) {
          flag = p.flag || "";
          team = p.team || "";
          link = p.link || "";
          const contact = parseContact(p.battle_tags);
          contactBase = contact.base;
          qq = contact.qq;
          discord = contact.discord;
          statshark = p.statshark_id || "";
          spaded = p.statshark_id ? { count: p.spaded_count, fetched_at: p.spaded_fetched_at, error: p.spaded_error } : null;
        }
      } catch (e) {
        console.error("获取选手资料失败:", e);
        toast.error("获取选手资料失败: " + e.message);
      }
    } else {
      try {
        existingPlayers = await API.listPlayers();
      } catch (e) {
        console.error("加载选手列表失败:", e);
      }
    }
  }

  const reload = () => setTimeout(() => window.location.reload(), 100);

  // Signed in with QQ / Discord: the key is this browser's own. After the
  // reload the layout asks for a Statshark ID or game account if none is set.
  function signedInWithBot({ player_id, key, via, first }) {
    userState.setKey(player_id, key);
    userState.setId(player_id);
    userState.setVia(via);
    try {
      sessionStorage.setItem("potato-after-login", first ? "first" : "again");
    } catch (_) {}
    open = false;
    toast.success(`已登录：${player_id}`);
    reload();
  }

  // Writes the contact typed at sign-in onto the player profile. Only the
  // channel that was typed is replaced, so an existing QQ or Discord value
  // is never wiped by the other one.
  async function saveSignInContact(playerId, rawContact, chosenFlag, rawStatshark = "") {
    const parsed = splitContactInput(rawContact);
    if (!parsed.qq && !parsed.discord) return;

    let player = existingPlayers.find((p) => p.id === playerId);
    if (!player) {
      try {
        player = await API.getPlayer(playerId);
      } catch {
        player = null;
      }
    }

    const current = parseContact(player?.battle_tags);
    const nextQQ = parsed.qq || current.qq;
    const nextDiscord = parsed.discord || current.discord;
    const nextFlag = chosenFlag || player?.flag || "";
    // Statshark only when typed: an empty box keeps what the profile has.
    const nextStatshark = rawStatshark.trim() ? normalizeStatsharkId(rawStatshark) : null;
    const statsharkChanged = Boolean(nextStatshark) && nextStatshark !== String(player?.statshark_id || "");
    if (nextQQ === current.qq && nextDiscord === current.discord && nextFlag === (player?.flag || "") && !statsharkChanged) return;

    await API.updatePlayer(playerId, {
      flag: nextFlag,
      team: player?.team || "",
      link: player?.link || "",
      battle_tags: buildContact(current.base, { qq: nextQQ, discord: nextDiscord }),
      ...(statsharkChanged ? { statshark_id: nextStatshark } : {}),
    });
  }

  // Sign in: a player ID plus a required contact (QQ number or Discord
  // user name), which is saved to the player's profile.
  // Enter in a sign-in field does what the main button does.
  const guestSubmit = () => (guestNext ? (guestTab = "contact") : signIn());

  async function signIn() {
    const trimmedContact = contactInput.trim();
    const trimmedId = idInput.trim();
    if (!trimmedId) {
      guestTab = "name";
      toast.error("请输入游戏内昵称（选手 ID）");
      return;
    }
    flagError = flagProblem(flag);
    contactError = contactInputProblem(trimmedContact);
    statsharkError = guestStatshark.trim() ? statsharkProblem(guestStatshark.trim()) : "";
    if (flagError || contactError || statsharkError) {
      guestTab = "contact";
      return;
    }
    // A new ID next to an existing similar one is usually the same person.
    const known = lookup?.name === trimmedId ? lookup : null;
    const alike = known && !known.exact ? (known.alias ? [known.alias.player] : known.similar) : [];
    if (alike.length) {
      const ok = await askConfirm(
        `已有相似的选手 ID：${alike.map((p) => `「${p.id}」`).join("、")}。\n用新 ID「${trimmedId}」会成为另一位选手，以前的战绩和天梯分数不会带过来。确定使用新 ID 吗？`,
        { confirmText: "使用新 ID" },
      );
      if (!ok) return;
    }

    busy = true;
    try {
      userState.setQQGroup(trimmedContact);
      userState.setId(trimmedId);
      try {
        await API.touchPlayer(trimmedId);
      } catch (e) {
        console.warn("touch player failed:", e);
      }
      await ensurePlayerKey(trimmedId);
      try {
        await saveSignInContact(trimmedId, trimmedContact, flag, guestStatshark);
      } catch (e) {
        // A device-key conflict is explained by its own prompt.
        if (e.code !== "PLAYER_KEY_REQUIRED") {
          contactError = e.message;
          toast.error("联系方式保存失败: " + e.message);
          return;
        }
      }
      open = false;
      toast.success("身份配置已保存！");
      reload();
    } finally {
      busy = false;
    }
  }

  async function saveProfile() {
    const trimmedId = idInput.trim();
    if (!trimmedId) {
      toast.error("请输入选手 ID");
      return;
    }

    // 1. Player ID rename (admins only; history follows the new ID)
    const oldId = userState.id;
    if (trimmedId !== oldId) {
      if (!userState.adminToken) {
        toast.error("修改选手 ID 需要管理员权限，请先点击右上角盾牌图标登录");
        return;
      }
      const confirmed = await askConfirm(
        `确定要将选手 ID 从 "${oldId}" 修改为 "${trimmedId}" 吗？\n此操作将同步更新所有历史赛事对阵、报名和投票数据。`,
      );
      if (!confirmed) return;

      busy = true;
      try {
        await API.renamePlayer(oldId, trimmedId);
        userState.moveKey(oldId, trimmedId);
        userState.setId(trimmedId);
        toast.success("选手 ID 修改成功！");
      } catch (err) {
        toast.error("修改选手 ID 失败: " + err.message);
        return;
      } finally {
        busy = false;
      }
    }

    // 2. Profile details (a contact and the nationality are required)
    // Signed in with QQ / Discord: that account is the contact.
    const contactNeeded = userState.via ? "" : requiredContactProblem({ qq: qq.trim(), discord: discord.trim() });
    const problem = flagProblem(flag) || contactNeeded || statsharkProblem(statshark);
    if (problem) {
      toast.error(problem);
      return;
    }
    busy = true;
    try {
      await API.updatePlayer(trimmedId, {
        flag,
        team: team || "",
        link: link || "",
        battle_tags: buildContact(contactBase, { qq, discord }),
        statshark_id: normalizeStatsharkId(statshark) ?? "",
      });
      toast.success("个人资料保存成功！");
      open = false;
      reload();
    } catch (err) {
      toast.error("保存个人资料失败: " + err.message);
    } finally {
      busy = false;
    }
  }

  async function signOut() {
    // A QQ / Discord sign-in key stops working on the server too.
    if (userState.via) {
      await API.signOut().catch(() => {});
      userState.setKey(userState.id, "");
      userState.setVia("");
    }
    userState.setId("");
    userState.setQQGroup("");
    idInput = "";
    contactInput = "";
    open = false;
    toast.success("已退出身份，目前为只读查看模式");
    reload();
  }
</script>

<!--
  Phones: the dialog never grows past the visible screen (dvh, minus the
  notch / home bar), the middle scrolls on its own and the buttons stay
  pinned at the bottom, so 保存 is always in reach, keyboard open or not.
-->
<Dialog.Root bind:open>
  <Dialog.Content
    class="{userState.id ? 'sm:max-w-125' : 'sm:max-w-95'} max-w-[calc(100%-1rem)] flex flex-col gap-0 overflow-hidden p-0 bg-card border border-border"
    style="max-height: calc(100vh - 1rem); max-height: calc(100dvh - 1rem - env(safe-area-inset-top) - env(safe-area-inset-bottom))"
  >
    <Dialog.Header class="shrink-0 px-4 pt-4 pb-2 pr-10 sm:px-5 sm:pt-5">
      <Dialog.Title class="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
        <UserRoundIcon class="w-5 h-5 text-brand-ink" />
        {userState.id ? "完善个人资料" : manual ? "身份与联系方式验证" : "登录"}
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground max-sm:hidden">
        {#if userState.id}
          修改联系方式、国籍和战队；填写 Statshark ID 和 Liquipedia（可选）；管理设备密钥。
        {:else if manual}
          填写游戏内昵称、国籍和联系方式（QQ 号或 Discord 用户名），就可以报名、投票和修改自己的资料。
        {:else}
          用 QQ 或 Discord 登录，不用再单独绑定机器人；登录后只需要关联 Statshark ID 或战争雷霆账号。
        {/if}
      </Dialog.Description>
    </Dialog.Header>

    {#snippet tabBar(tabs, current, select, needs)}
      <div class="shrink-0 flex gap-1 border-b border-border px-4 sm:px-5" role="tablist" aria-label={userState.id ? "个人资料" : "身份与联系方式"}>
        {#each tabs as { id, label, Icon } (id)}
          <button
            type="button"
            role="tab"
            aria-selected={current === id}
            onclick={() => select(id)}
            class="relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2 py-2 text-xs font-semibold transition-colors cursor-pointer sm:px-2.5
              {current === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}"
          >
            <Icon class="h-3.5 w-3.5 max-sm:hidden" />{label}
            {#if needs(id)}<span class="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true"></span>{/if}
          </button>
        {/each}
      </div>
    {/snippet}

    {#if userState.id}
      {@render tabBar(TABS, tab, (id) => (tab = id), needsLook)}
    {:else if manual}
      {@render tabBar(guestTabs, guestTab, (id) => (guestTab = id), guestNeedsLook)}
    {/if}

    <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 sm:px-5">
      {#if userState.id}
        <div class="sm:min-h-64">
          {#if tab === "key"}
            <div class="py-3"><DeviceKeyCard /></div>
          {:else}
            <ProfileFields part={tab} bind:idInput bind:qq bind:discord bind:flag bind:team bind:link bind:statshark {spaded} />
            {#if tab === "accounts" && WT_BIND_OPEN}
              {#await loadWtAccount() then m}
                <div class="pb-3"><m.default playerId={userState.id} /></div>
              {/await}
            {/if}
          {/if}
        </div>
      {:else if !manual}
        {#key loginKey}
          <BotLoginPanel onsignedin={signedInWithBot} onmanual={() => (manual = true)} />
        {/key}
      {:else}
        <GuestSignInFields part={guestTab} onpicked={() => (guestTab = "name")} bind:idInput bind:contactInput bind:flag bind:lookup bind:statshark={guestStatshark} {contactError} {flagError} {statsharkError} players={existingPlayers} onsubmit={guestSubmit} />
      {/if}
    </div>

    <Dialog.Footer class="shrink-0 mx-0 mb-0 flex flex-row flex-wrap items-center gap-2 border-t border-border px-4 py-3 sm:px-5" style="padding-bottom: max(0.75rem, env(safe-area-inset-bottom))">
      {#if userState.id || userState.qqGroup}
        <Button variant="ghost" size="sm" onclick={signOut} class="text-xs text-destructive hover:text-destructive">退出当前身份</Button>
      {/if}
      <div class="flex-1"></div>
      <Button variant="outline" size="sm" onclick={() => (open = false)} class="text-xs">取消</Button>
      {#if !userState.id && !manual}
        <!-- BotLoginPanel has its own buttons. -->
      {:else if !userState.id && guestNext}
        <Button size="sm" onclick={() => (guestTab = "contact")} class="min-w-24 text-xs font-semibold max-sm:flex-1">下一步</Button>
      {:else}
        <Button size="sm" onclick={userState.id ? saveProfile : signIn} disabled={busy} class="min-w-24 text-xs font-semibold max-sm:flex-1">
          {#if busy}正在保存...{:else}保存{/if}
        </Button>
      {/if}
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
