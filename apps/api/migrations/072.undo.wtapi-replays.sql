DELETE FROM axsuck.wt_replays WHERE kind = 'wtapi';
ALTER TABLE axsuck.wt_replays DROP COLUMN IF EXISTS frame;
ALTER TABLE axsuck.wt_replays DROP CONSTRAINT IF EXISTS wt_replays_kind_check;
ALTER TABLE axsuck.wt_replays ADD CONSTRAINT wt_replays_kind_check CHECK (kind IN ('client', 'server'));
