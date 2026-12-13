-- Merging two players deletes one row, and with it the key that device holds. The
-- next whoami from that device then finds nothing, and its next touch recreates the
-- old name - the merged-away player comes back with a brand new key. Remember where
-- a key went so a device survives the merge; an empty player_id means "this player
-- was deleted, do not resurrect it".
CREATE TABLE IF NOT EXISTS axsuck.player_key_aliases (
  player_key UUID PRIMARY KEY,
  player_id TEXT
);
