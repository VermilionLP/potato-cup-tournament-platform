// Main flows: browsing an event, an admin reporting a score in the result
// dialog, a player signing up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { BASE, api, makeEvent, makePlayer, openPage } from './helpers.mjs';

const T = 15_000;

test('visitors browse a running event: bracket, players and live tabs', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('vis'));
  const id = await makeEvent({ players, start: true });
  const { browser, page, errors } = await openPage();
  try {
    await page.goto(`${BASE}/tournament/${id}`);
    // A running event opens on its bracket: every player is on a card.
    await page.getByRole('tab', { name: '对阵', selected: true }).waitFor({ timeout: T });
    for (const p of players) await page.getByText(p, { exact: true }).first().waitFor({ timeout: T });
    await page.getByRole('tab', { name: /选手/ }).click();
    await page.getByText(players[0], { exact: true }).first().waitFor({ timeout: T });
    await page.getByRole('tab', { name: '直播' }).click();
    await page.getByText(/OBS/).first().waitFor({ timeout: T });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } finally {
    await browser.close();
  }
});

test('an admin reports a score from the bracket', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('adm'));
  const id = await makeEvent({ players, start: true });
  const event = await api('GET', `/tournaments/${id}`);
  const match = event.matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  assert.ok(match, 'a playable first-round match');
  // Reporting needs a player identity too (the site asks for one first).
  const me = await makePlayer('op');
  const { browser, page, errors } = await openPage({ admin: true, player: me });
  try {
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.waitFor({ timeout: T });
    await card.click();
    const plus = page.getByRole('button', { name: `${match.player1_id} 加 1 分` });
    await plus.waitFor({ timeout: T });
    await plus.click();
    await plus.click();
    const submitted = page.waitForResponse((r) => r.url().includes(`/matches/${match.id}/`) && r.request().method() === 'POST', { timeout: T });
    await page.getByRole('button', { name: /提交最终比分\s+2\s*:\s*0/ }).click();
    const res = await submitted;
    assert.equal(res.status(), 200, `result request ${res.url()}: ${await res.text()}`);
    // The result is stored (the winner is set right after the score).
    let done = null;
    for (let i = 0; i < 30 && !done?.winner_id; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      done = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.id === match.id);
    }
    assert.equal(done.winner_id, match.player1_id, JSON.stringify(done));
    assert.equal(Number(done.score1), 2);
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-admin-report.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('an admin corrects a recorded score: the confirmation sits above the score dialog', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('fix'));
  const id = await makeEvent({ players, start: true });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id);
  await api('POST', `/tournaments/${id}/matches/${match.id}/result`, { score1: 2, score2: 1 });
  const me = await makePlayer('op');
  const { browser, page, errors } = await openPage({ admin: true, player: me });
  try {
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.waitFor({ timeout: T });
    await card.click();
    await page.getByText('修正比赛结果').waitFor({ timeout: T });
    await page.getByRole('button', { name: /^0\s*:\s*2$/ }).first().click();
    await page.getByRole('button', { name: /提交修正/ }).click();
    // The confirmation must take the click (it used to open under the score dialog).
    const ok = page.getByRole('dialog').filter({ hasText: '请确认' }).getByRole('button', { name: '确定', exact: true });
    await ok.waitFor({ timeout: T });
    await ok.click({ timeout: 5000 });
    for (let i = 0; i < 30; i += 1) {
      const m = (await api('GET', `/tournaments/${id}`)).matches.find((x) => x.id === match.id);
      if (m.score2 === 2) break;
      await page.waitForTimeout(200);
    }
    const fixed = (await api('GET', `/tournaments/${id}`)).matches.find((x) => x.id === match.id);
    assert.deepEqual([fixed.score1, fixed.score2, fixed.winner_id], [0, 2, match.player2_id]);
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-correct.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('比赛地图: an admin changes a setting; players copy the http room link from the event', async () => {
  const blk = [
    'mission_settings{', '  mission{', '    name:t="E2E"', '    level:t="levels/air_africa_desert.bin"', '    scoreLimit:i=3', '    timeLimit:i=60',
    '    allowedUnitTypes{', '      isAirplanesAllowed:b=yes', '    }', '  }', '}', '',
  ].join('\n');
  const mid = `e2e-map-${Math.random().toString(36).slice(2, 8)}`;
  await api('POST', '/missions', { id: mid, name: `E2E ${mid}`, content: blk });
  const players = [];
  for (let i = 0; i < 2; i += 1) players.push(await makePlayer('map'));
  const id = await makeEvent({ players });
  await api('PUT', `/tournaments/${id}/missions`, { missions: [mid] });
  const me = await makePlayer('op');
  const { browser, page, errors } = await openPage({ admin: true, player: me });
  try {
    await page.goto(`${BASE}/maps/${mid}`);
    const score = page.locator('#mf-scoreLimit');
    await score.waitFor({ timeout: T });
    await score.fill('5');
    await page.getByRole('button', { name: '保存设置' }).click();
    for (let i = 0; i < 30; i += 1) {
      if ((await api('GET', `/missions/${mid}`)).mission.summary.fields.scoreLimit === 5) break;
      await page.waitForTimeout(200);
    }
    const saved = await api('GET', `/missions/${mid}`);
    assert.equal(saved.mission.summary.fields.scoreLimit, 5);
    assert.equal(saved.mission.version, 2);
    const text = await (await fetch(`${BASE}/api/missions/${mid}.blk`)).text();
    assert.match(text, /scoreLimit:i=5/);
    // The vehicle limit: on with a list, off, and on again with the list filled back in.
    const missionOf = async () => (await api('GET', `/missions/${mid}`)).mission;
    const until = async (ok) => {
      for (let i = 0; i < 30 && !ok(await missionOf()); i += 1) await page.waitForTimeout(200);
      return missionOf();
    };
    await page.getByRole('button', { name: '载具', exact: true }).click();
    await page.getByText('限制载具', { exact: true }).click();
    await page.locator('#mu-a').fill('f_15e\nsu_27sm');
    await page.getByRole('button', { name: '开启载具限制' }).click();
    let m = await until((x) => x.summary.vehicleLimit);
    assert.deepEqual(m.summary.units, { teamA: ['f_15e', 'su_27sm'], teamB: ['f_15e', 'su_27sm'] });
    await page.getByText('限制载具', { exact: true }).click();
    await page.getByRole('button', { name: '关闭载具限制' }).click();
    m = await until((x) => !x.summary.vehicleLimit);
    assert.equal(m.summary.units, null);
    assert.doesNotMatch(await (await fetch(`${BASE}/api/missions/${mid}.blk`)).text(), /customRules/);
    await page.getByText('限制载具', { exact: true }).click();
    assert.equal(await page.locator('#mu-a').inputValue(), 'f_15e\nsu_27sm', 'the last list comes back');
    // The event's 说明 tab offers the map; the copied link is http:// (the game refuses https).
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`${BASE}/tournament/${id}#guide`);
    const copy = page.getByRole('button', { name: '复制开房链接' }).first();
    await copy.waitFor({ timeout: T });
    await copy.click();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copied, new RegExp(`^http://[^/]+/api/missions/${mid}\\.blk$`));
    // Without its own maps the event shows its vehicle pool template's (载具池 tab), with the picture.
    await api('PUT', `/tournaments/${id}/missions`, { missions: [] });
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const pic = await api('POST', `/missions/${mid}/image`, { data: `data:image/png;base64,${png}` });
    const ev = await api('GET', `/tournaments/${id}`);
    const pool = (await api('GET', `/tournaments/${id}/vehicle-pool`)).template;
    if (pool) {
      const before = pool.missions || [];
      await api('PUT', `/vehicle-pools/${pool.id}`, { missions: [mid] });
      try {
        const maps = await api('GET', `/tournaments/${id}/missions`);
        assert.equal(maps.source, 'pool');
        assert.deepEqual(maps.missions.map((x) => x.id), [mid]);
        await page.goto(`${BASE}/tournament/${id}#pool`);
        await page.getByText(`E2E ${mid}`).first().waitFor({ timeout: T });
        await page.locator(`img[src="${pic.mission.image_url}"]`).first().waitFor({ timeout: T });
      } finally {
        await api('PUT', `/vehicle-pools/${pool.id}`, { missions: before.filter((x) => x !== mid) });
      }
    }
    assert.ok(ev.id);
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-maps.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
    await api('DELETE', `/missions/${mid}`).catch(() => {});
  }
});

