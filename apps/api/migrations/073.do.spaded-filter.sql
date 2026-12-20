-- Which vehicles Ban / Pick's spaded filter (Statshark) leaves out when not
-- both players have spaded them: 'premium' (only premium vehicles, the
-- lobby bot hands out the rest), 'all' (any vehicle) or 'off'.
ALTER TABLE axsuck.tournaments ADD COLUMN IF NOT EXISTS spaded_filter TEXT NOT NULL DEFAULT 'premium'
  CHECK (spaded_filter IN ('premium', 'all', 'off'));
