/**
 * End-to-end sweep for apps/suck-tournament-web.
 *
 * Runs every page and the UI flows that write data against the local dev server,
 * records console errors, failed requests and slow calls, then puts the database
 * back the way it was. Run it after any change that touches the web app:
 *
 *   node apps/suck-tournament-web/scripts/e2e-flows.mjs            # full run + restore
 *   node apps/suck-tournament-web/scripts/e2e-flows.mjs --keep-data  # leave the writes
 *   node apps/suck-tournament-web/scripts/e2e-flows.mjs --only=stats
 *
 * Prerequisite: the API on :3100 and the dev server on :5175.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { fileURLToPath } from "node:url";


const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = join(HERE, "..");
const API_ENV = join(WEB_ROOT, "..", "suck-tournament-api", ".env");
const CHROME = join(WEB_ROOT, "..", "..", ".playwright-cli", "pw-browsers", "chromium-1255", "chrome-linux64", "chrome");
const PLAYWRIGHT_CORE = join(WEB_ROOT, "..", "..", "node_modules", ".pnpm", "playwright-core@1.66.0-alpha-2026-11-18", "node_modules", "playwright-core", "index.mjs");

const SLOW_MS = 800;
const args = new Set(process.argv.slice(2));
const keepData = args.has("--keep-data");
const only = [...args].find((a) => a.startsWith("--only="))?.slice(7) || null;

/** Tables the write flows touch; small enough to snapshot as JSON rows. */
// Delete order: children first. The insert order is the reverse, so foreign keys hold.
// match_replays cascades from matches: deleting the matches to rebuild a bracket
// silently took all 340 replays with it the first time this ran. Snapshot it first
// and restore it before the matches it points at.
const DELETE_ORDER = [
  "axsuck.match_replays",
  "axsuck.broadcasts",
  "axsuck.draw_versions",
  "axsuck.custom_votes",
  "axsuck.time_votes",
  "axsuck.matches",
  "axsuck.tournament_players",
  "axsuck.players",
  "axsuck.tournaments",
];
const INSERT_ORDER = [...DELETE_ORDER].reverse();
const TABLES = [
  "axsuck.match_replays",
  "axsuck.players",
  "axsuck.tournament_players",
  "axsuck.matches",
  "axsuck.time_votes",
  "axsuck.custom_votes",
  "axsuck.draw_versions",
  "axsuck.broadcasts",
  "axsuck.tournaments",
];

// pg lives in the API workspace, not here; resolve it from there so this script runs
// from the web package without adding a dependency.
const pgModule = join(WEB_ROOT, "..", "suck-tournament-api", "node_modules", "pg", "lib", "index.js");
const { default: pg } = await import(pathToFileURL(pgModule).href);
const databaseUrl = readFileSync(API_ENV, "utf8").match(/DATABASE_URL=(.*)/)[1].trim();
const pool = new pg.Pool({ connectionString: databaseUrl });

async function snapshot() {
  const data = {};
  for (const table of TABLES) {
    const res = await pool.query(`SELECT * FROM ${table}`);
    data[table] = res.rows;
  }
  return data;
}

/** json/jsonb columns must be handed back as text, or pg sends a Postgres array literal. */
async function jsonColumns() {
  const res = await pool.query(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'axsuck' AND data_type IN ('json', 'jsonb')",
  );
  const map = new Map();
  for (const row of res.rows) {
    const key = "axsuck." + row.table_name;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(row.column_name);
  }
  return map;
}

