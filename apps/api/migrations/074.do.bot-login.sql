-- Signing in with QQ or Discord (routes/login.js, lib/bot-login.js).
--
-- login_codes: a 6-digit code the site shows a visitor; they send
-- "登录 <code>" to the official QQ bot or /login <code> to the Discord bot,
-- which tells the site who sent it (the openid it binds, as in qq_bindings).
-- Only the browser that asked for the code (it keeps the secret) can use the
-- answer.
CREATE TABLE IF NOT EXISTS axsuck.login_codes (
  code TEXT PRIMARY KEY,
  secret_hash TEXT NOT NULL,
  openid TEXT,
  profile JSONB NOT NULL DEFAULT '{}',
  confirmed_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Sign-in keys: one per browser that signed in with QQ / Discord. Unlike
-- player_keys (one device per player), a player may have many. Either kind
-- of key passes lib/player-key.js keyAccepted. Only the SHA-256 is stored.
CREATE TABLE IF NOT EXISTS axsuck.player_sessions (
  key_hash TEXT PRIMARY KEY,
  player_id TEXT NOT NULL REFERENCES axsuck.players(id) ON DELETE CASCADE ON UPDATE CASCADE,
  via TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_player_sessions_player ON axsuck.player_sessions (player_id);
