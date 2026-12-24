// The ranked ladder on Discord (the site's lib/ladder-queue.js): /queue posts
// a ranked challenge card (BO5, the vehicle of the day) with Accept and
// Cancel buttons, /practice the same for an unrated practice lobby, /ranked
// shows the period. The first other player to press Accept plays; the site
// makes the match and opens the in-game lobby, and the match's thread
// (threads.js) opens from its lobby notice. Pure card builders here; the
// commands and buttons are wired in commands.js.
//
// Button ids: lq:<challenge id>:accept | cancel

import { COLORS, POOL_NAMES, button, en, footer, row, whenIso } from './text.js';
import { editMessage } from './rest.js';
import { LADDER_PICTURE } from './ladder-card.js';

const MODES = { ab: 'AB', rb: 'RB', sb: 'SB' };

/** "lq:12:accept" -> { id: 12, action: 'accept' }; null for other buttons. */
export function parseLadderButton(customId) {
  const m = /^lq:(\d+):(accept|cancel)$/.exec(String(customId || ''));
  return m ? { id: Number(m[1]), action: m[2] } : null;
}

/** "RB · Propeller" */
export function divisionText(p) {
  return [MODES[p?.game_mode] || null, POOL_NAMES[p?.vehicle_pool] || p?.vehicle_pool || null].filter(Boolean).join(' · ');
}

const vehicleText = (v) => (v?.name ? `**${v.name}**${v.br != null ? ` (BR ${Number(v.br).toFixed(1)})` : ''}` : 'not set');
const standingText = (s) => (s ? `MMR **${s.mmr}**${s.tier ? ` · ${en(s.tier)}` : ''}` : 'Unrated in this division');
/** The site's 天梯赛 tab (the period's table and matches). */
const ladderUrl = (site, p) => `${site}/ranked${p?.id ? `?period=${encodeURIComponent(p.id)}` : ''}`;

/** The challenge card ({ embeds, components }) for a challenge view from the site. */
export function challengeCard(c, site) {
  const ranked = c.kind === 'ranked';
  const url = ladderUrl(site, c.period);
  const base = {
    url,
    author: c.period ? { name: `${ranked ? 'Ranked Ladder' : 'Practice'} · ${c.period.name}`, url } : undefined,
    footer: footer(site),
  };
  const division = divisionText(c.period);
  let embed;
  let components = [];
  if (c.status === 'open') {
    embed = ranked
      ? {
        ...base,
        color: COLORS.brand,
        title: 'Ranked challenge',
        description: [
          `**${c.challenger}** is looking for a ranked match.`,
          `${standingText(c.standing)}`,
          '',
          `**BO${c.best_of || 5}**${division ? ` · ${division}` : ''} · vehicle of the day ${vehicleText(c.vehicle)}`,
          `First to press **Accept** plays. Closes ${whenIso(c.expires_at, 'R')}.`,
          ...(c.from === 'qq' ? ['_Posted from the QQ group: QQ players can accept it there too._'] : []),
        ].join('\n'),
      }
      : {
        ...base,
        color: COLORS.info,
        title: 'Practice lobby',
        description: [
          `**${c.challenger}** wants to practice: unrated, unlimited respawns, on the practice map.`,
          `Vehicle ${vehicleText(c.vehicle)}${division ? ` · ${division}` : ''}`,
          `Press **Join** to get an in-game invite. Closes ${whenIso(c.expires_at, 'R')}.`,
        ].join('\n'),
      };
    components = [row([
      button(`lq:${c.id}:accept`, ranked ? 'Accept' : 'Join', 3),
      button(`lq:${c.id}:cancel`, 'Cancel', 2),
    ])];
  } else if (c.status === 'accepted') {
    const lobby = c.lobby_error ? `⚠️ ${c.lobby_error}` : 'The in-game lobby is open: accept the invite in War Thunder.';
    embed = ranked
      ? {
        ...base,
        color: COLORS.win,
        title: 'Ranked match on',
        description: [
          `**${c.challenger}** vs **${c.opponent}** · **BO${c.best_of || 5}** · ${vehicleText(c.vehicle)}`,
          lobby,
          c.lobby_error
            ? `Match #${c.match_id}: everything else is in its thread. After the match, report with \`/report 3:1\` (your score first).`
            : `Match #${c.match_id}: the lobby and everything else are in its thread. The score counts automatically from the battle when it ends.`,
        ].join('\n'),
      }
      : {
        ...base,
        color: COLORS.win,
        title: 'Practice lobby open',
        description: [`**${c.challenger}** and **${c.opponent}** · ${vehicleText(c.vehicle)} · unrated`, lobby].join('\n'),
      };
  } else {
    embed = {
      ...base,
      color: COLORS.neutral,
      title: c.status === 'cancelled' ? 'Challenge cancelled' : 'Challenge expired',
      description: c.status === 'cancelled'
        ? `**${c.challenger}** withdrew this ${ranked ? 'ranked challenge' : 'practice lobby'}.`
        : `Nobody accepted **${c.challenger}**'s ${ranked ? 'ranked challenge' : 'practice lobby'} in time. Post a new one with \`/${ranked ? 'queue' : 'practice'}\`.`,
    };
  }
  return { embeds: [embed], components, allowed_mentions: { parse: [] }, [LADDER_PICTURE]: { kind: 'challenge', data: c, content: challengeLine(c) } };
}

