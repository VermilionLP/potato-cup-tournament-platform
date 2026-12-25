// Self-service game-account binding (in-game chat code) needs WTApi's
// /v1/authservice/otpviachat, which our key doesn't have (2026-12-24). While
// false, players fill in the Statshark ID (= game UID) instead and the card
// only offers admins direct binding. Flip to true once the key has it.
export const WT_BIND_OPEN = false;
