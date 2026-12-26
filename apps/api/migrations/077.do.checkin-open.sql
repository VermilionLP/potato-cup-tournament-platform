-- An admin can open check-in before its time (lib/checkin.js): when they did.
ALTER TABLE axsuck.tournaments ADD COLUMN IF NOT EXISTS checkin_opened_at TIMESTAMPTZ;
-- When the official QQ bot last saw this openid in a group: the one to @ there
-- (a private chat may give the same person another openid).
ALTER TABLE axsuck.qq_bindings ADD COLUMN IF NOT EXISTS group_seen_at TIMESTAMPTZ;