async function restore(data) {
  const jsonByTable = await jsonColumns();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const table of DELETE_ORDER) {
      await client.query(`DELETE FROM ${table}`);
    }
    for (const table of INSERT_ORDER) {
      if (!data[table]) continue;
      for (const row of data[table]) {
        const columns = Object.keys(row);
        const placeholders = columns.map((_, i) => `$${i + 1}`).join(", ");
        await client.query(
          `INSERT INTO ${table} (${columns.map((c) => `"${c}"`).join(", ")}) VALUES (${placeholders})`,
          columns.map((c) => {
            const value = row[c];
            if (value === null || value === undefined) return null;
            if (jsonByTable.get(table)?.has(c)) return JSON.stringify(value);
            return value;
          }),
        );
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const flows = [];
function flow(name, fn, options = {}) {
  flows.push({ name, fn, options });
}

function instrument(page) {
  const state = { errors: [], failed: [], slow: [] };
  page.on("pageerror", (error) => state.errors.push("pageerror: " + error.message));
  page.on("console", (message) => {
    if (message.type() === "error") state.errors.push("console: " + message.text().slice(0, 160));
  });
  page.on("response", (response) => {
    const request = response.request();
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api")) return;
    if (response.status() >= 400) state.failed.push(response.status() + " " + request.method() + " " + url.pathname);
  });
  page.on("requestfinished", async (request) => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith("/api")) return;
    const timing = request.timing();
    const duration = timing.responseEnd > 0 ? timing.responseEnd : 0;
    if (duration >= SLOW_MS) state.slow.push(Math.round(duration) + "ms " + url.pathname);
  });
  return state;
}

