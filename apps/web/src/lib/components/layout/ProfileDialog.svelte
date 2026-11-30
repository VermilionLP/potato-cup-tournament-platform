<script>
  // Identity dialog behind the header's profile button: sign in (player ID
  // plus a required QQ / Discord contact) for visitors, profile editing and
  // the device key for signed-in players. Open it with openDialog().
  import { normalizeStatsharkId } from "@potato-cup/shared/spaded.js";
  import { toast } from "svelte-sonner";
  import { API } from "#lib/api.js";
  import { askConfirm } from "#lib/confirm.svelte.js";
  import { userState } from "#lib/user.svelte.js";
  import { ensurePlayerKey } from "#lib/player-session.js";
  import { buildContact, contactInputProblem, parseContact, requiredContactProblem, splitContactInput } from "#lib/contact.js";
  import { flagProblem } from "#lib/flag-options.js";
  import * as Dialog from "#lib/components/ui/dialog/index.js";
  import { Button } from "#lib/components/ui/button/index.js";
  import UserRoundIcon from "@lucide/svelte/icons/user-round";
  import GuestSignInFields from "./GuestSignInFields.svelte";
  import ProfileFields from "./ProfileFields.svelte";
  import DeviceKeyCard from "./DeviceKeyCard.svelte";
  import IdCardIcon from "@lucide/svelte/icons/id-card";
  import LinkIcon from "@lucide/svelte/icons/link";
  import KeyRoundIcon from "@lucide/svelte/icons/key-round";

  // A signed-in player's profile in three tabs, so the dialog stays short:
  // basic profile, linked accounts (optional), device key. A dot marks a tab
  // that needs a look (a failed Statshark read, no device key here).
  const TABS = [
    { id: "basic", label: "基本资料", Icon: IdCardIcon },
    { id: "accounts", label: "关联账号", Icon: LinkIcon },
    { id: "key", label: "设备密钥", Icon: KeyRoundIcon },
  ];
  let tab = $state("basic");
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

  // Profile of the signed-in player
  let flag = $state("");
  let team = $state("");
  let link = $state("");
  let contactBase = $state({}); // untouched battle_tags keys kept across saves
  let qq = $state("");
  let discord = $state("");
  let statshark = $state("");
  let spaded = $state(null); // { count, fetched_at, error } of the saved Statshark id

  const statsharkProblem = (v) => (normalizeStatsharkId(v) === null ? "Statshark ID 应为数字，或者粘贴你的 Statshark 个人页面链接" : "");

  export async function openDialog(startTab = "basic") {
    idInput = userState.id || "";
    contactInput = userState.qqGroup || "";
    contactError = "";
    flagError = "";
    flag = "";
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

  // Writes the contact typed at sign-in onto the player profile. Only the
  // channel that was typed is replaced, so an existing QQ or Discord value
  // is never wiped by the other one.
  async function saveSignInContact(playerId, rawContact, chosenFlag) {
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
    if (nextQQ === current.qq && nextDiscord === current.discord && nextFlag === (player?.flag || "")) return;

    await API.updatePlayer(playerId, {
      flag: nextFlag,
      team: player?.team || "",
      link: player?.link || "",
      battle_tags: buildContact(current.base, { qq: nextQQ, discord: nextDiscord }),
    });
  }

  // Sign in: a player ID plus a required contact (QQ number or Discord
  // user name), which is saved to the player's profile.
  async function signIn() {
    const trimmedContact = contactInput.trim();
    const trimmedId = idInput.trim();
    if (!trimmedId) {
      toast.error("请输入游戏内昵称（选手 ID）");
      return;
    }
    flagError = flagProblem(flag);
    contactError = contactInputProblem(trimmedContact);
    if (flagError || contactError) return;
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
        await saveSignInContact(trimmedId, trimmedContact, flag);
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
    const problem = flagProblem(flag) || requiredContactProblem({ qq: qq.trim(), discord: discord.trim() }) || statsharkProblem(statshark);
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

  function signOut() {
    userState.setId("");
    userState.setQQGroup("");
    idInput = "";
    contactInput = "";
    open = false;
    toast.success("已退出身份，目前为只读查看模式");
    reload();
  }
</script>

<Dialog.Root bind:open>
  <Dialog.Content class="{userState.id ? 'max-w-125' : 'max-w-85 sm:max-w-95'} bg-card border border-border">
    <Dialog.Header>
      <Dialog.Title class="text-lg font-bold tracking-tight text-foreground flex items-center gap-2">
        <UserRoundIcon class="w-5 h-5 text-brand-ink" />
        {userState.id ? "完善个人资料" : "身份与联系方式验证"}
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        {#if userState.id}
          修改联系方式、国籍和战队；关联 Statshark 和 Liquipedia（可选）；管理设备密钥。
        {:else}
          填写游戏内昵称、国籍和联系方式（QQ 号或 Discord 用户名），就可以报名、投票和修改自己的资料。
        {/if}
      </Dialog.Description>
    </Dialog.Header>

    {#if userState.id}
      <div class="flex gap-1 border-b border-border" role="tablist" aria-label="个人资料">
        {#each TABS as { id, label, Icon } (id)}
          <button
            type="button"
            role="tab"
            aria-selected={tab === id}
            onclick={() => (tab = id)}
            class="relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2 py-2 text-xs font-semibold transition-colors cursor-pointer sm:px-2.5
              {tab === id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}"
          >
            <Icon class="h-3.5 w-3.5 max-sm:hidden" />{label}
            {#if needsLook(id)}<span class="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true"></span>{/if}
          </button>
        {/each}
      </div>
      <div class="min-h-64">
        {#if tab === "key"}
          <div class="py-1"><DeviceKeyCard /></div>
        {:else}
          <ProfileFields part={tab} bind:idInput bind:qq bind:discord bind:flag bind:team bind:link bind:statshark {spaded} />
        {/if}
      </div>
    {:else}
      <GuestSignInFields bind:idInput bind:contactInput bind:flag bind:lookup {contactError} {flagError} players={existingPlayers} onsubmit={signIn} />
    {/if}

    <Dialog.Footer class="flex flex-col sm:flex-row gap-2 mt-2">
      {#if userState.id || userState.qqGroup}
        <Button variant="destructive" size="sm" onclick={signOut} class="w-full sm:w-auto text-xs">退出当前身份</Button>
      {/if}
      <div class="flex-1"></div>
      <Button variant="outline" size="sm" onclick={() => (open = false)} class="w-full sm:w-auto text-xs">取消</Button>
      <Button size="sm" onclick={userState.id ? saveProfile : signIn} disabled={busy} class="w-full sm:w-auto text-xs font-semibold">
        {#if busy}正在保存...{:else}保存{/if}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
