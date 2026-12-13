// QQ groups allowed to upload replays and to claim an overlay stream key.
// Read once from ALLOWED_QQ_GROUPS (comma separated).
export const ALLOWED_QQ_GROUPS = (process.env.ALLOWED_QQ_GROUPS || '460309159,1002072430')
  .split(',')
  .map((group) => group.trim())
  .filter(Boolean);

export function isAllowedQQGroup(value) {
  if (value === null || value === undefined) return false;
  return ALLOWED_QQ_GROUPS.includes(String(value).trim());
}

// QQ groups allowed to run organizer actions (create tournament, change status,
// generate bracket, seeds, active match, overlay state, import, accounts).
// Deliberately a second list: tightening organizer rights must never change who
// may upload replays or claim a stream key, and vice versa.
export const ORGANIZER_QQ_GROUPS = (process.env.ORGANIZER_QQ_GROUPS || '460309159')
  .split(',')
  .map((group) => group.trim())
  .filter(Boolean);

export function isOrganizer(value) {
  if (value === null || value === undefined) return false;
  const group = String(value).trim();
  if (!group) return false;
  return ORGANIZER_QQ_GROUPS.includes(group);
}
