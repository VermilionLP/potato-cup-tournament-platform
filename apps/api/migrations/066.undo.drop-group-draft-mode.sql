UPDATE axsuck.tournaments SET seed_mode = 'auto' WHERE seed_mode = 'points';
ALTER TABLE axsuck.tournaments DROP CONSTRAINT IF EXISTS tournaments_seed_mode_check;
ALTER TABLE axsuck.tournaments
  ADD CONSTRAINT tournaments_seed_mode_check CHECK (seed_mode IN ('auto', 'manual'));
