-- 选人仪式 (group draft) for two-stage events: instead of the snake order,
-- the top seeds (one per group) pick the other players into their groups in
-- turn (@potato-cup/shared/group-draft.js, routes/group-draft.js).
-- `group_draft_enabled` is a bracket setting (set before the start);
-- `group_draft` is the draft itself: { rev, captains, picks, started_at, done },
-- created when the event starts and NULL before that. When the last player
-- is picked the group stage is generated from it.
ALTER TABLE axsuck.tournaments
  ADD COLUMN IF NOT EXISTS group_draft_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS group_draft JSONB;
