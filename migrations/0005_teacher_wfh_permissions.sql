-- Per-teacher WFH attendance permissions

CREATE TABLE IF NOT EXISTS teacher_wfh_permissions (
  teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
  allow_wfh INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);
