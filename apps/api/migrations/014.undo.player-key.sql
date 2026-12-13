ALTER TABLE axsuck.players DROP COLUMN IF EXISTS player_key;

ALTER TABLE axsuck.broadcasts DROP CONSTRAINT IF EXISTS broadcasts_player_id_fkey;
ALTER TABLE axsuck.broadcasts ADD CONSTRAINT broadcasts_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON DELETE CASCADE;

ALTER TABLE axsuck.custom_votes DROP CONSTRAINT IF EXISTS custom_votes_player_id_fkey;
ALTER TABLE axsuck.custom_votes ADD CONSTRAINT custom_votes_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id);

ALTER TABLE axsuck.time_votes DROP CONSTRAINT IF EXISTS time_votes_player_id_fkey;
ALTER TABLE axsuck.time_votes ADD CONSTRAINT time_votes_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id);

ALTER TABLE axsuck.tournament_player_accounts DROP CONSTRAINT IF EXISTS tournament_player_accounts_player_id_fkey;
ALTER TABLE axsuck.tournament_player_accounts ADD CONSTRAINT tournament_player_accounts_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id) ON DELETE CASCADE;

ALTER TABLE axsuck.tournament_players DROP CONSTRAINT IF EXISTS tournament_players_player_id_fkey;
ALTER TABLE axsuck.tournament_players ADD CONSTRAINT tournament_players_player_id_fkey FOREIGN KEY (player_id) REFERENCES axsuck.players(id);
