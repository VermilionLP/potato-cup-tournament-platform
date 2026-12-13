-- The rating lab (weighted Bradley-Terry plus three Glicko boards) takes about a
-- second and only changes when a match or a player changes. Persisting its output
-- lets the draw read numbers instead of computing them, and survives a restart
-- where the in-memory cache does not.
CREATE TABLE IF NOT EXISTS axsuck.ratings_snapshot (
  player_id TEXT PRIMARY KEY,
  overall_rating DOUBLE PRECISION,
  main_race TEXT,
  alternates JSONB NOT NULL DEFAULT '[]'::jsonb,
  races JSONB NOT NULL DEFAULT '[]'::jsonb
);

CREATE TABLE IF NOT EXISTS axsuck.ratings_snapshot_meta (
  id INTEGER PRIMARY KEY DEFAULT 1,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO axsuck.ratings_snapshot_meta (id, computed_at)
VALUES (1, to_timestamp(0))
ON CONFLICT (id) DO NOTHING;