test('a player signs up for an event', async () => {
  const player = await makePlayer('reg');
  const id = await makeEvent();
  const { browser, page, errors } = await openPage({ player });
  try {
    await page.goto(`${BASE}/tournament/${id}`);
    await page.getByRole('button', { name: '一键快速报名' }).click({ timeout: T });
    await page.getByText('已在选手中').waitFor({ timeout: T });
    const event = await api('GET', `/tournaments/${id}`);
    assert.ok(event.players.some((p) => p.id === player), 'registered on the server');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } finally {
    await browser.close();
  }
});

test('a ladder limit stops unrated players signing up; admins can still add them', async () => {
  const player = await makePlayer('lim');
  const id = await makeEvent();
  await api('PATCH', `/tournaments/${id}`, { ladder_max_mmr: 3300, ladder_max_tier: null });
  // The server refuses the player's own sign-up.
  const self = await fetch(`${BASE}/api/tournaments/${id}/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-player-id': player },
    body: JSON.stringify({ player_id: player }),
  });
  assert.equal(self.status, 403);
  assert.match(await self.text(), /还没有成绩/);
  const { browser, page, errors } = await openPage({ player });
  try {
    await page.goto(`${BASE}/tournament/${id}`);
    await page.getByText('还没有成绩').waitFor({ timeout: T });
    assert.ok(await page.getByRole('button', { name: '一键快速报名' }).isDisabled(), 'sign-up button disabled');
    const check = await api('GET', `/tournaments/${id}/ladder-eligibility?player_id=${player}`);
    assert.equal(check.limited, true);
    assert.match(check.problem, /还没有成绩/);
    // Admins are not limited.
    await api('POST', `/tournaments/${id}/register`, { player_id: player });
    const event = await api('GET', `/tournaments/${id}`);
    assert.ok(event.players.some((p) => p.id === player), 'added by the admin');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-ladder-limit.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('signing in points new visitors to their existing player record', async () => {
  const player = await makePlayer('Known');
  await makeEvent({ players: [player] });
  const { browser, page, errors } = await openPage();
  try {
    await page.goto(`${BASE}/`);
    await page.locator('#header-profile-button').click({ timeout: T });
    await page.getByText('没有 QQ / Discord？只填游戏昵称登录').click({ timeout: T });
    await page.locator('#player-id-input').fill(player.toLowerCase());
    await page.getByText('已有相似的选手 ID，是你吗？').waitFor({ timeout: T });
    await page.getByRole('button', { name: new RegExp(`^${player} ·`) }).click();
    assert.equal(await page.locator('#player-id-input').inputValue(), player);
    await page.getByText(`已有选手「${player}」的记录`).waitFor({ timeout: T });
    await page.getByText('参加过 1 场赛事').waitFor({ timeout: T });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-sign-in-lookup.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('signing in asks for the in-game name (not the account number) and a country', async () => {
  const { browser, page, errors } = await openPage();
  const name = `New${Math.random().toString(36).slice(2, 7)}`;
  try {
    await page.goto(`${BASE}/`);
    await page.locator('#header-profile-button').click({ timeout: T });
    await page.getByText('没有 QQ / Discord？只填游戏昵称登录').click({ timeout: T });
    await page.locator('#player-id-input').fill('98765432');
    await page.getByText('看起来是数字账号 ID', { exact: false }).waitFor({ timeout: T });
    await page.locator('#player-id-input').fill(name);
    await page.getByText('看起来是数字账号 ID', { exact: false }).waitFor({ state: 'detached', timeout: T });
    // Country and contact are on the dialog's second tab: 下一步 goes there.
    await page.getByRole('dialog').getByRole('button', { name: '下一步' }).click();
    await page.locator('#layout-contact-input').fill('12345678');
    await page.getByRole('dialog').getByRole('button', { name: '保存' }).click();
    // No country yet: not saved.
    await page.getByText('请选择国籍 / 地区').last().waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-sign-in.png' });
    await page.locator('#layout-flag-select').selectOption('jp');
    await page.getByRole('dialog').getByRole('button', { name: '保存' }).click();
    await page.waitForLoadState('load');
    let saved = null;
    for (let i = 0; i < 30 && saved?.flag !== 'jp'; i += 1) {
      await page.waitForTimeout(300);
      saved = await api('GET', `/players/${name}`).catch(() => null);
    }
    assert.equal(saved?.flag, 'jp');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-sign-in-flag.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('signing in with QQ / Discord: the bot confirms the code, a new account picks its name', async () => {
  const { browser, page, errors } = await openPage();
  const name = `Bot${Math.random().toString(36).slice(2, 7)}`;
  try {
    await page.goto(`${BASE}/`);
    await page.locator('#header-profile-button').click({ timeout: T });
    const command = await page.locator('code').filter({ hasText: /登录 \d{6}/ }).innerText({ timeout: T });
    const code = command.match(/\d{6}/)[0];
    // What the Discord bot does when someone sends /login <code> (an admin token opens the bot routes).
    await api('POST', '/bot/login', { code, openid: `discord-${Date.now()}`, username: name.toLowerCase() });
    await page.getByRole('button', { name: '完成登录' }).waitFor({ timeout: T });
    await page.locator('#player-id-input').fill(name);
    await page.locator('#login-flag-select').selectOption('de');
    await page.getByRole('button', { name: '完成登录' }).click();
    await page.waitForLoadState('load');
    let saved = null;
    for (let i = 0; i < 30 && !saved; i += 1) {
      await page.waitForTimeout(300);
      saved = await api('GET', `/players/${name}`).catch(() => null);
    }
    assert.equal(saved?.flag, 'de');
    // Signed in in this browser, with its own key.
    await page.waitForFunction((n) => localStorage.getItem('suck_player_id') === n && JSON.parse(localStorage.getItem('suck_player_keys') || '{}')[n], name, { timeout: T });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-bot-login.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('phones: the player\'s next action stays a thumb away', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('pa'));
  const id = await makeEvent({ players, start: true });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-CN' });
    await context.addInitScript((me) => {
      localStorage.setItem('suck_player_id', me);
      localStorage.setItem('suck_qq_group', '1');
      localStorage.setItem('potato-lang', 'zh');
    }, match.player1_id);
    const page = await context.newPage();
    await page.goto(`${BASE}/tournament/${id}`);
    // 我的比赛 is right under the title; no reminder banner about this page.
    await page.locator('#my-match-card').waitFor({ timeout: T });
    assert.equal(await page.getByText('轮到你比赛了 ·', { exact: false }).count(), 0);
    // Scrolled past it, the bar offers 填报比分.
    await page.mouse.wheel(0, 2500);
    const bar = page.locator('[data-player-action="report"]');
    await bar.waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-action-bar.png' });
    await bar.getByRole('button', { name: '填报比分' }).click();
    await page.getByRole('dialog').waitFor({ timeout: T });
  } finally {
    await browser.close();
  }
});

test('an admin deletes an event after confirming in the page (no browser dialog)', async () => {
  const id = await makeEvent();
  const event = await api('GET', `/tournaments/${id}`);
  const { browser, page, errors } = await openPage({ admin: true });
  const nativeDialogs = [];
  page.on('dialog', (d) => {
    nativeDialogs.push(d.message());
    d.dismiss();
  });
  try {
    await page.goto(`${BASE}/`);
    await page.getByRole('button', { name: `删除赛事 ${event.name}`, exact: true }).click({ timeout: T });
    // Cancel first: nothing happens.
    await page.getByRole('dialog').getByRole('button', { name: '取消' }).click({ timeout: T });
    await page.getByRole('button', { name: `删除赛事 ${event.name}`, exact: true }).click({ timeout: T });
    await page.getByRole('dialog').getByRole('button', { name: '删除', exact: true }).click({ timeout: T });
    await page.getByRole('button', { name: `删除赛事 ${event.name}`, exact: true }).waitFor({ state: 'detached', timeout: T });
    const list = await api('GET', '/tournaments');
    assert.ok(!JSON.stringify(list).includes(`"${id}"`), 'deleted on the server');
    assert.deepEqual(nativeDialogs, [], 'no native confirm()');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } finally {
    await browser.close();
  }
});

test('phones: no sideways scrolling, navigation at the bottom', async () => {
  const id = await makeEvent();
  const { browser, page } = await openPage();
  try {
    await page.setViewportSize({ width: 390, height: 800 });
    for (const path of ['/', `/tournament/${id}`, '/players', '/stats', '/ladder', '/points', '/pools', '/hall', '/replay']) {
      await page.goto(`${BASE}${path}`);
      // Event pages keep a live connection open, so wait for the content instead of network idle.
      await page.locator('main').waitFor({ timeout: T });
      await page.waitForTimeout(1500);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= 390, `${path} is ${width}px wide on a 390px phone`);
    }
    const nav = page.getByRole('navigation', { name: '主导航' }).last();
    const box = await nav.boundingBox();
    assert.ok(box && box.y + box.height >= 790, 'the tab bar sits at the bottom of the screen');
  } finally {
    await browser.close();
  }
});

test('event links carry a preview (title and description) for Discord / QQ', async () => {
  const id = await makeEvent();
  const event = await api('GET', `/tournaments/${id}`);
  const html = await (await fetch(`${BASE}/tournament/${id}`)).text();
  assert.ok(html.includes(`<title>${event.name} · Potato Cup</title>`), 'page title');
  assert.match(html, new RegExp(`<meta property="og:title" content="${event.name} · Potato Cup"`));
  assert.match(html, /<meta property="og:description" content="[^"]*单败淘汰/);
  // Other pages stay plain, and the app still loads.
  const lobby = await (await fetch(`${BASE}/`)).text();
  assert.ok(!lobby.includes('og:title'));
});

test('statistics: details open under the player row and close again', async () => {
  // Earlier tests completed a match, so someone has rated games.
  const a = await makePlayer('stat');
  const b = await makePlayer('stat');
  const id = await makeEvent({ players: [a, b], start: true });
  const event = await api('GET', `/tournaments/${id}`);
  const match = event.matches.find((m) => m.player1_id && m.player2_id);
  await api('POST', `/tournaments/${id}/matches/${match.id}/result`, { score1: 2, score2: 0 });
  const { browser, page, errors } = await openPage({ player: a });
  try {
    await page.goto(`${BASE}/stats`);
    await page.getByRole('button', { name: '我的数据' }).click({ timeout: T });
    const row = page.locator(`tr[data-row="${a}"]`);
    // The table (wide screens) holds the open details; the phone list is hidden.
    const details = page.locator('table').getByText(`ID: ${a}`);
    await details.waitFor({ timeout: T });
    assert.equal(await row.getAttribute('aria-expanded'), 'true');
    await row.click();
    await details.waitFor({ state: 'detached', timeout: T });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-stats-expand.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('admins merge a likely duplicate player from the player list', async () => {
  const main = await makePlayer('Twin');
  const copy = main.toLowerCase();
  await api('POST', '/players', { id: copy, flag: 'cn', battle_tags: { qq: '123456' } });
  await makeEvent({ players: [main] });
  const pairs = (await api('GET', '/players/duplicates')).pairs;
  assert.ok(pairs.some((p) => p.from.id === copy && p.into.id === main), 'suggested: the copy into the main record');
  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/players`);
    await page.getByRole('button', { name: /疑似重复的选手/ }).click({ timeout: T });
    await page.getByRole('button', { name: `合并到 ${main}` }).first().click();
    await page.getByRole('button', { name: '合并', exact: true }).click({ timeout: T });
    await page.getByText(`已将 ${copy} 合并到 ${main}`).waitFor({ timeout: T });
    const left = (await api('GET', '/players')).map((p) => p.id);
    assert.ok(left.includes(main) && !left.includes(copy), 'the copy is gone');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-duplicates.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('live updates: a result elsewhere shows up as a small delta, not a full reload', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('live'));
  const id = await makeEvent({ players, start: true });
  const { browser, page, errors } = await openPage();
  try {
    const requests = [];
    page.on('request', (r) => requests.push(new URL(r.url()).pathname));
    await page.goto(`${BASE}/tournament/${id}`);
    await page.getByRole('tab', { name: '对阵', selected: true }).waitFor({ timeout: T });
    await page.waitForTimeout(1000); // the live stream connects
    const before = requests.filter((p) => p === `/api/tournaments/${id}`).length;
    const event = await api('GET', `/tournaments/${id}`);
    const match = event.matches.find((m) => m.player1_id && m.player2_id);
    await api('POST', `/tournaments/${id}/matches/${match.id}/result`, { score1: 2, score2: 1 });
    // The winner's crown / score appears without reloading the page.
    for (let i = 0; i < 50 && !requests.includes(`/api/tournaments/${id}/live`); i += 1) await page.waitForTimeout(200);
    assert.ok(requests.includes(`/api/tournaments/${id}/live`), 'fetched the delta');
    await page.waitForTimeout(800);
    assert.equal(requests.filter((p) => p === `/api/tournaments/${id}`).length, before, 'no full reload');
    // The match card (both players' names) now shows the 2 and the 1.
    const card = page.locator('[data-match-card]', { hasText: match.player1_id }).filter({ hasText: match.player2_id }).last();
    const text = await card.innerText();
    assert.ok(/(^|\n)\s*2\s*(\n|$)/.test(text) && /(^|\n)\s*1\s*(\n|$)/.test(text), `score on the card: ${JSON.stringify(text)}`);
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-live-delta.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('admins create an event from the wizard in one step (the rest has defaults)', async () => {
  const name = `E2E Wizard ${Math.random().toString(36).slice(2, 7)}`;
  const admin = await makePlayer('wiz');
  const { browser, page, errors } = await openPage({ admin: true, player: admin });
  try {
    await page.goto(`${BASE}/`);
    await page.getByRole('button', { name: '创建赛事' }).first().click({ timeout: T });
    const dialog = page.getByRole('dialog');
    await dialog.getByText('基本信息').first().waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-wizard-basics.png' });
    // Every step can be visited; the step list shows what each is set to.
    await dialog.getByRole('button', { name: /^2\s*赛制/ }).click();
    await page.screenshot({ path: 'e2e-shot-wizard-format.png' });
    await dialog.getByRole('button', { name: /规则/ }).first().click();
    await page.screenshot({ path: 'e2e-shot-wizard-rules.png' });
    // Without a name the first problem opens its step.
    await dialog.getByRole('button', { name: '创建赛事' }).click();
    await page.locator('#create-name-input').fill(name);
    await dialog.getByRole('button', { name: '创建赛事' }).click();
    const id = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    let event = null;
    for (let i = 0; i < 30 && !event; i += 1) {
      event = await api('GET', `/tournaments/${id}`).catch(() => null);
      if (!event) await page.waitForTimeout(200);
    }
    assert.ok(event, 'the event exists');
    assert.equal(event.format, 'single_elim');
    assert.equal(event.banpick_enabled, true);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: '创建赛事' }).first().click();
    await page.getByRole('dialog').getByText('基本信息').first().waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-wizard-phone.png' });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= 390), true, 'no sideways scrolling');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-wizard.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('admins change event settings in the settings dialog; the header shows tags only', async () => {
  const id = await makeEvent();
  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/tournament/${id}`);
    await page.getByRole('button', { name: '设置', exact: true }).click({ timeout: T });
    const dialog = page.getByRole('dialog');
    await dialog.getByText('赛事设置').waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-event-settings.png' });
    await dialog.getByLabel('比赛模式').selectOption('sb');
    for (let i = 0; i < 25; i += 1) {
      if ((await api('GET', `/tournaments/${id}`)).game_mode === 'sb') break;
      await page.waitForTimeout(200);
    }
    assert.equal((await api('GET', `/tournaments/${id}`)).game_mode, 'sb');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: T });
    assert.equal(await page.locator('select[aria-label="比赛模式"], select').filter({ hasText: 'RB' }).count(), 0, 'no selects left in the header');
    await page.screenshot({ path: 'e2e-shot-event-header.png' });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-settings.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('admins change the format before the start; the preview follows; not after the start', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('fm'));
  const id = await makeEvent({ players });
  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    await page.getByRole('button', { name: '设置', exact: true }).click({ timeout: T });
    const dialog = page.getByRole('dialog');
    await dialog.getByText('赛制', { exact: true }).waitFor({ timeout: T });
    await dialog.getByRole('button', { name: /双败淘汰/ }).click();
    await dialog.getByRole('button', { name: '保存赛制' }).click();
    for (let i = 0; i < 25; i += 1) {
      if ((await api('GET', `/tournaments/${id}`)).format === 'double_elim') break;
      await page.waitForTimeout(200);
    }
    const t = await api('GET', `/tournaments/${id}`);
    assert.equal(t.format, 'double_elim');
    assert.equal(t.grand_final_reset, true);
    await page.keyboard.press('Escape');
    // The preview is now a double-elimination bracket.
    await page.getByText('败者组').first().waitFor({ timeout: T });
    // After the start the format is locked, in the API and in the dialog.
    await api('POST', `/tournaments/${id}/start`, { remove: [], forfeit: [] });
    await assert.rejects(api('PATCH', `/tournaments/${id}`, { format: 'single_elim' }), /400/);
    await page.reload();
    await page.getByRole('button', { name: '设置', exact: true }).click({ timeout: T });
    await page.getByRole('dialog').getByText('赛事已开始，赛制不能再修改', { exact: false }).waitFor({ timeout: T });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-format.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('the 说明 tab: the steps with the current one marked, the format, and the admins\' notes', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('gd'));
  const id = await makeEvent({ players, format: 'swiss' });
  const { browser, page, errors } = await openPage({ admin: true });
  try {
    // Admins write the notes in the settings dialog.
    await page.goto(`${BASE}/tournament/${id}`);
    await page.getByRole('button', { name: '设置', exact: true }).click({ timeout: T });
    const dialog = page.getByRole('dialog');
    await dialog.getByText('补充说明', { exact: true }).waitFor({ timeout: T });
    await dialog.locator('#event-settings-notes textarea').fill('每场 BO3，先赢两局晋级');
    await dialog.getByRole('button', { name: '保存说明' }).click();
    for (let i = 0; i < 25; i += 1) {
      if ((await api('GET', `/tournaments/${id}`)).description) break;
      await page.waitForTimeout(200);
    }
    assert.equal((await api('GET', `/tournaments/${id}`)).description, '每场 BO3，先赢两局晋级');
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden', timeout: T });

    await page.getByRole('tab', { name: '说明' }).click({ timeout: T });
    await page.getByText('管理员说明').waitFor({ timeout: T });
    await page.getByText('每场 BO3，先赢两局晋级').waitFor({ timeout: T });
    await page.getByText('赛制：瑞士轮').waitFor({ timeout: T });
    // Registration: the sign-up step is the current one.
    const current = page.locator('li', { has: page.getByText('现在', { exact: true }) });
    assert.match(await current.first().innerText(), /报名/);
    await page.screenshot({ path: 'e2e-shot-guide.png', fullPage: true });
    // A step's button switches tabs.
    await page.getByRole('button', { name: '查看对阵' }).click();
    await page.waitForURL(/#bracket/, { timeout: T });
    await page.getByRole('tab', { name: '对阵预览', selected: true }).waitFor({ timeout: T });
    // Back goes to the previous tab, not out of the event.
    await page.goBack();
    await page.waitForURL(/#guide/, { timeout: T });
    await page.getByText('参赛流程').waitFor({ timeout: T });
    // A #players link on the same page switches tabs too.
    await page.evaluate(() => { location.hash = 'players'; });
    await page.getByRole('tab', { name: /选手/, selected: true }).waitFor({ timeout: T });

    // After the start the current step is playing the matches.
    await api('POST', `/tournaments/${id}/start`, { remove: [], forfeit: [] });
    await page.goto(`${BASE}/tournament/${id}#guide`);
    await page.reload();
    await page.getByText('参赛流程').waitFor({ timeout: T });
    assert.match(await page.locator('li', { has: page.getByText('现在', { exact: true }) }).first().innerText(), /填报比分/);
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-guide.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('admins set games per round on the round header; everyone sees it; a score that cannot end it is flagged', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('bo'));
  const id = await makeEvent({ players, start: true });
  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    await page.getByRole('button', { name: '设置总决赛的局数' }).click({ timeout: T });
    await page.getByRole('button', { name: /BO5/ }).click();
    for (let i = 0; i < 25; i += 1) {
      if ((await api('GET', `/tournaments/${id}`)).round_best_of?.['main:1']) break;
      await page.waitForTimeout(200);
    }
    assert.deepEqual((await api('GET', `/tournaments/${id}`)).round_best_of, { 'main:1': 5 });
    await page.getByRole('button', { name: /总决赛 BO5/ }).waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-best-of.png' });
    await assert.rejects(api('PUT', `/tournaments/${id}/round-best-of`, { key: 'main:2', best_of: 4 }), /400/);
    await api('PUT', `/tournaments/${id}/round-best-of`, { key: 'main:2', best_of: 3 });

    // A semifinal is BO3: 1 : 0 is flagged in the result dialog, 2 : 0 is not.
    await page.reload();
    const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.click({ timeout: T });
    const dialog = page.getByRole('dialog');
    await dialog.getByText(/BO3（先赢 2 局）/).waitFor({ timeout: T });
    const plus = dialog.getByRole('button', { name: `${match.player1_id} 加 1 分` });
    await plus.click({ timeout: T });
    await dialog.getByText('本轮 BO3，先赢 2 局的一方获胜，请确认比分是否正确').waitFor({ timeout: T });
    await plus.click();
    await dialog.getByText('请确认比分是否正确', { exact: false }).waitFor({ state: 'detached', timeout: T });
  } finally {
    await browser.close();
  }
  // Visitors see the best-of, without the menu.
  const guest = await openPage({});
  try {
    await guest.page.goto(`${BASE}/tournament/${id}#bracket`);
    await guest.page.getByText('BO5', { exact: true }).waitFor({ timeout: T });
    await guest.page.getByText('BO3', { exact: true }).first().waitFor({ timeout: T });
    assert.equal(await guest.page.getByRole('button', { name: /局数/ }).count(), 0);
    assert.deepEqual(guest.errors, [], 'no uncaught errors in the page');
  } finally {
    await guest.browser.close();
  }
  assert.deepEqual(errors, [], 'no uncaught errors in the page');
});

test('the admin log: an admin\'s score shows with who did it; the event filter; not for visitors', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('lg'));
  const id = await makeEvent({ players, start: true });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  await api('POST', `/tournaments/${id}/matches/${match.id}/result`, { score1: 2, score2: 1 }, { 'x-player-id': 'log-admin' });
  // Match-day controls are not logged.
  await api('POST', `/tournaments/${id}/countdown`, { seconds: 60 }).catch(() => {});
  const log = await api('GET', `/admin/log?tournament=${id}`);
  // Newest first; the setup (create, sign-ups, start) is there too, the countdown is not.
  assert.equal(log.entries[0].action, 'match.result');
  assert.ok(log.entries.some((e) => e.action === 'event.start'));
  assert.ok(!log.entries.some((e) => /countdown/.test(e.action)));
  assert.equal(log.entries[0].actor, 'log-admin');
  assert.equal(log.entries[0].detail.match.player1, match.player1_id);

  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/log?event=${id}`);
    await page.getByText(`录入比分 ${match.player1_id} 2:1 ${match.player2_id}`).waitFor({ timeout: T });
    await page.getByText('log-admin').waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-admin-log.png' });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } finally {
    await browser.close();
  }
  const res = await fetch(`${BASE}/api/admin/log`);
  assert.equal(res.status, 401);
});

test('admins see a disputed score on the shield and the admin panel; players find themselves on the bracket', async () => {
  const players = [];
  for (let i = 0; i < 8; i += 1) players.push(await makePlayer('dp'));
  const id = await makeEvent({ players, start: true });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  const report = async (pid, score1, score2) => {
    const res = await fetch(`${BASE}/api/tournaments/${id}/matches/${match.id}/result`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': pid },
      body: JSON.stringify({ score1, score2 }),
    });
    assert.equal(res.status, 200, await res.text());
  };
  // A reports 2:0, B reports 0:2 for themselves: a dispute.
  await report(match.player1_id, 2, 0);
  await report(match.player2_id, 0, 2);
  const pending = await api('GET', '/admin/pending');
  assert.ok(pending.items.some((i) => i.match_id === match.id && i.kind === 'dispute'));
  assert.equal((await fetch(`${BASE}/api/admin/pending`)).status, 401);

  const { browser, page, errors } = await openPage({ admin: true });
  try {
    await page.goto(`${BASE}/admin`);
    await page.getByText(`${match.player1_id} vs ${match.player2_id}：比分有异议`).first().waitFor({ timeout: T });
    await page.getByRole('heading', { name: '数据库备份' }).waitFor({ timeout: T });
    assert.ok(Number(await page.locator('#header-admin-button span').last().innerText()) >= 1, 'the shield shows a count');
    await page.screenshot({ path: 'e2e-shot-admin-panel.png', fullPage: true });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } finally {
    await browser.close();
  }

  // A player in the event: their rows are marked and 定位到我 scrolls to their match.
  const me = players.find((p) => p !== match.player1_id && p !== match.player2_id);
  const view = await openPage({ player: me });
  try {
    await view.page.goto(`${BASE}/tournament/${id}#bracket`);
    await view.page.getByRole('button', { name: '定位到我' }).click({ timeout: T });
    const mine = view.page.locator('[data-me]');
    assert.ok((await mine.count()) >= 1);
    await mine.first().waitFor({ timeout: T });
    assert.deepEqual(view.errors, [], 'no uncaught errors in the page');
  } finally {
    await view.browser.close();
  }
});

