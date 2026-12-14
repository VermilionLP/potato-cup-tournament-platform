-- inverse: park the overlay rounds on the negative side, then map them back.

UPDATE axsuck.tournaments SET overlay_round = -overlay_round WHERE overlay_round > 0;

UPDATE axsuck.tournaments t
   SET overlay_round = mx.max_round + t.overlay_round + 1
  FROM (SELECT tournament_id, MAX(round) AS max_round FROM axsuck.matches GROUP BY tournament_id) mx
 WHERE mx.tournament_id = t.id AND t.overlay_round < 0;
