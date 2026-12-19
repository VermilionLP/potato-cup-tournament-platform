-- Discord bot (apps/bot on a server outside the mainland, DISCORD_* in its
-- .env). It posts the same notices as the QQ community bot, in a Discord
-- channel, so each notice is marked sent per platform: sent_at stays the QQ
-- bot's, discord_sent_at is the Discord bot's. mention_players keeps the
-- player ids to @: the Discord bot @s the Discord accounts bound to them
-- (axsuck.qq_bindings rows whose openid is "discord-<user id>", bound with
-- the same 绑定 code as QQ), looked up when it fetches the notice.
ALTER TABLE axsuck.bot_notices
  ADD COLUMN IF NOT EXISTS discord_sent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS mention_players TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_bot_notices_discord_unsent
  ON axsuck.bot_notices (created_at) WHERE discord_sent_at IS NULL;
