// UI hint only: it hides organizer buttons, it is NOT a security boundary.
// The real check is server-side (apps/suck-tournament-api/lib/organizer.js),
// and x-qq-group is client supplied, so anyone can forge the header.
export const ORGANIZER_QQ_GROUPS = ["460309159"];

export function isOrganizer(qqGroup) {
  if (qqGroup === null || qqGroup === undefined) return false;
  const group = String(qqGroup).trim();
  if (!group) return false;
  return ORGANIZER_QQ_GROUPS.includes(group);
}
