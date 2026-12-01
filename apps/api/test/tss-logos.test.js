import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLogoList, parseSource, readLiquipediaPages, tssIdOfPage } from '../lib/tss/logos.js';

test('the pasted list: a file and its source a line; light and dark files pair up', () => {
  const { logos, problems } = parseLogoList([
    'Wt14_lightmode.png, ',
    'Wt14_darkmode.png, ',
    'Wtcs_proleague_2026_lightmode.png, War_Thunder_Championships_Series/Season/2026/Pro_League/Major/I',
    'Wtcs_proleague_2026_darkmode.png, War_Thunder_Championships_Series/Season/2026/Pro_League/Major/I',
    '2026_the_labs_allmode.png, TSS/Season_2026/The_Dino_Labs/4v4_RB',
    'Jet_strike_4x4.png，https://tss.warthunder.com/index.php?action=tournament&id=23359',
    'Blitz_Tournament_1х1_RB_Allmode.png\t26300',
    'x.png, https://liquipedia.net/warthunder/Arcade_Masters/2x2/Season_1',
    '',
    ', 123',
    'y.png, {{bad}}',
  ].join('\n'));
  assert.deepEqual(logos.map((l) => [l.image, l.imagedark, l.kind, l.tssId || l.page || '']), [
    ['Wt14_lightmode.png', 'Wt14_darkmode.png', 'none', ''],
    ['Wtcs_proleague_2026_lightmode.png', 'Wtcs_proleague_2026_darkmode.png', 'page', 'War Thunder Championships Series/Season/2026/Pro League/Major/I'],
    ['2026_the_labs_allmode.png', '', 'page', 'TSS/Season 2026/The Dino Labs/4v4 RB'],
    ['Jet_strike_4x4.png', '', 'tss', '23359'],
    ['Blitz_Tournament_1х1_RB_Allmode.png', '', 'tss', '26300'],
    ['x.png', '', 'page', 'Arcade Masters/2x2/Season 1'],
  ]);
  assert.deepEqual(problems.map((p) => p.line), [10, 11]);
  // A dark file first, then its light one.
  const swapped = parseLogoList('a_darkmode.png, 1\na_lightmode.png, 1').logos;
  assert.deepEqual(swapped.map((l) => [l.image, l.imagedark]), [['a_lightmode.png', 'a_darkmode.png']]);
  assert.deepEqual(parseSource(''), { kind: 'none' });
});

test('the TSS event of a Liquipedia page: the infobox bracket link first', () => {
  const page = [
    'Qualifier: [https://tss.warthunder.com/index.php?action=tournament&id=111 TSS]',
    '{{Infobox league',
    '|bracket=https://tss.warthunder.com/index.php?action=tournament&id=24850',
    '}}',
  ].join('\n');
  assert.equal(tssIdOfPage(page), '24850');
  assert.equal(tssIdOfPage('see https://tss.warthunder.com/index.php?action=tournament&id=7'), '7');
  assert.equal(tssIdOfPage('{{Infobox league\n|bracket=\n}}'), '');
});

test('Liquipedia pages are read through the API, 50 a request, following redirects', async () => {
  const asked = [];
  const waits = [];
  const fetch = async (url, init) => {
    const q = new URL(url).searchParams;
    asked.push({ titles: q.get('titles').split('|'), ua: init.headers['user-agent'] });
    const titles = q.get('titles').split('|');
    return {
      ok: true,
      status: 200,
      json: async () => ({
        query: {
          normalized: titles.filter((t) => t.includes(' ')).map((t) => ({ from: t, to: t })),
          redirects: titles.includes('Old') ? [{ from: 'Old', to: 'New' }] : [],
          pages: [
            ...titles.filter((t) => t !== 'Old' && t !== 'Gone').map((t) => ({ title: t, revisions: [{ slots: { main: { content: `text of ${t}` } } }] })),
            ...(titles.includes('Old') ? [{ title: 'New', revisions: [{ slots: { main: { content: 'moved' } } }] }] : []),
            ...(titles.includes('Gone') ? [{ title: 'Gone', missing: true }] : []),
          ],
        },
      }),
    };
  };
  const titles = ['Old', 'Gone', ...Array.from({ length: 50 }, (_, i) => `P ${i}`)];
  const pages = await readLiquipediaPages(titles, { fetch, wait: async (ms) => waits.push(ms) });
  assert.equal(asked.length, 2);
  assert.deepEqual(waits, [2000]);
  assert.match(asked[0].ua, /PotatoCup/);
  assert.equal(pages.get('Old'), 'moved');
  assert.equal(pages.get('Gone'), null);
  assert.equal(pages.get('P 49'), 'text of P 49');
  await assert.rejects(readLiquipediaPages(['A'], { fetch: async () => ({ ok: false, status: 429 }) }), (e) => e.code === 'LIQUIPEDIA');
});
