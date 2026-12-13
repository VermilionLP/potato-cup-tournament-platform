-- Old ids kept after a rename, so a device that still holds the previous id can
-- resolve to the current one instead of showing a name nobody answers to.
CREATE TABLE IF NOT EXISTS axsuck.player_aliases (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS player_aliases_new_idx ON axsuck.player_aliases (new_id);
