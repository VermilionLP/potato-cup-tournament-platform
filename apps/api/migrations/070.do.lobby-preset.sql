-- The console's in-game lobby defaults of an event (WTApi, routes/wtapi.js):
-- { mission_id, mission_custom, spectate, give_vehicle, spectators: [{ uid, name, player_id }] }.
-- The map and options stay picked between console visits; the spectators
-- are invited to every lobby opened for the event.
ALTER TABLE axsuck.tournaments ADD COLUMN IF NOT EXISTS lobby_preset JSONB NOT NULL DEFAULT '{}';
