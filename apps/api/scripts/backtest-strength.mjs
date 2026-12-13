import pg from 'pg';
import { readFileSync } from 'node:fs';
import { LadderRepo } from '/home/wayne/repos/Wayne-Monorepo/apps/suck-tournament-api/repositories/ladder-repo.js';
import { computeRatingLab } from '/home/wayne/repos/Wayne-Monorepo/apps/suck-tournament-api/lib/rating-lab.js';
import { BASE_MMR, expectedScore, kForGames } from '/home/wayne/repos/Wayne-Monorepo/apps/suck-tournament-api/lib/ladder.js';
const url = readFileSync('/home/wayne/repos/Wayne-Monorepo/apps/suck-tournament-api/.env', 'utf8').match(/DATABASE_URL=(.*)/)[1].trim();
const pool = new pg.Pool({ connectionString: url });
const data = await LadderRepo(pool).ratingLabData();
const games = data.games;
const ll = (p, y) => { const q = Math.min(1 - 1e-6, Math.max(1e-6, p)); return -(y ? Math.log(q) : Math.log(1 - q)); };
const WINDOW = 20;
// walk-forward BT: refit on the prefix only, then predict the next window
const rolling = new Map();
for (let start = 0; start < games.length; start += WINDOW) {
  const prefix = games.slice(0, start);
  if (prefix.length >= 10) {
    const lab = computeRatingLab({ games: prefix });
    rolling.set(start, new Map((lab.overall || []).map((row) => [row.id, row.rating])));
  }
}
console.log('walk-forward BT 拟合次数 ' + rolling.size);
function run(weight) {
  const ratings = new Map();
  const st = (id) => { if (!ratings.has(id)) ratings.set(id, { r: BASE_MMR, g: 0 }); return ratings.get(id); };
  let total = 0; let counted = 0;
  let windowIndex = -1;
  let current = null;
  for (let i = 0; i < games.length; i += 1) {
    const g = games[i];
    const w = Math.floor(i / WINDOW) * WINDOW;
    if (w !== windowIndex) { windowIndex = w; current = rolling.get(w) || null; }
    const A = st(g.player1_id), B = st(g.player2_id);
    const sA = weight === 0 || !current ? A.r : A.r * (1 - weight) + (current.get(g.player1_id) ?? A.r) * weight;
    const sB = weight === 0 || !current ? B.r : B.r * (1 - weight) + (current.get(g.player2_id) ?? B.r) * weight;
    const won = Number(g.score1) > Number(g.score2) ? 1 : 0;
    if (current || weight === 0) { total += ll(expectedScore(sA, sB), won); counted += 1; }
    const e = expectedScore(A.r, B.r);
    A.r += kForGames(A.g) * (won - e); B.r += kForGames(B.g) * ((1 - won) - (1 - e)); A.g += 1; B.g += 1;
  }
  return { loss: total / counted, counted };
}
console.log('滚动口径（无未来信息）：');
for (const w of [0, 0.25, 0.5, 0.75, 1]) { const r = run(w); console.log('  MMR=' + (1 - w) + ' BT=' + w + ' → ' + r.loss.toFixed(4) + ' (' + r.counted + ' 场)'); }
await pool.end();