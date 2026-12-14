<script>
  import { onMount } from "svelte";
  import { toast } from "svelte-sonner";
  import { API } from "$lib/api.js";
  import { page } from "$app/state";
  import { goto } from "$app/navigation";
  import { userState } from "$lib/user.svelte.js";
  import { isOrganizer } from "$lib/organizer.js";
  import { startBroadcast, updateBroadcastMatch, endBroadcast, hasStreamKey } from "$lib/broadcast.js";
  import * as Accordion from "$lib/components/ui/accordion/index.js";
  import { Calendar } from "$lib/components/ui/calendar/index.js";
  import * as Select from "$lib/components/ui/select/index.js";
  import {
    Popover,
    PopoverContent,
    PopoverTrigger,
  } from "$lib/components/ui/popover/index.js";
  import { Button } from "$lib/components/ui/button/index.js";
  import * as DropdownMenu from "$lib/components/ui/dropdown-menu/index.js";
  import { Input } from "$lib/components/ui/input/index.js";
  import { Badge } from "$lib/components/ui/badge/index.js";
  import { accountRegionLabel, accountKey, cn } from "$lib/utils.js";
  import {
    maxRound,
    roundLabel,
    buildMatchOrder,
    recommendPendingMatches,
    liquipediaPagePath,
  } from "$lib/bracket.js";
  import { bracketPositions, bracketSpecsFor } from "$lib/bracket-layout.js";
  import TierBadge from "$lib/components/TierBadge.svelte";
