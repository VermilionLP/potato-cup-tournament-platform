CREATE TABLE IF NOT EXISTS axsuck.player_renames (
  old_id TEXT PRIMARY KEY,
  new_id TEXT NOT NULL,
  renamed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS axsuck.player_key_aliases (
  player_key UUID PRIMARY KEY,
  player_id TEXT
);