/**
 * A new ranked challenge with DISCORD_LADDER_ROLE @-ed (the role players take
 * to hear about challenges). Practice lobbies and closed cards ping nobody.
 */
export function withRolePing(payload, c, role) {
  if (!role || c.kind !== 'ranked' || c.status !== 'open') return payload;
  const ping = `<@&${role}>`;
  const mark = payload[LADDER_PICTURE];
  return {
    ...payload,
    content: [ping, payload.content].filter(Boolean).join(' '),
    allowed_mentions: { parse: [], roles: [role] },
    ...(mark ? { [LADDER_PICTURE]: { ...mark, content: [ping, mark.content].filter(Boolean).join(' ') } } : {}),
  };
}

/** The one line under a challenge picture: when it closes, where it came from, the lobby. */
export function challengeLine(c) {
  const ranked = c.kind === 'ranked';
  if (c.status === 'open') {
    return [
      `**${c.challenger}** ${ranked ? 'wants a ranked match' : 'opened a practice lobby'} · closes ${whenIso(c.expires_at, 'R')}`,
      c.from === 'qq' ? '_Posted from the QQ group: QQ players can accept it there too._' : null,
    ].filter(Boolean).join('\n');
  }
  if (c.status === 'accepted') {
    const lobby = c.lobby_error ? `⚠️ ${c.lobby_error}` : 'Lobby open: accept the invite in War Thunder.';
    if (!ranked) return lobby;
    return c.lobby_error ? `${lobby} Report in the match thread with \`/report 3:1\` (your score first).` : `${lobby} The score counts automatically when the battle ends.`;
  }
  return c.status === 'expired' ? `Post a new one with \`/${ranked ? 'queue' : 'practice'}\`.` : '';
}

/** "@a @b, your ranked match is on": both players, once someone accepted. */
export function acceptedPing(c) {
  const users = [...new Set([...(c.discord?.challenger || []), ...(c.discord?.opponent || [])].map(String).filter((id) => /^\d{17,20}$/.test(id)))];
  const what = c.kind === 'ranked'
    ? `your ranked match (#${c.match_id}) is on: the match thread opens in a moment.`
    : 'your practice lobby is open: accept the invite in War Thunder.';
  return {
    content: `${users.map((id) => `<@${id}>`).join(' ') || `${c.challenger} vs ${c.opponent}:`} ${what}`.trim(),
    allowed_mentions: { parse: [], users },
  };
}

const shortDate = (iso) => {
  const [, m, d] = String(iso || '').split('-').map(Number);
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return m && d ? `${MONTHS[m - 1]} ${d}` : String(iso || '');
};

/** /ranked: the running period, today's vehicle and the next days (GET /bot/ladder/season). */
export function seasonEmbed(s, site) {
  const p = s?.period;
  if (!p) {
    const next = s?.upcoming;
    return {
      color: COLORS.neutral,
      title: 'Ranked ladder',
      url: `${site}/ranked`,
      description: next
        ? `No ladder period is running right now. Next: **${next.name}** from ${shortDate(next.starts_on)}.`
        : 'No ladder period is running right now. The admins announce the next one.',
      footer: footer(site),
    };
  }
  const coming = (s.rotation || []).slice(1, 7).map((r) => `${shortDate(r.date)} · ${r.vehicle.name}`);
  return {
    color: COLORS.brand,
    title: `Ranked ladder · ${p.name}`,
    url: ladderUrl(site, p),
    description: [
      `${divisionText(p)} · **BO5** · ${shortDate(p.starts_on)} – ${shortDate(p.ends_on)}`,
      `Today's vehicle: ${vehicleText(s.vehicle)} (next change ${whenIso(s.next_rotation, 'R')})`,
      'Ladder games count for the same MMR as tournaments.',
    ].join('\n'),
    fields: [
      ...(coming.length ? [{ name: 'Next days', value: coming.join('\n') }] : []),
      ...(p.rewards ? [{ name: 'Rewards', value: p.rewards.slice(0, 1024) }] : []),
      { name: 'How to play', value: '`/queue` post a ranked challenge · `/practice` an unrated practice lobby · the score counts automatically (`/report 3:1` only without a bot lobby)' },
    ],
    footer: footer(site),
  };
}

