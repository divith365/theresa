-- Teacher Leave Management (Teacher & Admin only)

CREATE TABLE IF NOT EXISTS teacher_leave_allocations (
  teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
  allocated_days INTEGER NOT NULL DEFAULT 12 CHECK (allocated_days >= 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS teacher_leaves (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  days_count INTEGER NOT NULL CHECK (days_count >= 1),
  reason TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'APPROVED', 'DECLINED', 'CANCELLED')),
  admin_reason TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_teacher_leaves_teacher ON teacher_leaves(teacher_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_teacher_leaves_status_dates ON teacher_leaves(status, start_date, end_date);
