-- A device can hold an old display name and no player_key (sessions that predate the
-- key, or ones whose key was never stored). Without a mapping, the next write
-- under that name creates a second player. Recording every rename fixes that: the
-- old name always leads to the current one.
CREATE TABLE IF NOT EXISTS axsuck.player_renames (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL,
  renamed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS player_renames_new_id_idx ON axsuck.player_renames (new_id);