function flowPages() {
  const pages = [
    ["home", "/"],
    ["tournament-registration", "/tournament/suck55"],
    ["tournament-completed", "/tournament/suck48"],
    ["players", "/players"],
    ["stats", "/stats"],
    ["rating-lab", "/rating-lab"],
  ];
  for (const [name, path] of pages) {
    flow(name, async ({ page, state }) => {
      await page.goto(process.env.WEB_BASE + path, { waitUntil: "domcontentloaded", timeout: 90_000 });
      await page.waitForTimeout(3_500);
      const text = await page.locator("body").innerText();
      if (text.trim().length < 40) throw new Error("页面几乎空白：" + path);
      if (/请求发生错误|加载失败|Something went wrong/i.test(text)) {
        throw new Error("页面显示了错误提示：" + text.match(/.{0,40}(请求发生错误|加载失败).{0,40}/)?.[0]);
      }
      return { chars: text.length, apiErrors: state.failed.length };
    });
  }
  return pages;
}
function flowWrites(getPlayerId) {
  flow("identity-dialog", async ({ page, state }, playerName) => {
    await page.goto(process.env.WEB_BASE + "/tournament/suck55", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3_000);
    await page.locator("header button").last().click();
    await page.waitForTimeout(1_200);
    const dialog = page.locator("[role=dialog]");
    if (!(await dialog.count())) throw new Error("身份弹窗没有打开");
    // Only registration may create a player, so the dialog is exercised with somebody
    // who already exists - touch answers 404 for an unknown name now.
    const existing = playerName || "wayne19980";
    await page.locator("[role=dialog] input[placeholder*=\"群号\"]").first().fill("460309159");
    await page.locator("[role=dialog] input[placeholder*=\"Bnet\"]").last().fill(existing);
    await page.locator("[role=dialog] button", { hasText: "保存" }).last().click();
    await page.waitForTimeout(3_500);
    const key = await page.evaluate(() => localStorage.getItem("suck_player_key"));
    if (!key) throw new Error("player_key 没有写入 localStorage");
    const open = await page.locator("[role=dialog]").count();
    return { key: key.slice(0, 8) + "…", dialogClosed: open === 0 };
  });

  flow("seed-menus", async ({ page }) => {
    // The draw dialog is gone: the two menus are the only seed controls left.
    await page.goto(process.env.WEB_BASE + "/tournament/suck55", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.evaluate(() => {
      localStorage.setItem("suck_qq_group", "460309159");
      localStorage.setItem("suck_player_id", "wayne19980");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(3_500);
    await page.locator("button", { hasText: "随机打乱" }).first().click();
    await page.waitForTimeout(500);
    const shuffleItems = await page.getByRole("menuitem").allInnerTexts();
    if (!shuffleItems.some((text) => /随机/.test(text))) throw new Error("随机打乱菜单缺少条目：" + shuffleItems.join(","));
    await page.keyboard.press("Escape");
    await page.waitForTimeout(300);
    await page.locator("button", { hasText: "排序" }).first().click();
    await page.waitForTimeout(500);
    const sortItems = await page.getByRole("menuitem").allInnerTexts();
    if (sortItems.length < 3) throw new Error("排序菜单条目不足：" + sortItems.join(","));
    await page.keyboard.press("Escape");
    return { shuffle: shuffleItems.length, sort: sortItems.length };
  });

  // --- 种子卡片：排序菜单、手柄拖动、快速滑动不误拖 ---
  flow("seed-sort-menu", async ({ page }) => {
    await page.goto(process.env.WEB_BASE + "/tournament/suck55", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.evaluate(() => {
      localStorage.setItem("suck_qq_group", "460309159");
      localStorage.setItem("suck_player_id", "wayne19980");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4_000);
    const rows = page.locator("div.max-h-75").first();
    const order = async () => rows.locator("[data-seed-pid]").evaluateAll((els) => els.map((e) => e.getAttribute("data-seed-pid")));
    const before = await order();
    await page.locator("button", { hasText: "排序" }).first().click();
    await page.waitForTimeout(400);
    await page.getByRole("menuitem", { name: /MMR/ }).first().click();
    await page.waitForTimeout(2_500);
    const after = await order();
    if (!after.length) throw new Error("排序后名单为空");
    return { before: before[0], after: after[0], changed: before.join("|") !== after.join("|") };
  });

  flow("seed-drag-grip", async ({ page }) => {
    await page.goto(process.env.WEB_BASE + "/tournament/suck55", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.evaluate(() => {
      localStorage.setItem("suck_qq_group", "460309159");
      localStorage.setItem("suck_player_id", "wayne19980");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4_000);
    const rows = page.locator("div.max-h-75").first();
    await rows.scrollIntoViewIfNeeded();
    const order = async () => rows.locator("[data-seed-pid]").evaluateAll((els) => els.map((e) => e.getAttribute("data-seed-pid")));
    const before = await order();
    const grip = await rows.locator("[data-drag-grip]").first().boundingBox();
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: grip.x + 6, y: grip.y + 6 }] });
    await page.waitForTimeout(150);
    let y = grip.y + 6;
    for (let step = 1; step <= 5; step += 1) {
      y += 26;
      await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: grip.x + 6, y }] });
      await page.waitForTimeout(50);
    }
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(1_500);
    const after = await order();
    if (after.join("|") === before.join("|")) throw new Error("拖动手柄后顺序没有变化");
    return { moved: before[0] + " → " + after.indexOf(before[0]) };
  }, { mobile: true });

  flow("seed-swipe-does-not-drag", async ({ page }) => {
    await page.goto(process.env.WEB_BASE + "/tournament/suck55", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.evaluate(() => {
      localStorage.setItem("suck_qq_group", "460309159");
      localStorage.setItem("suck_player_id", "wayne19980");
    });
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForTimeout(4_000);
    const rows = page.locator("div.max-h-75").first();
    await rows.scrollIntoViewIfNeeded();
    const order = async () => rows.locator("[data-seed-pid]").evaluateAll((els) => els.map((e) => e.getAttribute("data-seed-pid")));
    const before = await order();
    const box = await rows.locator("[data-seed-pid]").first().boundingBox();
    const client = await page.context().newCDPSession(page);
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 200, y: box.y + 20 }] });
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: box.x + 200, y: box.y - 30 }] });
    await page.waitForTimeout(150);
    const locked = await page.evaluate(() => document.body.style.overflow);
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(800);
    const after = await order();
    if (locked) throw new Error("快速滑动锁住了页面滚动");
    if (before.join("|") !== after.join("|")) throw new Error("快速滑动把顺序改了");
    return { scrollLocked: false };
  }, { mobile: true });
  flow("player-detail", async ({ page }) => {
    const id = await getPlayerId();
    await page.goto(process.env.WEB_BASE + "/players", { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(2_500);
    const row = page.locator("a, button", { hasText: id }).first();
    if (await row.count()) {
      await row.click();
      await page.waitForTimeout(2_500);
    }
    const text = await page.locator("body").innerText();
    return { player: id, highlighted: text.includes(id) };
  });
}

async function main() {
  process.env.WEB_BASE = process.env.WEB_BASE || "http://127.0.0.1:5175";
  const before = await snapshot();
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = join(HERE, "..", "..", "..", ".e2e", stamp);
  mkdirSync(outDir, { recursive: true });

  const playerId = before["axsuck.players"][0]?.id || "wayne19980";
  flowWrites(async () => playerId);
  flowPages();

  let chromium;
  try {
    ({ chromium } = await import(PLAYWRIGHT_CORE));
  } catch (error) {
    console.error("playwright-core 不可用：" + error.message);
    process.exit(2);
  }
  const browser = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });

  const results = [];
  for (const { name, fn, options } of flows) {
    if (only && !name.includes(only)) continue;
    // Touch flows need a phone context; the rest run at desktop width.
    const context = await browser.newContext(
      options.mobile
        ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
        : { viewport: { width: 1440, height: 900 } },
    );
    const page = await context.newPage();
    const state = instrument(page);
    const started = Date.now();
    let status = "pass";
    let detail = {};
    let failure = "";
    try {
      detail = (await fn({ page, state })) || {};
    } catch (error) {
      status = "fail";
      failure = error.message;
    }
    if (status === "pass" && state.errors.length) {
      status = "warn";
      failure = state.errors[0];
    }
    results.push({
      name,
      status,
      ms: Date.now() - started,
      detail,
      failure,
      consoleErrors: state.errors,
      failedRequests: state.failed,
      slowRequests: state.slow.slice(0, 5),
    });
    await context.close();
  }
  await browser.close();

  if (!keepData) {
    await restore(before);
  } else {
    console.log("--keep-data：数据库保持被测试写入的状态");
  }
  await pool.end();

  const lines = ["# suck web E2E", "", "时间：" + stamp, "数据：" + (keepData ? "未回滚（--keep-data）" : "已回滚到测试前快照"), "", "| 流程 | 结果 | 耗时 | 备注 |", "|---|---|---|---|"];
  for (const r of results) {
    lines.push(`| ${r.name} | ${r.status} | ${r.ms}ms | ${r.failure || Object.entries(r.detail).map(([k, v]) => k + "=" + v).join(", ")} |`);
  }
  const slow = results.flatMap((r) => r.slowRequests.map((s) => r.name + ": " + s));
  if (slow.length) lines.push("", "## 慢请求（>= " + SLOW_MS + "ms）", ...slow.map((s) => "- " + s));
  const failed = results.filter((r) => r.failedRequests.length);
  if (failed.length) {
    lines.push("", "## 失败的 API 请求");
    for (const r of failed) lines.push(`- ${r.name}: ` + r.failedRequests.join(", "));
  }

  writeFileSync(join(outDir, "report.md"), lines.join("\n") + "\n");
  writeFileSync(join(outDir, "report.json"), JSON.stringify(results, null, 2));

  for (const r of results) {
    console.log(`${r.status === "pass" ? "PASS" : r.status === "warn" ? "WARN" : "FAIL"}  ${r.name.padEnd(24)} ${String(r.ms).padStart(6)}ms  ${r.failure || ""}`);
  }
  const bad = results.filter((r) => r.status === "fail").length;
  console.log(`\n报告: ${join(outDir, "report.md")}`);
  console.log(`${results.length - bad}/${results.length} 通过`);
  process.exit(bad ? 1 : 0);
}

const cleanup = async () => { await pool.end().catch(() => {}); };
process.on("SIGINT", async () => { await cleanup(); process.exit(130); });

main().catch(async (error) => {
  console.error("E2E 运行失败：", error);
  await pool.end().catch(() => {});
  process.exit(2);
});