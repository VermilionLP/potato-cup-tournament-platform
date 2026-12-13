import { isOrganizer } from './qq-groups.js';

// One pre-check for every organizer-only route: read the client supplied
// x-qq-group header and answer 403 when it is missing or not an organizer group.
// A missing header is 403 (not 400) so the response does not spell out the rule.
// The header is self-declared: this stops mis-clicks, it is not an auth boundary.
// api.js url-encodes it, so decode exactly like routes/broadcasts.js does.
function qqGroupHeader(req) {
  const raw = req.headers['x-qq-group'];
  if (typeof raw !== 'string') return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

export function requireOrganizer(fastify, req) {
  if (!isOrganizer(qqGroupHeader(req))) {
    throw fastify.httpErrors.forbidden('仅 SUCK 组委群可执行该操作');
  }
}
