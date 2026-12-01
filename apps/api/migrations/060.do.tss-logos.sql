-- Logos already uploaded to Liquipedia for TSS events (routes/tss.js,
-- lib/tss/logos.js): the Liquipedia file names (image, and imagedark for a
-- separate dark-mode picture) and the TSS logo they are (icon: TSS's
-- icon_name, read from the TSS event the source names). The TSS export
-- writes these names for every event with that TSS logo. A file whose
-- source names no TSS event is kept too (icon '') for the list.
CREATE TABLE IF NOT EXISTS axsuck.tss_logos (
  image TEXT PRIMARY KEY,
  imagedark TEXT NOT NULL DEFAULT '',
  icon TEXT NOT NULL DEFAULT '',
  tss_id TEXT,
  source TEXT NOT NULL DEFAULT '',
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS tss_logos_icon ON axsuck.tss_logos (icon, updated_at DESC) WHERE icon <> '';
