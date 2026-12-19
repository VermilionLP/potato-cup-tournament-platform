DROP TABLE IF EXISTS axsuck.match_lobbies;
DROP TABLE IF EXISTS axsuck.wt_bind_codes;
DROP INDEX IF EXISTS axsuck.players_wt_uid_key;
ALTER TABLE axsuck.players DROP COLUMN IF EXISTS wt_bound_at, DROP COLUMN IF EXISTS wt_nick, DROP COLUMN IF EXISTS wt_uid;
