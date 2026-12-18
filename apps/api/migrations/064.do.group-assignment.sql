-- 「管理小组」 on the event page: groups of a two-stage event placed by hand
-- (not 选人仪式 events, whose groups come from the draft). NULL = automatic
-- (snake order by seed); otherwise { rev, groups: { playerId: groupNumber } }.
-- Players nobody placed join the smallest group (@potato-cup/shared/group-assign.js).
ALTER TABLE axsuck.tournaments
  ADD COLUMN IF NOT EXISTS group_assignment JSONB;
