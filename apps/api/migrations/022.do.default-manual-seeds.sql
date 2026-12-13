-- Seeding is a decision, not a background job: a new tournament starts in manual
-- mode, and the draw only changes when an organizer asks for it (the 自动优化
-- button or adopting a candidate). Existing auto tournaments are switched over too,
-- otherwise registering a player would still silently re-optimise their bracket.
ALTER TABLE axsuck.tournaments ALTER COLUMN seed_mode SET DEFAULT 'manual';

UPDATE axsuck.tournaments SET seed_mode = 'manual' WHERE seed_mode <> 'manual';
