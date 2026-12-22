// Actions that need a player identity first: when the contact or player ID
// is missing, explain it and open the profile dialog in the header.
import { toast } from "svelte-sonner";
import { userState } from "./user.svelte.js";

/** True (and the profile dialog opened) when the visitor has no identity yet. */
export function needsProfile() {
  // Admins act with the admin token: the server checks that, not a contact.
  if (userState.adminToken) return false;
  // Signed in with QQ / Discord: the bound account is the contact.
  if (userState.id && (userState.qqGroup || userState.via)) return false;
  toast.error("此操作需要先登录。已为您打开登录面板！");
  openProfile();
  return true;
}

export function openProfile() {
  document.getElementById("header-profile-button")?.click();
}
