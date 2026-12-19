-- The battles of an in-game lobby (WTApi, lib/wtapi/): one entry per
-- battle, { session_id, started_at, ended_at, end_reason, result }, where
-- result is read from the replay WTApi sends after the battle (who won,
-- the scoreboard; lib/wtapi/replay-frame.js) and null until it came.
ALTER TABLE axsuck.match_lobbies ADD COLUMN IF NOT EXISTS results JSONB NOT NULL DEFAULT '[]';
