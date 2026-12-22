-- How each result came about (lib/match-flow.js), to tell how many matches
-- needed an admin: one row per result that took effect, written in the same
-- transaction. A rollback keeps the rows, so the latest one of a match is
-- its current result. A table of its own because match rows are public and
-- the ids here say which admin acted. Byes are not recorded. Results from
-- before this migration have no row.
--   reported_by  who entered the result: admin, player, bot (the lobby bot,
--                from the battle's replay), system (a forfeited player)
--   settled_by   what made it count: admin, player (the opponent confirmed
--                or reported the same), timer (nobody objected in time), system
CREATE TABLE IF NOT EXISTS axsuck.match_settlements (
  id BIGSERIAL PRIMARY KEY,
  match_id INTEGER NOT NULL REFERENCES axsuck.matches(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  kind TEXT NOT NULL CHECK (kind IN ('score', 'walkover')),
  reported_by TEXT NOT NULL CHECK (reported_by IN ('admin', 'player', 'bot', 'system')),
  settled_by TEXT NOT NULL CHECK (settled_by IN ('admin', 'player', 'timer', 'system')),
  reporter_id TEXT,
  settler_id TEXT
);
CREATE INDEX IF NOT EXISTS idx_match_settlements_match ON axsuck.match_settlements (match_id, id DESC);
