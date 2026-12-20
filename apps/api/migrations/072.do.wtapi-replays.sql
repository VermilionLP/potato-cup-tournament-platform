-- Replays of the lobby bot's battles (lib/wtapi/lobby-replay.js): kind
-- 'wtapi', the summary like the .wrpl ones, and the frame WTApi sent
-- (zstd(Envelope), protobuf Replay of https://wtapi.dev/schemas/v3/replay.proto).
ALTER TABLE axsuck.wt_replays DROP CONSTRAINT IF EXISTS wt_replays_kind_check;
ALTER TABLE axsuck.wt_replays ADD CONSTRAINT wt_replays_kind_check CHECK (kind IN ('client', 'server', 'wtapi'));
ALTER TABLE axsuck.wt_replays ADD COLUMN IF NOT EXISTS frame BYTEA;
