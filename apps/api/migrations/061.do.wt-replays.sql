-- War Thunder replays attached to matches (routes/replays.js): what the
-- replay shows (packages/shared/wrpl.js replaySummary: map, mission, both
-- teams' players, kills, vehicles, who won), not the file itself. The
-- browser sends only the header and the results of a client replay; a
-- server replay is read from Gaijin's CDN by its session id. A battle is
-- attached once per match and kind. (match_replays was the old SC2 table.)
CREATE TABLE IF NOT EXISTS axsuck.wt_replays (
  id SERIAL PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES axsuck.tournaments(id) ON DELETE CASCADE,
  match_id INTEGER NOT NULL REFERENCES axsuck.matches(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('client', 'server')),
  session_id TEXT NOT NULL,
  summary JSONB NOT NULL,
  file_name TEXT,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (match_id, session_id, kind)
);

CREATE INDEX IF NOT EXISTS wt_replays_tournament ON axsuck.wt_replays (tournament_id);
