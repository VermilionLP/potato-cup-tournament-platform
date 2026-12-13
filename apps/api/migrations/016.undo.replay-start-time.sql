DROP INDEX IF EXISTS axsuck.match_replays_start_time_idx;
ALTER TABLE axsuck.match_replays DROP COLUMN IF EXISTS start_time;
