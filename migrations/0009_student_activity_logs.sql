-- Student & student-impacting activity audit trail
CREATE TABLE IF NOT EXISTS student_activity_logs (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL,
  student_user_id TEXT NOT NULL,
  roll_number TEXT NOT NULL,
  student_name TEXT NOT NULL,
  student_year INTEGER NOT NULL,
  actor_user_id TEXT NOT NULL,
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL CHECK (actor_role IN ('STUDENT', 'TEACHER', 'ADMIN')),
  category TEXT NOT NULL CHECK (category IN ('FEE', 'MARKS', 'NOTICE', 'PROFILE', 'AUTH', 'ACCOUNT')),
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sal_created ON student_activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sal_student ON student_activity_logs(student_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sal_category ON student_activity_logs(category, created_at DESC);
