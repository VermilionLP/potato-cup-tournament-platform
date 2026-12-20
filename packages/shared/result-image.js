// What the results image of a finished event says besides its placings:
// the English info line under the event name, a row's reward text and the
// vehicle played most. The website draws the image on a <canvas>
// (apps/web/src/lib/images/result-image.js, 「分享到 Discord」) and the
// Discord bot draws the same image when it posts an event's final
// standings (apps/bot/src/discord/result-image.js, from the notice data
// apps/api/lib/event-final-notice.js fills with these). Pure.

export const MODES = { ab: 'AB', rb: 'RB', sb: 'SB' };
export const POOLS = { prop: 'Prop', 'legacy-jet': 'Legacy Jet', 'top-jet': 'Top Jet', proleague: 'Pro League BVR' };
export const FORMATS = { single_elim: 'Single Elimination', double_elim: 'Double Elimination', swiss: 'Swiss' };

/** "第 3-4 名" / "第 1 名 (冠军)" → { from: 3, to: 4 }. */
export function placeOf(rank) {
  const m = String(rank || '').match(/(\d+)(?:\s*-\s*(\d+))?/);
  return m ? { from: Number(m[1]), to: Number(m[2] || m[1]) } : null;
}

/** The vehicle played most often in the event's confirmed Ban / Picks, or null. */
export function topVehicle(matches = []) {
  const count = new Map();
  for (const m of matches) {
    const s = m.banpick?.state;
    if (s?.phase !== 'done') continue;
    const v = s.vehicle || s.group;
    if (v) count.set(v, (count.get(v) || 0) + 1);
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
  return best ? { name: best[0], count: best[1] } : null;
}

/** "2026-10-31 · RB · Prop · Single Elimination · 15 Players". */
export function infoLine(t = {}) {
  const day = String(t.scheduled_time || '').match(/(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  const date = day ? `${day[1]}-${day[2].padStart(2, '0')}-${day[3].padStart(2, '0')}` : '';
  const format = t.playoff_format
    ? `${t.format === 'swiss' ? 'Swiss Groups' : 'Groups'} + ${FORMATS[t.playoff_format] || t.playoff_format}`
    : FORMATS[t.format] || '';
  const count = (t.players || []).length || t.player_count || 0;
  return [date, MODES[t.game_mode] || '', POOLS[t.vehicle_pool] || '', format, count ? `${count} Players` : ''].filter(Boolean).join('  ·  ');
}

/** "10,000 GE  ·  60 PTS" (prize and points of a row, either may be missing); "" without both. */
export function rewardText(r) {
  const prize = r.prize ? `${r.prize.toLocaleString('en-US')} GE` : '';
  const points = r.points ? `${r.points} PTS` : '';
  return [prize, points].filter(Boolean).join('  ·  ');
}

/** "Most played vehicle: La-7 (2 matches)", or "" without one. */
export function vehicleLine(vehicle) {
  if (!vehicle?.name) return '';
  return `Most played vehicle: ${vehicle.name} (${vehicle.count} ${vehicle.count === 1 ? 'match' : 'matches'})`;
}
