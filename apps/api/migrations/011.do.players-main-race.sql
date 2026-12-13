-- Self-reported main race. The rating lab infers one from who a player picks
-- against strong opponents; this column lets the player correct it (a deliberate
-- race change shows up in the inference only after a batch of new games).
ALTER TABLE axsuck.players ADD COLUMN IF NOT EXISTS main_race TEXT;