test('a live score during the match: shown on the bracket, cleared by the result', async () => {
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('lsc'));
  const id = await makeEvent({ players, start: true });
  const event = await api('GET', `/tournaments/${id}`);
  const match = event.matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  const me = await makePlayer('lop');
  const { browser, page, errors } = await openPage({ admin: true, player: me });
  try {
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.click({ timeout: T });
    await page.getByRole('button', { name: `${match.player1_id} 加 1 分` }).click({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-result-dialog.png' });
    await page.getByRole('button', { name: /保存实时比分\s+1\s*:\s*0/ }).click();
    let m = null;
    for (let i = 0; i < 25 && m?.live_score1 == null; i += 1) {
      await page.waitForTimeout(200);
      m = (await api('GET', `/tournaments/${id}`)).matches.find((x) => x.id === match.id);
    }
    assert.equal(m.live_score1, 1);
    assert.equal(m.live_score2, 0);
    assert.equal(m.status, 'pending', 'no result yet');
    assert.equal(m.winner_id, null);
    // The dialog stays open and says so; the card shows 实时 once closed.
    await page.getByText(/实时比分 1 : 0/).first().waitFor({ timeout: T });
    await page.keyboard.press('Escape');
    await card.getByText('实时').waitFor({ timeout: T });
    // A ladder rating or advancement is not touched by a live score; the result clears it.
    await api('POST', `/tournaments/${id}/matches/${match.id}/result`, { score1: 2, score2: 0 });
    m = (await api('GET', `/tournaments/${id}`)).matches.find((x) => x.id === match.id);
    assert.equal(m.status, 'completed');
    assert.equal(m.live_score1, null, 'cleared by the result');
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-live-score.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
  }
});

test('Ban / Pick runs on the server: turns, undo, a draw seen by the other player, the overlay scene', async () => {
  const vehicles = [];
  for (const g of ['GA', 'GB', 'GC']) for (let i = 1; i <= 2; i += 1) vehicles.push({ name: `${g}-${i}`, group: g, nation: 'USA', br: 5, type: 'fighter' });
  const pool = await api('POST', '/vehicle-pools', { name: 'E2E BP', event_type: 'prop', game_modes: [], rules: { bansPerPlayer: 1, skipBansAt: 0 }, sort_order: 900, vehicles });
  const players = [];
  for (let i = 0; i < 4; i += 1) players.push(await makePlayer('bp'));
  const id = await makeEvent({ players, start: true, template: pool.id });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
  const asPlayer = async (pid, body) => {
    const res = await fetch(`${BASE}/api/tournaments/${id}/matches/${match.id}/banpick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': pid },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  // Live with nothing done yet: the overlay (auto) shows the Ban / Pick first.
  await api('POST', `/tournaments/${id}/active-match`, { active_match_id: match.id, channel: 1 });
  const { browser, page, errors } = await openPage({ player: match.player2_id });
  const overlay = await browser.newPage();
  await overlay.goto(`${BASE}/tournament/${id}/overlay`);
  await overlay.getByText('BANNING').first().waitFor({ timeout: T });
  // B can't ban on A's turn; A bans, undoes, bans again; B passes.
  assert.equal((await asPlayer(match.player2_id, { action: 'ban', group: 'GA' })).status, 403);
  assert.equal((await asPlayer(match.player1_id, { action: 'ban', group: 'GA' })).status, 200);
  assert.equal((await asPlayer(match.player1_id, { action: 'undo' })).status, 200);
  assert.equal((await asPlayer(match.player1_id, { action: 'ban', group: 'GB' })).status, 200);
  const stale = await asPlayer(match.player2_id, { action: 'pass', rev: 1 });
  assert.equal(stale.status, 409, 'an old revision is refused');
  const passed = await asPlayer(match.player2_id, { action: 'pass' });
  assert.equal(passed.body.banpick.state.phase, 'drawGroup');
  assert.deepEqual(passed.body.banpick.log.map((e) => [e.action, Boolean(e.undone)]), [['ban', true], ['undo', false], ['ban', false], ['pass', false]]);

  try {
    await overlay.getByText('GROUP DRAW').first().waitFor({ timeout: T });
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.getByRole('button', { name: 'BP' }).click({ timeout: T });
    await page.getByText(/禁用 GB/).first().waitFor({ timeout: T });
    await page.getByRole('button', { name: '抽取大组' }).click();
    let bp = null;
    for (let i = 0; i < 30 && !bp?.state?.group; i += 1) {
      await page.waitForTimeout(200);
      bp = (await api('GET', `/tournaments/${id}`)).matches.find((x) => x.id === match.id).banpick;
    }
    assert.ok(['GA', 'GC'].includes(bp.state.group), `drew ${bp?.state?.group}`);
    assert.equal(bp.log.at(-1).by, match.player2_id);
    await page.getByText(`抽到大组 ${bp.state.group}`).first().waitFor({ timeout: T });
    // An admin picking the scene by hand works too.
    await api('POST', `/tournaments/${id}/overlay-state`, { channel: 1, overlay_scene: 'banpick' });
    await overlay.getByText('GROUP DRAW').first().waitFor({ timeout: T });
    // Confirmed: auto mode shows the locked-in vehicle for 20 s, then the
    // in-game HUD, which shows the vehicle.
    await api('POST', `/tournaments/${id}/overlay-state`, { channel: 1, overlay_scene: 'auto' });
    await api('POST', `/tournaments/${id}/matches/${match.id}/banpick`, { action: 'confirmGroup' });
    await api('POST', `/tournaments/${id}/matches/${match.id}/banpick`, { action: 'drawVehicle' });
    await api('POST', `/tournaments/${id}/matches/${match.id}/banpick`, { action: 'confirm' });
    await overlay.getByText("THIS MATCH'S VEHICLE").first().waitFor({ timeout: T });
    await overlay.getByText("RESULTS").first().waitFor({ timeout: T + 25_000 });
    await overlay.getByText(/G[AC]-\d/).first().waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-banpick.png' });
    await overlay.screenshot({ path: 'e2e-shot-banpick-overlay.png' });
    assert.deepEqual(errors, [], 'no uncaught errors in the page');
  } catch (e) {
    await page.screenshot({ path: 'e2e-banpick.png', fullPage: true }).catch(() => {});
    throw e;
  } finally {
    await browser.close();
    await api('DELETE', `/vehicle-pools/${pool.id}`).catch(() => {});
  }
});

test('Ban / Pick skips the bans when the match has few vehicle groups', async () => {
  const vehicles = [];
  for (const g of ['GA', 'GB', 'GC']) vehicles.push({ name: `${g}-skip`, group: g, nation: 'USA', br: 5, type: 'fighter' });
  const pool = await api('POST', '/vehicle-pools', { name: 'E2E BP skip', event_type: 'prop', game_modes: [], rules: { bansPerPlayer: 1, skipBansAt: 3 }, sort_order: 901, vehicles });
  try {
    const players = [];
    for (let i = 0; i < 2; i += 1) players.push(await makePlayer('bs'));
    const id = await makeEvent({ players, start: true, template: pool.id });
    const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id && m.status === 'pending');
    const res = await fetch(`${BASE}/api/tournaments/${id}/matches/${match.id}/banpick`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-player-id': match.player1_id },
      body: JSON.stringify({ action: 'drawGroup' }),
    });
    const body = await res.json();
    assert.equal(res.status, 200, JSON.stringify(body));
    assert.equal(body.banpick.state.rules.bansPerPlayer, 0);
    assert.equal(body.banpick.state.rules.bansSkipped, 3);
    assert.ok(['GA', 'GB', 'GC'].includes(body.banpick.state.group));
  } finally {
    await api('DELETE', `/vehicle-pools/${pool.id}`).catch(() => {});
  }
});

test('replays: a .wrpl file previews in the browser; a match\'s player attaches one in the result dialog', async () => {
  const { buildReplay, clientResults } = await import('../apps/api/test/helpers/wrpl-writer.js');
  const players = [];
  for (let i = 0; i < 2; i += 1) players.push(await makePlayer('rp'));
  const id = await makeEvent({ players, start: true });
  const match = (await api('GET', `/tournaments/${id}`)).matches.find((m) => m.player1_id && m.player2_id);
  const file = Buffer.from(buildReplay({
    settings: { type: 'domination', environment: 'Day', weather: 'clear' },
    results: clientResults({
      status: 'success',
      author: { id: 11, name: match.player1_id },
      players: [
        { id: 11, name: match.player1_id, team: 1, kills: 3, deaths: 1, score: 1200, crafts: ['f_15e'] },
        { id: 22, name: match.player2_id, team: 2, kills: 1, deaths: 3, score: 400, crafts: ['su_27sm'] },
      ],
    }),
  }));
  const upload = { name: 'test.wrpl', mimeType: 'application/octet-stream', buffer: file };

  const { browser, page, errors } = await openPage({ player: match.player1_id });
  try {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`${BASE}/replay`);
    await page.locator('input[type=file]').setInputFiles(upload);
    await page.getByText('队伍 1 获胜').first().waitFor({ timeout: T });
    await page.getByText(match.player2_id).first().waitFor({ timeout: T });
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `/replay is ${width}px wide on a 390px phone`);
    await page.screenshot({ path: 'e2e-shot-replay.png', fullPage: true });

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${BASE}/tournament/${id}#bracket`);
    const card = page.getByRole('button').filter({ hasText: match.player1_id }).filter({ hasText: match.player2_id }).first();
    await card.waitFor({ timeout: T });
    await card.click();
    await page.getByRole('button', { name: /比赛录像/ }).click();
    await page.getByText('+ 附上录像').click();
    const attached = page.waitForResponse((r) => r.url().endsWith(`/matches/${match.id}/replays`) && r.request().method() === 'POST', { timeout: T });
    await page.locator('[role=dialog] input[type=file]').setInputFiles(upload);
    const res = await attached;
    assert.equal(res.status(), 200, await res.text());
    // The server read only the header and the results (not the whole file) and stored the summary.
    assert.ok(res.request().postData().length < file.length * 2);
    const stored = (await api('GET', `/tournaments/${id}/matches/${match.id}/replays`)).data;
    assert.equal(stored.length, 1);
    assert.equal(stored[0].summary.winner, 1);
    assert.equal(stored[0].uploaded_by, match.player1_id);
    await page.locator('[role=dialog]').getByText('队伍 1 获胜').first().waitFor({ timeout: T });
    await page.screenshot({ path: 'e2e-shot-match-replays.png' });
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
