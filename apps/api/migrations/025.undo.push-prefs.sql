DROP INDEX IF EXISTS axsuck.push_subscriptions_player_idx;
ALTER TABLE axsuck.push_subscriptions DROP COLUMN IF EXISTS prefs;
ALTER TABLE axsuck.push_subscriptions DROP COLUMN IF EXISTS player_id;
