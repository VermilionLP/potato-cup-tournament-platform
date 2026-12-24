-- Which openids the official QQ bot has seen in which group: whom it can @
-- in each (QQ may give one person another openid per group).
CREATE TABLE IF NOT EXISTS axsuck.qq_group_seen (
  group_openid TEXT NOT NULL,
  openid TEXT NOT NULL REFERENCES axsuck.qq_bindings(openid) ON DELETE CASCADE,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_openid, openid)
);
CREATE INDEX IF NOT EXISTS idx_qq_group_seen_openid ON axsuck.qq_group_seen (openid);
