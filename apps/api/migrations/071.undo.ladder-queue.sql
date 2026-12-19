DELETE FROM axsuck.match_lobbies WHERE match_id IS NULL;
ALTER TABLE axsuck.match_lobbies ALTER COLUMN match_id SET NOT NULL;
DROP TABLE IF EXISTS axsuck.ladder_challenges;
DROP TABLE IF EXISTS axsuck.ladder_periods;
DELETE FROM axsuck.tournaments WHERE event_kind = 'ladder';
ALTER TABLE axsuck.matches DROP COLUMN IF EXISTS vehicle;
ALTER TABLE axsuck.matches DROP CONSTRAINT IF EXISTS matches_bracket_check;
ALTER TABLE axsuck.matches
  ADD CONSTRAINT matches_bracket_check
  CHECK (bracket IN ('main', 'wb', 'lb', 'gf', 'sw', 'gse', 'gwb', 'glb'));
ALTER TABLE axsuck.tournaments DROP CONSTRAINT IF EXISTS tournaments_event_kind_check;
ALTER TABLE axsuck.tournaments
  ADD CONSTRAINT tournaments_event_kind_check CHECK (event_kind IN ('major', 'weekly', 'qualifier'));
