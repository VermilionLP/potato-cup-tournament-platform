-- When a match was played and how long it took, from its attached replays
-- (axsuck.wt_replays, migration 061): `started_at` is the earliest battle
-- start in the replay headers, `duration_seconds` the sum of each battle's
-- length (a battle attached as both a client and a server replay counts
-- once). Kept in step by routes/replays.js (ReplayRepo.syncTiming, the same
-- statement as below); null when the match has no replay with that data.
-- Used on the match record and for exact match times in the Liquipedia export.
ALTER TABLE axsuck.matches
  ADD COLUMN IF NOT EXISTS started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS duration_seconds INTEGER;

UPDATE axsuck.matches m SET started_at = x.started_at, duration_seconds = x.duration_seconds
FROM (
  SELECT match_id, to_timestamp(MIN(st)) AS started_at, SUM(d)::int AS duration_seconds
  FROM (
    SELECT match_id, session_id,
      MIN(NULLIF((summary->>'startTime')::bigint, 0)) AS st,
      MAX((summary->>'duration')::numeric)::int AS d
    FROM axsuck.wt_replays
    GROUP BY match_id, session_id
  ) battles
  GROUP BY match_id
) x
WHERE m.id = x.match_id;