import Flag from "$lib/components/Flag.svelte";
import RaceIcon from "$lib/components/RaceIcon.svelte";
  import { statusStyle } from "$lib/status.js";
  import { raceRowClass } from "$lib/races.js";
  import PlayerDetail from "$lib/components/PlayerDetail.svelte";
  import BracketPreview from "$lib/components/BracketPreview.svelte";
  import { isRecentlyActive, activityLabel } from "$lib/players.js";
  import { formatInZone } from "$lib/datetime.js";
  import MatchTime from "$lib/components/MatchTime.svelte";
  import { coalescedRefresh } from "$lib/coalesced-refresh.js";
  import { tick } from "svelte";
  import * as Card from "$lib/components/ui/card/index.js";
  import * as Tabs from "$lib/components/ui/tabs/index.js";
  import * as Dialog from "$lib/components/ui/dialog/index.js";
  import { CalendarDate } from "@internationalized/date";

  import ChevronDownIcon from "@lucide/svelte/icons/chevron-down";
  import TrophyIcon from "@lucide/svelte/icons/trophy";
  import UserRoundIcon from "@lucide/svelte/icons/user";
  import UsersIcon from "@lucide/svelte/icons/users";
  import CalendarIcon from "@lucide/svelte/icons/calendar";
  import ClockIcon from "@lucide/svelte/icons/clock";
  import CheckIcon from "@lucide/svelte/icons/check";
  import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
  import PlayIcon from "@lucide/svelte/icons/play";
  import ShieldCheckIcon from "@lucide/svelte/icons/shield-check";
  import RefreshCwIcon from "@lucide/svelte/icons/refresh-cw";
  import TrashIcon from "@lucide/svelte/icons/trash-2";
  import CrownIcon from "@lucide/svelte/icons/crown";
  import DownloadIcon from "@lucide/svelte/icons/download";
  import UploadCloudIcon from "@lucide/svelte/icons/upload-cloud";
  import FileTextIcon from "@lucide/svelte/icons/file-text";
  import LinkIcon from "@lucide/svelte/icons/link";
  import UnlinkIcon from "@lucide/svelte/icons/unlink";
  import CastIcon from "@lucide/svelte/icons/cast";
  import XIcon from "@lucide/svelte/icons/x";
  import TrendingUpIcon from "@lucide/svelte/icons/trending-up";
  import ShuffleIcon from "@lucide/svelte/icons/shuffle";
  import MessageSquareIcon from "@lucide/svelte/icons/message-square";
  import ListOrderedIcon from "@lucide/svelte/icons/list-ordered";
  import CopyIcon from "@lucide/svelte/icons/copy";
  import SettingsIcon from "@lucide/svelte/icons/settings";
  import PlusIcon from "@lucide/svelte/icons/plus";
  import RadioIcon from "@lucide/svelte/icons/radio";
  import MicIcon from "@lucide/svelte/icons/mic";
  import HeadphonesIcon from "@lucide/svelte/icons/headphones";
  import Volume2Icon from "@lucide/svelte/icons/volume-2";
  import MonitorIcon from "@lucide/svelte/icons/monitor";
  import LayoutDashboardIcon from "@lucide/svelte/icons/layout-dashboard";
  import PencilIcon from "@lucide/svelte/icons/pencil";
  import ExternalLinkIcon from "@lucide/svelte/icons/external-link";

  let tid = $derived(page.params.id);
  // Organizer-only controls: hidden, never rendered, for non-organizers.
  let canManage = $derived(isOrganizer(userState.qqGroup));
  let tournament = $state(null);
  let totalRounds = $derived(maxRound(tournament?.matches || []));
  let matchOrder = $derived(buildMatchOrder(tournament?.matches || []));
  let allPlayers = $state([]);
  let playTimes = $state(null);
  let voteWeekOffset = $state(0);
  let loading = $state(true);
  let editingTitle = $state(false);
  let titleDraft = $state("");
  let savingTitle = $state(false);

  // Derived unregistered players list for quick registration select
  let unregisteredPlayers = $derived(
    allPlayers.filter(
      (ap) => !(tournament?.players || []).some((tp) => tp.id === ap.id),
    ),
  );
  let activeUnregistered = $derived(
    unregisteredPlayers.filter((p) => isRecentlyActive(p)),
  );
  let inactiveUnregistered = $derived(
    unregisteredPlayers.filter((p) => !isRecentlyActive(p)),
  );
  let selectedRegIds = $state([]);
  let lateEntryId = $state("");
  let lateEntryLoading = $state(false);
  let lateEntryOptions = $derived(
    [...activeUnregistered, ...inactiveUnregistered].map((p) => ({
      value: p.id,
      label: p.display_name || p.id,
    })),
  );
  let lateEntryLabel = $derived(
    lateEntryOptions.find((o) => o.value === lateEntryId)?.label ?? null,
  );

  function addRegChip(raw) {
    const id = String(raw || "").trim();
    if (!id) return;
    if (!selectedRegIds.includes(id)) {
      selectedRegIds = [...selectedRegIds, id];
    }
    regInput = "";
  }

  function removeRegChip(id) {
    selectedRegIds = selectedRegIds.filter((x) => x !== id);
  }

  // Replays integration states
  let showMatchDetailsDialog = $state(false);
  let matchReplays = $state([]);
  let loadingReplays = $state(false);
  let activeReplayTab = $state("overview"); // overview, build_order, curves, chat
  let selectedReplay = $state(null);
  let uploadingReplays = $state(false);

  // Player detail dialog (roster + bracket)
  let playerDetailOpen = $state(false);
  let playerDetailLoading = $state(false);
  let playerDetailPlayer = $state(null);
  let playerDetailCache = null;

  // Player Editing states
  let showPlayerEditDialog = $state(false);
  let editingPlayerId = $state("");
  let editPlayerNewId = $state("");
  let editPlayerFlag = $state("cn");
  let editPlayerTeam = $state("");
  let editPlayerBattleTags = $state({ cn: [], global: [] });
  let editPlayerLink = $state("");
  let editPlayerBnetIds = $state([]);
  let unmappedReplays = $state([]);
  let showUnmappedDialog = $state(false);
  let tempBnetMappings = $state({});
  let tempBnetTemporary = $state({});

  // Tournament-scoped account links (temporary / borrowed accounts)
  let showAccountsDialog = $state(false);
  let bulkAddOpen = $state(false);
  let obsOpen = $state(false);
  let accountsBusy = $state(false);
  let tournamentAccounts = $state([]);

  function parseBnetEntries(raw) {
    try {
      const arr = typeof raw === "string" ? JSON.parse(raw || "[]") : raw || [];
      return Array.isArray(arr)
        ? arr.map((b) => (typeof b === "string" ? { id: b, url: "" } : b))
        : [];
    } catch {
      return [];
    }
  }

  function globalEntryPayload(g) {
    const isStr = typeof g === "string";
    return {
      account_key: accountKey(g),
      name: (isStr ? g : g.id || "").trim(),
      url: (isStr ? "" : g.url) || "",
      toon_handle: (isStr ? "" : g.toon_handle) || "",
      region: (isStr ? null : g.region) ?? null,
      subregion: isStr ? null : g.subregion ?? null,
    };
  }

  async function loadTournamentAccounts() {
    try {
      tournamentAccounts = await API.getTournamentAccounts(tid);
    } catch (e) {
      toast.error("加载账号关联失败: " + e.message);
    }
  }

  async function refreshAccounts() {
    await loadTournamentAccounts();
    await load();
  }

  async function unlinkTournamentAccount(accountKey) {
    if (!confirm("解除该账号在本赛事的临时关联？（若该账号也不在该选手全局资料里，本届将退回按名字判断）")) return;
    try {
      accountsBusy = true;
      await API.unlinkTournamentAccount(tid, accountKey);
      toast.success("已解除临时关联");
      await refreshAccounts();
    } catch (e) {
      toast.error("解除关联失败: " + e.message);
    } finally {
      accountsBusy = false;
    }
  }

  async function removeGlobalAccount(playerId, g) {
    if (!confirm("从该选手的全局资料中移除该账号？所有赛事都会受影响。")) return;
    try {
      accountsBusy = true;
      const e = globalEntryPayload(g);
      await API.unlinkPlayerAccount(playerId, e.account_key, e.name);
      toast.success("已移除全局账号");
      await refreshAccounts();
    } catch (err) {
      toast.error("移除失败: " + err.message);
    } finally {
      accountsBusy = false;
    }
  }

  async function makeTemporary(playerId, g) {
    try {
      accountsBusy = true;
      const e = globalEntryPayload(g);
      await API.linkTournamentAccounts(tid, playerId, [e]);
      await API.unlinkPlayerAccount(playerId, e.account_key, e.name);
      toast.success("已转为临时（仅本赛事）");
      await refreshAccounts();
    } catch (err) {
      toast.error("操作失败: " + err.message);
    } finally {
      accountsBusy = false;
    }
  }

  async function makePermanent(playerId, s) {
    try {
      accountsBusy = true;
      await API.linkPlayerAccounts(playerId, [{
        account_key: s.account_key,
        name: s.account_name || s.account_key,
        url: s.url || "",
        toon_handle: s.toon_handle || "",
        region: s.region ?? null,
        subregion: s.subregion ?? null,
      }]);
      await API.unlinkTournamentAccount(tid, s.account_key);
      toast.success("已转为全局");
      await refreshAccounts();
    } catch (err) {
      toast.error("操作失败: " + err.message);
    } finally {
      accountsBusy = false;
    }
  }

  async function reparseAndBackfillAccounts() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      accountsBusy = true;
      toast.loading("正在重新解析并补充账号 URL...", { id: "acct-backfill" });
      const res = await API.reparseReplays(tid);
      toast.dismiss("acct-backfill");
      toast.success(`重新解析完成，补充/更新 ${res.accounts_updated ?? 0} 个账号关联`);
      if (res.conflicts?.length) {
        toast.warning(`有 ${res.conflicts.length} 个账号已属于其他选手，未自动关联`);
      }
      await refreshAccounts();
    } catch (e) {
      toast.dismiss("acct-backfill");
      toast.error("重新解析失败: " + e.message);
    } finally {
      accountsBusy = false;
    }
  }

  async function cleanupEmptyAccounts() {
    const ids = (tournament?.players || []).map((p) => p.id);
    if (ids.length === 0) return;
    if (!confirm("移除本赛事选手名下所有「无 URL」旧账号条目？（这些是补不出 URL 的历史名字）")) return;
    try {
      accountsBusy = true;
      const res = await API.cleanupEmptyAccounts(ids);
      toast.success(`已清理 ${res.removed ?? 0} 个无 URL 账号`);
      await refreshAccounts();
    } catch (e) {
      toast.error("清理失败: " + e.message);
    } finally {
      accountsBusy = false;
    }
  }

  let accountsByPlayer = $derived.by(() => {
    const map = {};
    for (const a of tournamentAccounts || []) {
      (map[a.player_id] = map[a.player_id] || []).push(a);
    }
    return map;
  });

  // Wiki generation states
  let showWikiDialog = $state(false);
  let generatedWikiText = $state("");
  let loadingWiki = $state(false);

  // Registration states
  let regInput = $state("");
  let seedOrder = $state([]);
  // Draw quality panel state (organizer-only).
  let seedQuality = $state(null);
  // What produced the current order: shown as the badge and set by every action.
  let sortBasis = $state("报名时间");
  let showDrawDialog = $state(false);
  let drawLoading = $state(false);
  let drawResult = $state(null);
  let drawVersions = $state([]);
  let adoptingVersion = $state(null);
  let adoptingSeed = $state(false);
  let obsIntroRound = $state(1);

  // Time voting states
  const today = new Date();
  let voteDate = $state(
    new CalendarDate(
      today.getFullYear(),
      today.getMonth() + 1,
      today.getDate(),
    ),
  );
  let voteTime = $state("20:00");

  const timeSlots = [
    "13:00",
    "13:30",
    "14:00",
    "14:30",
    "15:00",
    "15:30",
    "16:00",
    "16:30",
    "17:00",
    "17:30",
    "18:00",
    "18:30",
    "19:00",
    "19:30",
    "20:00",
    "20:30",
    "21:00",
    "21:30",
    "22:00",
    "22:30",
    "23:00",
    "23:30",
  ];

  // Modal for match results
  let showMatchDialog = $state(false);
  let selectedMatch = $state(null);
  let loserAdvances = $derived(Boolean(tournament?.loser_advances ?? 1));
  let bestOf = $derived(Math.max(1, Number(tournament?.best_of) || 1));
  let liquipediaUrl = $derived(
    `https://liquipedia.net/starcraft2/${liquipediaPagePath(tournament?.id, tournament?.name).replace(/ /g, "_")}`,
  );
  let bestOfTarget = $derived(Math.floor(bestOf / 2) + 1);
  let resultScore1 = $state(0);
  let resultScore2 = $state(0);
  let replayScore = $state(null);
  let replayScoreLoading = $state(false);
  let submittingResult = $state(false);
  let seriesScoreValid = $derived.by(() => {
    const s1 = Number(resultScore1) || 0;
    const s2 = Number(resultScore2) || 0;
    return (
      bestOf > 1 &&
      s1 >= 0 &&
      s2 >= 0 &&
      s1 !== s2 &&
      Math.max(s1, s2) === bestOfTarget &&
      Math.min(s1, s2) < bestOfTarget
    );
  });
  let scorePresets = $derived.by(() => {
    const target = bestOfTarget;
    const presets = [];
    for (let lose = 0; lose < target; lose += 1) presets.push([target, lose]);
    for (let lose = target - 1; lose >= 0; lose -= 1) presets.push([lose, target]);
    return presets;
  });
  let seriesOutcome = $derived.by(() => {
    const s1 = Number(resultScore1) || 0;
    const s2 = Number(resultScore2) || 0;
    if (s1 === s2) return { winner: null, advancer: null };
    const isPlayer1 = s1 > s2;
    const winner = isPlayer1 ? selectedMatch?.player1_id : selectedMatch?.player2_id;
    const advancer = loserAdvances
      ? isPlayer1
        ? selectedMatch?.player2_id
        : selectedMatch?.player1_id
      : winner;
    return { winner, advancer };
  });

  // Modal for selecting final time
  let showStatusTimeDialog = $state(false);
  let selectedFinalTime = $state("");

  // Next-match hand-off enforcement: force choosing the next live match, then auto-switch to ingame HUD
  let obsPreviewWidth = $state(0);
  let obsPreviewSource = $state("event");
  // Games per side for the live match: the two winner buttons cover the quick case, the
  // score row covers a series whose game count matters.
  let railScores = $state({});

  let autoHudActive = $state(false);
  let autoHudSeconds = $state(60);
  let autoHudTimer = null;
  const AUTO_HUD_DELAY = 60;
  const AUTO_HUD_EXTEND = 30;

  // "Going live" mode: only this browser forces the next-match flow, so other viewers are unaffected
  let streamMode = $state(
    typeof window !== "undefined" &&
      localStorage.getItem("suck_stream_mode") === "1",
  );
  // Non-streamers get a collapsed OBS control card; going live opens it.
  let obsPanel = $state(
    typeof window !== "undefined" &&
      localStorage.getItem("suck_stream_mode") === "1"
      ? "settings"
      : "",
  );
  let showStreamChecklist = $state(false);
  // The caster-owned overlay pointer behind /overlay?user=<id>.
  let broadcastBinding = $state(null);
  let streamChecks = $state({
    mic: false,
    voice: false,
    gameSound: false,
    gameScreen: false,
    overlay: false,
  });
  const STREAM_CHECKLIST_ITEMS = [
    { key: "mic", label: "麦克风", desc: "麦克风已连接，收音正常", icon: MicIcon },
    { key: "voice", label: "语音", desc: "语音 / 开黑频道已就绪", icon: HeadphonesIcon },
    { key: "gameSound", label: "游戏声音", desc: "游戏音效已进入 OBS 混音", icon: Volume2Icon },
    { key: "gameScreen", label: "游戏画面", desc: "游戏画面采集正常", icon: MonitorIcon },
    { key: "overlay", label: "Overlay", desc: "直播大屏叠加已设置完成", icon: LayoutDashboardIcon },
  ];
  let streamChecklistAllDone = $derived(
    STREAM_CHECKLIST_ITEMS.every((item) => streamChecks[item.key]),
  );

  function nextVoteOccurrence(weekday, hour, minute, now = new Date()) {
    const d = new Date(now);
    d.setHours(hour, minute, 0, 0);
    let delta = (weekday - d.getDay() + 7) % 7;
    if (delta === 0 && d.getTime() <= now.getTime()) delta = 7;
    d.setDate(d.getDate() + delta);
    return d;
  }

  function voteIso(d) {
    const pad = (n) => String(n).padStart(2, "0");
    // Minute precision, the same shape the API stores: seconds here used to key
    // 'the same slot twice and leave a duplicate chip next to the real one.
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  // Suggested slots are always visible; they double as quick vote buttons.
  // Everything the app recommends, four weeks out. Computed, never stored: nobody has
  // voted for these, they only exist to be clicked.
  let quickVoteOptions = $derived.by(() => {
    const fallback = [
      { weekday: 4, hour: 20, minute: 30 },
      { weekday: 6, hour: 20, minute: 30 },
      { weekday: 0, hour: 20, minute: 30 },
      { weekday: 6, hour: 15, minute: 0 },
      { weekday: 0, hour: 15, minute: 0 },
    ];
    const historical = (playTimes?.top_slots || []).slice(0, 3).map((slot) => {
      const [hour, minute] = String(slot.time).split(":").map(Number);
      return { weekday: slot.weekday, hour, minute };
    });
    const specs = [...historical, ...fallback];
    const now = new Date();
    const seen = new Set();
    const out = [];
    for (const spec of specs) {
      let anchor = now;
      for (let week = 0; week < 4; week += 1) {
        const date = nextVoteOccurrence(spec.weekday, spec.hour, spec.minute, anchor);
        const iso = voteIso(date);
        if (!seen.has(iso)) {
          seen.add(iso);
          out.push({ proposed_time: iso, suggested: true });
        }
        anchor = new Date(date.getTime() + 7 * 24 * 3600 * 1000);
      }
    }
    return out.sort((a, b) => a.proposed_time.localeCompare(b.proposed_time));
  });

  // Compute votes sorted chronologically by date; merge suggested zero-vote slots.
  let voteOptions = $derived.by(() => {
    const map = {};
    if (tournament?.votes) {
      for (const v of tournament.votes) {
        const t = String(v.proposed_time).slice(0, 16); // 2026-12-17T20:30
        if (!map[t]) map[t] = { proposed_time: t, count: 0, voters: [] };
        map[t].count++;
        map[t].voters.push(v);
      }
    }
    const suggested = new Set(quickVoteOptions.map((q) => q.proposed_time));
    for (const q of quickVoteOptions) {
      if (!map[q.proposed_time]) {
        map[q.proposed_time] = {
          proposed_time: q.proposed_time,
          count: 0,
          voters: [],
        };
      }
    }
    return Object.values(map)
      .map((opt) => ({ ...opt, suggested: suggested.has(opt.proposed_time) }))
      .sort((a, b) => a.proposed_time.localeCompare(b.proposed_time));
  });

  let pastVotes = $derived(
    (tournament?.votes || []).filter((vote) => {
      const time = new Date(vote.proposed_time).getTime();
      return Number.isFinite(time) && time < Date.now();
    }),
  );

  // The voting stage draws a calendar: the current week's Monday onward, 2 or 3 weeks
  // of it. Dates are handled as Beijing wall-clock strings, never through Date's
  // local timezone, because proposed_time already carries Beijing time.
  const votingToday = new Date(Date.now() + 8 * 3600 * 1000);
  let votingYear = $state(votingToday.getUTCFullYear());
  let votingMonth = $state(votingToday.getUTCMonth() + 1);

  function shiftVotingMonth(delta) {
    const next = new Date(Date.UTC(votingYear, votingMonth - 1 + delta, 1));
    votingYear = next.getUTCFullYear();
    votingMonth = next.getUTCMonth() + 1;
  }

  const votingMonthLabel = $derived(`${votingYear} 年 ${votingMonth} 月`);

  const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

  /** 12-26 → 周六, read off the date string so no timezone can shift it. */
  function weekdayLabel(iso) {
    return WEEKDAY_LABELS[new Date(`${iso}T00:00:00Z`).getUTCDay()];
  }

  // Clicking + opens this instead of a dialog: just the time grid, anchored to the cell.
  let quickPick = $state(null);
  let proposalDialogOpen = $state(false);

  function openQuickPick(event, iso) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 312; // w-72 plus the panel padding
    const height = 320;
    const x = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    // Below the cell when there is room, above it otherwise, never past the viewport.
    const below = rect.bottom + 6;
    const y = below + height <= window.innerHeight - 8
      ? below
      : Math.max(8, rect.top - height - 6);
    quickPick = { iso, x, y };
  }

  /** Picking a time votes for that slot in one step. */
  async function voteAt(iso, time) {
    const proposed = `${iso}T${time}`;
    const existing = voteOptions.find((opt) => opt.proposed_time === proposed);
    const mine = existing?.voters.some((voter) => voter.player_id === userState.id);
    quickPick = null;
    await toggleVoteOption(proposed, Boolean(mine));
  }

  /** Clicking a day + fills the proposal form below with that date. */
  function pickDayForVote(iso) {
    const [year, month, dayOfMonth] = iso.split("-").map(Number);
    voteDate = new CalendarDate(year, month, dayOfMonth);
    document
      .getElementById("vote-proposal")
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const votingDays = $derived.by(() => {
    const optionsByDate = new Map(groupedVoteDates.map((group) => [group.date, group.options]));
    const firstOfMonth = Date.UTC(votingYear, votingMonth - 1, 1);
    const leadingBlanks = (new Date(firstOfMonth).getUTCDay() || 7) - 1;
    const daysInMonth = new Date(Date.UTC(votingYear, votingMonth, 0)).getUTCDate();
    const todayUtc = Date.UTC(
      votingToday.getUTCFullYear(),
      votingToday.getUTCMonth(),
      votingToday.getUTCDate(),
    );
    const cells = Array.from({ length: leadingBlanks }, () => null);
    for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber += 1) {
      const stamp = Date.UTC(votingYear, votingMonth - 1, dayNumber);
      const iso = `${votingYear}-${String(votingMonth).padStart(2, "0")}-${String(dayNumber).padStart(2, "0")}`;
      cells.push({
        iso,
        day: dayNumber,
        isToday: stamp === todayUtc,
        past: stamp < todayUtc,
        options: optionsByDate.get(iso) || [],
      });
    }
    return cells;
  });

  // Group vote options by date for "Anime Schedule" layout
  let groupedVoteDates = $derived.by(() => {
    const datesMap = {};
    for (const opt of voteOptions) {
      const parts = opt.proposed_time.split("T");
      const dateStr = parts[0];
      const timeStr = parts[1] ? parts[1].substring(0, 5) : "00:00";

      if (!datesMap[dateStr]) {
        datesMap[dateStr] = {
          date: dateStr,
          formattedDate: formatDateHeader(dateStr),
          options: []
        };
      }
      datesMap[dateStr].options.push({
        ...opt,
        timeOnly: timeStr
      });
    }
    return Object.values(datesMap).sort((a, b) => a.date.localeCompare(b.date));
  });

  function formatDateHeader(dateStr) {
    try {
      const date = new Date(dateStr + "T00:00:00");
      if (isNaN(date.getTime())) return dateStr;
      const month = date.getMonth() + 1;
      const day = date.getDate();
      const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const weekday = weekdays[date.getDay()];
      return `${month}/${day} ${weekday}`;
    } catch (e) {
      return dateStr;
    }
  }

  function formatVoteTime(timeStr) {
    if (!timeStr) return "";
    try {
      const date = new Date(timeStr.replace(" ", "T"));
      if (isNaN(date.getTime())) return timeStr;

      const year = date.getFullYear();
      const month = String(date.getMonth() + 1).padStart(2, "0");
      const day = String(date.getDate()).padStart(2, "0");
      const hours = String(date.getHours()).padStart(2, "0");
      const minutes = String(date.getMinutes()).padStart(2, "0");

      const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
      const weekday = weekdays[date.getDay()];

      return `${year}-${month}-${day} (${weekday}) ${hours}:${minutes}`;
    } catch (e) {
      return timeStr;
    }
  }

  // Derived properties for stages
  let isRegistered = $derived(
    tournament?.players?.some((p) => p.id === userState.id),
  );

  // The active match only counts as live if it is still pending
  let liveActiveMatch = $derived.by(() => {
    const activeId = tournament?.active_match_id;
    if (!activeId) return null;
    const m = tournament?.matches?.find((x) => x.id === activeId);
    return m && m.status === "pending" ? m : null;
  });

  // Candidate matches the operator can hand off to
  let nextMatchCandidates = $derived.by(() => {
    if (!tournament?.matches?.length) return [];
    return recommendPendingMatches(tournament.matches, matchOrder);
  });

  // In "going live" mode, in progress with no live match => operator must choose the next match
  let needsNextMatch = $derived(
    streamMode &&
      tournament?.status === "in_progress" &&
      !liveActiveMatch &&
      nextMatchCandidates.length > 0,
  );

  function currentOverlayRound() {
    return (
      tournament?.overlay_round ||
      Math.max(...(tournament?.matches?.map((m) => m.round) || [1]))
    );
  }

  function clearAutoHudTimer() {
    if (autoHudTimer) {
      clearInterval(autoHudTimer);
      autoHudTimer = null;
    }
    autoHudActive = false;
  }

  async function switchOverlayToHud() {
    // Clicking 立即切换 has to stop the countdown too: the interval kept running, so the
    // banner stayed on screen counting down at a scene that was already live.
    clearAutoHudTimer();
    try {
      await API.setOverlayState(tid, "ingame", currentOverlayRound());
      toast.success("已自动切换大屏到游戏内 HUD 场景");
    } catch (e) {
      toast.error("自动切换大屏场景失败: " + e.message);
    }
  }

  // Keep showing the bracket while waiting for the game to start
  async function showHybridScene() {
    try {
      await API.setOverlayState(tid, "hybrid", currentOverlayRound());
    } catch (e) {
      toast.error("切换大屏到场间场景失败: " + e.message);
    }
  }

  function startAutoHudCountdown() {
    clearAutoHudTimer();
    autoHudSeconds = AUTO_HUD_DELAY;
    autoHudActive = true;
    autoHudTimer = setInterval(() => {
      autoHudSeconds -= 1;
      if (autoHudSeconds <= 0) {
        clearAutoHudTimer();
        switchOverlayToHud();
      }
    }, 1000);
  }

  function postponeAutoHud() {
    if (!autoHudActive) return;
    autoHudSeconds += AUTO_HUD_EXTEND;
    toast.info(`已延后 ${AUTO_HUD_EXTEND} 秒切换到大屏 HUD`);
  }

  async function recordRailScore(match) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const entry = railScores[match.id] || {};
    const score1 = Number(entry.a);
    const score2 = Number(entry.b);
    if (!Number.isFinite(score1) || !Number.isFinite(score2)) {
      return toast.error("请填两边的局分");
    }
    if (score1 === score2) return toast.error("比分不能相同");
    if (bestOf > 1 && Math.max(score1, score2) < bestOfTarget) {
      return toast.error(`BO${bestOf} 需要一方先到 ${bestOfTarget} 局`);
    }
    try {
      await API.submitResult(tid, match.id, score1, score2);
      toast.success(`已记录比分 ${score1}:${score2}`);
      railScores = { ...railScores, [match.id]: { a: "", b: "" } };
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function recordRailWinner(match, winnerId) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const isPlayer1 = winnerId === match.player1_id;
    try {
      await API.submitResult(tid, match.id, isPlayer1 ? 1 : 0, isPlayer1 ? 0 : 1);
      toast.success(`已判定 ${playerName(winnerId)} 获胜`);
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function chooseNextMatch(matchId) {
    try {
      // Keep the bracket on screen first, then mark the match live so the overlay never flashes ingame
      await showHybridScene();
      await API.setActiveMatch(tid, matchId);
      if (streamMode) {
        try {
          broadcastBinding = await updateBroadcastMatch(matchId);
        } catch (bindErr) {
          toast.error("更新固定直播链接失败: " + bindErr.message);
        }
      }
      toast.success("已选择当前直播对局，倒计时结束后切换到大屏游戏内 HUD");
      startAutoHudCountdown();
      await load();
    } catch (e) {
      toast.error("选择直播对局失败: " + e.message);
    }
  }

  function requestStreamMode() {
    streamChecks = {
      mic: false,
      voice: false,
      gameSound: false,
      gameScreen: false,
      overlay: false,
    };
    showStreamChecklist = true;
  }

  async function confirmStreamMode() {
    if (!streamChecklistAllDone) return;
    streamMode = true;
    obsPanel = "settings";
    if (typeof window !== "undefined") {
      localStorage.setItem("suck_stream_mode", "1");
    }
    showStreamChecklist = false;
    toast.success("已激活直播状态，将强制选择下一场直播对局");
    await bindBroadcast(tournament?.active_match_id || null);
  }

  // Point the caster-owned /overlay?user=<id> link at this tournament. Going
  // live on another event later just rewrites the same row, so OBS never changes.
  async function bindBroadcast(matchId) {
    if (!userState.id || !userState.qqGroup) {
      toast.error("绑定固定直播链接需要先设置选手 ID 与 QQ 群号");
      return;
    }
    try {
      broadcastBinding = await startBroadcast({ tournamentId: tid, matchId });
      toast.success(`固定直播链接已指向本场赛事（主播 ${userState.id}）`);
    } catch (e) {
      broadcastBinding = null;
      toast.error("绑定固定直播链接失败: " + e.message);
    }
  }

  function disableStreamMode() {
    streamMode = false;
    obsPanel = "";
    if (typeof window !== "undefined") {
      localStorage.setItem("suck_stream_mode", "0");
    }
    clearAutoHudTimer();
    toast.info("已结束直播状态");
    // Clear the caster pointer so the fixed overlay URL drops back to standby
    // instead of leaving the last event on air.
    endBroadcast()
      .then(() => {
        broadcastBinding = null;
      })
      .catch((e) => toast.error("结束固定直播链接失败: " + e.message));
  }

  // A hand-off no longer opens a blocking dialog: the operator picks from the side rail.
  $effect(() => {
    if (needsNextMatch) clearAutoHudTimer();
  });

  // Clean up the countdown timer when leaving the page
  $effect(() => () => clearAutoHudTimer());

  onMount(load);

  // Restore the caster binding chip after a reload; the pointer lives server-side.
  onMount(() => {
    if (!hasStreamKey() || !userState.id) return;
    API.getMyBroadcast()
      .then((binding) => {
        if (binding && binding.player_id === userState.id) broadcastBinding = binding;
      })
      .catch(() => {});
  });

  let eventSource = null;
  $effect(() => {
    if (!tid) return;
    const id = tid;
    const refresh = coalescedRefresh(async () => {
      const updated = await API.getTournament(id);
      if (id !== tid) return; // route moved to another event meanwhile
      tournament = updated;
      initializeSeedOrder();
    });
    const es = new EventSource(`/api/tournaments/${id}/stream`);
    eventSource = es;

    es.onmessage = (event) => {
      try {
        JSON.parse(event.data); // malformed messages are skipped
      } catch (e) {
        console.error("解析实时事件失败", e);
        return;
      }
      refresh();
    };

    es.onerror = (e) => {
      console.warn("实时推送连接发生错误，正在尝试重连...", e);
    };

    return () => {
      es.close();
      refresh.stop();
    };
  });

  let loadedTournamentId = null;

  async function load() {
    // Only show the full-page loading state on the first load (or when the
    // route switches to another tournament). Refreshes after a vote,
    // registration or SSE event must keep the page mounted.
    const isInitial = !tournament || loadedTournamentId !== tid;
    if (isInitial) loading = true;
    try {
      tournament = await API.getTournament(tid);
      loadedTournamentId = tid;
      if (isInitial && !playTimes) {
        API.getPlayTimes()
          .then((times) => (playTimes = times))
          .catch((e) => console.warn("load play times failed:", e));
      }
      allPlayers = await API.listPlayers();
      initializeSeedOrder();

      if (tournament?.matches?.length) {
        obsIntroRound = Math.max(...tournament.matches.map((m) => m.round));
      }

      // Preview only. Generating the bracket is a write (it deletes every existing
      // match first), so it must not happen on a plain page load: a guest used to
      // fire it, get a 403 and leave a console error, and an organizer regenerated
      // the whole bracket every time they opened the page.
      const canWrite = Boolean(userState.qqGroup && userState.id);
      if (
        canWrite &&
        tournament.status === "registration" &&
        (tournament.players?.length || 0) >= 2 &&
        !tournament.matches?.length
      ) {
        const matches = await API.generateBracket(tid);
        tournament = { ...tournament, matches };
        if (matches?.length) {
          obsIntroRound = Math.max(...matches.map((m) => m.round));
        }
      }
    } catch (e) {
      toast.error("加载赛事详情失败: " + e.message);
    } finally {
      if (isInitial) loading = false;
    }
  }

  function initializeSeedOrder() {
    if (!tournament?.players) return;
    const sortedPlayers = [...tournament.players].sort((a, b) => {
      const aSeed = a.seed !== null && a.seed !== undefined ? a.seed : 999999;
      const bSeed = b.seed !== null && b.seed !== undefined ? b.seed : 999999;
      if (aSeed !== bSeed) return aSeed - bSeed;
      return new Date(a.registered_at) - new Date(b.registered_at);
    });
    seedOrder = sortedPlayers.map((p) => p.id);
    sortBasis = detectBasis();
  }

  /** Country code to flag emoji; unknown codes render nothing. */
  /** The races to draw for a player: the cached order, or the single value as a fallback. */
  function racesOfPlayer(player) {
    const order = Array.isArray(player?.race_order) ? player.race_order : [];
    const list = order.filter((race) => ["T", "P", "Z", "R"].includes(race));
    if (list.length) return list;
    const single = player?.main_race || player?.race || "";
    return ["T", "P", "Z", "R"].includes(single) ? [single] : [];
  }

  /** Which order is the field in right now? Derived, so the badge cannot lie. */
  function detectBasis() {
    if (seedOrder.length < 2) return "报名时间";
    const byId = new Map((tournament?.players || []).map((p) => [p.id, p]));
    const mmr = (id) => byId.get(id)?.ladder_mmr ?? 3000;
    const at = (id) => Date.parse(byId.get(id)?.registered_at ?? "") || 0;
    const same = (cmp) => {
      const expected = [...seedOrder].sort(cmp);
      return expected.every((id, index) => id === seedOrder[index]);
    };
    if (same((a, b) => at(a) - at(b))) return "报名时间";
    if (same((a, b) => mmr(b) - mmr(a))) return "MMR 正序";
    if (same((a, b) => mmr(a) - mmr(b))) return "MMR 倒序";
    return "手动";
  }

  async function changeStatus(status) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      tournament = await API.updateStatus(tid, status);
      toast.success(`赛事状态已切换至: ${statusLabel(status)}`);
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function startTitleEdit() {
    titleDraft = tournament?.name || "";
    editingTitle = true;
  }

  async function saveTitle() {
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

  async function confirmEndVoting() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedFinalTime.trim()) {
      return toast.error("请选择或输入确定的比赛时间");
    }
    try {
      const res = await API.updateStatus(
        tid,
        "registration",
        selectedFinalTime.trim(),
      );
      tournament = res;
      const autoCount = res.auto_registered?.length || 0;
      toast.success(
        `赛事已开启报名，比赛时间已定为: ${selectedFinalTime}` +
          (autoCount > 0 ? `，已自动报名 ${autoCount} 名投票选手` : ""),
      );
      showStatusTimeDialog = false;
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // Registration
  async function doRegister() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const id = userState.id;
    if (!id) return toast.error("请输入选手 ID");
    try {
      const players = await API.register(tid, id);
      tournament = { ...tournament, players };
      toast.success(`选手 ${id} 报名成功`);
      await load();

      // Auto-update bracket preview
      if (tournament.players?.length >= 2) {
        const matches = await API.generateBracket(tid);
        tournament = { ...tournament, matches };
      }
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function submitRegChips() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const pending = regInput.trim();
    const ids = [...selectedRegIds];
    if (pending && !ids.includes(pending)) ids.push(pending);
    if (ids.length === 0) return toast.error("请先添加选手 ID");

    let ok = 0;
    const failed = [];
    const errors = [];
    for (const id of ids) {
      try {
        await API.register(tid, id);
        ok += 1;
      } catch (e) {
        failed.push(id);
        errors.push(`${id}: ${e.message}`);
      }
    }
    regInput = "";
    selectedRegIds = failed;
    await load();
    if ((tournament.players?.length || 0) >= 2) {
      try {
        const matches = await API.generateBracket(tid);
        tournament = { ...tournament, matches };
      } catch (e) {
        console.warn("bracket regeneration failed:", e);
      }
    }
    if (ok > 0) toast.success(`已报名 ${ok} 人`);
    // "Already registered" is not a failure of the batch: it means that id is
    // already in, and the four hundred and ninth toast helps nobody.
    const already = errors.filter((line) => /Already registered/i.test(line)).length;
    const real = errors.length - already;
    if (already > 0 && real === 0) {
      toast.info(`${already} 人已在报名名单中，无需重复添加`);
    } else if (real > 0) {
      toast.error(errors.find((line) => !/Already registered/i.test(line)));
    }
  }

  async function doUnregister(pid) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      await API.unregister(tid, pid);
      // The registration form keeps pending ids as chips; a player who is no longer
      // registered must not stay selected, or the next press registers them again.
      selectedRegIds = selectedRegIds.filter((value) => value !== pid);
      if (regInput.trim() === pid) regInput = '';
      toast.success(`选手 ${pid} 已取消报名`);
      await load();

      // Auto-update bracket preview
      if (tournament.players?.length >= 2) {
        const matches = await API.generateBracket(tid);
        tournament = { ...tournament, matches };
      } else {
        tournament = { ...tournament, matches: [] };
      }
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function submitLateEntry() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const id = lateEntryId.trim();
    if (!id) return toast.error("请输入选手 ID");
    lateEntryLoading = true;
    try {
      await API.lateEntry(tid, id);
      lateEntryId = "";
      await load();
      toast.success(`选手 ${id} 已中途加入对阵`);
    } catch (e) {
      toast.error(e.message);
    } finally {
      lateEntryLoading = false;
    }
  }

  // Seeding setup
  // Re-draw now and stay on the automatic mode: the same draw a registration
  // would produce for this entry list, applied on demand.
  /** 完全随机: 不按分数分段，也不保留头尾。 */
  async function shuffleRandom() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      await API.randomizeSeeds(tid, { pure: true });
      sortBasis = "随机";
      await load();
      await refreshSeedQuality();
      toast.success("已完全随机打乱种子");
    } catch (e) {
      toast.error("随机失败: " + e.message);
    }
  }

  async function autoOptimize() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const before = seedOrder.join("|");
    try {
      await API.drawSeeds(tid);
      sortBasis = "择优";
      await load();
      await refreshSeedQuality();
      const score = seedQuality?.current?.score;
      const unchanged = seedOrder.join("|") === before;
      const suffix = score == null ? "" : `（评分 ${score.toFixed(1)}）`;
      toast.success(
        unchanged
          ? `当前名单已经是评分最高的抽签${suffix}`
          : `已按评分重新抽签${suffix}，报名时会继续自动抽签`,
      );
    } catch (e) {
      toast.error("自动优化失败: " + e.message);
    }
  }

  const DRAW_ATTEMPTS = 200;
  const DRAW_KEEP = 8;

  // Score line under the seed-mode badge. Failure is silent: the line simply
  // does not render.
  let qualityInFlight = null;
  /** One request at a time: the page used to fire a dozen of these per load. */
  async function refreshSeedQuality() {
    if (qualityInFlight) return qualityInFlight;
    qualityInFlight = (async () => {
      try {
        seedQuality = await API.seedQuality(tid);
      } catch {
        seedQuality = null;
      } finally {
        qualityInFlight = null;
      }
    })();
    return qualityInFlight;
  }

  // Same window as the seeding panel: it only renders while the status is
  // "registration", so only then is the quality request worth making.
  $effect(() => {
    if (
      !canManage ||
      tournament?.status !== "registration" ||
      (tournament?.players?.length || 0) < 2
    ) {
      seedQuality = null;
      return;
    }
    refreshSeedQuality();
  });

  async function openDrawDialog() {
    showDrawDialog = true;
    await runDraw();
  }

  async function runDraw() {
    drawLoading = true;
    try {
      // The server sizes the sample to the field (candidateAttemptsFor); sending a
      // fixed 200 here would overrule that.
      drawResult = await API.drawCandidates(tid, { keep: DRAW_KEEP });
      await loadDrawVersions();
    } catch (e) {
      drawResult = null;
      toast.error("抽签失败: " + e.message);
    } finally {
      drawLoading = false;
    }
  }

  async function loadDrawVersions() {
    try {
      const res = await API.listDrawVersions(tid, 20);
      drawVersions = res?.versions || [];
    } catch (_) {
      drawVersions = [];
    }
  }

  async function adoptVersion(version) {
    if (["in_progress", "completed"].includes(tournament.status)) {
      toast.error("已经开赛，不能再换签");
      return;
    }
    if (adoptingVersion) return;
    adoptingVersion = version.id;
    try {
      await API.adoptDrawVersion(tid, version.id);
      const matches = await API.generateBracket(tid);
      tournament = { ...tournament, matches };
      await load();
      await loadDrawVersions();
      await refreshSeedQuality();
      toast.success("已采纳历史版本 #" + version.id);
      showDrawDialog = false;
    } catch (e) {
      toast.error("采纳失败: " + e.message);
    } finally {
      adoptingVersion = null;
    }
  }

  async function adoptCandidate(candidate) {
    // generateBracket deletes every match of the tournament first, so a draw
    // adopted after the start would wipe the played bracket.
    if (["in_progress", "completed"].includes(tournament.status)) {
      toast.error("已经开赛，不能再重新抽签");
      return;
    }
    if (adoptingSeed) return;
    adoptingSeed = true;
    try {
      await API.setSeeds(tid, candidate.seedOrder);
      const matches = await API.generateBracket(tid);
      tournament = { ...tournament, matches };
      await load();
      await refreshSeedQuality();
      toast.success(`已采用评分 ${candidate.score.toFixed(1)} 的签`);
      showDrawDialog = false;
    } catch (e) {
      toast.error("采用签失败: " + e.message);
    } finally {
      adoptingSeed = false;
    }
  }

  function gapLabel(value) {
    return value == null ? "—" : `${value.toFixed(0)} 分`;
  }


  function candidatePlayer(pid) {
    if (!pid) return { name: "轮空", mmr: null };
    const p = tournament?.players?.find((x) => x.id === pid);
    return { name: p?.display_name || pid, mmr: p?.ladder_mmr ?? 3000 };
  }


  // The likely final pair plus its historical head-to-head: an MMR coin flip
  // between two players whose past record is 4:0 is not a coin flip.
  function finalPairingLine(pairing) {
    if (!pairing) return null;
    const a = candidatePlayer(pairing.a);
    const b = candidatePlayer(pairing.b);
    const wins = pairing.headToHead?.wins;
    if (!wins) return `决赛预估  ${a.name} vs ${b.name}`;
    return `决赛预估  ${a.name} vs ${b.name} · 交手 ${wins[pairing.a] ?? 0}:${wins[pairing.b] ?? 0}`;
  }

  // Local re-ordering of the seed list: write the new order, then reload so
  // the panel picks up server-side seed numbers and the bracket follows.
  async function sortSeeds(mode) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const byId = new Map((tournament?.players || []).map((p) => [p.id, p]));
    const registeredAt = (id) => {
      const at = Date.parse(byId.get(id)?.registered_at ?? "");
      return Number.isFinite(at) ? at : Number.POSITIVE_INFINITY;
    };
    const mmr = (id) => byId.get(id)?.ladder_mmr ?? 3000;
    const games = (id) => byId.get(id)?.ladder_games ?? 0;
    const next = [...seedOrder].sort((a, b) => {
      if (mode === "registered") return registeredAt(a) - registeredAt(b);
      const byMmr = mode === "mmr-desc" ? mmr(b) - mmr(a) : mmr(a) - mmr(b);
      return byMmr !== 0 ? byMmr : games(b) - games(a);
    });
    seedOrder = next;
    sortBasis =
      mode === "registered" ? "报名时间" : mode === "mmr-desc" ? "MMR 正序" : "MMR 倒序";
    try {
      await API.setSeeds(tid, seedOrder);
      await load();
      toast.success(
        mode === "registered"
          ? "已按报名时间重排种子（早报名在前）"
          : mode === "mmr-desc"
            ? "已按 MMR 降序重排种子"
            : "已按 MMR 升序重排种子",
      );
    } catch (e) {
      toast.error("保存种子排序失败: " + e.message);
    }
  }

  function registeredLabel(iso) {
    const at = new Date(iso ?? "");
    return Number.isNaN(at.getTime()) ? null : formatInZone(at);
  }

  // Pointer-driven sorting. The HTML5 drag ghost cannot be confined to the list and
  // hangs below the cursor, so the row itself follows the pointer with a transform
  // while its neighbours slide aside; the order is written on release.
  let dragIndex = $state(null);
  let dragOffset = $state(0);
  let dragTarget = $state(null);
  let dragRowHeight = 60;
  let dragPointerStart = 0;
  // While the final order is applied the rows must snap, not glide: animating from the
  // dragged offsets to zero made everything visibly move a second time on release.
  let seedSettling = $state(false);

  // Touch drags fight the page scroll, so the gesture is explicit: the grip starts
  // a drag immediately, the rest of the row needs a short hold (moving first means
  // the user is scrolling, and the drag is cancelled).
  const LONG_PRESS_MS = 380;
  let longPressTimer = null;
  let pendingDrag = null;
  let dragListEl = null;
  let autoScrollFrame = 0;
  let autoScrollSpeed = 0;
  // How far the list has scrolled under the finger; the index follows the row, so it
  // has to be added back when the offset is turned into a target position.
  let dragRowTop = 0;
  let dragGrabDy = 0;
  let dragBaseTop = 0;

  function cancelPendingDrag() {
    if (longPressTimer) clearTimeout(longPressTimer);
    longPressTimer = null;
    pendingDrag = null;
  }

  function beginDrag(event, index, row) {
    dragIndex = index;
    dragOffset = 0;
    dragTarget = index;
    dragPointerStart = event.clientY;
    dragRowHeight = (row.offsetHeight || 56) + 6;
    row.setPointerCapture?.(event.pointerId);
    dragListEl = row.closest("div.max-h-75");
    // Everything below is measured in the list's content coordinates, so scrolling the
    // list never drifts the row and dragging back is symmetrical. offsetTop is relative
    // to offsetParent, which is not the list here, so the tops come from rects.
    const listRect = dragListEl?.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    const firstRect = dragListEl?.firstElementChild?.getBoundingClientRect();
    dragRowTop = listRect ? rowRect.top - listRect.top + dragListEl.scrollTop : 0;
    dragBaseTop = listRect && firstRect ? firstRect.top - listRect.top + dragListEl.scrollTop : 0;
    dragGrabDy = event.clientY - rowRect.top;
    // Nothing else may scroll while a row is being moved. touch-action alone does not
    // help once the gesture belongs to the scroller, so the move events are swallowed
    // by a non-passive listener for the duration of the drag.
    document.body.style.overflow = "hidden";
    document.body.style.touchAction = "none";
    if (dragListEl) dragListEl.style.touchAction = "none";
    window.addEventListener("touchmove", blockTouchScroll, { passive: false });
  }

  function blockTouchScroll(event) {
    if (dragIndex == null) return;
    event.preventDefault();
  }

  function seedPointerDown(event, index) {
    if (event.button !== 0) return;
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const row = event.currentTarget;
    const fromGrip = Boolean(event.target.closest?.("[data-drag-grip]"));
    // A mouse drags by the grip only: starting from anywhere on the row meant the row
    // captured the pointer before its own gear and trash buttons ever saw a click.
    if (fromGrip) {
      beginDrag(event, index, row);
      return;
    }
    if (event.pointerType === "mouse") return;
    pendingDrag = { index, row, pointerId: event.pointerId, startY: event.clientY };
    longPressTimer = setTimeout(() => {
      if (!pendingDrag) return;
      beginDrag({ clientY: pendingDrag.startY, pointerId: pendingDrag.pointerId }, pendingDrag.index, pendingDrag.row);
      pendingDrag = null;
      longPressTimer = null;
    }, LONG_PRESS_MS);
  }

  function stopDragList() {
    document.body.style.overflow = "";
    document.body.style.touchAction = "";
    if (dragListEl) dragListEl.style.touchAction = "";
    window.removeEventListener("touchmove", blockTouchScroll);
    dragListEl = null;
    if (autoScrollFrame) cancelAnimationFrame(autoScrollFrame);
    autoScrollFrame = 0;
    autoScrollSpeed = 0;
  }

  /** Near the top or bottom of the list, keep the list moving with the finger. */
  function autoScrollTick(pointerY) {
    if (!dragListEl) return;
    const box = dragListEl.getBoundingClientRect();
    const edge = 56;
    // No scroll room means no auto-scroll: it used to keep adding to dragOffset and
    // walked the row off the top of the list.
    const canScroll = dragListEl.scrollHeight > dragListEl.clientHeight + 1;
    if (!canScroll) {
      if (autoScrollFrame) cancelAnimationFrame(autoScrollFrame);
      autoScrollFrame = 0;
      autoScrollSpeed = 0;
      return;
    }
    let speed = 0;
    if (pointerY < box.top + edge) speed = -Math.ceil((box.top + edge - pointerY) / 6);
    else if (pointerY > box.bottom - edge) speed = Math.ceil((pointerY - (box.bottom - edge)) / 6);
    autoScrollSpeed = Math.max(-18, Math.min(18, speed));
    if (!autoScrollSpeed) {
      if (autoScrollFrame) cancelAnimationFrame(autoScrollFrame);
      autoScrollFrame = 0;
      return;
    }
    if (autoScrollFrame) return;
    const step = () => {
      if (!dragListEl || !autoScrollSpeed) { autoScrollFrame = 0; return; }
      dragListEl.scrollTop += autoScrollSpeed;
      if (lastPointerY != null) applyPointer(lastPointerY);
      autoScrollFrame = requestAnimationFrame(step);
    };
    autoScrollFrame = requestAnimationFrame(step);
  }

  let lastPointerY = null;

  /**
   * Turn the pointer into a row position. contentY uses the list's own scrollTop, so
   * the same finger height always maps to the same row whether or not the list has
   * scrolled - dragging back up undoes dragging down immediately.
   */
  function applyPointer(pointerY) {
    if (!dragListEl || dragIndex == null) return;
    lastPointerY = pointerY;
    const box = dragListEl.getBoundingClientRect();
    const contentY = pointerY - box.top + dragListEl.scrollTop;
    const slot = Math.round((contentY - dragGrabDy - dragBaseTop) / dragRowHeight);
    dragTarget = Math.max(0, Math.min(seedOrder.length - 1, slot));
    // Snap rather than follow the finger: the slot is computed from the pointer every
    // time, so reversing is instant, and the row can never leave the list.
    dragOffset = (dragTarget - dragIndex) * dragRowHeight;
  }

  function seedPointerMove(event) {
    if (dragIndex == null) {
      // Moving before the hold completes means the user wants to scroll.
      if (pendingDrag && Math.abs(event.clientY - pendingDrag.startY) > 10) cancelPendingDrag();
      return;
    }
    applyPointer(event.clientY);
    autoScrollTick(event.clientY);
  }

  function seedRowShift(index) {
    if (dragIndex == null || dragTarget == null || index === dragIndex) return 0;
    if (dragIndex < dragTarget && index > dragIndex && index <= dragTarget) return -dragRowHeight;
    if (dragIndex > dragTarget && index >= dragTarget && index < dragIndex) return dragRowHeight;
    return 0;
  }

  async function seedPointerUp() {
    cancelPendingDrag();
    stopDragList();
    if (dragIndex == null) return;
    const from = dragIndex;
    const to = dragTarget;
    if (from === to || to == null) {
      dragIndex = null;
      dragTarget = null;
      dragOffset = 0;
      return;
    }
    const next = [...seedOrder];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    // FLIP: remember where every row sat on screen, reorder for real, then put each row
    // back where it was and let it glide to its new place. Snapping instead is what made
    // the list look like it moved a second time.
    // Measure while the drag transforms are still applied, otherwise the frame the
    // browser has not painted yet is measured and everything jitters by one row.
    const rowsBefore = [...document.querySelectorAll('[data-seed-pid]')];
    const topBefore = new Map(
      rowsBefore.map((element) => [element.dataset.seedPid, Math.round(element.getBoundingClientRect().top)]),
    );
    seedSettling = true;
    dragIndex = null;
    dragTarget = null;
    dragOffset = 0;
    seedOrder = next;
    await tick();
    const settlingRows = [];
    for (const element of document.querySelectorAll('[data-seed-pid]')) {
      // Integer translate only: fractional offsets make the text render blurry.
      const delta = Math.round((topBefore.get(element.dataset.seedPid) ?? 0) - element.getBoundingClientRect().top);
      if (!delta) continue;
      element.style.transition = 'none';
      element.style.transform = `translateY(${delta}px)`;
      settlingRows.push(element);
    }
    if (!settlingRows.length) {
      seedSettling = false;
      await persistSeedOrder();
      return;
    }
    requestAnimationFrame(() => {
      for (const element of settlingRows) {
        element.style.transition = 'transform 180ms ease-out';
        element.style.transform = 'translateY(0px)';
      }
      seedSettling = false;
    });
    await persistSeedOrder();
  }

  /** Bracket drag: swap two players outright (the list drag inserts instead). */
  async function swapSeedsById(a, b) {
    const from = seedOrder.indexOf(a);
    const to = seedOrder.indexOf(b);
    if (from < 0 || to < 0 || from === to) return;
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (["in_progress", "completed"].includes(tournament.status)) {
      toast.error("已经开赛，不能再换签");
      return;
    }
    const next = [...seedOrder];
    [next[from], next[to]] = [next[to], next[from]];
    seedOrder = next;
    try {
      await API.setSeeds(tid, seedOrder);
      await load();
      await refreshSeedQuality();
      toast.success("已换位");
    } catch (e) {
      toast.error("换位失败: " + e.message);
    }
  }

  async function persistSeedOrder() {
    try {
      await API.setSeeds(tid, seedOrder);
      await load();
      await refreshSeedQuality();
    } catch (e) {
      toast.error("保存种子排序失败: " + e.message);
    }
  }

  /** Kept for callers that still move one place at a time (arrow buttons). */
  async function moveSeedTo(from, to) {
    if (from == null || to == null || from === to) return;
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const next = [...seedOrder];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    seedOrder = next;
    try {
      await API.setSeeds(tid, seedOrder);
      await load();
    } catch (e) {
      toast.error("保存种子排序失败: " + e.message);
    }
  }

  async function moveSeed(idx, dir) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const target = idx + dir;
    if (target < 0 || target >= seedOrder.length) return;
    [seedOrder[idx], seedOrder[target]] = [seedOrder[target], seedOrder[idx]];
    seedOrder = [...seedOrder];

    try {
      await API.setSeeds(tid, seedOrder);
      // Reload so the seed panel keeps the ladder MMR/tier fields and the preview
      // stays in sync with the server-side seed order.
      await load();
    } catch (e) {
      toast.error("保存种子排序失败: " + e.message);
    }
  }

  // Bracket generation
  async function doGenerateBracket() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      const matches = await API.generateBracket(tid);
      tournament = { ...tournament, matches };
      toast.success("单淘汰 Bracket 已成功生成！");
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // Match report modal triggers
  function prepareResultInputs(match) {
    resultScore1 = Number(match?.score1) || 0;
    resultScore2 = Number(match?.score2) || 0;
    replayScore = null;
  }

  function openMatchReport(match) {
    selectedMatch = match;
    prepareResultInputs(match);
    showMatchDialog = true;
  }

  async function openMatchDetails(match) {
    selectedMatch = match;
    if (match.status === "pending" && tournament.status !== "completed") {
      prepareResultInputs(match);
      showMatchDialog = true;
    } else {
      showMatchDetailsDialog = true;
      await loadReplaysForMatch(match.id);
    }
  }

  async function loadReplaysForMatch(matchId) {
    loadingReplays = true;
    try {
      matchReplays = await API.getReplays(matchId);
      if (matchReplays.length > 0) {
        selectedReplay = matchReplays[0];
      } else {
        selectedReplay = null;
      }
    } catch (e) {
      toast.error("加载录像数据失败: " + e.message);
    }
    loadingReplays = false;
  }

  async function uploadFileList(files) {
    uploadingReplays = true;
    const list = [];

    const readAsBase64 = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result.split(",")[1]);
        reader.onerror = (err) => reject(err);
        reader.readAsDataURL(file);
      });

    try {
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".sc2replay")) {
          toast.error(`文件 ${file.name} 格式不正确，必须为 .SC2Replay`);
          continue;
        }
        const base64 = await readAsBase64(file);
        list.push({ filename: file.name, content: base64 });
      }

      if (list.length === 0) {
        uploadingReplays = false;
        return;
      }

      const res = await API.uploadReplays(
        selectedMatch.id,
        list,
        userState.qqGroup,
      );

      const successCount = res.results.filter(
        (r) => r.status === "success",
      ).length;
      const failCount = res.results.length - successCount;

      if (successCount > 0) {
        toast.success(`成功上传并解析 ${successCount} 个录像文件！`);
      }
      if (failCount > 0) {
        const errors = res.results
          .filter((r) => r.status === "error")
          .map((r) => `${r.filename}: ${r.error}`)
          .join("\n");
        toast.error(`有 ${failCount} 个录像上传失败：\n${errors}`);
      }

      await loadReplaysForMatch(selectedMatch.id);
    } catch (e) {
      toast.error("上传录像失败: " + e.message);
    } finally {
      uploadingReplays = false;
    }
  }

  async function handleFileUpload(event) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;
    const files = event.target.files;
    if (!files || files.length === 0) return;
    await uploadFileList(files);
    event.target.value = "";
  }

  async function handleBatchUpload(event) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    const files = event.target.files;
    if (!files || files.length === 0) return;

    toast.loading("正在解析并自动匹配录像...", { id: "batch-upload" });

    const list = [];
    const readAsBase64 = (file) =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(e.target.result.split(",")[1]);
        reader.onerror = (err) => reject(err);
        reader.readAsDataURL(file);
      });

    try {
      for (const file of files) {
        if (!file.name.toLowerCase().endsWith(".sc2replay")) {
          continue;
        }
        const base64 = await readAsBase64(file);
        list.push({ filename: file.name, content: base64 });
      }

      if (list.length === 0) {
        toast.dismiss("batch-upload");
        toast.error("未找到有效的 .SC2Replay 录像文件");
        return;
      }

      const res = await API.uploadBatchReplays(tid, list, userState.qqGroup);

      const successCount = res.results.filter(
        (r) => r.status === "success",
      ).length;
      const skippedCount = res.results.filter(
        (r) => r.status === "skipped",
      ).length;
      const unmapped = res.results.filter((r) => r.status === "unmapped");
      const failCount =
        res.results.length - successCount - skippedCount - unmapped.length;

      toast.dismiss("batch-upload");

      if (successCount > 0) {
        toast.success(`成功导入了 ${successCount} 个录像（不会自动修改比分；需要时在比赛详情里点「从录像读取比分」）`);
      }
      if (skippedCount > 0) {
        toast.info(`${skippedCount} 个已存在对局，已自动跳过。`);
      }
      const conflictReplays = unmapped.filter((r) => r.conflict);
      if (conflictReplays.length > 0) {
        const detail = conflictReplays
          .flatMap((r) => (r.conflicts || []).map((c) => `${c.account_name || c.account_key}: 已属于 ${c.owner}`))
          .slice(0, 3)
          .join("；");
        toast.warning(
          `有 ${conflictReplays.length} 个录像的账号已关联到其他选手（可能是借号），已转为手动关联。${detail ? "\n" + detail : ""}`,
        );
      }
      if (unmapped.length > 0) {
        unmappedReplays = unmapped;
        tempBnetMappings = {};
        tempBnetTemporary = {};
        showUnmappedDialog = true;
        toast.info(
          `发现 ${unmapped.length} 个无法自动匹配的录像，已为您打开手动关联窗口。`,
        );
      }
      if (failCount > 0) {
        const errors = res.results
          .filter((r) => r.status === "error")
          .map((r) => `${r.filename}: ${r.error}`)
          .join("\n");
        toast.error(`有 ${failCount} 个录像解析失败：\n${errors}`);
      }

      await load();
    } catch (e) {
      toast.dismiss("batch-upload");
      toast.error("批量导入失败: " + e.message);
    } finally {
      event.target.value = "";
    }
  }

  function getUnmappedAccounts(replays) {
    const accounts = new Map();
    replays.forEach((r) => {
      (r.repPlayers || []).forEach((p) => {
        if (!p || typeof p !== "object") return;
        if (p.matchedPlayerId) return;
        const key = p.accountKey || p.toon_handle || p.name;
        if (!key) return;
        if (!accounts.has(key)) {
          accounts.set(key, {
            key,
            name: p.name || "",
            race: p.race || p.pick_race || "",
            bnet_url: p.bnet_url || "",
            toon_handle: p.toon_handle || "",
            region: p.region || null,
            subregion: p.subregion ?? null,
            regionLabel: accountRegionLabel(p),
          });
        }
      });
    });
    return Array.from(accounts.values());
  }

  function getAvailablePlayersForBnet(currentKey) {
    const allPlayers = tournament.players || [];
    const selectedPlayerIds = Object.entries(tempBnetMappings)
      .filter(([key, pid]) => key !== currentKey && !!pid)
      .map(([_, pid]) => pid);
    return allPlayers.filter((p) => !selectedPlayerIds.includes(p.id));
  }

  async function submitAllManualMappings() {
    const entries = Object.entries(tempBnetMappings).filter(
      ([_, pid]) => !!pid,
    );
    if (entries.length === 0) {
      return toast.error("请至少选择一个账号进行关联");
    }

    try {
      toast.loading("正在保存关联并重新导入对局...", { id: "manual-map" });

      const accountByKey = {};
      getUnmappedAccounts(unmappedReplays).forEach((a) => {
        accountByKey[a.key] = a;
      });

      const playerBnetUpdates = {};
      entries.forEach(([key, pid]) => {
        if (!playerBnetUpdates[pid]) {
          playerBnetUpdates[pid] = [];
        }
        playerBnetUpdates[pid].push(
          accountByKey[key] || { key, name: key, bnet_url: "", toon_handle: "" },
        );
      });

      const toPayload = (acct) => ({
        account_key: acct.key,
        name: acct.name || acct.key,
        url: acct.bnet_url || "",
        toon_handle: acct.toon_handle || "",
        region: acct.region ?? null,
        subregion: acct.subregion ?? null,
      });

      for (const [pid, accountsToAdd] of Object.entries(playerBnetUpdates)) {
        const temporary = accountsToAdd.filter((a) => tempBnetTemporary[a.key]);
        const permanent = accountsToAdd.filter((a) => !tempBnetTemporary[a.key]);
        if (permanent.length > 0) {
          await API.linkPlayerAccounts(pid, permanent.map(toPayload));
        }
        if (temporary.length > 0) {
          await API.linkTournamentAccounts(tid, pid, temporary.map(toPayload));
        }
      }

      const replaysToUpload = unmappedReplays.map((r) => ({
        filename: r.filename,
        content: r.content,
      }));

      const res = await API.uploadBatchReplays(
        tid,
        replaysToUpload,
        userState.qqGroup,
      );

      const successCount = res.results.filter(
        (r) => r.status === "success",
      ).length;
      const skippedCount = res.results.filter(
        (r) => r.status === "skipped",
      ).length;
      const stillUnmapped = res.results.filter((r) => r.status === "unmapped");
      const failCount = res.results.filter((r) => r.status === "error").length;

      toast.dismiss("manual-map");

      if (stillUnmapped.length > 0) {
        unmappedReplays = stillUnmapped;
        tempBnetMappings = {};
        tempBnetTemporary = {};
        toast.info(
          `导入了部分对局，但仍有 ${stillUnmapped.length} 个录像未关联。`,
        );
      } else {
        showUnmappedDialog = false;
        unmappedReplays = [];
        tempBnetMappings = {};
        tempBnetTemporary = {};
        toast.success(`所有录像已成功关联并解析！`);
      }

      if (failCount > 0) {
        const errors = res.results
          .filter((r) => r.status === "error")
          .map((r) => `${r.filename}: ${r.error}`)
          .join("\n");
        toast.error(`有 ${failCount} 个录像解析失败：\n${errors}`);
      }

      await load();
    } catch (e) {
      toast.dismiss("manual-map");
      toast.error("保存关联或重新导入失败: " + e.message);
    }
  }

  async function handleFileDrop(event) {
    event.preventDefault();
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;
    const files = event.dataTransfer?.files;
    if (!files || files.length === 0) return;
    await uploadFileList(files);
  }

  async function handleDeleteReplay(replayId) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!confirm("确定要删除这个录像吗？此操作不可逆。")) return;
    try {
      await API.deleteReplay(replayId);
      toast.success("录像已成功删除");
      await loadReplaysForMatch(selectedMatch.id);
    } catch (e) {
      toast.error("删除录像失败: " + e.message);
    }
  }

  function downloadReplay(replayId) {
    window.open(`/api/replays/${replayId}/download`, "_blank");
  }

  async function openWikiExport() {
    loadingWiki = true;
    showWikiDialog = true;
    try {
      const res = await API.getWikiScript(tid);
      generatedWikiText = res.wikiScript;
    } catch (e) {
      toast.error("生成 Wiki 脚本失败: " + e.message);
    }
    loadingWiki = false;
  }

  function copyWikiToClipboard() {
    if (!generatedWikiText) return;
    navigator.clipboard.writeText(generatedWikiText);
    toast.success("Wiki 代码已成功复制到剪贴板！");
  }

  let reparsing = $state(false);
  async function triggerReparseReplays() {
    if (!confirm("确定要重新对该赛事的所有录像进行一遍底层解析吗？这会覆盖并修复时区等解析字段，整个过程可能耗时数秒。")) return;
    reparsing = true;
    try {
      const res = await API.reparseReplays(tid);
      toast.success(`成功重新解析并刷新了 ${res.count} 个录像对局数据！`);
      if (showWikiDialog) {
        await openWikiExport();
      } else {
        await load();
      }
    } catch (e) {
      toast.error("重新解析录像失败: " + e.message);
    } finally {
      reparsing = false;
    }
  }

  function formatDuration(sec) {
    if (!sec) return "00:00";
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m.toString().padStart(2, "0")}:${s.toString().padStart(2, "0")}`;
  }

  function formatReplayTime(ts) {
    if (!ts) return "未知";
    try {
      const date = new Date(ts * 1000);
      if (isNaN(date.getTime())) return "未知";

      const tzName = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const options = {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      };
      const formatted = new Intl.DateTimeFormat(undefined, options).format(date);
      return `${formatted} (${tzName})`;
    } catch (e) {
      return "未知";
    }
  }

  function getSvgPath(
    curve,
    width = 500,
    height = 200,
    maxTime = 20,
    maxWorkers = 85,
  ) {
    if (!curve || curve.length === 0) return "";
    return curve
      .map((pt) => {
        const x = Math.min(width, Math.max(0, (pt.t / maxTime) * width));
        const y = Math.min(
          height,
          Math.max(0, height - (pt.w / maxWorkers) * height),
        );
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  }

  function checkHasDependentMatchPlayed(match) {
    if (!match || !tournament?.matches) return false;
    let hasPlayed = false;

    function check(m) {
      const nextRound = m.round - 1;
      if (nextRound >= 1) {
        const nextPosition = Math.ceil(m.position / 2);
        const nextMatch = tournament.matches.find(
          (x) => x.round === nextRound && x.position === nextPosition
        );
        if (nextMatch) {
          if (nextMatch.status === "completed" || nextMatch.status === "walkover") {
            hasPlayed = true;
            return;
          }
          check(nextMatch);
        }
      }
    }

    check(match);
    return hasPlayed;
  }

  async function selectGameWinner(winnerId) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;

    if (checkHasDependentMatchPlayed(selectedMatch)) {
      const confirmMsg = "【警告】该场比赛的晋级选手已在后续轮次进行了比赛！\n修改此场比赛将导致后续所有相关比赛的比分与晋级状态都被清空重置。\n\n确定要继续修改并重置后续比赛吗？";
      if (!confirm(confirmMsg)) return;

      try {
        await API.rollbackResult(tid, selectedMatch.id);
      } catch (err) {
        toast.error("重置后续比赛失败: " + err.message);
        return;
      }
    }

    submittingResult = true;

    const isPlayer1 = winnerId === selectedMatch.player1_id;
    const score1 = isPlayer1 ? 1 : 0;
    const score2 = isPlayer1 ? 0 : 1;

    try {
      await API.submitResult(tid, selectedMatch.id, score1, score2);
      const advancerId = loserAdvances
        ? isPlayer1
          ? selectedMatch.player2_id
          : selectedMatch.player1_id
        : winnerId;
      toast.success(
        `已判定游戏获胜者为 ${playerName(winnerId)}，${loserAdvances ? "败者" : "胜者"} ${playerName(advancerId)} 晋级`,
      );
      if (tournament && tournament.active_match_id === selectedMatch.id) {
        await API.setActiveMatch(tid, null);
        if (streamMode) await showHybridScene();
      }
      showMatchDialog = false;
      selectedMatch = null;
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      submittingResult = false;
    }
  }

  async function submitSeriesScore() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;
    if (!seriesScoreValid) {
      toast.error(`BO${bestOf} 需要一方先到 ${bestOfTarget} 分，且不能打平`);
      return;
    }

    if (checkHasDependentMatchPlayed(selectedMatch)) {
      const confirmMsg = "【警告】该场比赛的晋级选手已在后续轮次进行了比赛！\n修改此场比赛将导致后续所有相关比赛的比分与晋级状态都被清空重置。\n\n确定要继续修改并重置后续比赛吗？";
      if (!confirm(confirmMsg)) return;

      try {
        await API.rollbackResult(tid, selectedMatch.id);
      } catch (err) {
        toast.error("重置后续比赛失败: " + err.message);
        return;
      }
    }

    submittingResult = true;
    const score1 = Number(resultScore1) || 0;
    const score2 = Number(resultScore2) || 0;
    const isPlayer1 = score1 > score2;
    const winnerId = isPlayer1 ? selectedMatch.player1_id : selectedMatch.player2_id;
    const advancerId = loserAdvances
      ? isPlayer1
        ? selectedMatch.player2_id
        : selectedMatch.player1_id
      : winnerId;

    try {
      await API.submitResult(tid, selectedMatch.id, score1, score2);
      toast.success(
        `已记录比分 ${score1}:${score2}，${loserAdvances ? "败者" : "胜者"} ${playerName(advancerId)} 晋级`,
      );
      if (tournament && tournament.active_match_id === selectedMatch.id) {
        await API.setActiveMatch(tid, null);
        if (streamMode) await showHybridScene();
      }
      showMatchDialog = false;
      selectedMatch = null;
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      submittingResult = false;
    }
  }

  // Importing replays never changes a result; this only reads the score the
  // replays imply and pre-fills the form. The normal submit path still applies
  // best-of validation and advancement.
  async function loadReplayScore() {
    if (!selectedMatch || replayScoreLoading) return;
    replayScoreLoading = true;
    try {
      const data = await API.getMatchReplayScore(selectedMatch.id);
      replayScore = data;
      if (!data.games) {
        toast.info("该场比赛还没有上传录像");
        return;
      }
      if (bestOf > 1) {
        resultScore1 = data.score1;
        resultScore2 = data.score2;
        if (data.complete) {
          toast.success(
            `已按 ${data.games} 场录像填入 ${data.score1}:${data.score2}，确认后提交`,
          );
        } else {
          toast.info(
            `录像比分 ${data.score1}:${data.score2}，BO${bestOf} 需一方先到 ${data.target} 分，系列赛尚未分出胜负`,
          );
        }
      } else {
        const gameWinner =
          data.score1 > data.score2 ? selectedMatch.player1_id : selectedMatch.player2_id;
        toast.info(
          `录像显示 ${playerName(gameWinner)} 获胜（${data.games} 场），请点击对应按钮确认`,
        );
      }
    } catch (e) {
      toast.error(e.message);
    } finally {
      replayScoreLoading = false;
    }
  }

  async function recordWalkover(winnerId) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;

    if (checkHasDependentMatchPlayed(selectedMatch)) {
      const confirmMsg = "【警告】该场比赛的晋级选手已在后续轮次进行了比赛！\n判定弃权将导致后续所有相关比赛的比分与晋级状态都被清空重置。\n\n确定要继续修改并重置后续比赛吗？";
      if (!confirm(confirmMsg)) return;

      try {
        await API.rollbackResult(tid, selectedMatch.id);
      } catch (err) {
        toast.error("重置后续比赛失败: " + err.message);
        return;
      }
    }

    submittingResult = true;
    try {
      await API.submitWalkover(tid, selectedMatch.id, winnerId);
      toast.success(`已记录弃权，${playerName(winnerId)} 晋级`);
      if (tournament && tournament.active_match_id === selectedMatch.id) {
        await API.setActiveMatch(tid, null);
        if (streamMode) await showHybridScene();
      }
      showMatchDialog = false;
      selectedMatch = null;
      await load();
    } catch (e) {
      toast.error(e.message);
    } finally {
      submittingResult = false;
    }
  }

  async function doRollback() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!selectedMatch) return;

    let confirmMsg = "确定要回滚这场比赛的比分并将其重设为未开始状态吗？";
    if (checkHasDependentMatchPlayed(selectedMatch)) {
      confirmMsg = "【警告】该场比赛的晋级选手已在后续轮次进行了比赛！\n如果确认回滚，后续所有相关的比赛比分与晋级状态都将被清空重置。\n\n确定要继续回滚并重置后续比赛吗？";
    }

    if (!confirm(confirmMsg)) return;

    submittingResult = true;
    try {
      await API.rollbackResult(tid, selectedMatch.id);
      toast.success("比赛已成功回滚并重设");
      showMatchDialog = false;
      selectedMatch = null;
      await load();
    } catch (e) {
      toast.error("回滚失败: " + e.message);
    } finally {
      submittingResult = false;
    }
  }

  // Time voting
  async function postponeVoteWeek() {
    try {
      const res = await API.deletePastVotes(tid);
      voteWeekOffset += 1;
      if (res.deleted > 0) {
        toast.info(
          `已作废 ${res.deleted} 条过期投票，推荐时间已顺延到下周`,
        );
      } else {
        toast.info(`推荐时间已顺延 ${voteWeekOffset} 周`);
      }
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function doVote() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!voteDate) return toast.error("请选择日期");
    const timeStr = voteTime || "20:00";
    const dateStr = voteDate.toString();
    const iso = `${dateStr}T${timeStr}:00`;
    try {
      await API.submitVote(tid, userState.id, iso);
      toast.success("已投票；若该时间最终当选，会自动为你报名");
      voteDate = undefined;
      voteTime = "20:00";
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function toggleVoteOption(rawOptionTime, voted) {
    const optionTime = String(rawOptionTime).slice(0, 16);
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      if (voted) {
        await API.removeVote(tid, userState.id, optionTime);
        toast.success("已取消该时间的投票");
      } else {
        await API.submitVote(tid, userState.id, optionTime);
        toast.success("已投票；若该时间最终当选，会自动为你报名");
      }
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  // Custom voting states
  let customTopicSelect = $state("服务器");
  let customTopicInput = $state("");
  let customOptionInput = $state("");
  let topicFormOpen = $state(false);

  let customVoteTopics = $derived.by(() => {
    if (!tournament?.custom_votes) return [];
    const topicsMap = {};
    for (const cv of tournament.custom_votes) {
      const t = cv.topic;
      const val = cv.value;
      if (!topicsMap[t]) {
        topicsMap[t] = {};
      }
      if (!topicsMap[t][val]) {
        topicsMap[t][val] = { value: val, count: 0, voters: [] };
      }
      topicsMap[t][val].count++;
      topicsMap[t][val].voters.push(cv);
    }
    return Object.entries(topicsMap).map(([topic, optsMap]) => {
      const options = Object.values(optsMap).sort((a, b) => b.count - a.count);
      return { topic, options };
    }).sort((a, b) => a.topic.localeCompare(b.topic));
  });

  async function handleAddCustomVote() {
    const topic = customTopicSelect === "new" ? customTopicInput : customTopicSelect;
    await submitCustomVote(topic, customOptionInput);
  }

  async function submitCustomVote(topic, value) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    if (!topic || !topic.trim()) return toast.error("请输入或选择投票主题");
    if (!value || !value.trim()) return toast.error("请输入选项内容");
    try {
      await API.submitCustomVote(tid, userState.id, topic.trim(), value.trim());
      toast.success("自定义选项已添加并投票");
      customOptionInput = "";
      customTopicInput = "";
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  async function toggleCustomVote(topic, value, voted) {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }
    try {
      if (voted) {
        await API.removeCustomVote(tid, userState.id, topic, value);
        toast.success("已取消该选项的投票");
      } else {
        await API.submitCustomVote(tid, userState.id, topic, value);
        toast.success("已投赞成票");
      }
      await load();
    } catch (e) {
      toast.error(e.message);
    }
  }

  function openEditPlayer(p) {
    editingPlayerId = p.id;
    editPlayerNewId = p.id;
    editPlayerFlag = p.flag || "cn";
    editPlayerTeam = p.team || "";
    editPlayerLink = p.link || "";

    let parsedTags = {};
    if (p.battle_tags) {
      try {
        parsedTags =
          typeof p.battle_tags === "string"
            ? JSON.parse(p.battle_tags)
            : p.battle_tags;
      } catch (_) {}
    }
    const parseToArray = (val) => {
      if (!val) return [];
      if (Array.isArray(val)) return val.filter(Boolean);
      if (typeof val === "string")
        return val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
      return [];
    };
    editPlayerBattleTags = {
      cn: parseToArray(parsedTags.cn),
      global: parseToArray(parsedTags.global),
    };

    if (p.bnet_ids) {
      try {
        const ids =
          typeof p.bnet_ids === "string" ? JSON.parse(p.bnet_ids) : p.bnet_ids;
        if (Array.isArray(ids)) {
          editPlayerBnetIds = ids.map((item) =>
            typeof item === "string" ? { id: item, url: "" } : item,
          );
        } else {
          editPlayerBnetIds = [];
        }
      } catch (_) {
        editPlayerBnetIds = [];
      }
    } else {
      editPlayerBnetIds = [];
    }

    showPlayerEditDialog = true;
  }

  async function openPlayerDetail(playerId) {
    if (!playerId) return;
    playerDetailOpen = true;
    playerDetailPlayer = null;
    playerDetailLoading = true;
    try {
      if (!playerDetailCache) {
        const [stats, ladder] = await Promise.all([
          API.getPlayerStatistics(),
          API.getLadder({ includeInactive: true }).catch(() => ({ players: [] })),
        ]);
        playerDetailCache = {
          stats: stats?.players || [],
          ladder: new Map((ladder?.players || []).map((p) => [p.id, p])),
        };
      }
      const stats = playerDetailCache.stats.find((p) => p.id === playerId);
      const l = playerDetailCache.ladder.get(playerId);
      playerDetailPlayer = stats
        ? {
            ...stats,
            mmr: l?.mmr ?? null,
            tier: l?.tier ?? null,
            ladder_rank: l?.rank ?? null,
            ladder_games: l?.games ?? 0,
            ladder_active: l?.active ?? false,
          }
        : null;
    } catch (e) {
      toast.error("加载选手详情失败: " + e.message);
    } finally {
      playerDetailLoading = false;
    }
  }

  function removeBnetId(idx) {
    editPlayerBnetIds = editPlayerBnetIds.filter((_, i) => i !== idx);
  }

  async function handleSavePlayer() {
    if (!userState.qqGroup || !userState.id) {
      toast.error("此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！");
      document.getElementById("header-profile-button")?.click();
      return;
    }

    try {
      const cleanNewId = editPlayerNewId.trim();
      if (!cleanNewId) {
        toast.error("选手唯一 ID 不能为空");
        return;
      }

      if (cleanNewId !== editingPlayerId) {
        const isMe = (editingPlayerId === userState.id);
        if (isMe) {
          const confirmed = confirm(`修改您的选手 ID 将会同时更新您的登录凭证，确定要修改吗？`);
          if (!confirmed) return;
        }
        toast.loading("正在修改选手唯一 ID 并同步所有关联数据...", {
          id: "player-save",
        });
        await API.renamePlayer(editingPlayerId, cleanNewId);
        if (isMe) {
          userState.setId(cleanNewId);
        }
        editingPlayerId = cleanNewId;
      }

      toast.loading("正在更新选手资料...", { id: "player-save" });
      await API.updatePlayer(editingPlayerId, {
        flag: editPlayerFlag,
        team: editPlayerTeam,
        link: editPlayerLink,
        battle_tags: editPlayerBattleTags,
        bnet_ids: editPlayerBnetIds,
        tournament_id: tid,
      });

      toast.dismiss("player-save");
      toast.success("选手资料更新成功");
      showPlayerEditDialog = false;
      const isMe = (editingPlayerId === userState.id);
      await load();
      if (isMe) {
        setTimeout(() => {
          window.location.reload();
        }, 100);
      }
    } catch (e) {
      toast.dismiss("player-save");
      toast.error("更新资料失败: " + e.message);
    }
  }

  // Helpers
  function playerName(pid, match = null) {
    if (!pid) {
      if (match && match.round === totalRounds) {
        return "BYE (轮空)";
      }
      return "TBD";
    }
    const p = tournament?.players?.find((p) => p.id === pid);
    return p?.display_name || pid;
  }

  function rounds() {
    if (!tournament?.matches?.length) return [];
    const map = {};
    tournament.matches.forEach((m) => {
      if (m.round === 0) return; // Exclude Third Place Match from main columns
      if (!map[m.round]) map[m.round] = [];
      map[m.round].push(m);
    });
    return Object.entries(map)
      .map(([round, ms]) => ({
        round: parseInt(round),
        matches: ms.sort((a, b) => a.position - b.position),
      }))
      .sort((a, b) => b.round - a.round);
  }

  function statusLabel(s) {
    return (
      {
        registration: "报名中",
        voting: "时间投票",
        in_progress: "比赛进行中",
        completed: "已结束",
      }[s] || s
    );
  }

  // Find overall champion and runner-up
  let podium = $derived.by(() => {
    if (!tournament?.matches?.length || tournament.status !== "completed")
      return null;
    const finalMatch = tournament.matches.find(
      (m) => m.round === 1 && m.position === 1,
    );
    if (!finalMatch || finalMatch.status !== "completed") return null;
    const champion = finalMatch.winner_id;
    const runnerUp =
      champion === finalMatch.player1_id
        ? finalMatch.player2_id
        : finalMatch.player1_id;
    return { champion, runnerUp };
  });

  // Derive standings for completed/in-progress stages
  let standings = $derived.by(() => {
    if (!tournament?.matches?.length) return [];

    const playersMap = {};
    (tournament.players || []).forEach((p) => {
      playersMap[p.id] = {
        id: p.id,
        display_name: p.display_name,
        flag: p.flag,
        team: p.team,
        race: p.main_race || p.race || p.race_order?.[0] || "",
        link: p.link,
        rank: "TBD",
        eliminatedRound: null,
        matchesPlayed: 0,
        matchesWon: 0,
      };
    });

    const matches = tournament.matches || [];
    const finalMatch = matches.find((m) => m.round === 1 && m.position === 1);

    matches.forEach((m) => {
      if (m.player1_id && playersMap[m.player1_id])
        playersMap[m.player1_id].matchesPlayed++;
      if (m.player2_id && playersMap[m.player2_id])
        playersMap[m.player2_id].matchesPlayed++;

      if (m.status === "completed" || m.status === "walkover") {
        const winnerId = m.winner_id;
        const loserId = winnerId === m.player1_id ? m.player2_id : m.player1_id;

        if (winnerId && playersMap[winnerId]) {
          playersMap[winnerId].matchesWon++;
        }

        if (loserId && playersMap[loserId]) {
          playersMap[loserId].eliminatedRound = m.round;
        }
      }
    });

    if (
      finalMatch &&
      (finalMatch.status === "completed" || finalMatch.status === "walkover")
    ) {
      const champId = finalMatch.winner_id;
      const runnerUpId =
        champId === finalMatch.player1_id
          ? finalMatch.player2_id
          : finalMatch.player1_id;

      if (champId && playersMap[champId]) {
        playersMap[champId].rank = "第 1 名 (冠军)";
      }
      if (runnerUpId && playersMap[runnerUpId]) {
        playersMap[runnerUpId].rank = "第 2 名 (亚军)";
      }
    }

    Object.values(playersMap).forEach((p) => {
      if (p.rank !== "TBD") return;
      if (p.eliminatedRound === null) {
        p.rank = "未淘汰";
        return;
      }

      const r = p.eliminatedRound;
      if (r === 2) {
        p.rank = "第 3 - 4 名 (四强)";
      } else if (r === 3) {
        p.rank = "第 5 - 8 名 (八强)";
      } else if (r === 4) {
        p.rank = "第 9 - 16 名";
      } else if (r > 4) {
        const minRank = (1 << (r - 1)) + 1;
        const maxRank = 1 << r;
        p.rank = `第 ${minRank} - ${maxRank} 名`;
      }
    });

    // Read the number the label starts with: includes("1") matched "第 9 - 16 名" as well,
    // which is why the 9-16 players used to sit between the champion and the runner-up.
    const rankStart = (rankStr) => {
      if (rankStr.includes("未淘汰")) return 0;
      const m = String(rankStr).match(/第\s*(\d+)/);
      return m ? Number(m[1]) : 100;
    };
    return Object.values(playersMap).sort(
      (a, b) =>
        rankStart(a.rank) - rankStart(b.rank) ||
        b.matchesWon - a.matchesWon ||
        a.matchesPlayed - b.matchesPlayed,
    );
  });




  // The table continues below the medals, grouped the way the reference wiki reads:
  // one place label (1, 2, 3-4, 5-8, 9-16) with the players who share it.
  let standingsGroups = $derived.by(() => {
    const tone = (label) => {
      if (label === "1") return "bg-amber-500 text-black";
      if (label === "2") return "bg-zinc-400 text-black";
      if (label.startsWith("3")) return "bg-amber-700/70 text-white";
      return "bg-muted text-muted-foreground";
    };
    const groups = [];
    for (const item of standings) {
      if (/第\s*(1|2)\s*名/.test(item.rank)) continue;
      const label = String(item.rank)
        .replace(/^第\s*/, "")
        .replace(/\s*名.*$/, "")
        .replace(/\s*-\s*/g, "-");
      const last = groups[groups.length - 1];
      if (last && last.label === label) last.items.push(item);
      else groups.push({ label, tone: tone(label), items: [item] });
    }
    return groups;
  });

  // Dynamic layout variables based on bracket size (exactly like overlay/+page.svelte)
  let firstRoundMatchCount = $derived.by(() => {
    const rs = rounds();
    if (!rs.length) return 0;
    return rs[0].matches?.length || 0;
  });

  // Group the bracket: 32 players per page on desktop, 16 on phones.
  let isMobileViewport = $state(false);
  onMount(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => (isMobileViewport = mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  });

  let sectionFirstMatches = $derived(
    Math.min(isMobileViewport ? 8 : 16, Math.max(2, firstRoundMatchCount)),
  );
  let sectionDepth = $derived(
    Math.max(1, Math.round(Math.log2(sectionFirstMatches)) + 1),
  );
  let sectionCount = $derived(
    Math.max(1, Math.ceil(firstRoundMatchCount / sectionFirstMatches)),
  );
  let maxRoundNumber = $derived.by(() => {
    const rs = rounds();
    return rs.length ? Math.max(...rs.map((r) => r.round)) : 1;
  });
  let finalStartRound = $derived(
    Math.max(1, maxRoundNumber - (sectionDepth - 1)),
  );
  let autoFinalStage = $derived.by(() => {
    if (sectionCount <= 1) return false;
    const finalRound = rounds().find((r) => r.round === finalStartRound);
    if (!finalRound) return false;
    return finalRound.matches.some(
      (m) =>
        m.player1_id ||
        m.player2_id ||
        m.status === "completed" ||
        m.status === "walkover",
    );
  });
  let bracketViewMode = $state("auto"); // auto | sections | final
  let bracketSectionIndex = $state(0);
  let showFinalStage = $derived(
    sectionCount > 1 &&
      (bracketViewMode === "final" ||
        (bracketViewMode === "auto" && autoFinalStage)),
  );

  $effect(() => {
    if (bracketSectionIndex >= sectionCount) bracketSectionIndex = 0;
  });

  let displayRounds = $derived.by(() => {
    const rs = rounds();
    if (!rs.length) return [];
    if (sectionCount <= 1) return rs;
    if (showFinalStage) return rs.filter((r) => r.round <= finalStartRound);

    return rs
      .filter((r) => r.round >= finalStartRound)
      .map((r) => {
        const size = sectionFirstMatches >> (maxRoundNumber - r.round);
        const start = bracketSectionIndex * size;
        return { ...r, matches: r.matches.slice(start, start + size) };
      });
  });
  let displayFirstRoundCount = $derived(
    displayRounds[0]?.matches?.length || 0,
  );

  // Geometry lives in $lib/bracket-layout.js so the predicted-bracket preview
  // in the draw dialog lines up with this bracket exactly.
  let bracketSpecs = $derived(bracketSpecsFor(displayFirstRoundCount));
  let matchPositions = $derived(bracketPositions(displayRounds, bracketSpecs));

  let adjustedTotalHeight = $derived.by(() => {
    let base = matchPositions.totalHeight;
    if (tournament.hold_third_place && tournament.matches?.some(m => m.round === 0)) {
      return Math.max(base, 190);
    }
    return base;
  });

  // Alive player tracking for detailing connector states
  let alivePlayerIds = $derived.by(() => {
    if (!tournament?.players) return new Set();
    const alive = new Set(tournament.players.map((p) => p.id));
    (tournament.matches || []).forEach((m) => {
      if (m.status === "completed" || m.status === "walkover") {
        const loserId =
          m.winner_id === m.player1_id ? m.player2_id : m.player1_id;
        if (loserId) {
          alive.delete(loserId);
        }
      }
    });
    return alive;
  });

  function isAlive(playerId) {
    if (!playerId) return false;
    return alivePlayerIds.has(playerId);
  }

  function getRaceColorClass(race) {
    if (!race) return 'text-muted-foreground';
    const r = race.toUpperCase();
    if (r === 'T') return 'text-blue-600 dark:text-blue-400 font-bold';
    if (r === 'Z') return 'text-primary font-bold';
    if (r === 'P') return 'text-amber-600 dark:text-amber-400 font-bold';
    if (r === 'R') return 'text-emerald-600 dark:text-emerald-400 font-bold';
    return 'text-muted-foreground';
  }

  // Direct download export
  function triggerJsonDownload() {
    if (!tournament) return;
    const json = JSON.stringify(tournament, null, 2);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `suck-tournament-${tournament.id}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast.success("赛事 JSON 导出成功");
  }

  function getPlayerRowBgClass(playerId, race) {
    if (!playerId) {
      return "bg-muted text-neutral-400 dark:bg-neutral-900/30 dark:text-neutral-500";
    }
    return raceRowClass(race, { accent: true, hover: true });
  }
