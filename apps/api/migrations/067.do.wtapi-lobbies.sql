-- WTApi (wtapi.dev) custom lobbies, lib/wtapi/: a player's War Thunder
-- account (UID and nick, confirmed with a code the WTApi bot sends in the
-- game chat), the codes waiting to be typed in, and the in-game lobby the
-- bot opened for a match with what is happening in it (who joined, the
-- latest battle). Results are still reported on the site.
ALTER TABLE axsuck.players
  ADD COLUMN IF NOT EXISTS wt_uid TEXT CHECK (wt_uid ~ '^[0-9]{1,20}$'),
  ADD COLUMN IF NOT EXISTS wt_nick TEXT,
  ADD COLUMN IF NOT EXISTS wt_bound_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS players_wt_uid_key ON axsuck.players (wt_uid) WHERE wt_uid IS NOT NULL;

CREATE TABLE IF NOT EXISTS axsuck.wt_bind_codes (
  player_id TEXT PRIMARY KEY REFERENCES axsuck.players(id) ON DELETE CASCADE,
  uid TEXT NOT NULL,
  nick TEXT,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS axsuck.match_lobbies (
  id SERIAL PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES axsuck.tournaments(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES axsuck.matches(id) ON DELETE CASCADE,
  lobby_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'creating',
  mission_id TEXT,
  -- { "<uid>": { "player_id": "...", "team": 1 | 2 } }
  roster JSONB NOT NULL DEFAULT '{}',
  members JSONB NOT NULL DEFAULT '[]',
  invites JSONB NOT NULL DEFAULT '[]',
  -- the vehicle given to both players (the match's Ban / Pick): { name, unit, nation }
  vehicle JSONB,
  -- the latest battle: { session_id, started_at, ended_at, end_reason }
  session JSONB,
  error TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS match_lobbies_match ON axsuck.match_lobbies (match_id);
CREATE INDEX IF NOT EXISTS match_lobbies_tournament ON axsuck.match_lobbies (tournament_id);
