-- Like Challonge, the groups of a two-stage event are added and deleted in
-- 「管理小组」 instead of following a group size from the bracket settings.
-- `group_count` is the number of groups (NULL = the default, two; 选人仪式
-- events always have four). Events not started yet that still have a group
-- size keep the number of groups they have now; the size is no longer used
-- for them. Started and finished events keep their groups on
-- tournament_players.swiss_group, so nothing changes for them.
ALTER TABLE axsuck.tournaments
  ADD COLUMN IF NOT EXISTS group_count INTEGER;

UPDATE axsuck.tournaments t
   SET group_count = GREATEST(1, LEAST(26, CEIL(
         GREATEST(1, (SELECT COUNT(*) FROM axsuck.tournament_players tp WHERE tp.tournament_id = t.id))::numeric
         / t.swiss_group_size)::int)),
       swiss_group_size = NULL
 WHERE t.status IN ('registration', 'voting')
   AND t.playoff_format IS NOT NULL
   AND NOT t.group_draft_enabled
   AND t.swiss_group_size IS NOT NULL;
