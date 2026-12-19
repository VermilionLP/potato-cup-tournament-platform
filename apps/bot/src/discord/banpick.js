// Ban / Pick on Discord: a board (embed) for one match with buttons for
// what can be done now. Buttons act for whoever clicks: the site checks
// that they are a player of the match and that it is their turn (the same
// rules as the website, apps/api lib/banpick-action.js), so a click by
// anyone else just gets a private "only the players…" note. The board
// carries the revision it shows (`rev` in the button id): a click on a
// stale board answers 409 and the board is redrawn.
//
// Button ids: bp:<match>:<rev>:<action>[:<group index>], plus
// bp:<match>:open (the ban notice) and bp:<match>:refresh.

import { COLORS, button, eventUrl, footer, row, en } from './text.js';

const MAX_GROUP_BUTTONS = 20; // 4 rows of 5; the last row is for the other actions
const SIDE_COLORS = { A: 0xeab308, B: 0xa855f7 };

const nameOf = (v, side) => (side === 'A' ? v.a : side === 'B' ? v.b : '—');

/** "bp:12:3:ban:4" -> { matchId: 12, rev: 3, action: 'ban', index: 4 }; null when not a Ban / Pick button. */
export function parseButton(id) {
  const parts = String(id || '').split(':');
  if (parts[0] !== 'bp' || !/^\d+$/.test(parts[1] || '')) return null;
  const matchId = Number(parts[1]);
  if (parts[2] === 'open' || parts[2] === 'refresh') return { matchId, action: parts[2] };
  if (!/^\d+$/.test(parts[2] || '') || !parts[3]) return null;
  const index = parts[4] !== undefined && /^\d+$/.test(parts[4]) ? Number(parts[4]) : null;
  return { matchId, rev: Number(parts[2]), action: parts[3], index };
}

function phaseText(v) {
  if (v.phase === 'ban') {
    const left = (v.rules?.bansPerPlayer || 0) * 2 - v.bans.length;
    return `**Ban phase.** Turn: **${nameOf(v, v.turn)}** (side ${v.turn}), choose a group to ban. ${left} ban${left === 1 ? '' : 's'} left.`;
  }
  if (v.phase === 'drawGroup') {
    if (!v.group) return '**Draw a group.** Either player can draw.';
    return `Drawn group: **${en(v.group)}**. ${v.rules?.drawVehicle ? 'Use it to draw a vehicle, or reroll the group.' : 'Confirm it, or reroll the group.'}`;
  }
  if (v.phase === 'drawVehicle') {
    if (!v.vehicle) return `Group **${en(v.group)}**: draw a vehicle (${v.vehicles.length} left).`;
    return `Drawn vehicle: **${v.vehicle}** (group ${en(v.group)}). Confirm it, or reroll.`;
  }
  if (v.phase === 'done') return `✅ **Result: ${v.vehicle || `${en(v.group)} (any vehicle of the group)`}**\nReady to play. Report the score afterwards with \`/report 2:1\`.`;
  return '';
}

const left = (n) => (n === null || n === undefined ? '' : ` (${n} left)`);

/** The board: { embeds, components } for a view from GET /bot/banpick. */
export function boardPayload(v, site) {
  const id = (action, i) => `bp:${v.match_id}:${v.rev}:${action}${i === undefined ? '' : `:${i}`}`;
  const groups = v.groups || [];
  const groupLines = groups.map((g) => {
    if (g.banned_by) return `~~${en(g.group)}~~ · banned by ${nameOf(v, g.banned_by)}`;
    if (!g.available) return `~~${en(g.group)}~~ · out`;
    return `${g.group === v.group ? '▶ ' : ''}**${en(g.group)}** · ${g.count} vehicle${g.count === 1 ? '' : 's'}`;
  });
  const embed = {
    color: v.phase === 'ban' ? SIDE_COLORS[v.turn] || COLORS.brand : v.phase === 'done' ? COLORS.win : COLORS.brand,
    author: v.tournament ? { name: v.tournament, url: eventUrl(site, v.tournament_id) } : undefined,
    title: `Ban / Pick · ${v.a} vs ${v.b}`,
    url: eventUrl(site, v.tournament_id),
    description: phaseText(v),
    fields: [
      { name: 'Groups', value: groupLines.join('\n').slice(0, 1024) || '—' },
      ...(v.phase === 'drawVehicle' && !v.vehicle && v.vehicles.length ? [{ name: 'In the draw', value: v.vehicles.join(', ').slice(0, 1024) }] : []),
    ],
    footer: { text: `A: ${v.a} · B: ${v.b} · ${footer(site).text}` },
  };

  const rows = [];
  const controls = [];
  if (v.phase === 'ban') {
    const open = groups.map((g, i) => ({ ...g, i })).filter((g) => g.available && !g.banned_by);
    const shown = open.slice(0, MAX_GROUP_BUTTONS);
    for (let k = 0; k < shown.length; k += 5) {
      rows.push(row(shown.slice(k, k + 5).map((g) => button(id('ban', g.i), `Ban ${en(g.group)}`, 4))));
    }
    controls.push(button(id('pass'), 'Skip my ban', 2));
    controls.push(button(id('undo'), 'Undo my last ban', 2, { disabled: !v.bans.length }));
  } else if (v.phase === 'drawGroup') {
    if (!v.group) controls.push(button(id('drawGroup'), '🎲 Draw a group', 1));
    else {
      controls.push(v.rules?.drawVehicle
        ? button(id('confirmGroup'), `Use ${en(v.group)}`, 3)
        : button(id('confirm'), 'Confirm', 3, { disabled: !v.can_confirm }));
      if (v.rerolls?.groups !== 0) controls.push(button(id('removeGroup'), `Reroll group${left(v.rerolls?.groups)}`, 2));
    }
  } else if (v.phase === 'drawVehicle') {
    if (!v.vehicle) controls.push(button(id('drawVehicle'), '🎲 Draw a vehicle', 1, { disabled: !v.vehicles.length }));
    else {
      controls.push(button(id('confirm'), `Confirm ${v.vehicle}`, 3, { disabled: !v.can_confirm }));
      if (v.rerolls?.vehicles !== 0) controls.push(button(id('removeVehicle'), `Reroll vehicle${left(v.rerolls?.vehicles)}`, 2));
    }
    if (v.rerolls?.groups === null && v.rerolls?.vehicles === null) controls.push(button(id('backToGroups'), 'Back to groups', 2));
  }
  controls.push(button(`bp:${v.match_id}:refresh`, '↻', 2));
  controls.push(button(null, 'Open on the site', 5, { url: eventUrl(site, v.tournament_id) }));
  rows.push(row(controls.slice(0, 5)));
  return { embeds: [embed], components: rows.slice(0, 5) };
}

/** The site's input for a parsed click on board `v`: { action, group, rev }, or null for a stale index. */
export function inputOf(click, v) {
  if (click.action === 'ban') {
    const g = v.groups?.[click.index];
    return g ? { action: 'ban', group: g.group, rev: click.rev } : null;
  }
  return { action: click.action, group: null, rev: click.rev };
}
