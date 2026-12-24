-- A ladder period's maps for jets (lib/ladder-queue.js picks them when the
-- lobby's vehicle is a jet; mission_id / practice_mission_id are the prop maps).
ALTER TABLE axsuck.ladder_periods ADD COLUMN IF NOT EXISTS jet_mission_id TEXT;
ALTER TABLE axsuck.ladder_periods ADD COLUMN IF NOT EXISTS practice_jet_mission_id TEXT;
