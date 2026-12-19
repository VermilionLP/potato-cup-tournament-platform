// Event-type roles (DISCORD_EVENT_ROLES): a player who registers for an
// event gets the role of its type (prop, legacy-jet, proleague, …) on every
// Discord account bound to them; withdrawing takes it back (the site only
// sends that when they are in no other unfinished event of the type). The
// site queues a `discord_role` notice (apps/api lib/bot-notices.js
// queueDiscordRole); `mentions` are the bound Discord user ids.
//
// The bot needs Manage Roles, and its own role must be above these roles
// in the server's role list (Discord refuses otherwise: 403, logged).

const guilds = new Map(); // channel id -> guild id

async function guildOf(bot, channel) {
  if (!guilds.has(channel)) {
    const c = await bot.http.get(`/channels/${channel}`);
    if (!c?.guild_id) return null;
    guilds.set(channel, c.guild_id);
  }
  return guilds.get(channel);
}

/**
 * Gives (or takes back) the notice's role. Returns how many accounts were
 * changed; a member who left the server or a refused change is logged and
 * skipped, so the notice is never retried forever.
 */
export async function applyRole(bot, { notice, channel, roles = {}, logger = console }) {
  const d = notice.items?.[0] || {};
  const role = roles[d.event_type];
  const users = (notice.mentions || []).map(String).filter((id) => /^\d{17,20}$/.test(id));
  if (!role || !users.length) return 0;
  const guild = await guildOf(bot, channel);
  if (!guild) {
    logger.warn?.(`[roles] channel ${channel} is not in a server: no roles`);
    return 0;
  }
  let changed = 0;
  for (const user of users) {
    const path = `/guilds/${guild}/members/${user}/roles/${role}`;
    try {
      if (d.remove) await bot.http.delete(path);
      else await bot.http.put(path);
      changed += 1;
      logger.info?.(`${d.remove ? 'Removed' : 'Gave'} <@&${role}> (${d.event_type}) ${d.remove ? 'from' : 'to'} <@${user}> (${d.player_id}${d.event ? `, ${d.event}` : ''})`);
    } catch (err) {
      const status = err?.response?.status ?? err?.status;
      logger.warn?.(`[roles] ${d.remove ? 'removing' : 'giving'} ${d.event_type} role ${d.remove ? 'from' : 'to'} ${user}: ${status === 404 ? 'not in the server' : status === 403 ? 'refused (Manage Roles, or the bot\'s role is below this role)' : err?.message || err}`);
    }
  }
  return changed;
}
