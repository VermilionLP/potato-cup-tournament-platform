-- 027 flipped matches.round to Liquipedia numbering (R1 = first round) and tried to
-- flip tournaments.overlay_round in the same pass. That second statement read its
-- bound from `matches WHERE round < 0`, which 027 had already restored, so the overlay
-- rounds stayed negative. This finishes the conversion.

UPDATE axsuck.tournaments t
   SET overlay_round = mx.max_round + t.overlay_round + 1
  FROM (SELECT tournament_id, MAX(round) AS max_round FROM axsuck.matches GROUP BY tournament_id) mx
 WHERE mx.tournament_id = t.id AND t.overlay_round < 0;
