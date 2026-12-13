-- Every draw the panel generates is kept, so an organizer can roll several and
-- adopt the one the group likes instead of losing the previous one on re-roll.
CREATE TABLE IF NOT EXISTS axsuck.draw_versions (
  id BIGSERIAL PRIMARY KEY,
  tournament_id TEXT NOT NULL REFERENCES axsuck.tournaments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by TEXT,
  source TEXT NOT NULL DEFAULT 'reroll',
  seed_order JSONB NOT NULL,
  score NUMERIC,
  novelty NUMERIC,
  repeats INTEGER,
  adopted BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS draw_versions_tournament_idx
  ON axsuck.draw_versions (tournament_id, created_at DESC);
