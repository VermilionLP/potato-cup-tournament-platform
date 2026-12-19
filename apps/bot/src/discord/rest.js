// Talking to Discord directly (embeds and buttons): Koishi's adapter keeps
// the gateway connection and registers the slash commands, but its message
// encoder cannot put an embed and buttons in one message, so replies go
// through the bot's HTTP client (bot.http: Discord's API with the bot
// token). A payload is a Discord message object ({ content, embeds,
// components, allowed_mentions, flags }) plus `files: [{ name, data }]`
// for attachments (sent as multipart).

const EPHEMERAL = 1 << 6;

/**
 * An error for the log: with Discord's own reason when it refused a request
 * ("Bad Request: Invalid Form Body {components…}"), not only the status.
 */
export function errorText(err) {
  const d = err?.response?.data;
  const msg = err?.message || String(err);
  if (!d || typeof d !== 'object') return msg;
  const why = [d.message, d.code ? `(code ${d.code})` : null, d.errors ? JSON.stringify(d.errors).slice(0, 400) : null].filter(Boolean).join(' ');
  return why ? `${msg}: ${why}` : msg;
}

// Turns a payload into a picture card before it goes out (cards.js
// pictured, set by registerDiscord when the renderer starts); none in tests.
let picture = async (payload) => payload;
export function usePictures(fn) {
  picture = fn || (async (payload) => payload);
}

/** Multipart when the payload has files, JSON otherwise. */
export function body(payload) {
  const { files, ...json } = payload;
  if (!files?.length) return json;
  const form = new FormData();
  json.attachments = files.map((f, i) => ({ id: i, filename: f.name }));
  form.append('payload_json', JSON.stringify(json));
  files.forEach((f, i) => form.append(`files[${i}]`, new Blob([f.data], { type: f.type || 'image/png' }), f.name));
  return form;
}

/** The raw interaction behind a session (slash command or button), or null. */
export function interactionOf(session) {
  const raw = session?.discord;
  return raw?.t === 'INTERACTION_CREATE' ? raw.d : null;
}

/** Posts a message in a channel. */
export async function sendToChannel(bot, channelId, payload) {
  return bot.http.post(`/channels/${channelId}/messages`, body(await picture(payload)));
}

/**
 * Answers a session: a slash command or a button click (the adapter has
 * already deferred it) replaces the deferred answer / the clicked message;
 * a message that @-ed the bot gets a reply in its channel.
 */
export async function reply(session, payload) {
  const d = interactionOf(session);
  if (d) {
    // Replacing a card: without new files the old picture goes (attachments: []).
    const out = await picture(payload);
    return session.bot.http.patch(`/webhooks/${d.application_id}/${d.token}/messages/@original`, body(out.files?.length ? out : { attachments: [], ...out }));
  }
  return sendToChannel(session.bot, session.channelId, {
    ...payload,
    message_reference: session.messageId ? { message_id: session.messageId, fail_if_not_exists: false } : undefined,
  });
}

/**
 * A second message for a session: a new message under a slash command or
 * a click (only the clicker sees it when `ephemeral`), or a channel reply.
 */
export async function followUp(session, payload, { ephemeral = false } = {}) {
  const d = interactionOf(session);
  if (d) {
    const flags = ephemeral ? (payload.flags || 0) | EPHEMERAL : payload.flags;
    return session.bot.http.post(`/webhooks/${d.application_id}/${d.token}`, body({ ...(await picture(payload)), flags }));
  }
  return sendToChannel(session.bot, session.channelId, payload);
}

/** Replaces a message the bot posted (e.g. a challenge card that ran out): without new files the old picture goes. */
export async function editMessage(bot, channelId, messageId, payload) {
  const out = await picture(payload);
  return bot.http.patch(`/channels/${channelId}/messages/${messageId}`, body(out.files?.length ? out : { attachments: [], ...out }));
}
