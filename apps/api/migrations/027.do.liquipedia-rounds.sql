-- matches.round used to count down from the final (1 = final, 0 = third place), which the
-- UI had to invert everywhere. Keep Liquipedia's direction instead: 1 = first round.
-- The flip has to run in two phases: UNIQUE (tournament_id, round, position) rejects an
-- in-place swap, so every real round is parked on the negative side first.
-- Third place keeps round = 0 and is untouched.

UPDATE axsuck.matches SET round = -round WHERE round > 0;

WITH mx AS (
  SELECT tournament_id, MAX(-round) AS max_round
  FROM axsuck.matches WHERE round < 0 GROUP BY tournament_id
)
UPDATE axsuck.matches m
   SET round = mx.max_round + m.round + 1
  FROM mx
 WHERE m.tournament_id = mx.tournament_id AND m.round < 0;

-- tournaments.overlay_round stores the round the big screen is showing
UPDATE axsuck.tournaments SET overlay_round = -overlay_round WHERE overlay_round > 0;

WITH mx AS (
  SELECT m.tournament_id, MAX(-m.round) AS max_round
  FROM axsuck.matches m WHERE m.round < 0 GROUP BY m.tournament_id
)
UPDATE axsuck.tournaments t
   SET overlay_round = mx.max_round + t.overlay_round + 1
  FROM mx
 WHERE t.id = mx.tournament_id AND t.overlay_round < 0;
