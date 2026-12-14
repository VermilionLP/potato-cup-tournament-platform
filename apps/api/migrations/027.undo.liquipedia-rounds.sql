-- identical to the do migration: the mapping is its own inverse, so running the same two
-- phases restores the previous numbering exactly (verified against a backup copy).

UPDATE axsuck.matches SET round = -round WHERE round > 0;

WITH mx AS (
  SELECT tournament_id, MAX(-round) AS max_round
  FROM axsuck.matches WHERE round < 0 GROUP BY tournament_id
)
UPDATE axsuck.matches m
   SET round = mx.max_round + m.round + 1
  FROM mx
 WHERE m.tournament_id = mx.tournament_id AND m.round < 0;

UPDATE axsuck.tournaments SET overlay_round = -overlay_round WHERE overlay_round > 0;

WITH mx AS (
  SELECT m.tournament_id, MAX(-m.round) AS max_round
  FROM axsuck.matches m WHERE m.round < 0 GROUP BY m.tournament_id
)
UPDATE axsuck.tournaments t
   SET overlay_round = mx.max_round + t.overlay_round + 1
  FROM mx
 WHERE t.id = mx.tournament_id AND t.overlay_round < 0;
