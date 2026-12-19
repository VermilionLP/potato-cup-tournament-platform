-- The Discord ranked ladder (天梯赛, lib/ladder-queue.js, routes/ladder-season.js).
--
-- A period (ladder_periods) is set by the admins: game mode, event type
-- (the MMR division it shares with tournaments), the exact vehicle cycle
-- (one vehicle a day, Beijing time, looping), the map of ranked matches and
-- the practice map, dates and the rewards text. Its matches live in an
-- event of their own (tournaments.event_kind 'ladder', bracket 'ld', BO5),
-- so reporting, confirming, lobbies, Discord threads and the shared MMR work
-- as for any match; that event is left out of the event lists.
--
-- A challenge (ladder_challenges) is one /queue (ranked) or /practice post
-- on Discord: open until someone accepts it, the challenger cancels it, or
-- its time runs out. A ranked one becomes a match; a practice one only an
-- in-game lobby (match_lobbies without a match, unrated).
ALTER TABLE axsuck.tournaments DROP CONSTRAINT IF EXISTS tournaments_event_kind_check;
ALTER TABLE axsuck.tournaments
  ADD CONSTRAINT tournaments_event_kind_check CHECK (event_kind IN ('major', 'weekly', 'qualifier', 'ladder'));

ALTER TABLE axsuck.matches DROP CONSTRAINT IF EXISTS matches_bracket_check;
ALTER TABLE axsuck.matches
  ADD CONSTRAINT matches_bracket_check
  CHECK (bracket IN ('main', 'wb', 'lb', 'gf', 'sw', 'gse', 'gwb', 'glb', 'ld'));

-- A vehicle fixed for the match (the ladder's vehicle of the day): { name, nation, br, unit, premium }.
ALTER TABLE axsuck.matches ADD COLUMN IF NOT EXISTS vehicle JSONB;

CREATE TABLE IF NOT EXISTS axsuck.ladder_periods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  tournament_id TEXT UNIQUE REFERENCES axsuck.tournaments(id) ON DELETE SET NULL,
  game_mode TEXT NOT NULL CHECK (game_mode IN ('ab', 'rb', 'sb')),
  vehicle_pool TEXT NOT NULL,
  -- [{ name, nation, br, unit, premium }], in cycle order
  vehicles JSONB NOT NULL DEFAULT '[]',
  mission_id TEXT,
  practice_mission_id TEXT,
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  rewards TEXT NOT NULL DEFAULT '',
  -- the last Beijing day whose vehicle was announced (lib/bot-scheduler.js)
  announced_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (ends_on >= starts_on)
);

CREATE TABLE IF NOT EXISTS axsuck.ladder_challenges (
  id SERIAL PRIMARY KEY,
  period_id INTEGER NOT NULL REFERENCES axsuck.ladder_periods(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('ranked', 'practice')),
  challenger_id TEXT NOT NULL REFERENCES axsuck.players(id) ON DELETE CASCADE,
  opponent_id TEXT REFERENCES axsuck.players(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'cancelled', 'expired')),
  vehicle JSONB,
  match_id INTEGER REFERENCES axsuck.matches(id) ON DELETE SET NULL,
  lobby_id INTEGER REFERENCES axsuck.match_lobbies(id) ON DELETE SET NULL,
  lobby_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ladder_challenges_open ON axsuck.ladder_challenges (challenger_id) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS ladder_challenges_period ON axsuck.ladder_challenges (period_id, created_at DESC);

-- Practice lobbies have no match.
ALTER TABLE axsuck.match_lobbies ALTER COLUMN match_id DROP NOT NULL;
