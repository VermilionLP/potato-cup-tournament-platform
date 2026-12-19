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
  const msg = err?.message || String(err);
  const res = err?.response;
  if (!res) return msg;
  const d = res.data;
  let why = '';
  if (d && typeof d === 'object' && !(d instanceof ArrayBuffer)) {
    why = [d.message, d.code ? `(code ${d.code})` : null, d.errors ? JSON.stringify(d.errors).slice(0, 400) : null].filter(Boolean).join(' ') || JSON.stringify(d).slice(0, 300);
  } else if (typeof d === 'string') {
    why = d.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
  } else if (d instanceof ArrayBuffer) {
    why = Buffer.from(d).toString('utf8').slice(0, 300);
  }
  let where = '';
  try {
    const u = new URL(res.url);
    where = ` [${res.status} ${u.pathname.replace(/\/webhooks\/(\d+)\/[^/]+/, '/webhooks/$1/…')}]`;
  } catch {
    where = res.status ? ` [${res.status}]` : '';
  }
  return `${msg}${where}${why ? `: ${why}` : ' (no reason given)'}`;
}

// Turns a payload into a picture card before it goes out (cards.js
// pictured, set by registerDiscord when the renderer starts); none in tests.
let picture = async (payload) => payload;
export function usePictures(fn) {
  picture = fn || (async (payload) => payload);
}
// Where a picture Discord refused is reported (the log channel; set by registerDiscord).
let warn = () => {};
export function useRestLog(fn) {
  warn = fn || (() => {});
}

/**
 * Sends `out` (the payload drawn as a picture); when Discord refuses the
 * picture message (400), the plain payload (embeds, no files) goes instead
 * and the reason is logged, so a reply never goes missing over a picture.
 */
async function withPlainFallback(send, payload, out, plainExtra = {}) {
  try {
    return await send(out);
  } catch (err) {
    if (out === payload || !out?.files?.length || err?.response?.status !== 400) throw err;
    warn(`[discord] the picture message was refused, trying without the picture: ${errorText(err)}`);
    const { files, ...plain } = payload;
    return send({ ...plainExtra, ...plain });
  }
}

/** A refusal by the network in front of Discord (an HTML page, not Discord's JSON). */
const edgeRefusal = (err) => err?.response?.status === 400 && typeof err.response.data === 'string';

/** What the log may say about an interaction token (never the token). */
function tokenInfo(d) {
  const t = String(d?.token ?? '');
  return `token ${t.length} chars${/^[\w.-]*$/.test(t) ? '' : ', unusual characters'}, Node ${process.version}`;
}

/**
 * PATCH through the bot's HTTP client. Its `http.patch()` hands fetch the
 * method in lower case, and fetch only upper-cases GET / POST / PUT /
 * DELETE / HEAD / OPTIONS: the request goes out as "patch", which the
 * Cloudflare in front of Discord refuses with an HTML 400. So: "PATCH".
 */
export async function patch(http, url, data) {
  if (typeof http !== 'function') return http.patch(url, data); // test doubles
  return (await http(url, { method: 'PATCH', data })).data;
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
  return withPlainFallback((p) => bot.http.post(`/channels/${channelId}/messages`, body(p)), payload, await picture(payload));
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
    const edit = (p) => patch(session.bot.http, `/webhooks/${d.application_id}/${d.token}/messages/@original`, body(p.files?.length ? p : { attachments: [], ...p }));
    try {
      return await withPlainFallback(edit, payload, out);
    } catch (err) {
      if (!edgeRefusal(err) || !session.channelId) throw err;
      // The answer through the interaction was refused: post it as the bot
      // instead (a click edits the clicked message), and drop the "thinking…".
      warn(`[discord] the answer to the interaction was refused (${errorText(err)}; ${tokenInfo(d)}): posting it in the channel instead`);
      const sent = d.message?.id
        ? await editMessage(session.bot, session.channelId, d.message.id, payload)
        : await sendToChannel(session.bot, session.channelId, payload);
      if (!d.message?.id) session.bot.http.delete(`/webhooks/${d.application_id}/${d.token}/messages/@original`).catch(() => {});
      return sent;
    }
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
    try {
      return await session.bot.http.post(`/webhooks/${d.application_id}/${d.token}`, body({ ...(await picture(payload)), flags }));
    } catch (err) {
      // Refused like reply(): a public follow-up goes to the channel; a private one cannot.
      if (!edgeRefusal(err) || ephemeral || !session.channelId) throw err;
      warn(`[discord] a follow-up was refused (${errorText(err)}; ${tokenInfo(d)}): posting it in the channel instead`);
      return sendToChannel(session.bot, session.channelId, payload);
    }
  }
  return sendToChannel(session.bot, session.channelId, payload);
}

/** Replaces a message the bot posted (e.g. a challenge card that ran out): without new files the old picture goes. */
export async function editMessage(bot, channelId, messageId, payload) {
  const out = await picture(payload);
  return patch(bot.http, `/channels/${channelId}/messages/${messageId}`, body(out.files?.length ? out : { attachments: [], ...out }));
}
