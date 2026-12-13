-- A stable internal identity: the text id is the player's name and may be edited,
-- so login cannot hang off it. Renames cascade through the foreign keys below.
ALTER TABLE axsuck.players ADD COLUMN IF NOT EXISTS player_key UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS players_player_key_idx ON axsuck.players (player_key);

ALTER TABLE axsuck.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_player_id_fkey;
ALTER TABLE axsuck.broadcasts ADD CONSTRAINT broadcasts_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE axsuck.custom_votes DROP CONSTRAINT IF EXISTS custom_votes_player_id_fkey;
ALTER TABLE axsuck.custom_votes ADD CONSTRAINT custom_votes_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON UPDATE CASCADE;

ALTER TABLE axsuck.time_votes DROP CONSTRAINT IF EXISTS time_votes_player_id_fkey;
ALTER TABLE axsuck.time_votes ADD CONSTRAINT time_votes_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON UPDATE CASCADE;

ALTER TABLE axsuck.tournament_player_accounts DROP CONSTRAINT IF EXISTS tournament_player_accounts_player_id_fkey;
ALTER TABLE axsuck.tournament_player_accounts ADD CONSTRAINT tournament_player_accounts_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON UPDATE CASCADE ON DELETE CASCADE;

ALTER TABLE axsuck.tournament_players DROP CONSTRAINT IF EXISTS tournament_players_player_id_fkey;
ALTER TABLE axsuck.tournament_players ADD CONSTRAINT tournament_players_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON UPDATE CASCADE;
