// Liquipedia user space for the TSS export (/tss): the generated page goes
// into the user's own space first (User:<name>/<page>), and is moved to the
// main space only once it is checked. The Liquipedia user name is kept in
// this browser.

const KEY = "tss-liquipedia-user";
const WIKI = "https://liquipedia.net/warthunder";

export function savedUser() {
  try {
    return localStorage.getItem(KEY) || "";
  } catch {
    return "";
  }
}

export function keepUser(name) {
  try {
    localStorage.setItem(KEY, String(name || "").trim());
  } catch {
    /* private window: not kept */
  }
}

/** A page title as MediaWiki takes it: spaces as underscores, no characters it refuses. */
export function wikiTitle(text) {
  return String(text || "")
    .replace(/[#<>[\]|{}]/g, "")
    .trim()
    .replace(/\s+/g, "_");
}

/**
 * "User:<name>/<page>/<year>/<MM-DD>" with the event's start date
 * ("YYYY-MM-DD"): most TSS weekly cups share one name and have no edition
 * number, so the date keeps each one apart (and, moved to the main space,
 * puts them under one series page by year). "" without a user name.
 */
export function draftTitle(user, page, date = "") {
  const u = wikiTitle(String(user || "").replace(/^user:/i, ""));
  if (!u) return "";
  const p = wikiTitle(page) || "Draft";
  const m = /^(\d{4})-(\d{2}-\d{2})$/.exec(String(date || ""));
  return `User:${u}/${p}${m ? `/${m[1]}/${m[2]}` : ""}`;
}

/** The edit page of a Liquipedia page (creates it when it doesn't exist). */
export const editUrl = (title) => `${WIKI}/index.php?title=${encodeURIComponent(title).replace(/%2F/g, "/").replace(/%3A/g, ":")}&action=edit`;

// Liquipedia keeps every wiki's images on Liquipedia Commons.
const COMMONS = "https://liquipedia.net/commons";
const fileTitle = (file) => encodeURIComponent(`File:${wikiTitle(file)}`).replace(/%3A/g, ":");

/** A file's page on Liquipedia Commons (shows whether it is uploaded already). */
export const fileUrl = (file) => `${COMMONS}/${fileTitle(file)}`;

/** Commons' upload form with the file name (and where it came from) filled in. */
export function uploadUrl(file, source = "") {
  const q = new URLSearchParams({ wpDestFile: String(file || "").trim() });
  if (source) q.set("wpUploadDescription", `Logo from ${source}`);
  return `${COMMONS}/Special:Upload?${q}`;
}
