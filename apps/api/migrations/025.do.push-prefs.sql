-- Notifications now have kinds and per-device preferences, and a subscription knows
-- who it belongs to so 'your tournament starts in an hour' can be sent only to the
-- people actually registered for it.
ALTER TABLE axsuck.push_subscriptions ADD COLUMN IF NOT EXISTS player_id TEXT;
ALTER TABLE axsuck.push_subscriptions ADD COLUMN IF NOT EXISTS prefs JSONB NOT NULL DEFAULT jsonb_build_object(
  'voting_open', true,
  'time_confirmed', true,
  'start_1h', true,
  'start_5m', true
);

CREATE INDEX IF NOT EXISTS push_subscriptions_player_idx ON axsuck.push_subscriptions (player_id);
