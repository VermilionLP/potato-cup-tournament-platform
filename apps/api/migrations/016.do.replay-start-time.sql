-- The play-time histogram read cast every replay to jsonb on each request (about a
-- second for 340 replays) to pull a single scalar. Parsing happens at import time
-- now, so this column is the answer and the query is an index scan.
ALTER TABLE axsuck.match_replays ADD COLUMN IF NOT EXISTS start_time TIMESTAMPTZ;

UPDATE axsuck.match_replays
SET start_time = to_timestamp((parsed_data::jsonb->>'start_time')::bigint)
WHERE start_time IS NULL
  AND parsed_data LIKE '{%'
  AND parsed_data::jsonb ? 'start_time'
  AND (parsed_data::jsonb->>'start_time') ~ '^[0-9]+$';

CREATE INDEX IF NOT EXISTS match_replays_start_time_idx
  ON axsuck.match_replays (start_time);
