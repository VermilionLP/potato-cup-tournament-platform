-- The lab page is an inspection tool: it wants the full object (best race, win
-- counts, race profiles), not just the columns the draw needs. Storing the whole
-- result lets the page read it in milliseconds and keep the manual refresh.
ALTER TABLE axsuck.ratings_snapshot_meta ADD COLUMN IF NOT EXISTS lab JSONB;
