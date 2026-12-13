-- A stored draw is a historical fact: the projected bracket should be frozen when
-- the version is recorded, not recomputed from the current scoring function (which
-- also means old versions stop drifting when the algorithm changes).
ALTER TABLE axsuck.draw_versions ADD COLUMN IF NOT EXISTS bracket JSONB;
-- No backfill: old rows keep NULL and fall back to computing on read.
