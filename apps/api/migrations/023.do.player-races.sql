-- A player can play several races and the order matters. declared_races is what the
-- player says (first = main, rest = off races in his own order); race_order is the
-- cached answer the API serves: declared order first, then the inferred main race,
-- then inferred off races that are not already there. players.main_race stays in
-- sync as race_order[0] because several reads (statistics, draw) already use it.
ALTER TABLE axsuck.players ADD COLUMN IF NOT EXISTS declared_races TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE axsuck.players ADD COLUMN IF NOT EXISTS race_order TEXT[] NOT NULL DEFAULT '{}';

-- The old single-value column was only ever written by self-report, so it is the
-- declared main race when present.
UPDATE axsuck.players
SET declared_races = ARRAY[main_race]
WHERE main_race IS NOT NULL AND cardinality(declared_races) = 0;

UPDATE axsuck.players SET race_order = declared_races WHERE cardinality(race_order) = 0;
