// A lobby battle's replay (the frame WTApi sends after each battle,
// replay-frame.js) attached to the lobby's match as a replay of kind
// 'wtapi' (axsuck.wt_replays, migration 072): the summary in the shape of
// the .wrpl summaries (packages/shared/wrpl.js replaySummary: scoreboard,
// winner, kills, length) so the match's replay list and /replay show it,
// and the whole frame (wt_replays.frame) for reading tracks later. The
// players don't upload anything.

import { levelName } from '@potato-cup/shared/wrpl.js';
import { ReplayRepo } from '../../repositories/replay-repo.js';

const COUNTRY = (c) => String(c || '').replace(/^country_/, '') || null;

/** The .wrpl-style summary of a decoded frame ({ light, kills }). */
export function lobbyReplaySummary({ light, kills = [] }) {
  const players = light.players.filter((p) => p.uid && p.name).map((p) => ({
    id: String(p.uid),
    name: p.name,
    clan: p.tag && !/^\d+$/.test(p.tag) ? p.tag : '',
    team: p.team || 0,
    squad: 0,
    country: COUNTRY(p.country),
    platform: null,
    airKills: p.air_kills || 0,
    groundKills: p.ground_kills || 0,
    navalKills: 0,
    aiKills: 0,
    teamKills: p.team_kills || 0,
    assists: p.assists || 0,
    deaths: p.deaths || 0,
    captures: p.captures || 0,
    score: p.score || 0,
    // The vehicles flown first.
    vehicles: (p.units || []).filter((u) => u.unit_id)
      .map((u) => ({ unit: u.unit_id, type: u.unit_type || null, main: Boolean(u.used) }))
      .sort((a, b) => Number(b.main) - Number(a.main)),
  }));
  const teamNumbers = [...new Set(players.map((p) => p.team))].sort((a, b) => (a || 99) - (b || 99));
  const teams = teamNumbers.map((team) => {
    const list = players.filter((p) => p.team === team).sort((a, b) => b.score - a.score);
    const sum = (k) => list.reduce((s, p) => s + p[k], 0);
    const totals = Object.fromEntries(['airKills', 'groundKills', 'navalKills', 'aiKills', 'assists', 'deaths', 'score'].map((k) => [k, sum(k)]));
    totals.kills = totals.airKills + totals.groundKills + totals.navalKills;
    return { team, players: list, totals };
  });
  const who = (uid) => {
    if (!uid) return null;
    const p = players.find((x) => x.id === String(uid));
    return p ? { id: p.id, name: p.name, team: p.team } : { id: String(uid), name: String(uid), team: null };
  };
  const winner = light.draw ? null : light.winner_team || null;
  const summary = {
    kind: 'wtapi',
    version: null,
    sessionId: String(light.session_id),
    startTime: light.start_ts || null,
    level: levelName(light.level_path),
    mission: light.mission_name || '',
    missionFile: light.mission_path || '',
    locName: '',
    battleClass: null,
    gameType: light.mission_mode || null,
    environment: '',
    weather: '',
    timeLimit: null,
    scoreLimit: null,
    duration: light.duration ?? (light.end_ts && light.start_ts ? light.end_ts - light.start_ts : null),
    hasResults: true,
    author: null,
    status: light.status || null,
    outcome: light.draw ? 'draw' : null,
    winner,
    teams,
  };
  const deaths = kills.filter((k) => k.offended_uid);
  if (deaths.length) {
    summary.kills = deaths.map((k) => {
      const killer = k.crashed ? null : who(k.offender_uid);
      const victim = who(k.offended_uid);
      return {
        time: Math.round(k.time_ms / 100) / 10,
        killer,
        victim,
        team: killer?.team ?? null,
        vehicle: k.offender_unit_id || null,
        weapon: k.weapon_name || k.weapon_id || null,
        ...(k.crashed ? { crashed: true } : {}),
        victimVehicle: k.offended_unit_id || null,
      };
    }).sort((a, b) => a.time - b.time);
  }
  return summary;
}

/**
 * Saves the battle's replay with the lobby's match (a lobby without a
 * match, practice, keeps nothing) and updates the match's start time and
 * length. Returns the saved row, or null.
 */
export async function attachLobbyReplay(db, row, decoded, frame, { repo = ReplayRepo(db) } = {}) {
  if (!row?.match_id || !decoded?.light?.session_id) return null;
  const summary = lobbyReplaySummary(decoded);
  const saved = await repo.save({
    tournamentId: row.tournament_id,
    matchId: row.match_id,
    kind: 'wtapi',
    sessionId: summary.sessionId,
    summary,
    fileName: `wtapi-${summary.sessionId}.bin`,
    uploadedBy: null,
    frame: frame ? Buffer.from(frame instanceof Uint8Array ? frame : new Uint8Array(frame)) : null,
  });
  await repo.syncTiming(row.match_id);
  return saved;
}