</script>

{#snippet raceIcon(race)}
  {#if race === 'T'}
    <svg class="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2L2 9h4v6H2l10 7 10-7h-4V9h4L12 2zm0 3.8l5 3.5h-2.5v6h-5v-6H7l5-3.5z"/>
    </svg>
  {:else if race === 'Z'}
    <svg class="w-3.5 h-3.5 text-primary shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15.5c-3.03 0-5.5-2.47-5.5-5.5s2.47-5.5 5.5-5.5 5.5 2.47 5.5 5.5-2.47 5.5-5.5 5.5zm0-8.5c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z"/>
    </svg>
  {:else if race === 'P'}
    <svg class="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2L3 7v10l9 5 9-5V7L12 2zm0 3.3l6 3.3v6.8l-6 3.3-6-3.3V8.6l6-3.3z"/>
    </svg>
  {:else if race === 'R'}
    <svg class="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 16h-2v-2h2v2zm1.07-7.75l-.9.92C12.45 11.9 12 12.5 12 14h-2v-.5c0-1.1.45-2.1 1.17-2.83l1.24-1.26c.37-.36.59-.86.59-1.41 0-1.1-.9-2-2-2s-2 .9-2 2H6c0-3.31 2.69-6 6-6s6 2.69 6 6c0 1.04-.42 1.99-1.07 2.75z"/>
    </svg>
  {:else}
    <div class="w-3.5 h-3.5 rounded-full border border-neutral-700 bg-neutral-800 shrink-0"></div>
  {/if}
{/snippet}


{#if loading}
  <div
    class="flex flex-col items-center justify-center py-20 gap-3 text-muted-foreground"
  >
    <div
      class="w-8 h-8 rounded-full border-2 border-primary border-t-transparent animate-spin"
    ></div>
    <p class="text-sm">正在加载赛事详情...</p>
  </div>
{:else if !tournament}
  <div
    class="text-center py-16 border border-border bg-card rounded-2xl max-w-xl mx-auto space-y-4"
  >
    <TrophyIcon class="w-12 h-12 text-muted-foreground mx-auto" />
    <div>
      <h2 class="text-lg font-bold text-foreground">赛事不存在</h2>
      <p class="text-xs text-muted-foreground mt-1">
        您访问的赛事 ID 在数据库中未找到。
      </p>
    </div>
    <Button size="sm" onclick={() => goto("/")} class="gap-1 text-xs">
      <ArrowLeftIcon class="w-3.5 h-3.5" /> 返回首页
    </Button>
  </div>
{:else}
  {#if autoHudActive}
    <div
      class="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] flex items-center gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-lg backdrop-blur"
    >
      <ClockIcon class="w-4 h-4 text-primary shrink-0" />
      <span class="text-xs font-medium whitespace-nowrap">
        {autoHudSeconds}s 后自动切换大屏到游戏内 HUD
      </span>
      <Button
        size="sm"
        class="h-7 text-xs cursor-pointer"
        onclick={switchOverlayToHud}
      >
        立即切换
      </Button>
      <Button
        size="sm"
        variant="outline"
        class="h-7 text-xs cursor-pointer"
        onclick={postponeAutoHud}
      >
        延后 +30s
      </Button>
    </div>
  {/if}

  <!-- During registration the seed card *is* the roster: it lists every player with
  the same actions. Showing both would list the field twice. -->
  {#snippet obsControl()}
    <Card.Root class="border-border bg-card">
      <Card.Header class="p-5 pb-3">
        <Card.Title class="text-sm font-bold flex items-center gap-2">
          <SettingsIcon class="w-4 h-4 text-primary" />
          <span>OBS 直播大屏控制</span>
        </Card.Title>
      </Card.Header>
      <Card.Content class="p-5 pt-0 space-y-4 text-xs">
        <div
          class="flex items-center justify-between gap-3 rounded-xl border p-3 {streamMode
            ? 'border-red-500/40 bg-red-500/10'
            : 'border-border bg-background/40'}"
        >
          <div class="flex items-center gap-2.5">
            <RadioIcon
              class="w-4 h-4 shrink-0 {streamMode
                ? 'text-red-500 animate-pulse'
                : 'text-muted-foreground'}"
            />
            <div>
              <div class="text-[11px] font-bold">
                {streamMode ? "直播状态已激活" : "直播状态未激活"}
              </div>
              <div class="text-[11px] text-muted-foreground leading-normal">
                激活后本页会强制选择下一场对局并自动切换大屏；仅影响本机，不影响其他访问者。
              </div>
            </div>
          </div>
          <Button
            size="sm"
            variant={streamMode ? "destructive" : "default"}
            class="h-7 text-xs cursor-pointer shrink-0"
            onclick={streamMode ? disableStreamMode : requestStreamMode}
          >
            {streamMode ? "结束直播" : "我要直播"}
          </Button>
        </div>

        <Accordion.Root type="single" collapsible bind:value={obsPanel}>
          <Accordion.Item value="settings">
            <Accordion.Trigger class="py-1.5 text-[11px] text-muted-foreground hover:no-underline">
              直播设置（对局 / 大屏 / 源链接）
            </Accordion.Trigger>
            <Accordion.Content class="pt-2 pb-0">
        {#if canManage}
        <div class="space-y-2">
          <span class="font-semibold text-muted-foreground block">当前直播对局:</span>
          {#if tournament?.matches?.length > 0}
            <div class="flex gap-2">
              <select
                class="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                value={tournament.active_match_id || ""}
                onchange={async (e) => {
                  const val = e.target.value;
                  try {
                    await API.setActiveMatch(tid, val ? parseInt(val) : null);
                    if (streamMode) {
                      try {
                        broadcastBinding = await updateBroadcastMatch(val ? parseInt(val) : null);
                      } catch (bindErr) {
                        toast.error("更新固定直播链接失败: " + bindErr.message);
                      }
                    }
                    toast.success("当前直播对局已更新");
                  } catch (err) {
                    toast.error("更新直播对局失败: " + err.message);
                  }
                }}
              >
                <option value="">-- 未选择对局 --</option>
                {#each (tournament.matches || []).filter(m => m.player1_id && m.player2_id) as m}
                  <option value={m.id}>
                    #{matchOrder.get(m.id)} 场次 {m.position} ({roundLabel(m.round, totalRounds)}): {playerName(m.player1_id)} vs {playerName(m.player2_id)} [{m.status === 'completed' ? '完赛' : m.status === 'walkover' ? '弃权' : '待赛'}]
                  </option>
                {/each}
              </select>
            </div>
            {#if tournament.active_match_id}
              {@const currentActive = tournament.matches.find(m => m.id === tournament.active_match_id)}
              {#if currentActive}
                <div class="p-2 rounded bg-muted/40 border border-border text-[11px] text-primary flex items-center justify-between">
                  <span class="font-medium">直播中: {playerName(currentActive.player1_id)} vs {playerName(currentActive.player2_id)}</span>
                  <button
                    onclick={async () => {
                      try {
                        await API.setActiveMatch(tid, null);
                        clearAutoHudTimer();
                        toast.success("已清除直播对局");
                      } catch (err) {
                        toast.error(err.message);
                      }
                    }}
                    class="hover:text-destructive font-bold text-xs shrink-0 cursor-pointer"
                  >
                    清除
                  </button>
                </div>
              {/if}
            {/if}
          {:else}
            <p class="text-muted-foreground text-[11px]">暂无对局，请先生成 Bracket</p>
          {/if}
        </div>
        {/if}

        {#if canManage}
        <div class="border-t border-border/40 pt-3 space-y-3">
          <span class="font-semibold text-muted-foreground block">直播大屏控制 (Overlay Control):</span>
          <div class="flex flex-col gap-2.5 bg-muted/40 p-3 rounded-xl border border-border">
            <!-- Scene selector -->
            <div class="flex items-center justify-between gap-2">
              <span class="font-bold text-primary block text-[11px] shrink-0">当前显示大屏:</span>
              <select
                class="flex h-8 rounded border border-border bg-background px-2 py-1 text-[11px] text-primary font-bold shadow-sm focus-visible:outline-none cursor-pointer"
                value={tournament.overlay_scene || "auto"}
                onchange={async (e) => {
                  const val = e.target.value;
                  try {
                    await API.setOverlayState(tid, val, tournament.overlay_round || Math.max(...(tournament?.matches?.map(m => m.round) || [1])));
                    clearAutoHudTimer();
                    toast.success("大屏显示场景已切换为: " + val.toUpperCase());
                  } catch (err) {
                    toast.error("切换大屏场景失败: " + err.message);
                  }
                }}
              >
                <option value="auto">Auto (智能自动模式)</option>
                <option value="intro">Intro (开场对阵轮次列表)</option>
                <option value="hybrid">Hybrid (场间树状对阵图)</option>
                <option value="intermission">Intermission (场间可打预告)</option>
                <option value="ingame">HUD (游戏内选手面板)</option>
              </select>
            </div>

            <!-- Round selector (Visible if intro is selected) -->
            {#if tournament.overlay_scene === "intro"}
              <div class="flex items-center justify-between gap-2 pt-2 border-t border-border">
                <span class="text-[11px] font-semibold text-muted-foreground shrink-0">展示轮次:</span>
                <select
                  class="h-7 rounded border border-input bg-background px-2 text-[11px] cursor-pointer"
                  value={tournament.overlay_round || Math.max(...(tournament?.matches?.map(m => m.round) || [1]))}
                  onchange={async (e) => {
                    const val = parseInt(e.target.value);
                    try {
                      await API.setOverlayState(tid, tournament.overlay_scene || "intro", val);
                      toast.success("大屏展示轮次已更改为: " + roundLabel(val, totalRounds));
                    } catch (err) {
                      toast.error("更改大屏轮次失败: " + err.message);
                    }
                  }}
                >
                  {#each Array.from({length: Math.max(...(tournament?.matches?.map(m => m.round) || [1]))}, (_, i) => i + 1).reverse() as r}
                    <option value={r}>{roundLabel(r, totalRounds)}</option>
                  {/each}
                </select>
              </div>
            {/if}
          </div>
        </div>
        {/if}

        <div class="border-t border-border/40 pt-3 space-y-3">
          <span class="font-semibold text-muted-foreground block">OBS 浏览器源链接:</span>

          <div class="space-y-2.5">
            <!-- Caster-bound link: the one that never changes between events -->
            <div class="space-y-1.5 p-2.5 rounded-xl border border-border bg-muted/40">
              <span class="font-bold text-primary block text-[11px]">🎙️ 我的固定直播链接（推荐）</span>
              <span class="text-[11px] text-muted-foreground block leading-normal mb-1">
                绑定到你本人：在任意赛事点「我要直播」，这个链接就自动跟过去，OBS 浏览器源不用再改地址。
              </span>
              {#if userState.id}
                <div class="flex items-center gap-1.5">
                  <input
                    type="text"
                    readonly
                    class="flex-1 h-7 px-2 border border-border rounded bg-background text-[11px] select-all cursor-default text-primary font-mono"
                    value={window.location.origin + `/overlay?user=${encodeURIComponent(userState.id)}`}
                  />
                  <Button
                    size="icon-xs"
                    class="h-7 w-7 cursor-pointer shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
                    onclick={() => {
                      navigator.clipboard.writeText(window.location.origin + `/overlay?user=${encodeURIComponent(userState.id)}`);
                      toast.success("已复制固定直播链接");
                    }}
                  >
                    <CopyIcon class="w-3.5 h-3.5" />
                  </Button>
                </div>
                <span class="text-[11px] block {broadcastBinding ? 'text-emerald-500' : 'text-muted-foreground'}">
                  {#if broadcastBinding}
                    当前指向：{broadcastBinding.tournament_name || broadcastBinding.tournament_id}
                  {:else}
                    当前未绑定任何赛事（点「我要直播」后自动绑定本场）
                  {/if}
                </span>
              {:else}
                <span class="text-[11px] text-muted-foreground block">
                  先在右上角设置选手 ID 与 QQ 群号，才能生成你的固定链接。
                </span>
              {/if}
            </div>

            <!-- Unified Auto link -->
            <div class="space-y-1.5 p-2.5 rounded-xl border border-border bg-muted/40">
              <span class="font-bold text-primary block text-[11px]">✨ 本场专用：全自动智能切换直播源 (Unified Auto)</span>
              <span class="text-[11px] text-muted-foreground block leading-normal mb-1">
                放入 OBS 浏览器源即可。有直播中比赛时自动渲染游戏 HUD（透明底），无直播对局时自动渲染场间统计大屏（深色底，显示待开打对局和本轮详情）。
              </span>
              <div class="flex items-center gap-1.5">
                <input
                  type="text"
                  readonly
                  class="flex-1 h-7 px-2 border border-border rounded bg-background text-[11px] select-all cursor-default text-primary font-mono"
                  value={window.location.origin + `/tournament/${tid}/overlay`}
                />
                <Button
                  size="icon-xs"
                  class="h-7 w-7 cursor-pointer shrink-0 bg-primary text-primary-foreground hover:bg-primary/90"
                  onclick={() => {
                    navigator.clipboard.writeText(window.location.origin + `/tournament/${tid}/overlay`);
                    toast.success("已复制全自动智能直播源链接");
                  }}
                >
                  <CopyIcon class="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div class="h-px bg-border/40 my-2"></div>
            <span class="text-[11px] font-bold text-muted-foreground block">特定单场景链接 (如有需要手动配置):</span>

            <div class="space-y-1">
              <div class="flex justify-between items-center">
                <span class="font-medium">1. 开场对阵 (Intro / 比赛列表)</span>
                <!-- Round selector for URL -->
                <div class="flex items-center gap-1">
                  <span class="text-[11px] text-muted-foreground">轮次:</span>
                  <select
                    class="h-5 rounded border border-input bg-background px-1 text-[11px]"
                    bind:value={obsIntroRound}
                  >
                    {#each Array.from({length: Math.max(...(tournament?.matches?.map(m => m.round) || [1]))}, (_, i) => i + 1).reverse() as r}
                      <option value={r}>{roundLabel(r, totalRounds)}</option>
                    {/each}
                  </select>
                </div>
              </div>
              <div class="flex items-center gap-1.5">
                <input
                  type="text"
                  readonly
                  class="flex-1 h-7 px-2 border border-input rounded bg-muted/30 text-[11px] select-all cursor-default"
                  value={window.location.origin + `/tournament/${tid}/overlay?scene=intro&round=${obsIntroRound}`}
                />
                <Button
                  size="icon-xs"
                  variant="outline"
                  class="h-7 w-7 cursor-pointer shrink-0"
                  onclick={() => {
                    navigator.clipboard.writeText(window.location.origin + `/tournament/${tid}/overlay?scene=intro&round=${obsIntroRound}`);
                    toast.success("已复制开场对阵链接");
                  }}
                >
                  <CopyIcon class="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div class="space-y-1">
              <span class="font-medium block">2. 游戏内 HUD (右上角选手+滚动比分)</span>
              <div class="flex items-center gap-1.5">
                <input
                  type="text"
                  readonly
                  class="flex-1 h-7 px-2 border border-input rounded bg-muted/30 text-[11px] select-all cursor-default"
                  value={window.location.origin + `/tournament/${tid}/overlay?scene=ingame`}
                />
                <Button
                  size="icon-xs"
                  variant="outline"
                  class="h-7 w-7 cursor-pointer shrink-0"
                  onclick={() => {
                    navigator.clipboard.writeText(window.location.origin + `/tournament/${tid}/overlay?scene=ingame`);
                    toast.success("已复制游戏内 HUD 链接");
                  }}
                >
                  <CopyIcon class="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>

            <div class="space-y-1">
              <span class="font-medium block">3. 场间 Coming Up (可打比赛)</span>
              <div class="flex items-center gap-1.5">
                <input
                  type="text"
                  readonly
                  class="flex-1 h-7 px-2 border border-input rounded bg-muted/30 text-[11px] select-all cursor-default"
                  value={window.location.origin + `/tournament/${tid}/overlay?scene=intermission`}
                />
                <Button
                  size="icon-xs"
                  variant="outline"
                  class="h-7 w-7 cursor-pointer shrink-0"
                  onclick={() => {
                    navigator.clipboard.writeText(window.location.origin + `/tournament/${tid}/overlay?scene=intermission`);
                    toast.success("已复制场间 Coming Up 链接");
                  }}
                >
                  <CopyIcon class="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
          </div>
        </div>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion.Root>
      </Card.Content>
    </Card.Root>
  {/snippet}

<!-- OBS control: most visitors never need it, so it lives behind a floating button -->
<button
  type="button"
  onclick={() => (obsOpen = true)}
  title="OBS 直播控制"
  class="fixed bottom-6 right-6 z-40 grid size-11 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg transition-transform hover:scale-105 cursor-pointer"
>
  <CastIcon class="size-5" />
</button>

<div
  class="fixed inset-0 z-40 {obsOpen ? "" : "pointer-events-none"}"
  aria-hidden={!obsOpen}
>
  <div
    class="absolute inset-0 bg-black/40 transition-opacity {obsOpen ? "opacity-100" : "opacity-0"}"
    onclick={() => (obsOpen = false)}
  ></div>
  <aside
    class="absolute inset-y-0 right-0 w-full max-w-md overflow-y-auto border-l border-border bg-background p-4 shadow-2xl transition-transform duration-300 {obsOpen ? "translate-x-0" : "translate-x-full"}"
  >
    <div class="mb-2 flex items-center justify-between">
      <span class="text-sm font-bold">OBS 直播控制</span>
      <button
        type="button"
        onclick={() => (obsOpen = false)}
        class="cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground"
        aria-label="关闭"
      >
        <XIcon class="size-4" />
      </button>
    </div>
    {@render obsControl()}
  </aside>
</div>

  {#snippet standingsCard()}
            {#if tournament.status === "completed" && standingsGroups.length > 0}
              <Card.Root class="overflow-hidden border-border bg-card">
                <Card.Content class="p-0">
                  <table class="w-full border-collapse text-xs">
                    <thead>
                      <tr class="text-[10px] uppercase tracking-wider text-muted-foreground">
                        <th class="w-14 px-3 py-2 text-left font-semibold">名次</th>
                        <th class="px-3 py-2 text-left font-semibold">选手</th>
                        <th class="hidden px-3 py-2 text-right font-semibold sm:table-cell">场次</th>
                      </tr>
                    </thead>
                    <tbody>
                      {#each standingsGroups as group (group.label)}
                        {#each group.items as item, i (item.id)}
                          <tr class="border-t border-border/60">
                            {#if i === 0}
                              <td rowspan={group.items.length} class="px-3 py-2 align-top">
                                <span class="grid h-6 min-w-9 place-items-center rounded-md px-1.5 text-[11px] font-bold {group.tone}">{group.label}</span>
                              </td>
                            {/if}
                            <td class="px-3 py-2">
                              <span class="flex items-center gap-1.5">
                                <Flag code={item.flag} size={13} />
                                <RaceIcon race={item.race} size={13} />
                                <span class="truncate font-semibold text-foreground">{item.display_name || item.id}</span>
                              </span>
                            </td>
                            <td class="hidden px-3 py-2 text-right font-mono text-muted-foreground sm:table-cell">
                              {item.matchesWon} / {item.matchesPlayed}
                            </td>
                          </tr>
                        {/each}
                      {/each}
                    </tbody>
                  </table>
                </Card.Content>
              </Card.Root>
            {/if}
  {/snippet}

  {#snippet nextMatchRail()}
    {#if tournament.status === "in_progress"}
      <div class="space-y-2">
        <div class="flex items-center justify-between gap-2">
          <Tabs.Root bind:value={obsPreviewSource}>
            <Tabs.List
              class="h-7 gap-0.5 rounded-lg border border-border/70 bg-background/40 p-0.5 group-data-horizontal/tabs:h-7"
            >
              <Tabs.Trigger value="event" class="h-full px-2 text-[11px] font-semibold">
                赛事画面
              </Tabs.Trigger>
              <Tabs.Trigger value="personal" class="h-full px-2 text-[11px] font-semibold">
                我的画面
              </Tabs.Trigger>
            </Tabs.List>
          </Tabs.Root>
          <Button
            variant="outline"
            size="sm"
            class="h-7 cursor-pointer text-[11px]"
            onclick={() =>
              window.open(
                obsPreviewSource === "personal" && userState.id
                  ? `/overlay?user=${encodeURIComponent(userState.id)}`
                  : `/tournament/${tid}/overlay`,
                "_blank",
                "noopener,noreferrer",
              )}
          >
            打开
          </Button>
        </div>
        <div
          class="relative w-full overflow-hidden rounded-lg border border-border bg-black"
          bind:clientWidth={obsPreviewWidth}
          style="aspect-ratio: 16 / 9;"
        >
          <iframe
            title={obsPreviewSource === "personal" ? "我的大屏预览" : "赛事大屏预览"}
            src={obsPreviewSource === "personal" && userState.id
              ? `/overlay?user=${encodeURIComponent(userState.id)}`
              : `/tournament/${tid}/overlay`}
            loading="lazy"
            class="pointer-events-none absolute left-0 top-0 origin-top-left border-0"
            style="width: 1920px; height: 1080px; transform: scale({obsPreviewWidth ? Math.min(1, obsPreviewWidth / 1920) : 0.15});"
          ></iframe>
        </div>
      </div>

      <Card.Root class="border-border bg-card">
        <Card.Header class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
          <div>
            <Card.Title class="flex items-center gap-2 text-sm font-bold">
              <PlayIcon class="h-4 w-4 text-primary" />
              下一场
            </Card.Title>
            <Card.Description class="text-[11px]">
              仅组委
            </Card.Description>
          </div>
        </Card.Header>
        <Card.Content class="space-y-2 p-4 pt-1">
          {#if liveActiveMatch}
            <div class="rounded-lg border border-border bg-muted/40 p-2.5">
              <p class="text-[11px] font-semibold text-muted-foreground">正在直播</p>
              <p class="mt-1 text-xs font-bold text-foreground">
                {playerName(liveActiveMatch.player1_id)}
                <span class="text-muted-foreground"> vs </span>
                {playerName(liveActiveMatch.player2_id)}
              </p>
              <p class="mt-0.5 text-[11px] text-muted-foreground">
                {roundLabel(liveActiveMatch.round, totalRounds)} · 第 {liveActiveMatch.position} 场
              </p>
              {#if canManage}
                <div class="mt-1.5 flex items-center gap-1">
                  {#each [liveActiveMatch.player1_id, liveActiveMatch.player2_id] as pid (pid)}
                    <button
                      type="button"
                      class="min-w-0 flex-1 cursor-pointer truncate rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
                      onclick={() => recordRailWinner(liveActiveMatch, pid)}
                    >
                      {playerName(pid)} 胜
                    </button>
                  {/each}
                </div>
                <div class="mt-1 flex items-center gap-1">
                  <input
                    class="h-6 w-9 rounded border border-border bg-background text-center font-mono text-[11px]"
                    inputmode="numeric"
                    placeholder="0"
                    value={railScores[liveActiveMatch.id]?.a ?? ""}
                    oninput={(e) => (railScores = { ...railScores, [liveActiveMatch.id]: { ...(railScores[liveActiveMatch.id] || {}), a: e.currentTarget.value } })}
                  />
                  <span class="text-[10px] text-muted-foreground">:</span>
                  <input
                    class="h-6 w-9 rounded border border-border bg-background text-center font-mono text-[11px]"
                    inputmode="numeric"
                    placeholder="0"
                    value={railScores[liveActiveMatch.id]?.b ?? ""}
                    oninput={(e) => (railScores = { ...railScores, [liveActiveMatch.id]: { ...(railScores[liveActiveMatch.id] || {}), b: e.currentTarget.value } })}
                  />
                  <button
                    type="button"
                    class="ml-auto cursor-pointer rounded-md border border-border px-2 py-1 text-[11px] font-semibold text-foreground transition-colors hover:border-primary hover:text-primary"
                    onclick={() => recordRailScore(liveActiveMatch)}
                  >
                    记录比分
                  </button>
                </div>
              {/if}
            </div>
          {/if}
          {#if nextMatchCandidates.length > 0}
            {#if canManage}
              <p class="text-[11px] font-semibold text-muted-foreground">选一场开始直播</p>
              <div class="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                {#each nextMatchCandidates as m (m.id)}
                  <button
                    onclick={() => chooseNextMatch(m.id)}
                    class="w-full cursor-pointer rounded-lg border border-border px-2.5 py-2 text-left transition-colors hover:border-primary hover:bg-muted/40"
                  >
                    <span class="block text-[11px] text-muted-foreground">
                      #{matchOrder.get(m.id)} · {roundLabel(m.round, totalRounds)} · 第 {m.position} 场
                    </span>
                    <span class="mt-0.5 block text-xs font-semibold text-foreground">
                      {playerName(m.player1_id)}
                      <span class="text-muted-foreground"> vs </span>
                      {playerName(m.player2_id)}
                    </span>
                  </button>

                {/each}
              </div>
            {:else}
              {#each nextMatchCandidates.slice(0, 3) as m (m.id)}
                <div class="rounded-lg border border-border p-2.5">
                  <p class="text-[11px] text-muted-foreground">
                    #{matchOrder.get(m.id)} · {roundLabel(m.round, totalRounds)} · 第 {m.position} 场
                  </p>
                  <p class="mt-0.5 text-xs font-semibold text-foreground">
                    {playerName(m.player1_id)}
                    <span class="text-muted-foreground"> vs </span>
                    {playerName(m.player2_id)}
                  </p>
                </div>
              {/each}
              <p class="text-[11px] text-muted-foreground">等管理员选定后大屏会自动切换。</p>
            {/if}
          {:else}
            <p class="text-[11px] text-muted-foreground">没有待赛的对局了。</p>
          {/if}
        </Card.Content>
      </Card.Root>

    {/if}
  {/snippet}

  {#snippet bracketView()}
    <Card.Root class="border-border bg-card">
      <Card.Header
        class="p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-border/40 pb-4"
      >
        <div>
          <Card.Title class="text-base font-bold flex items-center gap-2">
            <ShieldCheckIcon class="w-5 h-5 text-amber-500" />
            {#if tournament.status === "registration"}
              对阵图预览 (Bracket Preview)
            {:else}
              赛事对阵图 (Single Elimination Bracket)
            {/if}
          </Card.Title>
          <Card.Description class="text-xs">
            {#if tournament.status === "registration"}
              基于当前报名的选手和种子排名实时生成的对阵预览（调整上方种子排序会自动刷新）。
              <span class="sm:hidden block mt-1 text-muted-foreground">左右滑动查看本组对阵；手机每 16 人一组。</span>
            {:else if tournament.status === "in_progress"}
              点击包含两位选手的待赛卡片可以填报比分或进行弃权处理。
            {:else}
              赛事已结束，此对阵图当前为只读。
            {/if}
          </Card.Description>
        </div>
        {#if ["in_progress", "completed"].includes(tournament.status)}
          <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0 w-full sm:w-auto">
            <label
              class="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl border border-border bg-background text-foreground text-xs font-bold shadow hover:bg-primary hover:text-primary-foreground transition-all cursor-pointer w-full sm:w-auto h-8"
            >
              <input
                type="file"
                accept=".SC2Replay"
                multiple
                onchange={handleBatchUpload}
                class="hidden"
              />
              <UploadCloudIcon class="w-3.5 h-3.5" />
              <span>批量导入录像</span>
            </label>
            {#if canManage}
            <Button
              variant="outline"
              size="sm"
              disabled={reparsing}
              onclick={triggerReparseReplays}
              class="h-8 cursor-pointer gap-1.5 rounded-lg text-xs w-full sm:w-auto"
            >
              <RefreshCwIcon class="w-3.5 h-3.5 {reparsing ? 'animate-spin' : ''}" />
              <span>{reparsing ? '解析中...' : '重新解析录像'}</span>
            </Button>
            {/if}
            {#if canManage}
            <Button
              variant="outline"
              size="sm"
              onclick={() => {
                showAccountsDialog = true;
                loadTournamentAccounts();
              }}
              class="h-8 cursor-pointer rounded-lg text-xs"
            >
              <LinkIcon class="w-3.5 h-3.5" />
              <span>账号关联</span>
            </Button>
            {/if}
          </div>
        {/if}
      </Card.Header>

      {#if sectionCount > 1}
        <div
          class="flex flex-wrap items-center gap-2 px-3 sm:px-6 pt-4"
        >
          <Badge variant="outline" class="text-[11px] font-mono">
            第 {bracketSectionIndex + 1} / {sectionCount} 组 · {sectionFirstMatches * 2} 人
          </Badge>
          <Button
            variant="outline"
            size="sm"
            disabled={showFinalStage || bracketSectionIndex === 0}
            onclick={() => {
              bracketViewMode = "sections";
              bracketSectionIndex = Math.max(0, bracketSectionIndex - 1);
            }}
            class="h-7 text-[11px] px-2"
          >
            上一组
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={showFinalStage || bracketSectionIndex >= sectionCount - 1}
            onclick={() => {
              bracketViewMode = "sections";
              bracketSectionIndex = Math.min(sectionCount - 1, bracketSectionIndex + 1);
            }}
            class="h-7 text-[11px] px-2"
          >
            下一组
          </Button>
          <Button
            variant={showFinalStage ? "default" : "outline"}
            size="sm"
            onclick={() => (bracketViewMode = "final")}
            class="h-7 text-[11px] px-2"
          >
            决赛阶段
          </Button>
          <Button
            variant={showFinalStage ? "outline" : "default"}
            size="sm"
            onclick={() => (bracketViewMode = "sections")}
            class="h-7 text-[11px] px-2"
          >
            分组
          </Button>
          <span class="text-[11px] text-muted-foreground">
            手机每 16 人一组，桌面每 32 人一组
          </span>
        </div>
      {/if}

      <Card.Content class="p-3 sm:p-6 overflow-x-auto relative min-h-100">
        {#if tournament.matches?.length > 0}
          <div class="flex justify-center items-stretch min-w-max py-4 {bracketSpecs.colGap}">
            {#each displayRounds as r, colIdx (r.round)}
              <div class="shrink-0 flex flex-col justify-start h-full {bracketSpecs.cardWidth}">
                <!-- Round Header -->
                <div class="text-xs text-neutral-200 bg-neutral-800/80 border border-neutral-700/50 py-1.5 px-3 font-bold text-center mb-4 tracking-wider shrink-0 rounded-md shadow-sm">
                  {roundLabel(r.round, totalRounds)}
                </div>


                <!-- Match cards in round (Absolutely positioned for perfect alignment) -->
                <div class="relative w-full" style="height: {adjustedTotalHeight}px">
                  {#each r.matches as m, idx (m.id)}
                    {@const pos = matchPositions.positions[m.id] || { top: 0, height: 110 }}
                    {@const userInMatch = userState.id && (m.player1_id === userState.id || m.player2_id === userState.id)}
                    {@const bothPlayersReady = m.player1_id && m.player2_id}
                    {@const isPending = m.status === "pending"}
                    {@const isPlayable = bothPlayersReady && isPending && tournament.status === "in_progress"}
                    {@const isBye = m.status === "completed" && m.winner_id && (!m.player1_id || !m.player2_id)}
                    {@const p1 = tournament.players?.find(p => p.id === m.player1_id)}
                    {@const p2 = tournament.players?.find(p => p.id === m.player2_id)}
                    {@const p1Pick = m.p1_pick_race || p1?.main_race || p1?.race_order?.[0] || p1?.race || m.p1_race || null}
                    {@const p1Play = m.p1_play_race || p1?.play_race || m.p1_race || p1Pick}
                    {@const p2Pick = m.p2_pick_race || p2?.main_race || p2?.race_order?.[0] || p2?.race || m.p2_race || null}
                    {@const p2Play = m.p2_play_race || p2?.play_race || m.p2_race || p2Pick}

                    <div class="absolute left-0 w-full" style="top: {pos.top}px; height: {pos.height}px;">
                      {#if isBye}
                        <!-- Bye Card (Hidden from view but occupies layout space) -->
                        <div class="w-full h-full border border-transparent bg-transparent select-none pointer-events-none opacity-0"></div>
                      {:else}
                        <!-- Recommended order (Challonge style) -->
                        <span
                          class="absolute -left-2.5 top-1/2 z-30 -translate-y-1/2 rounded border px-1 py-0.5 font-mono text-[11px] font-bold shadow-sm {tournament.active_match_id === m.id
                            ? 'border-amber-500 bg-amber-500 text-black'
                            : isPlayable
                              ? 'border-primary bg-primary text-primary-foreground'
                              : 'border-neutral-300 bg-white text-neutral-500 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-400'}"
                        >
                          {matchOrder.get(m.id)}
                        </span>
                        <!-- Normal Match Card -->
                        {@const isClickable = bothPlayersReady && ["in_progress", "completed"].includes(tournament.status)}
                        <div
                          role="button"
                          tabindex="0"
                          onclick={() => { if (isClickable) openMatchDetails(m); }}
                          onkeydown={(e) => { if (e.key === 'Enter' || e.key === ' ') { if (isClickable) openMatchDetails(m); } }}
                          class="relative w-full h-full text-left bg-white dark:bg-card border border-neutral-300 dark:border-neutral-800 rounded-md overflow-hidden transition-all flex flex-col justify-between group/match shadow-md text-xs cursor-default overflow-hidden
                          {isClickable ? 'hover:border-neutral-400 dark:hover:border-neutral-700 hover:shadow-lg cursor-pointer' : ''}
                          hover:z-10 hover:shadow-md
                          {isPlayable ? 'ring-2 ring-primary/45 border-border' : ''}"
                        >
                          <!-- Player 1 Row -->
                          <div class="flex items-center justify-between w-full h-6 border-b border-neutral-200/50 dark:border-neutral-900/40 transition-colors
                            {getPlayerRowBgClass(m.player1_id, p1Pick)}">
                            <div class="flex items-center gap-1.5 pr-1.5 truncate flex-1 min-w-0 h-full py-0">
                              <span class="flex h-full w-6 shrink-0 items-center justify-center bg-neutral-200/70 font-mono text-[10px] font-bold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{p1?.seed ?? ""}</span>
                              <span class="truncate font-semibold flex items-center gap-0.5 text-[10.5px]
                                {m.winner_id === m.player1_id ? 'text-black dark:text-white font-bold' : 'text-neutral-700 dark:text-neutral-300'}
                                {!m.player1_id ? 'text-neutral-400 dark:text-neutral-500/80' : ''}"
                              >
                                {#if m.player1_id}
                                  <RaceIcon race={p1Pick} size={11} />
                                  {#if p1Pick === "R" && p1Play && p1Play !== "R"}
                                    <RaceIcon race={p1Play} size={10} />
                                  {/if}
                                {/if}
                                {#if m.winner_id === m.player1_id && m.winner_id}
                                  <CrownIcon class="w-2.5 h-2.5 text-amber-500 dark:text-amber-600 dark:text-amber-400 shrink-0" />
                                {/if}
                                {#if m.player1_id}
                                  <button
                                    type="button"
                                    onclick={(e) => {
                                      e.stopPropagation();
                                      openPlayerDetail(m.player1_id);
                                    }}
                                    class="truncate text-left hover:text-primary hover:underline cursor-pointer"
                                    title="查看选手详情"
                                  >
                                    {playerName(m.player1_id, m)}
                                  </button>
                                {:else}
                                  <span class="truncate">{playerName(m.player1_id, m)}</span>
                                {/if}
                              </span>
                            </div>
                            <!-- Score -->
                            {#if m.status !== "pending"}
                              <div class="w-6 h-full flex shrink-0 items-center justify-center border-l border-neutral-300/60 font-mono text-[11px] font-bold dark:border-neutral-800/60
                                {m.winner_id === m.player1_id ? 'bg-amber-500 text-black' : 'text-neutral-500'}">
                                {m.status === 'walkover' ? (m.winner_id === m.player1_id ? 'W' : 'FF') : m.score1}
                              </div>
                            {/if}
                          </div>

                          <!-- Player 2 Row -->
                          <div class="flex items-center justify-between w-full h-6 transition-colors
                            {getPlayerRowBgClass(m.player2_id, p2Pick)}">
                            <div class="flex items-center gap-1.5 pr-1.5 truncate flex-1 min-w-0 h-full py-0">
                              <span class="flex h-full w-6 shrink-0 items-center justify-center bg-neutral-200/70 font-mono text-[10px] font-bold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{p2?.seed ?? ""}</span>
                              <span class="truncate font-semibold flex items-center gap-0.5 text-[10.5px]
                                {m.winner_id === m.player2_id ? 'text-black dark:text-white font-bold' : 'text-neutral-700 dark:text-neutral-300'}
                                {!m.player2_id ? 'text-neutral-400 dark:text-neutral-500/80' : ''}"
                              >
                                {#if m.player2_id}
                                  <RaceIcon race={p2Pick} size={11} />
                                  {#if p2Pick === "R" && p2Play && p2Play !== "R"}
                                    <RaceIcon race={p2Play} size={10} />
                                  {/if}
                                {/if}
                                {#if m.winner_id === m.player2_id && m.winner_id}
                                  <CrownIcon class="w-2.5 h-2.5 text-amber-500 dark:text-amber-600 dark:text-amber-400 shrink-0" />
                                {/if}
                                {#if m.player2_id}
                                  <button
                                    type="button"
                                    onclick={(e) => {
                                      e.stopPropagation();
                                      openPlayerDetail(m.player2_id);
                                    }}
                                    class="truncate text-left hover:text-primary hover:underline cursor-pointer"
                                    title="查看选手详情"
                                  >
                                    {playerName(m.player2_id, m)}
                                  </button>
                                {:else}
                                  <span class="truncate">{playerName(m.player2_id, m)}</span>
                                {/if}
                              </span>
                            </div>
                            <!-- Score -->
                            {#if m.status !== "pending"}
                              <div class="w-6 h-full flex shrink-0 items-center justify-center border-l border-neutral-300/60 font-mono text-[11px] font-bold dark:border-neutral-800/60
                                {m.winner_id === m.player2_id ? 'bg-amber-500 text-black' : 'text-neutral-500'}">
                                {m.status === 'walkover' ? (m.winner_id === m.player2_id ? 'W' : 'FF') : m.score2}
                              </div>
                            {/if}
                          </div>
                        </div>
                      {/if}

                      <!-- Render Connectors to the right (Only if not the last column) -->
                      {#if colIdx < displayRounds.length - 1}
                        {@const nextRound = displayRounds[colIdx + 1]}
                        {@const isEven = idx % 2 === 0}

                        {#if isEven}
                          {@const sibling = r.matches[idx + 1]}
                          {#if sibling}
                            {@const center1 = matchPositions.centers[m.id]}
                            {@const center2 = matchPositions.centers[sibling.id]}
                            {@const vHeight = center2 - center1}
                            {@const isWinner1Alive = m.winner_id && isAlive(m.winner_id)}
                            {@const isWinner2Alive = sibling.winner_id && isAlive(sibling.winner_id)}
                            {@const isMBye = m.status === "completed" && m.winner_id && (!m.player1_id || !m.player2_id)}
                            {@const isSiblingBye = sibling.status === "completed" && sibling.winner_id && (!sibling.player1_id || !sibling.player2_id)}

                            <!-- Top card horizontal right line -->
                            {#if !isMBye}
                              <div
                                class="absolute -translate-y-1/2 z-0 {isWinner1Alive ? 'line-horizontal-active' : 'line-horizontal-inactive'}"
                                style="right: -{bracketSpecs.connMid}px; width: {bracketSpecs.connWidth}px; top: {bracketSpecs.H / 2}px;"
                              ></div>
                            {/if}

                            <!-- Bottom card horizontal right line -->
                            {#if !isSiblingBye}
                              <div
                                class="absolute z-0 {isWinner2Alive ? 'line-horizontal-active' : 'line-horizontal-inactive'}"
                                style="right: -{bracketSpecs.connMid}px; width: {bracketSpecs.connWidth}px; top: {bracketSpecs.H / 2}px; transform: translateY(calc(-50% + {vHeight}px));"
                              ></div>
                            {/if}

                            <!-- Vertical segment 1 (top half) -->
                            {#if !isMBye}
                              <div
                                class="absolute w-0.5 z-0 {isWinner1Alive ? 'line-vertical-active' : 'line-vertical-inactive'}"
                                style="right: -{bracketSpecs.connMid}px; top: {bracketSpecs.H / 2}px; height: {vHeight / 2 - bracketSpecs.slotOffset}px;"
                              ></div>
                            {/if}

                            <!-- Vertical segment 3 (bottom half) -->
                            {#if !isSiblingBye}
                              <div
                                class="absolute w-0.5 z-0 {isWinner2Alive ? 'line-vertical-active' : 'line-vertical-inactive'}"
                                style="right: -{bracketSpecs.connMid}px; top: calc({bracketSpecs.H / 2}px + {vHeight / 2 + bracketSpecs.slotOffset}px); height: {vHeight / 2 - bracketSpecs.slotOffset}px;"
                              ></div>
                            {/if}

                            <!-- Outgoing Branch 1 to next round -->
                            {#if !isMBye}
                              <div
                                class="absolute z-0 {isWinner1Alive ? 'line-horizontal-active' : 'line-horizontal-inactive'}"
                                style="right: -{bracketSpecs.connGap}px; width: {bracketSpecs.connWidth}px; top: calc({bracketSpecs.H / 2}px + {vHeight / 2 - bracketSpecs.slotOffset}px); transform: translateY(-50%);"
                              ></div>
                            {/if}

                            <!-- Outgoing Branch 2 to next round -->
                            {#if !isSiblingBye}
                              <div
                                class="absolute z-0 {isWinner2Alive ? 'line-horizontal-active' : 'line-horizontal-inactive'}"
                                style="right: -{bracketSpecs.connGap}px; width: {bracketSpecs.connWidth}px; top: calc({bracketSpecs.H / 2}px + {vHeight / 2 + bracketSpecs.slotOffset}px); transform: translateY(-50%);"
                              ></div>
                            {/if}
                          {/if}
                        {/if}
                      {/if}
                    </div>
                  {/each}

                  {#if colIdx === displayRounds.length - 1}
                    {@const thirdPlaceMatch = tournament.matches.find(m => m.round === 0)}
                    {#if thirdPlaceMatch}
                      {@const tp1 = tournament.players?.find(p => p.id === thirdPlaceMatch.player1_id)}
                      {@const tp2 = tournament.players?.find(p => p.id === thirdPlaceMatch.player2_id)}
                      {@const tp1Pick = thirdPlaceMatch.p1_pick_race || tp1?.main_race || tp1?.race_order?.[0] || tp1?.race || thirdPlaceMatch.p1_race || null}
                      {@const tp1Play = thirdPlaceMatch.p1_play_race || tp1?.play_race || thirdPlaceMatch.p1_race || tp1Pick}
                      {@const tp2Pick = thirdPlaceMatch.p2_pick_race || tp2?.main_race || tp2?.race_order?.[0] || tp2?.race || thirdPlaceMatch.p2_race || null}
                      {@const tp2Play = thirdPlaceMatch.p2_play_race || tp2?.play_race || thirdPlaceMatch.p2_race || tp2Pick}
                      {@const gfMatch = r.matches[0]}
                      {#if gfMatch}
                        {@const gfPos = matchPositions.positions[gfMatch.id] || { top: 0, height: 64 }}
                        {@const tpTop = gfPos.top + gfPos.height + 28}

                        <!-- Third Place Match Header -->
                        <div class="absolute left-0 w-full text-[11px] font-bold text-center text-neutral-500 uppercase tracking-wider h-4 flex items-center justify-center"
                             style="top: {tpTop - 18}px;">
                          三四名决赛
                        </div>

                        <!-- Third Place Match Card -->
                        <div class="absolute left-0 w-full" style="top: {tpTop}px; height: {gfPos.height}px;">
                          <button
                            type="button"
                            onclick={() => { if (thirdPlaceMatch.player1_id && thirdPlaceMatch.player2_id) openMatchDetails(thirdPlaceMatch); }}
                            class="w-full h-full text-left bg-white dark:bg-card border border-neutral-300 dark:border-neutral-800 rounded-md transition-all flex flex-col justify-between group/match shadow-md text-xs cursor-default overflow-hidden
                            {thirdPlaceMatch.player1_id && thirdPlaceMatch.player2_id ? 'hover:border-neutral-400 dark:hover:border-neutral-700 hover:shadow-lg cursor-pointer' : ''}"
                          >
                            <!-- Player 1 Row -->
                            <div class="flex items-center justify-between w-full h-6 border-b border-neutral-200/50 dark:border-neutral-900/40 transition-colors
                              {getPlayerRowBgClass(thirdPlaceMatch.player1_id, tp1Pick)}">
                              <div class="flex items-center gap-1.5 pr-1.5 truncate flex-1 min-w-0 h-full py-0">
                                <span class="flex h-full w-6 shrink-0 items-center justify-center bg-neutral-200/70 font-mono text-[10px] font-bold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{tp1?.seed ?? ""}</span>
                                <span class="truncate font-semibold flex items-center gap-0.5 text-[10.5px]
                                  {thirdPlaceMatch.winner_id === thirdPlaceMatch.player1_id ? 'text-black dark:text-white font-bold' : 'text-neutral-700 dark:text-neutral-300'}
                                  {!thirdPlaceMatch.player1_id ? 'text-neutral-400 dark:text-neutral-500/80' : ''}"
                                >
                                  {#if thirdPlaceMatch.player1_id}
                                    <RaceIcon race={tp1Pick} size={11} />
                                    {#if tp1Pick === "R" && tp1Play && tp1Play !== "R"}
                                      <RaceIcon race={tp1Play} size={10} />
                                    {/if}
                                  {/if}
                                  {#if thirdPlaceMatch.winner_id === thirdPlaceMatch.player1_id && thirdPlaceMatch.winner_id}
                                    <CrownIcon class="w-2.5 h-2.5 text-amber-500 dark:text-amber-600 dark:text-amber-400 shrink-0" />
                                  {/if}
                                  <span class="truncate">{playerName(thirdPlaceMatch.player1_id, thirdPlaceMatch)}</span>
                                </span>
                              </div>
                              {#if thirdPlaceMatch.status !== "pending"}
                                <div class="w-6 h-full flex shrink-0 items-center justify-center border-l border-neutral-300/60 font-mono text-[11px] font-bold dark:border-neutral-800/60
                                  {thirdPlaceMatch.winner_id === thirdPlaceMatch.player1_id ? 'bg-amber-500 text-black' : 'text-neutral-500'}">
                                  {thirdPlaceMatch.status === 'walkover' ? (thirdPlaceMatch.winner_id === thirdPlaceMatch.player1_id ? 'W' : 'FF') : thirdPlaceMatch.score1}
                                </div>
                              {/if}
                            </div>

                            <!-- Player 2 Row -->
                            <div class="flex items-center justify-between w-full h-6 transition-colors
                              {getPlayerRowBgClass(thirdPlaceMatch.player2_id, tp2Pick)}">
                              <div class="flex items-center gap-1.5 pr-1.5 truncate flex-1 min-w-0 h-full py-0">
                                <span class="flex h-full w-6 shrink-0 items-center justify-center bg-neutral-200/70 font-mono text-[10px] font-bold text-neutral-700 dark:bg-neutral-800 dark:text-neutral-200">{tp2?.seed ?? ""}</span>
                                <span class="truncate font-semibold flex items-center gap-0.5 text-[10.5px]
                                  {thirdPlaceMatch.winner_id === thirdPlaceMatch.player2_id ? 'text-black dark:text-white font-bold' : 'text-neutral-700 dark:text-neutral-300'}
                                  {!thirdPlaceMatch.player2_id ? 'text-neutral-400 dark:text-neutral-500/80' : ''}"
                                >
                                  {#if thirdPlaceMatch.player2_id}
                                    <RaceIcon race={tp2Pick} size={11} />
                                    {#if tp2Pick === "R" && tp2Play && tp2Play !== "R"}
                                      <RaceIcon race={tp2Play} size={10} />
                                    {/if}
                                  {/if}
                                  {#if thirdPlaceMatch.winner_id === thirdPlaceMatch.player2_id && thirdPlaceMatch.winner_id}
                                    <CrownIcon class="w-2.5 h-2.5 text-amber-500 dark:text-amber-600 dark:text-amber-400 shrink-0" />
                                  {/if}
                                  <span class="truncate">{playerName(thirdPlaceMatch.player2_id, thirdPlaceMatch)}</span>
                                </span>
                              </div>
                              {#if thirdPlaceMatch.status !== "pending"}
                                <div class="w-6 h-full flex shrink-0 items-center justify-center border-l border-neutral-300/60 font-mono text-[11px] font-bold dark:border-neutral-800/60
                                  {thirdPlaceMatch.winner_id === thirdPlaceMatch.player2_id ? 'bg-amber-500 text-black' : 'text-neutral-500'}">
                                  {thirdPlaceMatch.status === 'walkover' ? (thirdPlaceMatch.winner_id === thirdPlaceMatch.player2_id ? 'W' : 'FF') : thirdPlaceMatch.score2}
                                </div>
                              {/if}
                            </div>
                          </button>
                        </div>
                      {/if}
                    {/if}
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {:else}
          <div class="text-center py-12 text-muted-foreground">
            {#if tournament.status === "registration"}
              <p class="text-xs italic">暂无对阵预览，调整上面种子顺序后，点击“生成对阵预览”。</p>
            {:else}
              <p class="text-xs italic">对阵图尚未生成。</p>
            {/if}
          </div>
        {/if}
      </Card.Content>
    </Card.Root>
  {/snippet}

  <div class="space-y-6">
    <!-- Breadcrumb & Status Panel -->
    <div
      class="relative flex flex-col gap-4 overflow-hidden rounded-2xl border border-border bg-linear-to-br from-primary/[0.07] via-background to-background p-5 sm:p-6 md:flex-row md:items-start md:justify-between"
    >
      <div class="space-y-1">
        <button
          onclick={() => goto("/")}
          class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary transition-colors mb-1.5 cursor-pointer"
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
              <Button size="sm" onclick={saveTitle} disabled={savingTitle} class="h-9 text-xs">
                {savingTitle ? "保存中..." : "保存"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onclick={() => (editingTitle = false)}
                class="h-9 text-xs"
              >
                取消
              </Button>
            </div>
          {:else}
            <h1
              class="text-2xl sm:text-3xl font-bold tracking-tight text-foreground"
            >
              {tournament.name}
            </h1>
            {#if userState.id && canManage}
              <button
                type="button"
                onclick={startTitleEdit}
                title="修改赛事标题"
                aria-label="修改赛事标题"
                class="text-muted-foreground hover:text-primary transition-colors cursor-pointer"
              >
                <PencilIcon class="w-4 h-4" />
              </button>
            {/if}
          {/if}
          <Badge
            variant="outline"
            class="{statusStyle(tournament.status).badge} px-2 py-0.5 text-[11px] font-bold uppercase tracking-wider"
          >
            {statusLabel(tournament.status)}
          </Badge>
        </div>
        <div class="flex flex-wrap items-center gap-1.5 pt-1">
          <Badge variant="outline" class="border-border text-[11px] font-mono">BO{bestOf}</Badge>
          <Badge
            variant="outline"
            class="border-border bg-muted/40 text-[11px] text-foreground"
          >
            {loserAdvances ? "败者晋级" : "胜者晋级"}
          </Badge>
          <Badge variant="outline" class="border-border text-[11px]">
            {tournament.player_count || 0} / {tournament.player_capacity} 人
          </Badge>
          {#if tournament.status === "voting"}
            <Badge variant="outline" class="border-border text-[11px]">
              投票 {tournament.voter_count || 0} 人
            </Badge>
          {/if}
          <span class="font-mono text-[11px] text-muted-foreground">ID: {tournament.id}</span>
          <span class="text-[11px] text-muted-foreground">
            创建于 {new Date(tournament.created_at).toLocaleDateString("zh-CN")}
          </span>
        </div>
        <div class="flex flex-wrap items-center gap-2 pt-1 text-[11px]">
          {#each [{ key: "voting", label: "计划" }, { key: "registration", label: "报名" }, { key: "in_progress", label: "进行" }, { key: "completed", label: "结束" }] as step, i (step.key)}
            {@const current = tournament.status === step.key}
            {@const passed = ["voting", "registration", "in_progress", "completed"].indexOf(tournament.status) > i}
            {#if i > 0}<span class="h-px w-4 bg-border"></span>{/if}
            <span class="flex items-center gap-1">
              <span class="size-1.5 rounded-full {current ? statusStyle(step.key).badge : passed ? 'bg-muted-foreground/60' : 'bg-border'}"></span>
              <span class={current ? statusStyle(step.key).text + ' font-bold' : passed ? 'text-foreground' : 'text-muted-foreground'}>{step.label}</span>
            </span>
          {/each}
        </div>
        {#if tournament.scheduled_time}
          <MatchTime
            value={tournament.scheduled_time}
            status={tournament.status}
          >
{#snippet actions()}
              <a
                href={`/api/tournaments/${encodeURIComponent(tournament.id)}/calendar.ics`}
                download={`${tournament.id}.ics`}
                class="ml-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-border bg-muted/40 text-[11px] font-bold text-foreground hover:bg-primary hover:text-primary-foreground transition-colors"
                title="下载 .ics 日历文件，一键导入日历"
              >
                <CalendarIcon class="w-3 h-3" />
                添加到日历
              </a>
            {/snippet}
          </MatchTime>
        {/if}
      </div>

      <!-- Admin Status Stepper Controls -->
      {#if canManage}
      <div class="flex items-center gap-2 flex-wrap">
        {#if tournament.status === "voting"}
          <Button
            size="sm"
            onclick={() => {
              if (!userState.qqGroup || !userState.id) {
                toast.error(
                  "此操作需要先验证 QQ 群号与选手 ID。已为您打开配置面板！",
                );
                document.getElementById("header-profile-button")?.click();
                return;
              }
              const futureOptions = voteOptions.filter(
                (opt) => new Date(opt.proposed_time).getTime() >= Date.now(),
              );
              if (futureOptions.length > 0) {
                const highestVoted = [...futureOptions].sort((a, b) => b.count - a.count)[0];
                selectedFinalTime = formatVoteTime(highestVoted.proposed_time);
              } else {
                selectedFinalTime = "";
              }
              showStatusTimeDialog = true;
            }}
            class="text-xs font-semibold cursor-pointer"
          >
            结束投票并开启报名
          </Button>
        {:else if tournament.status === "registration"}
          <Button
            variant="outline"
            size="sm"
            onclick={() => changeStatus("voting")}
            class="text-xs border-border text-primary hover:bg-primary hover:text-white cursor-pointer"
          >
            返回时间投票
          </Button>
          <Button
            size="sm"
            onclick={() => changeStatus("in_progress")}
            class="text-xs font-semibold cursor-pointer"
          >
            结束报名并开赛
          </Button>
        {:else if tournament.status === "in_progress"}
          <Button
            variant="outline"
            size="sm"
            onclick={() => changeStatus("registration")}
            class="cursor-pointer text-xs"
          >
            返回选手报名
          </Button>
          <Button
            size="sm"
            onclick={() => changeStatus("completed")}
            class="text-xs font-bold cursor-pointer"
          >
            结束赛事
          </Button>
        {:else if tournament.status === "completed"}
          <Button
            variant="outline"
            size="sm"
            onclick={() => changeStatus("in_progress")}
            class="text-xs border-amber-500/30 text-amber-600 dark:text-amber-400 hover:bg-amber-500 hover:text-primary-foreground cursor-pointer"
          >
            重新打开比赛
          </Button>
        {/if}
      </div>
      {/if}
    </div>


    <!-- Active Panel based on current stage -->
    {#if tournament.status === "registration"}
      <!-- STAGE 1: REGISTRATION -->
      <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <!-- Bracket left, capped so the lines stay readable on a wide screen -->
        <div class="mx-auto w-full max-w-[58rem] space-y-6">
          {#if (tournament.players?.length || 0) >= 2}
            {@render bracketView()}
          {:else}
            <Card.Root class="border-border bg-card">
              <Card.Content class="p-8 text-center text-xs text-muted-foreground">
                至少 2 名选手之后才会出现对阵预览。
              </Card.Content>
            </Card.Root>
          {/if}
        </div>

        <!-- Registration sits in a phone-width rail on the right -->
        <div class="w-full space-y-6">
          <Card.Root class="border-border bg-card">
            <Card.Header class="p-6">
              <Card.Title class="text-base font-bold flex items-center gap-2">
                <UsersIcon class="w-5 h-5 text-primary" />
                选手报名管理
              </Card.Title>
              <Card.Description class="text-xs">
                当报名人数达到设定或充足时，组织者可进行种子排序并生成单淘汰
                Bracket。
              </Card.Description>
            </Card.Header>
            <Card.Content class="p-6 pt-0 space-y-4">
              <!-- Current user: one line, not a card-sized block -->
              <div class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 px-3 py-2">
                <div class="flex min-w-0 items-center gap-2 text-xs">
                  <span class="shrink-0 text-muted-foreground">当前 Gamer ID</span>
                  <span class="truncate font-semibold text-foreground">{userState.id || "未登录"}</span>
                  {#if userState.id && isRegistered}
                    <Badge class="border border-emerald-500/20 bg-emerald-500/10 px-1.5 py-0 text-[11px] text-emerald-500">已在选手中</Badge>
                  {/if}
                </div>
                <div class="flex items-center gap-2">
                  {#if userState.id}
                    {#if isRegistered}
                      <Button variant="outline" size="sm" onclick={() => doUnregister(userState.id)} class="h-7 cursor-pointer border-red-500/20 text-[11px] text-red-600 dark:text-red-400 hover:bg-red-500/10 hover:text-red-300">取消报名</Button>
                    {:else}
                      <Button onclick={doRegister} size="sm" class="h-7 cursor-pointer text-[11px] font-bold">一键报名</Button>
                    {/if}
                  {/if}
                  {#if canManage}
                    <Button variant="outline" size="sm" onclick={() => (bulkAddOpen = true)} class="h-7 cursor-pointer text-[11px]">批量添加</Button>
                  {/if}
                </div>
              </div>

              <!-- Seed order: the dropdowns and the roster, no longer their own card -->
              {#if canManage && (tournament.players?.length || 0) >= 2}
                <div class="space-y-3 border-t border-border/60 pt-4">
                    <div class="flex flex-wrap items-center gap-2">
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          {#snippet child({ props })}
                            <Button {...props} size="sm" class="cursor-pointer text-[11px]">
                              <ShuffleIcon data-icon="inline-start" />
                              随机打乱
                              <ChevronDownIcon data-icon="inline-end" class="opacity-60" />
                            </Button>
                          {/snippet}
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="start" class="w-44">
                          <DropdownMenu.Item onSelect={shuffleRandom} class="cursor-pointer text-[12px]">
                            随机
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item onSelect={autoOptimize} class="cursor-pointer text-[12px]">
                            择优
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
    
                      <DropdownMenu.Root>
                        <DropdownMenu.Trigger>
                          {#snippet child({ props })}
                            <Button {...props} variant="outline" size="sm" class="cursor-pointer text-[11px]">
                              排序
                              <ChevronDownIcon data-icon="inline-end" class="opacity-60" />
                            </Button>
                          {/snippet}
                        </DropdownMenu.Trigger>
                        <DropdownMenu.Content align="start" class="w-44">
                          <DropdownMenu.Item onSelect={() => sortSeeds("mmr-desc")} class="cursor-pointer text-[12px]">
                            MMR 正序
                          </DropdownMenu.Item>
                          <DropdownMenu.Item onSelect={() => sortSeeds("mmr-asc")} class="cursor-pointer text-[12px]">
                            MMR 倒序
                          </DropdownMenu.Item>
                          <DropdownMenu.Separator />
                          <DropdownMenu.Item onSelect={() => sortSeeds("registered")} class="cursor-pointer text-[12px]">
                            报名时间
                          </DropdownMenu.Item>
                        </DropdownMenu.Content>
                      </DropdownMenu.Root>
                    </div>
                    <div class="flex max-h-75 flex-col gap-1.5 overflow-y-auto pr-1">
                      {#each seedOrder as pid, idx (pid)}
                        {@const p = tournament.players?.find((x) => x.id === pid)}
                        <div
                          class="flex items-center gap-1.5 rounded-xl border border-border bg-background/50 px-2 py-1.5 text-xs sm:gap-3 sm:px-4 sm:py-2 {dragIndex === idx
                            ? 'relative z-20 cursor-grabbing border-primary/60 bg-card shadow-lg'
                            : (seedSettling ? '' : 'transition-transform duration-150 ease-out')}"
                          style={dragIndex === idx
                            ? `transform: translateY(${dragOffset}px); transition: transform 90ms ease-out`
                            : `transform: translateY(${seedRowShift(idx)}px)`}
                          role="button"
                          tabindex="0"
                          data-seed-pid={pid}
                          title="拖动手柄换位（触屏可长按整行）"
                          oncontextmenu={(event) => event.preventDefault()}
                          onpointerdown={(event) => seedPointerDown(event, idx)}
                          onpointermove={seedPointerMove}
                          onpointerup={seedPointerUp}
                          onpointercancel={seedPointerUp}
                        >
                          <span
                            data-drag-grip
                            class="grid shrink-0 cursor-grab grid-cols-2 gap-[2px] px-0.5 py-1 [touch-action:none] active:cursor-grabbing sm:gap-[3px] sm:px-1.5 sm:py-1.5"
                            title="拖动排序"
                            role="img"
                            aria-label="拖动排序"
                          >
                            {#each Array(6) as _}
                              <span class="size-[3px] rounded-full bg-muted-foreground/45"></span>
                            {/each}
                          </span>
                          <span class="w-5 shrink-0 font-bold text-primary sm:w-6">#{idx + 1}</span>
                          <div class="min-w-0 flex-1">
                            <div class="flex items-center gap-1 sm:pr-0 sm:gap-1.5">
                              <Flag code={p?.flag} size={14} />
                              {#if racesOfPlayer(p).length}
                                <span class="flex shrink-0 items-center gap-0.5">
                                  {#each racesOfPlayer(p) as race, index (race)}
                                    <RaceIcon race={race} size={index === 0 ? 13 : 10} />
                                  {/each}
                                </span>
                              {:else}
                                <span class="shrink-0 text-[11px] text-muted-foreground" title="未知种族">?</span>
                              {/if}
                              <span class="min-w-0 truncate font-semibold">{playerName(pid)}</span>
                            </div>
                            <div class="mt-1 flex flex-wrap items-center gap-1.5 sm:mt-0.5">
                              <TierBadge tier={p?.ladder_tier} compact mmr={p?.ladder_mmr ?? 3000} />
                              <Badge variant="outline" class="px-1.5 py-0 font-mono text-[11px] text-muted-foreground">
                                {p?.ladder_games ?? 0} 场
                              </Badge>
                              {#if p?.ladder_active === false}
                                <span class="whitespace-nowrap text-[11px] text-amber-500/80">不活跃</span>
                              {/if}
                              <span class="ml-auto flex shrink-0 items-center gap-0.5 sm:hidden">
                                <button
                                  onclick={() => openEditPlayer(p)}
                                  class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-primary"
                                  title="编辑选手资料"
                                >
                                  <SettingsIcon class="w-3.5 h-3.5" />
                                </button>
                                {#if tournament.status === "registration"}
                                  <button
                                    onclick={() => doUnregister(pid)}
                                    class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-red-600 dark:text-red-400"
                                    title="注销此选手"
                                  >
                                    <TrashIcon class="w-3.5 h-3.5" />
                                  </button>
                                {/if}
                              </span>
                            </div>
                          </div>
                          <div class="hidden shrink-0 items-center gap-1 sm:flex">
                            <button
                              onclick={() => openEditPlayer(p)}
                              class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-primary"
                              title="编辑选手资料"
                            >
                              <SettingsIcon class="w-3.5 h-3.5" />
                            </button>
                            {#if tournament.status === "registration"}
                              <button
                                onclick={() => doUnregister(pid)}
                                class="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:text-red-600 dark:text-red-400"
                                title="注销此选手"
                              >
                                <TrashIcon class="w-3.5 h-3.5" />
                              </button>
                            {/if}
                          </div>
                        </div>
                      {/each}
                    </div>
                </div>
              {/if}
            </Card.Content>
          </Card.Root>

        </div>
      </div>
    {:else if tournament.status === "voting"}
      <!-- STAGE 2: VOTING -->
      <div class="grid grid-cols-1 items-start gap-6">
        <!-- Voting Slot List -->
        <div class="space-y-6">
          <Card.Root class="border-border bg-card">
            <Card.Header class="p-6">
              <Card.Title class="text-base font-bold flex items-center gap-2">
                <ClockIcon class="w-5 h-5 text-primary" />
                时间偏好点选（可多选）
              </Card.Title>
              <Card.Description class="text-xs">
                点击对应的时间框来投出赞成票。我们会根据票数最高的时间来安排赛程。
                投票后，如果该时间最终当选，会自动为你报名；不想参赛可在报名阶段取消。
              </Card.Description>
            </Card.Header>
            <Card.Content class="p-6 pt-0 space-y-4">
              <!-- Month navigation -->
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-1">
                  <button onclick={() => shiftVotingMonth(-1)} title="上个月" class="cursor-pointer rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground">‹</button>
                  <span class="min-w-28 text-center text-xs font-medium">{votingMonthLabel}</span>
                  <button onclick={() => shiftVotingMonth(1)} title="下个月" class="cursor-pointer rounded-md border border-border px-2 py-1 text-[11px] text-muted-foreground hover:text-foreground">›</button>
                </div>
                <div class="flex items-center gap-1">
                  <Button size="sm" onclick={() => (proposalDialogOpen = true)} class="h-7 cursor-pointer text-[11px]">自定义提案</Button>
                </div>
              </div>
              <!-- Calendar: a chip per slot inside its day -->
              <div class="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border/60 text-center md:grid">
                {#each ["一", "二", "三", "四", "五", "六", "日"] as label (label)}
                  <div class="bg-muted/60 py-1.5 text-[11px] font-medium text-muted-foreground">{label}</div>
                {/each}
                {#each votingDays as day, cellIndex (day?.iso ?? `blank-${cellIndex}`)}
                  {#if day}
                  <div class="relative min-h-24 bg-background p-1 text-left {day.past ? 'opacity-45' : ''}">
                    <div class="flex h-4 items-center justify-between px-0.5">
                      <span class="font-mono text-[11px] {day.isToday ? 'font-bold text-primary' : 'text-muted-foreground'}">
                        {day.day}
                      </span>
                      {#if !day.past}
                        <button
                          onclick={(event) => openQuickPick(event, day.iso)}
                          class="absolute right-1 top-1 cursor-pointer rounded px-1 text-[11px] leading-none text-muted-foreground hover:bg-muted/40 hover:text-primary"
                          title="在这天提一个时段"
                        >+</button>
                      {/if}
                    </div>
                    <div class="mt-1 space-y-1">
                      {#each day.options as opt (opt.proposed_time)}
                        {@const voted = opt.voters.some((v) => v.player_id === userState.id)}
                        <button
                          onclick={() => toggleVoteOption(opt.proposed_time, voted)}
                          title={opt.voters.map((v) => playerName(v.player_id)).join("、") || "还没人投票"}
                          class="flex w-full cursor-pointer items-center justify-between gap-1 rounded px-1 py-0.5 text-[11px] transition-colors {voted
                            ? 'bg-primary text-primary-foreground font-bold'
                            : opt.count > 0
                              ? 'bg-muted/40 text-foreground'
                              : 'bg-muted/70 text-muted-foreground hover:bg-muted/40 hover:text-primary'}"
                        >
                          <span class="font-mono">{opt.proposed_time.split("T")[1]?.slice(0, 5)}</span>
                          <span class="flex shrink-0 items-center gap-0.5">
                            {#each opt.voters.slice(0, 3) as voter (voter.player_id)}
                              <span
                                class="grid size-3.5 place-items-center rounded-full bg-background/80 text-[8px] font-bold text-primary"
                                title={playerName(voter.player_id)}
                              >{playerName(voter.player_id).slice(0, 1)}</span>
                            {/each}
                            {#if opt.count > 0}
                              <span
                                class="grid size-4 place-items-center rounded-full text-[9px] font-bold {voted
                                  ? 'bg-background text-primary'
                                  : 'bg-primary text-primary-foreground'}"
                                title="{opt.count} 票"
                              >{opt.count}</span>
                            {/if}
                          </span>
                        </button>
                      {/each}
                    </div>
                  </div>
                  {:else}
                    <div class="min-h-24 bg-muted/20"></div>
                  {/if}
                {/each}
              </div>
              <!-- Phone: only the days that already have slots -->
              <div class="space-y-2 md:hidden">
                {#each votingDays.filter((d) => d && d.options.length) as day (day.iso)}
                  <div class="rounded-lg border border-border/70 p-2 {day.past ? 'opacity-45' : ''}">
                    <div class="mb-1 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span class="font-mono {day.isToday ? 'font-bold text-primary' : ''}">
                        {day.iso.slice(5)} {weekdayLabel(day.iso)}
                      </span>
                      {#if !day.past}
                        <button onclick={(event) => openQuickPick(event, day.iso)} class="cursor-pointer text-[11px] text-primary">+ 添加</button>
                      {/if}
                    </div>
                    <div class="flex flex-wrap gap-1">
                      {#each day.options as opt (opt.proposed_time)}
                        {@const voted = opt.voters.some((v) => v.player_id === userState.id)}
                        <button
                          onclick={() => toggleVoteOption(opt.proposed_time, voted)}
                          class="flex cursor-pointer items-center gap-1 rounded px-2 py-1 text-[11px] {voted ? 'bg-primary font-bold text-primary-foreground' : opt.count > 0 ? 'bg-muted/40 text-foreground' : 'bg-muted text-muted-foreground'}"
                        >
                          <span>{opt.proposed_time.split("T")[1]?.slice(0, 5)}</span>
                          {#if opt.count > 0}
                            <span
                              class="grid size-4 place-items-center rounded-full text-[9px] font-bold {voted ? 'bg-background text-primary' : 'bg-primary text-primary-foreground'}"
                            >{opt.count}</span>
                          {/if}
                        </button>
                      {/each}
                    </div>
                  </div>
                {/each}
              </div>

              {#if quickPick}
                <div class="fixed inset-0 z-30" onclick={() => (quickPick = null)} role="presentation"></div>
                <div
                  class="fixed z-40 w-72 rounded-xl border border-border bg-card p-3 shadow-xl"
                  style="left: {quickPick.x}px; top: {quickPick.y}px"
                >
                  <div class="mb-2 flex items-center justify-between text-[11px] text-muted-foreground">
                    <span class="font-bold text-foreground">{quickPick.iso.slice(5)} {weekdayLabel(quickPick.iso)} 选择时段</span>
                    <button onclick={() => (quickPick = null)} class="cursor-pointer px-1 hover:text-foreground">×</button>
                  </div>
                  <div class="grid max-h-52 grid-cols-3 gap-1.5 overflow-y-auto">
                    {#each timeSlots as time (time)}
                      {@const existing = voteOptions.find((opt) => opt.proposed_time === `${quickPick.iso}T${time}`)}
                      {@const mine = existing?.voters.some((voter) => voter.player_id === userState.id)}
                      <button
                        onclick={() => voteAt(quickPick.iso, time)}
                        class="cursor-pointer rounded border px-1 py-1 text-[11px] transition-colors {mine ? 'border-primary bg-primary font-bold text-primary-foreground' : 'border-border hover:border-primary hover:text-primary'}"
                      >
                        {time}
                      </button>
                    {/each}
                  </div>
                  <p class="mt-2 text-[11px] text-muted-foreground">点一个时段就直接投票；已投的再点一次取消。</p>
                </div>
              {/if}
              {#if groupedVoteDates.length === 0}
                <p class="text-center text-[11px] text-muted-foreground">
                  目前还没有时间选项，请在下方「选择具体时段」里发起第一个。
                </p>
              {/if}
            </Card.Content>
          </Card.Root>

          <Card.Root class="border-border bg-card">
            <Card.Header class="flex flex-row items-center justify-between gap-2 p-4 pb-2">
              <div>
                <Card.Title class="text-sm font-bold">自定义选项投票</Card.Title>
                <Card.Description class="text-[11px]">
                  和时间无关的投票（服务器、版本、地图…）。点选项即投票，多选。
                </Card.Description>
              </div>
              <Button variant="outline" size="sm" onclick={() => (topicFormOpen = !topicFormOpen)} class="h-7 shrink-0 cursor-pointer text-[11px]">
                {topicFormOpen ? "收起" : "提案选项"}
              </Button>
            </Card.Header>
            <Card.Content class="space-y-3 p-4">
              {#if customVoteTopics.length === 0}
                <p class="text-[11px] text-muted-foreground">目前还没有自定义选项。</p>
              {:else}
                {#each customVoteTopics as topicData (topicData.topic)}
                  <div class="space-y-1.5">
                    <p class="text-[11px] font-semibold text-muted-foreground">{topicData.topic}</p>
                    <div class="flex flex-wrap gap-1.5">
                      {#each topicData.options as opt (opt.value)}
                        {@const voted = !!(tournament.custom_votes || []).find(
                          (cv) =>
                            cv.player_id === userState.id &&
                            cv.topic === topicData.topic &&
                            cv.value === opt.value,
                        )}
                        <button
                          onclick={() => toggleCustomVote(topicData.topic, opt.value, voted)}
                          title={opt.voters.map((v) => playerName(v.player_id)).join("、") || "还没人投票"}
                          class="flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors {voted ? 'border-primary bg-primary font-bold text-primary-foreground' : 'border-border text-foreground hover:border-primary hover:text-primary'}"
                        >
                          <span>{opt.value}</span>
                          <span class="grid size-4 place-items-center rounded-full text-[9px] font-bold {voted ? 'bg-background text-primary' : 'bg-primary text-primary-foreground'}">{opt.count}</span>
                        </button>
                      {/each}
                    </div>
                  </div>
                {/each}
              {/if}

              {#if topicFormOpen}
                <div class="border-t border-border/60 pt-3">
                  {#if userState.id}
                  <div class="space-y-3">
                  <div class="space-y-1">
                  <span class="text-[11px] font-bold text-muted-foreground block">选择投票主题</span>
                  <select
                  bind:value={customTopicSelect}
                  class="flex h-8 w-full rounded-md border border-input bg-background px-3 py-1 text-xs ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                  <option value="服务器">服务器 (Server)</option>
                  <option value="游戏版本">游戏版本 (Version)</option>
                  <option value="比赛地图">比赛地图 (Maps)</option>
                  <option value="new">新建自定义主题...</option>
                  </select>
                  </div>

                  {#if customTopicSelect === "new"}
                  <div class="space-y-1 animate-in fade-in slide-in-from-top-1 duration-200">
                  <span class="text-[11px] font-bold text-muted-foreground block">自定义主题名称</span>
                  <Input
                  bind:value={customTopicInput}
                  placeholder="例如: 比赛规则, BP赛制"
                  class="h-8 text-xs bg-background/50"
                  />
                  </div>
                  {/if}

                  <div class="space-y-1">
                  <span class="text-[11px] font-bold text-muted-foreground block">选项内容</span>
                  <Input
                  bind:value={customOptionInput}
                  placeholder="例如: 韩服, BO5双败, Neo Sylphid"
                  class="h-8 text-xs bg-background/50"
                  />
                  </div>

                  <Button
                  disabled={!customOptionInput || (customTopicSelect === 'new' && !customTopicInput)}
                  onclick={handleAddCustomVote}
                  class="w-full text-xs font-bold h-8 cursor-pointer mt-1"
                  >
                  添加选项并投票
                  </Button>
                  </div>
                  {:else}
                  <div
                  class="p-4 rounded-xl border border-dashed border-border bg-muted/20 text-center space-y-2.5"
                  >
                  <p class="text-xs text-muted-foreground leading-normal">
                  您需要先在右上角配置您的 <strong>Gamer ID</strong> 才能添加自定义投票提案。
                  </p>
                  <Button
                  variant="outline"
                  size="sm"
                  onclick={() => {
                  document.getElementById("header-profile-button")?.click();
                  }}
                  class="text-[11px] h-7 cursor-pointer"
                  >
                  立即配置游戏ID
                  </Button>
                  </div>
                  {/if}
                </div>
              {/if}
            </Card.Content>
          </Card.Root>
        </div>

        <Dialog.Root bind:open={proposalDialogOpen}>
          <Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-lg">
            <Dialog.Header>
              <Dialog.Title class="text-base">自定义提案</Dialog.Title>
              <Dialog.Description class="text-xs text-muted-foreground">不在推荐里的时间，自己挑日期和时段提出来。</Dialog.Description>
            </Dialog.Header>
        <!-- Add Option Sidebar -->
        <div class="space-y-6" id="vote-proposal">
          <Card.Root class="border-border bg-card">
            <Card.Header class="p-5 pb-3">
              <Card.Title class="text-sm font-bold flex items-center gap-2">
                <CalendarIcon class="w-4 h-4 text-primary" />
                提案一个新的时间
              </Card.Title>
            </Card.Header>
            <Card.Content class="p-4 pt-0 space-y-4">
              {#if userState.id}
                <div class="space-y-3">
                  <!-- Inline Calendar and Time Slots Card -->
                  <div
                    class="border border-border bg-background/30 rounded-xl overflow-hidden flex flex-col"
                  >
                    <div
                      class="p-3 border-b border-border/40 bg-muted/5 flex items-center justify-between text-[11px] font-bold text-muted-foreground"
                    >
                      <span>当前身份: {userState.id}</span>
                      <span class="text-primary">不可代投票</span>
                    </div>
                    <div class="p-3">
                      <Calendar
                        type="single"
                        bind:value={voteDate}
                        class="bg-transparent p-0 mx-auto"
                        weekdayFormat="short"
                      />
                    </div>
                    <!-- Scrollable slots grid in sidebar -->
                    <div
                      class="border-t border-border/60 p-3 max-h-40 overflow-y-auto"
                    >
                      <span
                        class="text-[11px] text-muted-foreground font-bold uppercase tracking-wider block mb-2"
                        >选择具体时段</span
                      >
                      <div class="grid grid-cols-3 gap-1.5">
                        {#each timeSlots as time}
                          <Button
                            variant={voteTime === time ? "default" : "outline"}
                            onclick={() => (voteTime = time)}
                            class="shadow-none text-[11px] h-7 py-1 px-1.5 cursor-pointer"
                          >
                            {time}
                          </Button>
                        {/each}
                      </div>
                    </div>
                  </div>

                  <div
                    class="p-3 bg-muted/20 border border-border rounded-xl text-xs space-y-2"
                  >
                    <div
                      class="text-[11px] text-muted-foreground leading-normal font-medium"
                    >
                      {#if voteDate && voteTime}
                        你选择的提案时间为:
                        <span class="font-bold text-foreground block mt-0.5">
                          {voteDate.toString()}
                          {voteTime}
                        </span>
                      {:else}
                        请在上方日历和时段中选择时间
                      {/if}
                    </div>
                    <Button
                      disabled={!voteDate || !voteTime}
                      onclick={doVote}
                      class="w-full text-xs font-bold h-8 cursor-pointer mt-1"
                    >
                      添加此选项并投票
                    </Button>
                  </div>
                </div>
              {:else}
                <div
                  class="p-4 rounded-xl border border-dashed border-border bg-muted/20 text-center space-y-2.5"
                >
                  <p class="text-xs text-muted-foreground leading-normal">
                    您需要先在右上角配置您的 <strong>Gamer ID</strong> 才能发起时间偏好提案。
                  </p>
                  <Button
                    variant="outline"
                    size="sm"
                    onclick={() => {
                      document.getElementById("header-profile-button")?.click();
                    }}
                    class="text-[11px] h-7 cursor-pointer"
                  >
                    立即配置游戏ID
                  </Button>
                </div>
              {/if}
            </Card.Content>
          </Card.Root>

        </div>
          </Dialog.Content>
        </Dialog.Root>
      </div>
    {:else if ["in_progress", "completed"].includes(tournament.status)}
      <!-- STAGE 3 & 4: BRACKET & RESULT -->
      <div class="space-y-6">
      <div class="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div class="space-y-6 lg:col-start-1 lg:row-start-1">
          {#if tournament.status === "completed" && podium}
            <Card.Root class="relative overflow-hidden border-border bg-card">
              <div class="pointer-events-none absolute inset-0 bg-linear-to-br from-amber-500/15 via-amber-500/5 to-transparent"></div>
              <div class="relative p-6 text-center">
                <TrophyIcon class="mx-auto h-12 w-12 animate-bounce text-amber-500 dark:text-amber-400" />
                <h2 class="mt-2 bg-linear-to-r from-amber-400 to-amber-200 bg-clip-text text-xl font-bold tracking-tight text-transparent">
                  冠军诞生！恭喜 {playerName(podium.champion)}
                </h2>
                <div class="mx-auto mt-4 grid max-w-md grid-cols-2 gap-3">
                  <div class="rounded-xl border border-border bg-card p-3">
                    <CrownIcon class="mx-auto mb-1 h-5 w-5 text-amber-600 dark:text-amber-400" />
                    <p class="mt-0.5 text-sm font-bold text-foreground">{playerName(podium.champion)}</p>
                  </div>
                  <div class="rounded-xl border border-border bg-card p-3">
                    <div class="mx-auto mb-1 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-400 text-[11px] font-bold text-black">2</div>
                    <p class="mt-0.5 text-sm font-bold text-foreground">{playerName(podium.runnerUp)}</p>
                  </div>
                </div>
              </div>
            </Card.Root>
          {/if}

          <div class="lg:hidden">{@render standingsCard()}</div>

          {@render bracketView()}
        </div>
        <div class="space-y-6 lg:col-start-2 lg:row-start-1">
          {@render nextMatchRail()}

          {#if tournament.status === "completed" && podium}
          <div class="hidden lg:block">{@render standingsCard()}</div>

            <Card.Root class="border-border bg-card">
              <Card.Header class="p-4 pb-2">
                <Card.Title class="text-sm font-bold">导出与分享</Card.Title>
              </Card.Header>
              <Card.Content class="space-y-2 p-4 pt-1">
                <Button variant="outline" size="sm" onclick={triggerJsonDownload} class="h-8 w-full cursor-pointer justify-start gap-1.5 text-xs">
                  <DownloadIcon class="h-3.5 w-3.5" />
                  导出赛事数据 (JSON)
                </Button>
                <Button variant="outline" size="sm" onclick={openWikiExport} class="h-8 w-full cursor-pointer justify-start gap-1.5 text-xs">
                  <FileTextIcon class="h-3.5 w-3.5" />
                  生成 Liquipedia Wiki 脚本
                </Button>
                <Button variant="outline" size="sm" onclick={() => window.open(liquipediaUrl, "_blank", "noopener,noreferrer")} class="h-8 w-full cursor-pointer justify-start gap-1.5 text-xs">
                  <ExternalLinkIcon class="h-3.5 w-3.5" />
                  在 Liquipedia 打开
                </Button>
              </Card.Content>
            </Card.Root>
          {/if}
        </div>
      </div>
      </div>
{/if}
  </div>
{/if}

<!-- Player detail dialog (roster + bracket) -->
<Dialog.Root bind:open={playerDetailOpen}>
  <Dialog.Content
    class="sm:max-w-3xl max-h-[85vh] overflow-y-auto p-0"
  >
    <Dialog.Header class="sr-only">
      <Dialog.Title>选手详情</Dialog.Title>
      <Dialog.Description>选手生涯数据与近期 MMR</Dialog.Description>
    </Dialog.Header>
    {#if playerDetailLoading}
      <div class="py-16 flex flex-col items-center gap-3 text-muted-foreground text-xs">
        <div class="w-6 h-6 rounded-full border-2 border-primary border-t-transparent animate-spin"></div>
        正在加载选手详情...
      </div>
    {:else if playerDetailPlayer}
      <div class="p-5">
        <PlayerDetail player={playerDetailPlayer} />
      </div>
    {:else}
      <div class="py-16 text-center text-xs text-muted-foreground italic">
        暂无该选手的生涯数据。
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<!-- Match Result Submission Dialog -->
<Dialog.Root bind:open={showMatchDialog}>
  <Dialog.Content class="max-w-95 bg-card border border-border">
    <Dialog.Header>
      <Dialog.Title class="text-base font-bold text-foreground">
        填报比赛结果
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        场次对局: {selectedMatch?.position} • {selectedMatch ? roundLabel(selectedMatch.round, totalRounds) : ""} • BO{bestOf}
      </Dialog.Description>
    </Dialog.Header>

    {#if selectedMatch}
      <div class="py-3 space-y-5">
        {#if bestOf > 1}
          <!-- Best-of series: enter the map score -->
          <div
            class="space-y-3 p-4 rounded-xl border border-border bg-background/30"
          >
<h4
              class="text-xs font-bold text-muted-foreground uppercase tracking-widest text-center"
            >
              填报比分 (BO{bestOf} · {loserAdvances ? "败者晋级" : "胜者晋级"})
            </h4>
            <div class="grid grid-cols-2 gap-2">
              <div class="rounded-lg border border-border bg-background/40 p-2 text-center">
                <p class="truncate text-[11px] font-bold text-foreground" title={playerName(selectedMatch.player1_id)}>
                  {playerName(selectedMatch.player1_id)}
                </p>
                <div class="mt-2 flex items-center justify-center gap-1">
                  <button
                    type="button"
                    disabled={submittingResult}
                    onclick={() => (resultScore1 = Math.max(0, (Number(resultScore1) || 0) - 1))}
                    class="flex h-7 w-7 items-center justify-center rounded-full border border-border text-base leading-none text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
                  >−</button>
                  <input
                    type="number"
                    min="0"
                    max={bestOfTarget}
                    bind:value={resultScore1}
                    disabled={submittingResult}
                    onblur={() =>
                      (resultScore1 = Math.min(
                        bestOfTarget,
                        Math.max(0, Math.round(Number(resultScore1) || 0)),
                      ))}
                    class="h-10 w-14 rounded-md border border-border bg-background text-center font-mono text-2xl font-bold text-foreground"
                  />
                  <button
                    type="button"
                    disabled={submittingResult}
                    onclick={() => (resultScore1 = Math.min(bestOfTarget, (Number(resultScore1) || 0) + 1))}
                    class="flex h-7 w-7 items-center justify-center rounded-full border border-border text-base leading-none text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
                  >+</button>
                </div>
              </div>
              <div class="rounded-lg border border-border bg-background/40 p-2 text-center">
                <p class="truncate text-[11px] font-bold text-foreground" title={playerName(selectedMatch.player2_id)}>
                  {playerName(selectedMatch.player2_id)}
                </p>
                <div class="mt-2 flex items-center justify-center gap-1">
                  <button
                    type="button"
                    disabled={submittingResult}
                    onclick={() => (resultScore2 = Math.max(0, (Number(resultScore2) || 0) - 1))}
                    class="flex h-7 w-7 items-center justify-center rounded-full border border-border text-base leading-none text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
                  >−</button>
                  <input
                    type="number"
                    min="0"
                    max={bestOfTarget}
                    bind:value={resultScore2}
                    disabled={submittingResult}
                    onblur={() =>
                      (resultScore2 = Math.min(
                        bestOfTarget,
                        Math.max(0, Math.round(Number(resultScore2) || 0)),
                      ))}
                    class="h-10 w-14 rounded-md border border-border bg-background text-center font-mono text-2xl font-bold text-foreground"
                  />
                  <button
                    type="button"
                    disabled={submittingResult}
                    onclick={() => (resultScore2 = Math.min(bestOfTarget, (Number(resultScore2) || 0) + 1))}
                    class="flex h-7 w-7 items-center justify-center rounded-full border border-border text-base leading-none text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40 cursor-pointer"
                  >+</button>
                </div>
              </div>
            </div>
            <div class="flex flex-wrap items-center justify-center gap-1.5">
              {#each scorePresets as preset (preset.join(":"))}
                {@const active = Number(resultScore1) === preset[0] && Number(resultScore2) === preset[1]}
                <button
                  type="button"
                  disabled={submittingResult}
                  onclick={() => {
                    resultScore1 = preset[0];
                    resultScore2 = preset[1];
                  }}
                  class="rounded-full border px-2.5 py-0.5 font-mono text-xs transition-colors cursor-pointer
                    {active
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border text-foreground/80 hover:border-foreground/40'}"
                >
                  {preset[0]} : {preset[1]}
                </button>
              {/each}
            </div>
            <p
              class="rounded-lg px-3 py-2 text-center text-xs
                {seriesScoreValid ? 'bg-muted/40 text-foreground' : 'bg-muted/60 text-muted-foreground'}"
            >
              {#if Number(resultScore1) === Number(resultScore2)}
                比分相同，无法判定胜者
              {:else if Math.max(Number(resultScore1) || 0, Number(resultScore2) || 0) !== bestOfTarget}
                BO{bestOf} 需要一方先到 {bestOfTarget} 分
              {:else}
                <span class="font-bold">{playerName(seriesOutcome.winner)}</span> 获胜 ·
                <span class="font-bold text-primary">{playerName(seriesOutcome.advancer)}</span>
                {loserAdvances ? "（败者）" : ""}晋级
              {/if}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={replayScoreLoading || submittingResult}
              onclick={loadReplayScore}
              class="w-full text-[11px] font-semibold h-8 cursor-pointer justify-center"
            >
              {replayScoreLoading
                ? "读取录像中..."
                : `从录像读取比分${replayScore ? `（${replayScore.games} 场）` : ""}`}
            </Button>
            <Button
              disabled={submittingResult || !seriesScoreValid}
              onclick={submitSeriesScore}
              class="w-full text-xs font-bold h-9 cursor-pointer justify-center"
            >
              {submittingResult ? "提交中..." : `提交比分 ${Number(resultScore1) || 0} : ${Number(resultScore2) || 0}`}
            </Button>
          </div>
        {:else}
          <!-- BO1: pick the game winner directly -->
          <div
            class="space-y-3 p-4 rounded-xl border border-border bg-background/30 text-center"
          >
            <h4
              class="text-xs font-bold text-muted-foreground uppercase tracking-widest"
            >
              判定游戏获胜方 ({loserAdvances ? "败者晋级" : "胜者晋级"})
            </h4>
            <p class="text-[11px] text-muted-foreground/85 leading-normal">
              {#if loserAdvances}
                本比赛为“败者晋级杯赛”，星际2游戏获胜的一方记大分 1
                分并被淘汰，失败的一方记 0 分并晋级下一轮。请选择本局星际2游戏的<strong
                  >获胜者</strong
                >：
              {:else}
                本比赛为“胜者晋级杯赛”，星际2游戏获胜的一方记大分 1
                分并晋级下一轮，失败的一方记 0 分并被淘汰。请选择本局星际2游戏的<strong
                  >获胜者</strong
                >：
              {/if}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={replayScoreLoading || submittingResult}
              onclick={loadReplayScore}
              class="w-full text-[11px] font-semibold h-8 cursor-pointer justify-center"
            >
              {replayScoreLoading
                ? "读取录像中..."
                : `从录像读取比分${replayScore ? `（${replayScore.games} 场）` : ""}`}
            </Button>
            {#if replayScore?.games > 0}
              <p class="text-[11px] text-muted-foreground leading-normal">
                录像显示
                <span class="font-bold text-foreground"
                  >{playerName(
                    replayScore.score1 > replayScore.score2
                      ? selectedMatch.player1_id
                      : selectedMatch.player2_id,
                  )}</span
                > 获胜（{replayScore.games} 场），请点击下方对应按钮确认。
              </p>
            {/if}
            <div class="flex flex-col gap-2 mt-1">
              <Button
                disabled={submittingResult}
                onclick={() => selectGameWinner(selectedMatch.player1_id)}
                class="w-full text-xs font-bold h-9 cursor-pointer justify-center"
              >
                游戏获胜者: {playerName(selectedMatch.player1_id)} ({loserAdvances ? "对方晋级" : "晋级下一轮"})
              </Button>
              <Button
                disabled={submittingResult}
                onclick={() => selectGameWinner(selectedMatch.player2_id)}
                class="w-full text-xs font-bold h-9 cursor-pointer justify-center"
              >
                游戏获胜者: {playerName(selectedMatch.player2_id)} ({loserAdvances ? "对方晋级" : "晋级下一轮"})
              </Button>
            </div>
          </div>
        {/if}

        <!-- Walkover / Forfeit -->
        <div
          class="space-y-2.5 p-4 rounded-xl border border-border bg-destructive/5 text-center"
        >
          <h4
            class="text-xs font-bold text-destructive/80 uppercase tracking-widest"
          >
            弃权判定
          </h4>
          <p class="text-[11px] text-muted-foreground">
            若某方选手未能按时出席，可直接判定另一方弃权晋级下一轮。
          </p>
          <div class="grid grid-cols-2 gap-2 mt-1">
            <Button
              variant="outline"
              size="sm"
              onclick={() => recordWalkover(selectedMatch.player2_id)}
              disabled={submittingResult}
              class="text-[11px] font-semibold border-red-500/20 text-foreground hover:bg-red-500/10 cursor-pointer text-center truncate px-2"
            >
              {playerName(selectedMatch.player2_id)} 晋级 (对方弃权)
            </Button>
            <Button
              variant="outline"
              size="sm"
              onclick={() => recordWalkover(selectedMatch.player1_id)}
              disabled={submittingResult}
              class="text-[11px] font-semibold border-red-500/20 text-foreground hover:bg-red-500/10 cursor-pointer text-center truncate px-2"
            >
              {playerName(selectedMatch.player1_id)} 晋级 (对方弃权)
            </Button>
          </div>
        </div>

        <!-- Rollback / Reset match result -->
        {#if selectedMatch.status === 'completed' || selectedMatch.status === 'walkover'}
          <div
            class="space-y-2.5 p-4 rounded-xl border border-amber-500/20 bg-amber-500/5 text-center"
          >
            <h4
              class="text-xs font-bold text-amber-500 uppercase tracking-widest"
            >
              回滚比赛结果
            </h4>
            <p class="text-[11px] text-muted-foreground leading-normal">
              完全清除此场比赛的比分及晋级关系，将其状态重设为“未开始”。
            </p>
            <Button
              variant="destructive"
              size="sm"
              onclick={doRollback}
              disabled={submittingResult}
              class="w-full text-xs font-bold h-9 cursor-pointer justify-center"
            >
              回滚本场比赛成绩
            </Button>
          </div>
        {/if}
      </div>
    {/if}

    <Dialog.Footer class="mt-1">
      <Button
        variant="ghost"
        size="sm"
        onclick={() => {
          showMatchDialog = false;
          selectedMatch = null;
        }}
        class="w-full text-xs h-8 cursor-pointer"
      >
        取消
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<!-- Dialog for ending voting and selecting final time -->
<Dialog.Root bind:open={showStatusTimeDialog}>
  <Dialog.Content class="max-w-100 bg-card border border-border">
    <Dialog.Header>
      <Dialog.Title
        class="text-lg font-bold tracking-tight text-foreground flex items-center gap-2"
      >
        <ClockIcon class="w-5 h-5 text-primary" />
        确定比赛时间
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        请按北京时间（UTC+8）填写。开启报名后，选手会看到自己时区的换算结果。
      </Dialog.Description>
    </Dialog.Header>

    <div class="space-y-4 py-3">
      <!-- Custom Input -->
      <div class="space-y-1.5">
        <label
          for="final-time-input"
          class="text-xs font-bold text-muted-foreground"
          >确定的比赛时间 (支持输入自定义文字)</label
        >
        <Input
          id="final-time-input"
          bind:value={selectedFinalTime}
          placeholder="例如: 2026-06-20 20:00 或 本周六晚8点"
          class="bg-background border-border text-foreground text-xs"
        />
      </div>

      <!-- Voted Options to pick -->
      {#if voteOptions.length > 0}
        <div class="space-y-2">
          <span class="text-xs font-bold text-muted-foreground block"
            >根据投票结果快捷点选：</span
          >
          <div
            class="grid grid-cols-1 gap-2 max-h-40 overflow-y-auto pr-1"
          >
            {#each voteOptions as opt}
              {@const displayTime = formatVoteTime(opt.proposed_time)}
              <button
                type="button"
                onclick={() => (selectedFinalTime = displayTime)}
                class="flex items-center justify-between px-3 py-2.5 rounded-xl border transition-all text-xs cursor-pointer text-left
                {selectedFinalTime === displayTime
                  ? 'bg-muted/40 border-primary text-primary font-bold'
                  : 'bg-background/40 border-border hover:border-primary/40 hover:bg-background/80 text-foreground'}"
              >
                <span>{displayTime}</span>
                <Badge
                  variant="secondary"
                  class="bg-muted/40 text-primary font-bold text-[11px]"
                >
                  {opt.count} 票
                </Badge>
              </button>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    <Dialog.Footer class="flex flex-col sm:flex-row gap-2 mt-2">
      <Button
        variant="outline"
        size="sm"
        onclick={() => (showStatusTimeDialog = false)}
        class="w-full sm:w-auto text-xs"
      >
        取消
      </Button>
      <Button
        size="sm"
        onclick={confirmEndVoting}
        class="w-full sm:w-auto text-xs font-bold"
      >
        确定并开启报名
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

{#snippet drawCard(candidate, label, adoptable)}
  <div class="flex flex-col gap-3 rounded-xl border border-border bg-background/50 p-4">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="flex items-baseline gap-2">
        <span class="text-[11px] text-muted-foreground">{label}</span>
        <span class="font-mono text-base font-bold text-primary"
          >{(candidate.score ?? 0).toFixed(1)}</span
        >
        <span class="text-[11px] text-muted-foreground">分</span>
      </div>
      {#if adoptable}
        <Button
          size="sm"
          onclick={() => adoptCandidate(candidate)}
          disabled={adoptingSeed}
          class="cursor-pointer text-[11px] font-bold"
        >
          采用这份签
        </Button>
      {:else}
        <span class="text-[11px] font-bold text-muted-foreground">正在使用</span>
      {/if}
    </div>

    <div class="text-[11px] font-mono text-muted-foreground">
      决赛 {gapLabel(candidate?.final?.expectedGap)}（悬殊 {Math.round(
        (candidate?.final?.blowoutProb ?? 0) * 100,
      )}%）· 半决赛 {gapLabel(candidate?.semifinal?.expectedGap)} · 首轮 {gapLabel(
        candidate?.rounds?.[0]?.expectedGap,
      )}
    </div>

    {#if finalPairingLine(candidate.finalPairing)}
      <div class="text-[11px] text-muted-foreground">
        {finalPairingLine(candidate.finalPairing)}
      </div>
    {/if}

    {#if candidate.bracket?.length}
      <div class="text-[11px] text-muted-foreground">
        <span class="font-bold text-foreground/80">预测预览 · 不写入赛程</span>
      </div>
      <div class="overflow-x-auto">
        <BracketPreview
          bracket={candidate.bracket}
          seedOrder={candidate.seedOrder || []}
          players={tournament.players || []}
          editable={!adoptable}
          onswap={swapSeedsById}
          dense
        />
      </div>
    {/if}
  </div>
{/snippet}

{#if canManage}
  <!-- Random draw: scored shuffles, candidates ranked by final-first bracket balance -->
  <Dialog.Root bind:open={showDrawDialog}>
    <Dialog.Content
      class="w-[96vw] sm:max-w-[1680px] h-[92vh] max-h-[92vh] overflow-y-auto bg-card border border-border p-5 flex flex-col gap-3"
    >
      <Dialog.Header>
        <Dialog.Title
          class="text-lg font-bold tracking-tight text-foreground flex items-center gap-2"
        >
          <ShuffleIcon class="w-5 h-5 text-primary" />
          随机抽签（评分择优）
        </Dialog.Title>
        <Dialog.Description class="text-xs text-muted-foreground">
          从 {drawResult?.attempts ?? DRAW_ATTEMPTS} 份随机签里按评分留前 {DRAW_KEEP} 份。
        </Dialog.Description>
      </Dialog.Header>

      {#if drawResult?.auto}
        <div class="text-xs text-muted-foreground">
          按天梯标准排序的评分
          <span class="font-mono font-bold text-foreground"
            >{(drawResult.auto.score ?? 0).toFixed(1)}</span
          >
        </div>
      {/if}

      {#if drawResult?.current?.bracket?.length}
        {@render drawCard(drawResult.current, "当前签", false)}
      {/if}

      {#if drawLoading}
        <div class="py-10 text-center text-xs text-muted-foreground">
          正在抽取并评分…
        </div>
      {:else if !(drawResult?.candidates?.length > 0)}
        <div class="py-10 text-center text-xs text-muted-foreground">
          没有可用的候选签，请点「重新抽签」重试。
        </div>
      {:else}
        <div class="grid gap-3 lg:grid-cols-2 2xl:grid-cols-3">
          {#each drawResult.candidates as candidate, index}
            {@render drawCard(candidate, `#${index + 1}`, true)}
          {/each}
        </div>
      {/if}

      {#if drawVersions.length}
        <div class="mt-3 rounded-lg border border-border/60">
          <div class="flex items-center justify-between border-b border-border/40 px-3 py-2">
            <span class="text-[11px] font-bold text-muted-foreground">历次抽签（可回头采纳）</span>
            <span class="text-[11px] text-muted-foreground">{drawVersions.length} 条</span>
          </div>
          <div class="max-h-[46vh] overflow-y-auto">
            {#each drawVersions as version}
              <div class="border-t border-border/30 px-3 py-2">
                <div class="flex items-center justify-between gap-2 text-[11px]">
                  <span class="font-mono text-muted-foreground">#{version.id}</span>
                  <span class="text-muted-foreground">{new Date(version.created_at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</span>
                  <span class="font-mono">分 {version.score == null ? '—' : Number(version.score).toFixed(1)}</span>
                  <span class="font-mono {Number(version.repeats) > 0 ? 'text-amber-500' : 'text-muted-foreground'}"
                    >重复 {version.repeats ?? '—'}</span
                  >
                  {#if version.adopted}
                    <span class="text-emerald-500">已采纳</span>
                  {:else}
                    <Button
                      variant="outline"
                      size="sm"
                      class="h-6 px-2 text-[11px]"
                      disabled={adoptingVersion === version.id}
                      onclick={() => adoptVersion(version)}
                      >{adoptingVersion === version.id ? '采纳中…' : '采纳'}</Button
                    >
                  {/if}
                </div>
                {#if version.bracket?.length}
                  <div class="mt-1.5 rounded-md border border-border/40 bg-background/40 p-1">
                    <BracketPreview
                      bracket={version.bracket}
                      seedOrder={version.seed_order}
                      players={tournament.players}
                      dense
                    />
                  </div>
                {/if}
              </div>
            {/each}
          </div>
        </div>
      {/if}
      <Dialog.Footer class="flex flex-col sm:flex-row gap-2 mt-2">
        <Button
          variant="outline"
          size="sm"
          onclick={() => (showDrawDialog = false)}
          class="w-full sm:w-auto text-xs"
        >
          关闭
        </Button>
        <Button
          size="sm"
          onclick={runDraw}
          disabled={drawLoading}
          class="w-full sm:w-auto text-xs font-bold gap-1"
        >
          <ShuffleIcon data-icon="inline-start" />
          {drawLoading ? "抽签中…" : "重新抽签"}
        </Button>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
{/if}

<!-- Match Replay Details Dialog -->
<Dialog.Root bind:open={showMatchDetailsDialog}>
  <Dialog.Content
    class="sm:max-w-237.5 w-[95vw] max-h-[85vh] overflow-y-auto bg-card border border-border p-6 flex flex-col gap-4"
  >
    <Dialog.Header>
      <Dialog.Title
        class="text-lg font-bold text-foreground flex items-center justify-between"
      >
        <span>比赛对局分析与录像</span>
        {#if selectedMatch}
          {@const smP1Pick = selectedMatch.p1_pick_race || selectedMatch.p1_race || null}
          {@const smP1Play = selectedMatch.p1_play_race || selectedMatch.p1_race || smP1Pick}
          {@const smP2Pick = selectedMatch.p2_pick_race || selectedMatch.p2_race || null}
          {@const smP2Play = selectedMatch.p2_play_race || selectedMatch.p2_race || smP2Pick}
          <span class="flex items-center gap-1.5 text-xs text-muted-foreground font-mono">
            <span>场次 {selectedMatch.position} •</span>
            <RaceIcon race={smP1Pick} size={13} />
            {#if smP1Pick === "R" && smP1Play && smP1Play !== "R"}
              <RaceIcon race={smP1Play} size={11} />
            {/if}
            <span>{playerName(selectedMatch.player1_id)}</span>
            <span class="text-muted-foreground">vs</span>
            <RaceIcon race={smP2Pick} size={13} />
            {#if smP2Pick === "R" && smP2Play && smP2Play !== "R"}
              <RaceIcon race={smP2Play} size={11} />
            {/if}
            <span>{playerName(selectedMatch.player2_id)}</span>
          </span>
        {/if}
      </Dialog.Title>
    </Dialog.Header>

    {#if loadingReplays}
      <div
        class="flex flex-col items-center justify-center py-12 gap-2 text-muted-foreground text-xs"
      >
        <div
          class="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin"
        ></div>
        <span>正在读取录像数据...</span>
      </div>
    {:else}
      <div class="grid grid-cols-1 md:grid-cols-4 gap-4 flex-1">
        <!-- Sidebar Replays List -->
        <div
          class="md:col-span-1 space-y-3 border-b md:border-b-0 md:border-r border-border pb-4 md:pb-0 md:pr-4"
        >
          <div class="flex items-center justify-between">
            <span
              class="text-xs font-bold text-muted-foreground uppercase tracking-wider"
              >录像场次</span
            >
            <span
              class="text-[11px] bg-muted/40 text-foreground px-1.5 py-0.5 rounded font-mono font-bold"
              >{matchReplays.length} 局</span
            >
          </div>

          <div class="space-y-1.5 max-h-55 overflow-y-auto pr-1">
            {#each matchReplays as rep, idx}
              <button
                onclick={() => {
                  selectedReplay = rep;
                  activeReplayTab = "overview";
                }}
                class="w-full text-left text-xs p-2.5 rounded-xl border transition-all flex flex-col gap-1 cursor-pointer
                {selectedReplay?.id === rep.id
                  ? 'bg-muted/40 border-primary text-primary font-bold shadow'
                  : 'bg-background/40 border-border hover:bg-background/80 text-foreground'}"
              >
                <span class="truncate block font-semibold">Game {idx + 1}</span>
                <span class="text-[11px] text-muted-foreground truncate"
                  >{rep.map_name || "未知地图"}</span
                >
              </button>
            {/each}
            {#if matchReplays.length === 0}
              <p
                class="text-[11px] text-muted-foreground italic text-center py-4"
              >
                暂无录像
              </p>
            {/if}
          </div>

          <!-- Upload Area -->
          <div class="pt-2">
            <label
              class="w-full h-24 border border-dashed border-border/80 hover:border-primary/50 bg-background/30 hover:bg-background/50 rounded-xl flex flex-col items-center justify-center gap-1.5 cursor-pointer transition-all p-3 text-center relative overflow-hidden"
              ondragover={(e) => e.preventDefault()}
              ondragenter={(e) => e.preventDefault()}
              ondrop={handleFileDrop}
            >
              <input
                type="file"
                accept=".SC2Replay"
                multiple
                onchange={handleFileUpload}
                disabled={uploadingReplays}
                class="hidden"
              />
              {#if uploadingReplays}
                <div
                  class="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin"
                ></div>
                <span class="text-[11px] text-muted-foreground"
                  >正在解析并保存...</span
                >
              {:else}
                <UploadCloudIcon
                  class="w-6 h-6 text-muted-foreground animate-pulse"
                />
                <span class="text-[11px] font-medium text-foreground"
                  >点击或拖拽上传</span
                >
                <span class="text-[11px] text-muted-foreground"
                  >仅限 .SC2Replay 格式</span
                >
              {/if}
            </label>
          </div>
        </div>

        <!-- Replay Content Area -->
        <div class="md:col-span-3 flex flex-col gap-3 min-h-75">
          {#if selectedReplay}
            <!-- Mini Tab Bar -->
            <div
              class="flex gap-1 border-b border-border/60 pb-1.5 overflow-x-auto text-[11px]"
            >
              {#each [{ id: "overview", label: "对局概览", icon: FileTextIcon }, { id: "build_order", label: "建造顺序", icon: ListOrderedIcon }, { id: "curves", label: "农民折线", icon: TrendingUpIcon }, { id: "chat", label: "聊天历史", icon: MessageSquareIcon }] as tab}
                <button
                  onclick={() => (activeReplayTab = tab.id)}
                  class="flex items-center gap-1 px-3 py-1.5 rounded-lg font-semibold transition-all cursor-pointer
                  {activeReplayTab === tab.id
                    ? 'bg-primary text-primary-foreground font-bold shadow'
                    : 'text-muted-foreground hover:bg-muted/40 hover:text-foreground'}"
                >
                  <tab.icon class="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              {/each}
            </div>

            <!-- Tab content: Overview -->
            {#if activeReplayTab === "overview"}
              <div class="space-y-4 pt-1">
                 <div class="grid grid-cols-3 gap-3">
                  <div
                    class="p-3 bg-background/50 border border-border rounded-xl"
                  >
                    <p
                      class="text-[11px] text-muted-foreground uppercase font-bold tracking-wider"
                    >
                      地图
                    </p>
                    <p class="text-sm font-bold mt-0.5 text-foreground truncate" title={selectedReplay.map_name || "未知地图"}>
                      {selectedReplay.map_name || "未知地图"}
                    </p>
                  </div>
                  <div
                    class="p-3 bg-background/50 border border-border rounded-xl"
                  >
                    <p
                      class="text-[11px] text-muted-foreground uppercase font-bold tracking-wider"
                    >
                      游戏时长
                    </p>
                    <p class="text-sm font-bold mt-0.5 text-foreground">
                      {formatDuration(selectedReplay.game_length)}
                    </p>
                  </div>
                  <div
                    class="p-3 bg-background/50 border border-border rounded-xl"
                  >
                    <p
                      class="text-[11px] text-muted-foreground uppercase font-bold tracking-wider"
                    >
                      对局时间
                    </p>
                    <p class="text-[11px] font-bold mt-1 text-foreground leading-tight truncate" title={formatReplayTime(selectedReplay.parsed_data?.start_time)}>
                      {formatReplayTime(selectedReplay.parsed_data?.start_time)}
                    </p>
                  </div>
                </div>

                <div
                  class="border border-border rounded-xl overflow-hidden bg-background/30"
                >
                  <div
                    class="p-2.5 bg-muted/20 border-b border-border/40 text-[11px] font-bold text-muted-foreground uppercase tracking-wider"
                  >
                    对局结果
                  </div>
                  <div class="p-3 divide-y divide-border/40 space-y-2">
                    {#each selectedReplay.parsed_data?.teams || [] as team, tIdx}
                      {#each team.players || [] as player}
                        <div
                          class="flex items-center justify-between text-xs py-1.5 {tIdx ===
                          0
                            ? 'text-foreground'
                            : ''}"
                        >
                          <span class="font-semibold flex items-center gap-1.5">
                            <span
                              class="w-4 h-4 rounded-full bg-linear-to-br from-primary to-indigo-600 flex items-center justify-center text-[11px] font-bold text-white uppercase"
                              >{player.name.slice(0, 1)}</span
                            >
                            {player.name}
                            <Badge
                              variant="outline"
                              class="text-[11px] px-1 py-0 border-border uppercase tracking-wider"
                              >{player.race}</Badge
                            >
                          </span>
                          {#if selectedReplay.winner === player.name}
                            <Badge
                              class="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[11px] font-bold"
                              >WINNER</Badge
                            >
                          {:else}
                            <span class="text-[11px] text-muted-foreground"
                              >LOSS</span
                            >
                          {/if}
                        </div>
                      {/each}
                    {/each}
                  </div>
                </div>

                <!-- Delete & Download Action -->
                <div
                  class="flex items-center gap-2 pt-2 border-t border-border/40"
                >
                  <Button
                    variant="outline"
                    size="sm"
                    onclick={() => downloadReplay(selectedReplay.id)}
                    class="text-xs h-8 cursor-pointer border-border text-primary gap-1"
                  >
                    <DownloadIcon class="w-3.5 h-3.5" /> 下载 SC2Replay
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onclick={() => handleDeleteReplay(selectedReplay.id)}
                    class="text-xs h-8 cursor-pointer gap-1"
                  >
                    <TrashIcon class="w-3.5 h-3.5" /> 删除录像
                  </Button>
                </div>
              </div>

              <!-- Tab content: Build Order -->
            {:else if activeReplayTab === "build_order"}
              <div
                class="grid grid-cols-2 gap-4 flex-1 pt-1 max-h-75 overflow-y-auto pr-1"
              >
                {#each selectedReplay.parsed_data?.teams || [] as team, teamIdx}
                  {@const player = team.players?.[0]}
                  <div
                    class="space-y-2 bg-background/20 border border-border p-3 rounded-xl flex flex-col"
                  >
                    <div
                      class="flex items-center justify-between border-b border-border/40 pb-1"
                    >
                      <span
                        class="font-bold text-xs text-foreground truncate block"
                        >{player?.name || "Player"}</span
                      >
                      <Badge
                        variant="outline"
                        class="text-[11px] uppercase tracking-wider shrink-0"
                        >{player?.race || "?"}</Badge
                      >
                    </div>
                    <div
                      class="space-y-1.5 overflow-y-auto max-h-55 text-[11px] pr-1"
                    >
                      {#each (player?.build_order || []).filter((item) => !item.is_worker) as bo}
                        <div
                          class="flex items-center justify-between py-1 border-b border-border/10"
                        >
                          <span class="font-medium text-foreground truncate"
                            >{bo.unit}</span
                          >
                          <div
                            class="flex items-center gap-2 shrink-0 font-mono text-muted-foreground"
                          >
                            {#if bo.supply}
                              <span>{bo.supply} </span>
                            {/if}
                            <span>{formatDuration(bo.start_time)}</span>
                          </div>
                        </div>
                      {/each}
                      {#if (player?.build_order || []).length === 0}
                        <p
                          class="text-center italic text-muted-foreground py-4"
                        >
                          无建造顺序记录
                        </p>
                      {/if}
                    </div>
                  </div>
                {/each}
              </div>

              <!-- Tab content: Curves -->
            {:else if activeReplayTab === "curves"}
              <div class="space-y-3 pt-1 flex-1 flex flex-col justify-between">
                <div
                  class="flex items-center justify-between text-[11px] text-muted-foreground font-semibold"
                >
                  <span>横轴：时间 (分钟) • 纵轴：农民数 (人)</span>
                  <div class="flex gap-3">
                    <span class="flex items-center gap-1"
                      ><span class="w-2.5 h-1 bg-blue-500 rounded"></span>
                      {selectedReplay.parsed_data.teams?.[0]?.players?.[0]
                        ?.name}</span
                    >
                    <span class="flex items-center gap-1"
                      ><span class="w-2.5 h-1 bg-rose-500 rounded"></span>
                      {selectedReplay.parsed_data.teams?.[1]?.players?.[0]
                        ?.name}</span
                    >
                  </div>
                </div>

                <div
                  class="w-full bg-background/50 border border-border rounded-xl p-4 flex items-center justify-center flex-1"
                >
                  {#if selectedReplay.parsed_data.teams?.[0]?.players?.[0]?.workers_curve?.length > 0}
                    {@const c1 =
                      selectedReplay.parsed_data.teams[0].players[0]
                        .workers_curve}
                    {@const c2 =
                      selectedReplay.parsed_data.teams[1]?.players?.[0]
                        ?.workers_curve || []}
                    {@const totalDurMin = selectedReplay.game_length / 60}
                    {@const maxWorkers = 80}
                    <svg
                      viewBox="0 0 500 200"
                      class="w-full h-44 overflow-visible"
                    >
                      <!-- Grid lines -->
                      <line
                        x1="0"
                        y1="200"
                        x2="500"
                        y2="200"
                        stroke="#333"
                        stroke-width="1.5"
                      />
                      <line
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="200"
                        stroke="#333"
                        stroke-width="1.5"
                      />
                      <line
                        x1="0"
                        y1="100"
                        x2="500"
                        y2="100"
                        stroke="#222"
                        stroke-dasharray="3,3"
                      />
                      <line
                        x1="0"
                        y1="50"
                        x2="500"
                        y2="50"
                        stroke="#222"
                        stroke-dasharray="3,3"
                      />
                      <line
                        x1="0"
                        y1="150"
                        x2="500"
                        y2="150"
                        stroke="#222"
                        stroke-dasharray="3,3"
                      />

                      <!-- Path 1 (Blue) -->
                      <polyline
                        fill="none"
                        stroke="#3b82f6"
                        stroke-width="2.5"
                        points={getSvgPath(
                          c1,
                          500,
                          200,
                          totalDurMin,
                          maxWorkers,
                        )}
                      />
                      <!-- Path 2 (Red) -->
                      {#if c2.length > 0}
                        <polyline
                          fill="none"
                          stroke="#f43f5e"
                          stroke-width="2.5"
                          points={getSvgPath(
                            c2,
                            500,
                            200,
                            totalDurMin,
                            maxWorkers,
                          )}
                        />
                      {/if}
                    </svg>
                  {:else}
                    <p class="text-xs text-muted-foreground italic">
                      本局无追踪指标，无法渲染农民图表。
                    </p>
                  {/if}
                </div>
              </div>

              <!-- Tab content: Chat -->
            {:else if activeReplayTab === "chat"}
              <div
                class="border border-border bg-background/40 rounded-xl p-3 flex-1 overflow-y-auto max-h-75 text-[11px] space-y-2.5 font-mono"
              >
                {#each selectedReplay.parsed_data?.chat || [] as msg}
                  <div class="flex items-start gap-1.5 leading-normal">
                    <span class="text-muted-foreground shrink-0"
                      >[{formatDuration(msg.time)}]</span
                    >
                    <span class="font-bold text-primary shrink-0"
                      >{msg.player}:</span
                    >
                    <span class="text-foreground break-all">{msg.text}</span>
                  </div>
                {/each}
                {#if (selectedReplay.parsed_data?.chat || []).length === 0}
                  <p class="text-center italic text-muted-foreground py-8">
                    本局没有聊天记录
                  </p>
                {/if}
              </div>
            {/if}
          {:else}
            <!-- Empty state -->
            <div
              class="flex-1 border border-dashed border-border rounded-xl bg-background/20 flex flex-col items-center justify-center py-16 text-center text-muted-foreground gap-3"
            >
              <FileTextIcon class="w-10 h-10 text-muted-foreground" />
              <div>
                <h4 class="text-xs font-bold text-foreground">
                  未关联任何录像
                </h4>
                <p class="text-[11px] text-muted-foreground mt-0.5">
                  请通过左侧面板的上传入口上传此场比赛的 `.SC2Replay`
                  录像文件进行入库。
                </p>
              </div>
            </div>
          {/if}
        </div>
      </div>
    {/if}

    <Dialog.Footer
      class="mt-2 border-t border-border pt-3 flex flex-row items-center justify-between gap-3"
    >
      {#if tournament.status === "in_progress"}
        <Button
          variant="outline"
          size="sm"
          onclick={() => {
            prepareResultInputs(selectedMatch);
            showMatchDetailsDialog = false;
            showMatchDialog = true;
          }}
          class="text-xs h-8 border-amber-500/20 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 cursor-pointer"
        >
          修改比分 / 重新填报
        </Button>
      {/if}
      <Button
        variant="ghost"
        size="sm"
        onclick={() => {
          showMatchDetailsDialog = false;
          selectedMatch = null;
          matchReplays = [];
          selectedReplay = null;
        }}
        class="text-xs h-8 cursor-pointer"
      >
        关闭面板
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<!-- Liquipedia Wiki Export Dialog -->
<Dialog.Root bind:open={showWikiDialog}>
  <Dialog.Content
    class="max-w-125 bg-card border border-border p-6 flex flex-col gap-4"
  >
    <Dialog.Header>
      <Dialog.Title
        class="text-lg font-bold text-foreground flex items-center gap-2"
      >
        <FileTextIcon class="w-5 h-5 text-primary" />
        Liquipedia Wiki 代码导出
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        为您自动统计赛事结果、比分及录像分析数据，生成匹配的 Liquipedia Bracket
        格式代码。
      </Dialog.Description>
    </Dialog.Header>

    {#if loadingWiki}
      <div
        class="flex flex-col items-center justify-center py-12 gap-2 text-muted-foreground text-xs"
      >
        <div
          class="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin"
        ></div>
        <span>正在编译生成代码...</span>
      </div>
    {:else}
      <div class="space-y-4">
        <div class="relative">
          <textarea
            readonly
            value={generatedWikiText}
            class="w-full h-64 bg-background border border-border rounded-xl p-3 text-[11px] font-mono text-foreground focus-visible:outline-none resize-none"
          ></textarea>
        </div>

        <a
          href={liquipediaUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="inline-flex items-center gap-1 text-[11px] text-primary hover:underline"
        >
          <ExternalLinkIcon class="w-3.5 h-3.5" /> 在 Liquipedia 打开本页（复制粘贴后预览）
        </a>

        <div class="flex gap-2">
          <Button
            variant="outline"
            size="sm"
            onclick={() => (showWikiDialog = false)}
            class="flex-1 text-xs h-9 cursor-pointer"
          >
            取消
          </Button>
          <Button
            size="sm"
            onclick={copyWikiToClipboard}
            class="flex-1 text-xs font-semibold h-9 cursor-pointer gap-1.5"
          >
            <CopyIcon class="w-3.5 h-3.5" /> 复制 Wiki 代码
          </Button>
        </div>
      </div>
    {/if}
  </Dialog.Content>
</Dialog.Root>

<!-- Participant Profile Edit Dialog -->
<Dialog.Root bind:open={showPlayerEditDialog}>
  <Dialog.Content
    class="max-w-105 bg-card border border-border p-6 flex flex-col gap-4"
  >
    <Dialog.Header>
      <Dialog.Title
        class="text-base font-bold text-foreground flex items-center gap-2"
      >
        <SettingsIcon class="w-5 h-5 text-primary" />
        编辑选手资料
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        配置选手的展示名称、国籍、战队前缀等 Liquipedia Wiki 导出字段。
      </Dialog.Description>
    </Dialog.Header>

    <div class="space-y-4 py-2">
      <!-- ID -->
      <div class="space-y-1.5">
        <label
          for="edit-player-id"
          class="text-xs font-bold text-muted-foreground"
          >选手唯一 ID (Player ID)</label
        >
        <Input
          id="edit-player-id"
          bind:value={editPlayerNewId}
          placeholder="选手唯一 ID（修改后会自动刷新全库所有对局和记录）"
          class="bg-background border-border text-foreground text-xs"
        />
      </div>

      <!-- BattleTags -->
      <div class="space-y-2.5">
        <span class="text-xs font-bold text-muted-foreground"
          >游戏 BattleTags</span
        >
        <div
          class="grid grid-cols-1 gap-3 bg-muted/20 border border-border/60 p-3 rounded-lg"
        >
          <!-- CN Server -->
          <div class="space-y-1.5">
            <span
              class="text-[11px] font-bold text-muted-foreground flex items-center justify-between"
            >
              <span>中国服务器 (CN)</span>
              <span class="text-[11px] text-muted-foreground font-normal"
                >已添加 {editPlayerBattleTags.cn.length} 个</span
              >
            </span>
            <div
              class="flex flex-wrap gap-1 min-h-7.5 p-1.5 rounded bg-background/50 border border-border"
            >
              {#each editPlayerBattleTags.cn as tag, idx}
                <Badge
                  variant="secondary"
                  class="text-[11px] font-mono py-0 px-1.5 bg-muted border border-border/80 text-foreground flex items-center gap-1"
                >
                  {tag}
                  <button
                    type="button"
                    onclick={() =>
                      (editPlayerBattleTags.cn = editPlayerBattleTags.cn.filter(
                        (_, i) => i !== idx,
                      ))}
                    class="text-muted-foreground hover:text-destructive font-bold text-xs cursor-pointer"
                    >&times;</button
                  >
                </Badge>
              {/each}
              {#if editPlayerBattleTags.cn.length === 0}
                <span
                  class="text-[11px] text-muted-foreground italic self-center px-1"
                  >暂无账号</span
                >
              {/if}
            </div>
            <div class="flex gap-1">
              <Input
                type="text"
                placeholder="例如: Bnet#1234"
                id="edit-add-cn-input"
                class="bg-background border-border text-foreground text-xs h-7 flex-1"
                onkeydown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const val = e.currentTarget.value.trim();
                    if (val && !editPlayerBattleTags.cn.includes(val)) {
                      editPlayerBattleTags.cn = [
                        ...editPlayerBattleTags.cn,
                        val,
                      ];
                      e.currentTarget.value = "";
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                class="w-7 h-7 border-border shrink-0 cursor-pointer"
                onclick={() => {
                  const input = document.getElementById("edit-add-cn-input");
                  const val = input.value.trim();
                  if (val && !editPlayerBattleTags.cn.includes(val)) {
                    editPlayerBattleTags.cn = [...editPlayerBattleTags.cn, val];
                    input.value = "";
                  }
                }}
              >
                <PlusIcon class="w-3 h-3" />
              </Button>
            </div>
          </div>

          <!-- Global Server -->
          <div class="space-y-1.5">
            <span
              class="text-[11px] font-bold text-muted-foreground flex items-center justify-between"
            >
              <span>国际服务器 (Global)</span>
              <span class="text-[11px] text-muted-foreground font-normal"
                >已添加 {editPlayerBattleTags.global.length} 个</span
              >
            </span>
            <div
              class="flex flex-wrap gap-1 min-h-7.5 p-1.5 rounded bg-background/50 border border-border"
            >
              {#each editPlayerBattleTags.global as tag, idx}
                <Badge
                  variant="secondary"
                  class="text-[11px] font-mono py-0 px-1.5 bg-muted border border-border/80 text-foreground flex items-center gap-1"
                >
                  {tag}
                  <button
                    type="button"
                    onclick={() =>
                      (editPlayerBattleTags.global =
                        editPlayerBattleTags.global.filter(
                          (_, i) => i !== idx,
                        ))}
                    class="text-muted-foreground hover:text-destructive font-bold text-xs cursor-pointer"
                    >&times;</button
                  >
                </Badge>
              {/each}
              {#if editPlayerBattleTags.global.length === 0}
                <span
                  class="text-[11px] text-muted-foreground italic self-center px-1"
                  >暂无账号</span
                >
              {/if}
            </div>
            <div class="flex gap-1">
              <Input
                type="text"
                placeholder="例如: Bnet#9012"
                id="edit-add-global-input"
                class="bg-background border-border text-foreground text-xs h-7 flex-1"
                onkeydown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const val = e.currentTarget.value.trim();
                    if (val && !editPlayerBattleTags.global.includes(val)) {
                      editPlayerBattleTags.global = [
                        ...editPlayerBattleTags.global,
                        val,
                      ];
                      e.currentTarget.value = "";
                    }
                  }
                }}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                class="w-7 h-7 border-border shrink-0 cursor-pointer"
                onclick={() => {
                  const input = document.getElementById(
                    "edit-add-global-input",
                  );
                  const val = input.value.trim();
                  if (val && !editPlayerBattleTags.global.includes(val)) {
                    editPlayerBattleTags.global = [
                      ...editPlayerBattleTags.global,
                      val,
                    ];
                    input.value = "";
                  }
                }}
              >
                <PlusIcon class="w-3 h-3" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <label for="edit-flag" class="text-xs font-bold text-muted-foreground"
            >国籍/地区 (Flag)</label
          >
          <Input
            id="edit-flag"
            bind:value={editPlayerFlag}
            placeholder="例如: cn, hk, tw"
            class="bg-background border-border text-foreground text-xs"
          />
        </div>
        <div class="space-y-1.5">
          <label for="edit-team" class="text-xs font-bold text-muted-foreground"
            >战队前缀 (Team Tag)</label
          >
          <Input
            id="edit-team"
            bind:value={editPlayerTeam}
            placeholder="例如: AlphaX"
            class="bg-background border-border text-foreground text-xs"
          />
        </div>
      </div>

      <!-- Battle.net IDs (from Replay, removable) -->
      <div class="space-y-1.5">
        <span class="text-xs font-bold text-muted-foreground block"
          >已关联游戏账号 (Battle.net IDs) (来自录像上传，可移除)</span
        >
        <div
          class="flex flex-wrap gap-1.5 min-h-10 p-2 rounded-xl border border-border bg-background/30"
        >
          {#each editPlayerBnetIds as account, idx (idx)}
            <Badge
              variant="secondary"
              class="text-xs py-0.5 px-2 bg-muted/65 border border-border/60 text-foreground font-mono gap-1"
            >
              {#if account.url}
                <a
                  href={account.url}
                  target="_blank"
                  rel="noopener"
                  class="text-primary hover:underline">{account.id} ↗</a
                >
              {:else}
                {account.id}
              {/if}
              {#if accountRegionLabel(account)}
                <span class="text-muted-foreground"
                  >{accountRegionLabel(account)}</span
                >
              {/if}
              <button
                type="button"
                onclick={() => removeBnetId(idx)}
                title="移除该账号"
                class="rounded p-0.5 text-muted-foreground hover:bg-destructive/20 hover:text-destructive cursor-pointer"
              >
                <XIcon class="w-3 h-3" />
              </button>
            </Badge>
          {/each}
          {#if editPlayerBnetIds.length === 0}
            <span
              class="text-[11px] text-muted-foreground italic self-center px-1"
              >暂无关联的游戏账号（将通过录像上传自动匹配并关联）</span
            >
          {/if}
        </div>
        <p class="text-[11px] text-muted-foreground">
          此处为全局账号；仅在某届赛事临时使用的账号请到该赛事的「账号关联」里管理。
        </p>
      </div>

      <!-- Wiki Link -->
      <div class="space-y-1.5">
        <label for="edit-link" class="text-xs font-bold text-muted-foreground"
          >Wiki 个人页链接 (Link)</label
        >
        <Input
          id="edit-link"
          bind:value={editPlayerLink}
          placeholder="例如: User:Bnet"
          class="bg-background border-border text-foreground text-xs"
        />
        <p class="text-[11px] text-muted-foreground">
          Liquipedia Wiki 页面名称，最终将链接至
          https://liquipedia.net/starcraft2/&lt;名称&gt;
        </p>
      </div>
    </div>

    <Dialog.Footer class="flex flex-col sm:flex-row gap-2 mt-2">
      <Button
        variant="outline"
        size="sm"
        onclick={() => (showPlayerEditDialog = false)}
        class="w-full sm:w-auto text-xs"
      >
        取消
      </Button>
      <Button
        size="sm"
        onclick={handleSavePlayer}
        class="w-full sm:w-auto text-xs font-bold"
      >
        保存资料
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<!-- Dialog: tournament-scoped account links -->
<Dialog.Root bind:open={showAccountsDialog}>
  <Dialog.Content
    class="max-w-2xl bg-card border border-border p-6 flex flex-col gap-4"
  >
    <Dialog.Header>
      <Dialog.Title
        class="text-lg font-bold text-foreground flex items-center gap-2"
      >
        <LinkIcon class="w-5 h-5 text-sky-500" />
        本赛事账号关联
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        解析默认把账号写入选手<b>全局资料</b>（所有赛事通用，URL 为空的会在重新解析时补全）。只有个别临时借用的账号才点「解绑全局」，改成仅本赛事生效。「重新解析并补充」也会把历史遗留的临时关联合并回全局。
      </Dialog.Description>
    </Dialog.Header>

    <div class="space-y-3 max-h-100 overflow-y-auto pr-1 py-1">
      {#each tournament.players || [] as p (p.id)}
        {@const scoped = accountsByPlayer[p.id] || []}
        {@const scopedKeys = new Set(scoped.map((s) => s.account_key))}
        {@const scopedNames = new Set(
          scoped.map((s) => (s.account_name || "").toLowerCase().trim()),
        )}
        {@const global = parseBnetEntries(p.bnet_ids).filter((g) => {
          const name = ((typeof g === "string" ? g : g.id) || "")
            .toLowerCase()
            .trim();
          const key = accountKey(g);
          return !(name && scopedNames.has(name)) && !(key && scopedKeys.has(key));
        })}
        <div class="p-3 rounded-xl border border-border bg-background/30 space-y-2">
          <div class="flex items-center justify-between gap-2">
            <div class="text-sm font-bold text-foreground truncate">
              {p.display_name && p.display_name !== p.id
                ? `${p.display_name} (${p.id})`
                : p.id}
            </div>
            <Badge variant="secondary" class="text-[11px] font-mono shrink-0"
              >{p.race || "U"}</Badge
            >
          </div>
          {#if global.length === 0 && scoped.length === 0}
            <div class="text-[11px] text-muted-foreground italic">
              暂无关联账号
            </div>
          {:else}
            <div class="flex flex-wrap gap-1.5">
              {#each global as g, gi (gi)}
                {@const gName = typeof g === "string" ? g : g.id || ""}
                {@const gUrl = typeof g === "object" ? g.url : ""}
                <span
                  class="inline-flex items-center gap-1 text-[11px] font-mono bg-muted/60 border border-border/60 rounded-md pl-1.5 pr-1 py-0.5"
                >
                  <span class="text-[11px] text-emerald-500 font-bold">全局</span>
                  {#if gUrl}
                    <a
                      href={gUrl}
                      target="_blank"
                      rel="noopener"
                      class="text-primary hover:underline">{gName} ↗</a
                    >
                  {:else}
                    <span>{gName}</span>
                  {/if}
                  {#if accountRegionLabel(g)}
                    <span class="text-muted-foreground"
                      >{accountRegionLabel(g)}</span
                    >
                  {/if}
                  <button
                    type="button"
                    disabled={accountsBusy}
                    onclick={() => makeTemporary(p.id, g)}
                    title="解绑全局（只在本次赛事临时保留该账号）"
                    class="rounded px-1 py-0.5 text-[11px] hover:bg-sky-500/20 hover:text-sky-500 text-muted-foreground disabled:opacity-50 cursor-pointer"
                    >解绑全局</button
                  >
                  <button
                    type="button"
                    disabled={accountsBusy}
                    onclick={() => removeGlobalAccount(p.id, g)}
                    title="移除全局账号"
                    class="rounded p-0.5 hover:bg-destructive/20 hover:text-destructive text-muted-foreground disabled:opacity-50 cursor-pointer"
                  >
                    <XIcon class="w-3 h-3" />
                  </button>
                </span>
              {/each}
              {#each scoped as a (a.account_key)}
                <span
                  class="inline-flex items-center gap-1 text-[11px] font-mono bg-sky-500/5 border border-sky-500/30 rounded-md pl-1.5 pr-1 py-0.5"
                >
                  <span class="text-[11px] text-sky-500 font-bold">临时</span>
                  {#if a.url}
                    <a
                      href={a.url}
                      target="_blank"
                      rel="noopener"
                      class="text-primary hover:underline"
                      >{a.account_name || a.account_key} ↗</a
                    >
                  {:else}
                    <span>{a.account_name || a.account_key}</span>
                  {/if}
                  {#if accountRegionLabel(a)}
                    <span class="text-muted-foreground"
                      >{accountRegionLabel(a)}</span
                    >
                  {/if}
                  <button
                    type="button"
                    disabled={accountsBusy}
                    onclick={() => makePermanent(p.id, a)}
                    title="绑回全局（写入选手全局资料）"
                    class="rounded px-1 py-0.5 text-[11px] hover:bg-emerald-500/20 hover:text-emerald-500 text-muted-foreground disabled:opacity-50 cursor-pointer"
                    >绑回全局</button
                  >
                  <button
                    type="button"
                    disabled={accountsBusy}
                    onclick={() => unlinkTournamentAccount(a.account_key)}
                    title="解除临时关联"
                    class="rounded p-0.5 hover:bg-destructive/20 hover:text-destructive text-muted-foreground disabled:opacity-50 cursor-pointer"
                  >
                    <XIcon class="w-3 h-3" />
                  </button>
                </span>
              {/each}
            </div>
          {/if}
        </div>
      {/each}
    </div>

    <Dialog.Footer
      class="mt-2 border-t border-border pt-3 flex flex-row items-center justify-between gap-3"
    >
      <Button
        variant="ghost"
        size="sm"
        onclick={() => (showAccountsDialog = false)}
        class="text-xs h-8 cursor-pointer">关闭</Button
      >
      <div class="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={accountsBusy}
          onclick={cleanupEmptyAccounts}
          class="text-xs h-8 cursor-pointer gap-1.5"
        >
          <TrashIcon class="w-3.5 h-3.5" />
          清理无 URL 账号
        </Button>
        <Button
          size="sm"
          disabled={accountsBusy}
          onclick={reparseAndBackfillAccounts}
          class="text-xs font-bold px-4 h-8 cursor-pointer gap-1.5"
        >
          <RefreshCwIcon class="w-3.5 h-3.5 {accountsBusy ? 'animate-spin' : ''}" />
          重新解析并补充
        </Button>
      </div>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<!-- Dialog for manual mapping of unmapped replays -->
<Dialog.Root bind:open={showUnmappedDialog}>
  <Dialog.Content
    class="max-w-137.5 bg-card border border-border p-6 flex flex-col gap-4"
  >
    <Dialog.Header>
      <Dialog.Title
        class="text-lg font-bold text-foreground flex items-center gap-2"
      >
        <UsersIcon class="w-5 h-5 text-amber-500" />
        手动关联录像账号
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        以下为录像中未识别的游戏账号（按战网账号区分，同名账号会分别列出）。默认把账号写入选手的**全局资料**；勾选「临时」则只在本赛事生效、不写入全局。绑定后会重新解析并导入受影响的录像。
      </Dialog.Description>
    </Dialog.Header>

    <div class="space-y-3 max-h-87.5 overflow-y-auto pr-1 py-1">
      {#each getUnmappedAccounts(unmappedReplays) as acct (acct.key)}
        <div
          class="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-4 p-3.5 rounded-xl border border-border bg-background/30 items-center"
        >
          <div class="min-w-0 space-y-1">
            <div class="flex items-center gap-2 min-w-0">
              <span class="font-mono text-sm font-bold text-amber-500 break-all select-all"
                >{acct.name || acct.key}</span
              >
              {#if acct.race && acct.race !== "?"}
                <Badge
                  variant="secondary"
                  class="text-[11px] font-mono bg-muted/65 border border-border/60 px-1.5 py-0 shrink-0"
                  >{acct.race}</Badge
                >
              {/if}
              {#if acct.regionLabel}
                <Badge
                  variant="secondary"
                  class="text-[11px] bg-sky-500/10 border border-sky-500/30 text-sky-500 px-1.5 py-0 shrink-0"
                  >{acct.regionLabel}</Badge
                >
              {/if}
            </div>
            {#if acct.bnet_url}
              <a
                href={acct.bnet_url}
                target="_blank"
                rel="noopener"
                class="block font-mono text-[11px] text-primary/80 hover:underline break-all"
                >{acct.toon_handle || acct.bnet_url} ↗</a
              >
            {:else if acct.toon_handle}
              <span class="block font-mono text-[11px] text-muted-foreground break-all"
                >{acct.toon_handle}</span
              >
            {/if}
          </div>
          <div class="flex flex-col items-stretch sm:items-end gap-1.5 shrink-0">
            <div class="flex items-center gap-2 justify-between sm:justify-end">
              <span class="text-[11px] text-muted-foreground shrink-0"
                >对应选手:</span
              >
              <select
                bind:value={tempBnetMappings[acct.key]}
                class="bg-background border border-border text-foreground text-xs rounded-lg p-1.5 focus-visible:outline-none w-50 max-w-60 truncate"
              >
                <option value="">-- 选择参赛选手 --</option>
                {#each getAvailablePlayersForBnet(acct.key) as p}
                  <option value={p.id}>
                    {p.display_name && p.display_name !== p.id ? `${p.display_name} (${p.id})` : p.id}
                  </option>
                {/each}
              </select>
            </div>
            <label
              class="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer select-none justify-end"
            >
              <input
                type="checkbox"
                bind:checked={tempBnetTemporary[acct.key]}
                class="accent-sky-500"
              />
              <span>临时（仅本赛事，不写入选手全局资料）</span>
            </label>
          </div>

        </div>
      {/each}
    </div>

    <Dialog.Footer
      class="mt-2 border-t border-border pt-3 flex flex-row items-center justify-between gap-3"
    >
      <Button
        variant="ghost"
        size="sm"
        onclick={() => {
          showUnmappedDialog = false;
          unmappedReplays = [];
          tempBnetMappings = {};
          tempBnetTemporary = {};
        }}
        class="text-xs h-8 cursor-pointer"
      >
        关闭窗口
      </Button>
      <Button
        size="sm"
        onclick={submitAllManualMappings}
        class="text-xs font-bold px-4 h-8 cursor-pointer"
      >
        保存并重新解析
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<!-- Next Match Hand-off Dialog (blocking while in progress with no live match) -->

<!-- Going-live pre-flight checklist -->
<Dialog.Root bind:open={showStreamChecklist}>
  <Dialog.Content class="max-w-lg bg-card border border-border">
    <Dialog.Header>
      <Dialog.Title class="text-base font-bold text-primary flex items-center gap-2">
        <RadioIcon class="w-4 h-4" /> 开播前检查
      </Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">
        请确认以下各项均已设置完成；全部勾选后才能激活直播状态。
      </Dialog.Description>
    </Dialog.Header>

    <div class="space-y-2 py-2">
      {#each STREAM_CHECKLIST_ITEMS as item (item.key)}
        {@const ItemIcon = item.icon}
        <label
          class="flex items-center gap-3 p-3 rounded-lg border border-border bg-background/40 cursor-pointer select-none"
        >
          <input
            type="checkbox"
            bind:checked={streamChecks[item.key]}
            class="h-4 w-4 accent-primary cursor-pointer"
          />
          <ItemIcon class="w-4 h-4 text-muted-foreground shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">{item.label}</div>
            <div class="text-[11px] text-muted-foreground">{item.desc}</div>
          </div>
        </label>
      {/each}
    </div>

    <Dialog.Footer class="flex flex-row justify-end gap-2">
      <Button
        variant="ghost"
        size="sm"
        class="h-8 text-xs cursor-pointer"
        onclick={() => (showStreamChecklist = false)}
      >
        取消
      </Button>
      <Button
        size="sm"
        class="h-8 text-xs cursor-pointer"
        disabled={!streamChecklistAllDone}
        onclick={confirmStreamMode}
      >
        开始直播
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>

<style>
  /* Bracket Connectors */
  .line-horizontal-active, .line-horizontal-inactive {
    background: #a2a9b1;
    opacity: 0.8;
    height: 1.5px !important;
  }

  .line-vertical-active, .line-vertical-inactive {
    background: #a2a9b1;
    opacity: 0.8;
    width: 1.5px !important;
  }

  /* Dark mode overrides for connectors */
  :global(.dark) .line-horizontal-active, :global(.dark) .line-horizontal-inactive {
    background: #475569;
    opacity: 0.4;
    height: 1.5px !important;
  }
  :global(.dark) .line-vertical-active, :global(.dark) .line-vertical-inactive {
    background: #475569;
    opacity: 0.4;
    width: 1.5px !important;
  }
</style>


<Dialog.Root bind:open={bulkAddOpen}>
  <Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-lg">
    <Dialog.Header>
      <Dialog.Title class="text-base">批量添加选手</Dialog.Title>
      <Dialog.Description class="text-xs text-muted-foreground">输入群友 ID，回车加成标签，确认后一次性提交。</Dialog.Description>
    </Dialog.Header>
    <div class="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
      
                    <!-- Admin/Organizer Manual registration -->
                    <div class="space-y-2.5">
                      <label
                        for="reg-id-input"
                        class="text-xs font-bold text-muted-foreground"
                        >管理员手动为群友报名</label
                      >
                      <div class="flex flex-col sm:flex-row gap-2">
                        <div
                          class="flex min-h-9 flex-1 flex-wrap items-center gap-1.5 rounded-md border border-input bg-background px-2 py-1.5 focus-within:border-primary/50 focus-within:ring-1 focus-within:ring-primary/30"
                          onclick={() =>
                            document.getElementById("reg-id-input")?.focus()}
                        >
                          {#each selectedRegIds as id (id)}
                            <span
                              class="inline-flex items-center gap-1 rounded bg-sky-600 px-2 py-0.5 text-[11px] font-bold text-white"
                            >
                              {id}
                              <button
                                type="button"
                                onclick={(e) => {
                                  e.stopPropagation();
                                  removeRegChip(id);
                                }}
                                class="cursor-pointer text-white/80 hover:text-white"
                                aria-label={`移除 ${id}`}
                              >
                                ×
                              </button>
                            </span>
                          {/each}
                          <input
                            id="reg-id-input"
                            bind:value={regInput}
                            placeholder={selectedRegIds.length
                              ? "继续输入，按 Enter 添加…"
                              : "输入群友 ID，按 Enter 添加"}
                            class="h-6 min-w-24 flex-1 bg-transparent px-1 text-xs text-foreground outline-none placeholder:text-muted-foreground"
                            onkeydown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                addRegChip(regInput);
                              } else if (
                                e.key === "Backspace" &&
                                !regInput &&
                                selectedRegIds.length > 0
                              ) {
                                removeRegChip(selectedRegIds[selectedRegIds.length - 1]);
                              }
                            }}
                          />
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          onclick={submitRegChips}
                          class="text-xs h-9 cursor-pointer shrink-0"
                        >
                          添加选手{selectedRegIds.length
                            ? ` (${selectedRegIds.length})`
                            : ""}
                        </Button>
                      </div>
                      <div
                        class="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground"
                      >
                        <span>点下方 ID 加入上方标签；Enter 添加，× 移除。</span>
                        <span>已选 {selectedRegIds.length} 人</span>
                      </div>
      
                      {#if unregisteredPlayers.length > 0}
                        <div class="space-y-2 pt-1">
                          <span class="text-[11px] font-bold text-muted-foreground">
                            快捷选择（默认只显示一年内有对局）
                          </span>
                          <div
                            class="flex flex-wrap gap-1.5 max-h-30 overflow-y-auto pr-1"
                          >
                            {#each activeUnregistered as p}
                              <button
                                type="button"
                                onclick={() => addRegChip(p.id)}
                                title={activityLabel(p)}
                                class="text-[11px] px-2 py-0.5 rounded border transition-colors cursor-pointer {selectedRegIds.includes(
                                  p.id,
                                )
                                  ? 'bg-primary text-primary-foreground border-primary font-bold'
                                  : 'bg-muted text-foreground border-border/80 hover:bg-primary/80 hover:text-primary-foreground'}"
                              >
                                {p.display_name}
                              </button>
                            {:else}
                              <span
                                class="text-[11px] text-muted-foreground italic px-1"
                              >
                                暂无最近一年有对局的未报名选手
                              </span>
                            {/each}
                          </div>
                          {#if inactiveUnregistered.length > 0}
                            <Accordion.Root
                              type="single"
                              collapsible
                              class="rounded-lg border border-border/60 bg-muted/20 px-2"
                            >
                              <Accordion.Item value="inactive">
                                <Accordion.Trigger
                                  class="py-1.5 text-[11px] font-normal text-muted-foreground hover:no-underline"
                                >
                                  显示一年内无对局的选手（{inactiveUnregistered.length}）
                                </Accordion.Trigger>
                                <Accordion.Content class="pt-0 pb-1.5">
                                  <div
                                    class="flex flex-wrap gap-1.5 max-h-25 overflow-y-auto pr-1"
                                  >
                                    {#each inactiveUnregistered as p}
                                      <button
                                        type="button"
                                        onclick={() => addRegChip(p.id)}
                                        title={activityLabel(p)}
                                        class="text-[11px] px-2 py-0.5 rounded border transition-colors cursor-pointer {selectedRegIds.includes(
                                          p.id,
                                        )
                                          ? 'bg-primary text-primary-foreground border-primary font-bold'
                                          : 'bg-muted/70 text-muted-foreground border-border/80 hover:bg-primary/80 hover:text-primary-foreground'}"
                                      >
                                        {p.display_name}
                                      </button>
                                    {/each}
                                  </div>
                                </Accordion.Content>
                              </Accordion.Item>
                            </Accordion.Root>
                          {/if}
                        </div>
                      {/if}
                    </div>
    </div>
  </Dialog.Content>
</Dialog.Root>
