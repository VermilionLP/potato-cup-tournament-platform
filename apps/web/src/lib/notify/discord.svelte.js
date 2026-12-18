// The Potato Cup Discord server: its invite, and the "join the server"
// prompt shown once a player has registered (JoinDiscordDialog, mounted in
// the root layout). A player who says they are already in is not asked
// again on this browser.

import { API } from "../api.js";
import { userState } from "../player/user.svelte.js";

export { DISCORD_INVITE } from "./discord-invite.js";

const KEY = "suck_discord_joined";
const STATSHARK_KEY = "suck_statshark_skip";
const readFlag = (key) => {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
};
const writeFlag = (key) => {
  try {
    localStorage.setItem(key, "1");
  } catch {
    // private mode: asked again next time
  }
};

export const discord = $state({
  joined: readFlag(KEY),
  statsharkSkipped: readFlag(STATSHARK_KEY),
  prompt: { open: false, event: "", checkin: false, statshark: false },
  // The profile dialog's tab to open (the root layout opens it when `n` changes).
  profile: { n: 0, tab: "basic" },
});

/** Remembers that this player is in the server (they joined or said so). */
export function markDiscordJoined() {
  discord.joined = true;
  if (!discord.prompt.statshark) discord.prompt.open = false;
  writeFlag(KEY);
}

/** The player doesn't want the Statshark reminder any more (this browser). */
export function skipStatshark() {
  discord.statsharkSkipped = true;
  discord.prompt.statshark = false;
  if (discord.joined) discord.prompt.open = false;
  writeFlag(STATSHARK_KEY);
}

/** Closes the prompt and opens the profile dialog on its 关联账号 tab. */
export function linkStatshark() {
  discord.prompt.open = false;
  discord.profile = { n: discord.profile.n + 1, tab: "accounts" };
}

/** Whether the signed-in player has no Statshark id yet. */
async function needsStatshark() {
  if (discord.statsharkSkipped || !userState.id) return false;
  try {
    const p = await API.getPlayer(userState.id);
    return Boolean(p) && !p.statshark_id;
  } catch {
    return false;
  }
}

/**
 * After the player registered for `event` ({ name, checkin, banpick }):
 * asks them to join the server, unless they already have, and, when the
 * event has Ban / Pick, to link their Statshark profile, unless it is
 * linked. Returns whether it asked.
 */
export async function promptDiscordAfterRegistering(event = {}) {
  const statshark = Boolean(event.banpick) && (await needsStatshark());
  if (discord.joined && !statshark) return false;
  discord.prompt = { open: true, event: String(event.name || ""), checkin: Boolean(event.checkin), statshark };
  return true;
}
