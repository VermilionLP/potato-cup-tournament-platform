-- The 选人仪式 mode is gone: groups are formed in 「管理小组」 (add / delete
-- groups, assign players), and an admin runs a draft there by hand. Events
-- not started yet that used it get four groups with the players picked so
-- far placed in them (captains in their own group). Seeds that followed the
-- season points leaderboard keep doing so: seed_mode 'points' (automatic, by
-- 年度积分榜; 'auto' is by ladder). Started and finished events keep their
-- groups on tournament_players.swiss_group; the old draft records stay in
-- group_draft for history but nothing reads them.
ALTER TABLE axsuck.tournaments DROP CONSTRAINT IF EXISTS tournaments_seed_mode_check;
ALTER TABLE axsuck.tournaments
  ADD CONSTRAINT tournaments_seed_mode_check CHECK (seed_mode IN ('auto', 'manual', 'points'));

UPDATE axsuck.tournaments t
   SET group_count = 4,
       group_assignment = CASE WHEN t.group_draft IS NULL THEN NULL ELSE jsonb_build_object('rev', 1, 'groups', (
         SELECT COALESCE(jsonb_object_agg(x.player, x.grp), '{}'::jsonb) FROM (
           SELECT c.value #>> '{}' AS player, c.ordinality::int AS grp
             FROM jsonb_array_elements(COALESCE(t.group_draft->'captains', '[]'::jsonb)) WITH ORDINALITY AS c
           UNION ALL
           SELECT p->>'player', (p->>'group')::int
             FROM jsonb_array_elements(COALESCE(t.group_draft->'picks', '[]'::jsonb)) AS p
         ) x WHERE x.player IS NOT NULL
       )) END,
       seed_mode = CASE WHEN t.seed_mode = 'auto' THEN 'points' ELSE t.seed_mode END
 WHERE t.status IN ('registration', 'voting') AND t.group_draft_enabled AND t.playoff_format IS NOT NULL;

UPDATE axsuck.tournaments SET group_draft_enabled = FALSE WHERE group_draft_enabled;
