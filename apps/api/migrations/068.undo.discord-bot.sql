DROP INDEX IF EXISTS axsuck.idx_bot_notices_discord_unsent;
ALTER TABLE axsuck.bot_notices DROP COLUMN IF EXISTS discord_sent_at, DROP COLUMN IF EXISTS mention_players;
