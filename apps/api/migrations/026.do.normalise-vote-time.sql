-- proposed_time is TEXT, so '2026-12-17T20:30' and '2026-12-17T20:30:00' are two
-- different rows for the same slot: voting stored one form, while the calendar sent the
-- other, so the unvote matched nothing and the vote could not be removed.
-- Normalise to minute precision, then drop the duplicates that already exist.

UPDATE axsuck.time_votes
   SET proposed_time = left(replace(proposed_time, ' ', 'T'), 16)
 WHERE proposed_time <> left(replace(proposed_time, ' ', 'T'), 16);

DELETE FROM axsuck.time_votes a
 USING axsuck.time_votes b
 WHERE a.tournament_id = b.tournament_id
   AND a.player_id = b.player_id
   AND a.proposed_time = b.proposed_time
   AND a.ctid > b.ctid;