/** The button id that gives or takes back DISCORD_LADDER_ROLE for whoever clicks it. */
export const PING_BUTTON = 'lq:ping';
const pingRow = (role) => (role ? [row([button(PING_BUTTON, '🔔 Ranked pings on / off', 2)])] : []);

/** /ranked as a message: the picture card when a period runs (ladder-card.js), else the embed. With the ladder role: the pings button. */
export function seasonPayload(s, site, role = null) {
  const embed = seasonEmbed(s, site);
  if (!s?.period) return { embeds: [embed], components: pingRow(role) };
  const p = s.period;
  const lines = [
    `Next vehicle ${whenIso(s.next_rotation, 'R')} · \`/queue\` ranked · \`/practice\` practice · the score counts automatically`,
    p.rewards ? `**Rewards:** ${String(p.rewards).replace(/\s*\n\s*/g, ' · ').slice(0, 300)}` : null,
  ];
  return { embeds: [embed], components: pingRow(role), [LADDER_PICTURE]: { kind: 'season', data: s, content: lines.filter(Boolean).join('\n') } };
}

/** The `ladder_day` notice as a message: the picture card, else the embed. */
export function dayPayload(d, site, role = null) {
  return { embeds: [ladderDayEmbed(d, site)], components: pingRow(role), [LADDER_PICTURE]: { kind: 'day', data: d, content: 'Post a ranked challenge with `/queue`, or warm up with `/practice`.' } };
}

/** The `ladder_day` notice: the vehicle of the day. */
export function ladderDayEmbed(d, site) {
  const p = { game_mode: d.game_mode, vehicle_pool: d.vehicle_pool };
  return {
    color: COLORS.brand,
    title: `Vehicle of the day: ${d.vehicle?.name || '—'}`,
    url: ladderUrl(site, p),
    author: { name: `Ranked Ladder · ${d.period}`, url: ladderUrl(site, p) },
    description: [
      d.first ? `**${d.period}** starts today! ${divisionText(p)} · BO5.` : `${divisionText(p)} · BO5`,
      `Every ranked match today is played in ${vehicleText(d.vehicle)}.`,
      d.tomorrow ? `Tomorrow: **${d.tomorrow.name}**.` : `The period ends ${shortDate(d.ends_on)}.`,
      'Post a challenge with `/queue`, or warm up with `/practice`.',
    ].join('\n'),
    footer: footer(site),
  };
}

/**
 * Marks a challenge card expired once its time is up, if nobody took it
 * (the site refuses clicks on it anyway; after a restart the first click
 * redraws it). For cards posted by /queue and for challenges from QQ.
 */
export function expireCardLater({ site, bot, channelId, messageId, challenge, publicUrl, logger = console, edit = editMessage }) {
  if (!channelId || !messageId || !challenge?.expires_at) return;
  const wait = Math.max(0, Date.parse(challenge.expires_at) - Date.now()) + 3000;
  setTimeout(async () => {
    try {
      const now = await site.ladderChallenge(challenge.id);
      if (now.status === 'expired') await edit(bot, channelId, messageId, challengeCard(now, publicUrl));
    } catch (err) {
      logger.warn?.(`[discord] expiring challenge #${challenge.id}: ${err?.message || err}`);
    }
  }, wait).unref?.();
}

/**
 * The pings button: gives the clicker DISCORD_LADDER_ROLE, or takes it back
 * when they have it (their roles come with the click). Returns 'on', 'off'
 * or null (no role set up, not in a server).
 */
export async function togglePingRole(bot, interaction, role) {
  const guild = interaction?.guild_id;
  const user = interaction?.member?.user?.id;
  if (!role || !guild || !user) return null;
  const has = (interaction.member.roles || []).map(String).includes(String(role));
  const path = `/guilds/${guild}/members/${user}/roles/${role}`;
  if (has) await bot.http.delete(path);
  else await bot.http.put(path);
  return has ? 'off' : 'on';
}
