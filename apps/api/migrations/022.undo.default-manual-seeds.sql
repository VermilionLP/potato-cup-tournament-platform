-- The default is reversible; the data change above is not (the previous mode of
-- each row is not recorded).
ALTER TABLE axsuck.tournaments ALTER COLUMN seed_mode SET DEFAULT 'auto';
