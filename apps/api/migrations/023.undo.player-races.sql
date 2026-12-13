UPDATE axsuck.players SET main_race = declared_races[1] WHERE cardinality(declared_races) > 0;
ALTER TABLE axsuck.players DROP COLUMN IF EXISTS race_order;
ALTER TABLE axsuck.players DROP COLUMN IF EXISTS declared_races;
