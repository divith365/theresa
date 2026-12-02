-- Add-on 14: Notices, Notice Reads, and Web Push Subscriptions

CREATE TABLE IF NOT EXISTS notices (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  link TEXT,
  attachment_url TEXT,
  attachment_type TEXT CHECK (attachment_type IN ('IMAGE', 'PDF') OR attachment_type IS NULL),
  attachment_name TEXT,
  attachment_r2_key TEXT,
  audience_type TEXT NOT NULL CHECK (audience_type IN ('EVERYONE', 'ALL_STUDENTS', 'ALL_TEACHERS', 'YEAR')),
  audience_year INTEGER CHECK (audience_year BETWEEN 1 AND 4 OR audience_year IS NULL),
  is_urgent INTEGER NOT NULL DEFAULT 0,
  is_pinned INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_notices_active
  ON notices(deleted_at, is_pinned DESC, is_urgent DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notices_creator
  ON notices(created_by, created_at DESC);

CREATE TABLE IF NOT EXISTS notice_reads (
  id TEXT PRIMARY KEY,
  notice_id TEXT NOT NULL REFERENCES notices(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  read_at TEXT NOT NULL,
  UNIQUE(notice_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_notice_reads_notice ON notice_reads(notice_id);
CREATE INDEX IF NOT EXISTS idx_notice_reads_user ON notice_reads(user_id);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  endpoint TEXT NOT NULL UNIQUE,
  p256dh_key TEXT NOT NULL,
  auth_key TEXT NOT NULL,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  last_success_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_push_subs_user_active ON push_subscriptions(user_id, is_active);
