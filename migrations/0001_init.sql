-- St. Theresa's College of Nursing - POC Database Schema (Cloudflare D1 / SQLite)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  user_type TEXT NOT NULL CHECK (user_type IN ('ADMIN', 'TEACHER', 'STUDENT')),
  pin_hash TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING_PIN', 'ACTIVE', 'LOCKED')),
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_at TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status, is_active);

CREATE TABLE IF NOT EXISTS role_labels (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teachers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  name TEXT NOT NULL,
  role_label_id TEXT REFERENCES role_labels(id),
  photo_url TEXT,
  qualification TEXT,
  email TEXT,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teacher_photos (
  teacher_id TEXT PRIMARY KEY REFERENCES teachers(id),
  content_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
  roll_number TEXT NOT NULL,
  registration_number TEXT,
  name TEXT NOT NULL,
  parent_phone TEXT,
  program TEXT NOT NULL DEFAULT 'BSc Nursing',
  year INTEGER NOT NULL DEFAULT 1 CHECK (year BETWEEN 1 AND 4),
  created_at TEXT NOT NULL,
  created_by TEXT
);

CREATE INDEX IF NOT EXISTS idx_students_year ON students(year);
CREATE INDEX IF NOT EXISTS idx_students_roll ON students(roll_number);

CREATE TABLE IF NOT EXISTS subjects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  program TEXT NOT NULL DEFAULT 'BSc Nursing',
  year INTEGER NOT NULL DEFAULT 1,
  display_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exams (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  max_marks INTEGER NOT NULL DEFAULT 75,
  display_order INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS marks (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  exam_id TEXT NOT NULL REFERENCES exams(id),
  marks_obtained REAL,
  is_absent INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(student_id, subject_id, exam_id)
);

CREATE INDEX IF NOT EXISTS idx_marks_exam ON marks(exam_id, student_id);

CREATE TABLE IF NOT EXISTS upload_logs (
  id TEXT PRIMARY KEY,
  upload_type TEXT NOT NULL CHECK (upload_type IN ('STUDENTS', 'TEACHERS', 'MARKS')),
  uploaded_by TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  file_name TEXT NOT NULL,
  year INTEGER,
  exam_id TEXT,
  rows_total INTEGER NOT NULL,
  rows_added INTEGER NOT NULL,
  rows_updated INTEGER NOT NULL,
  rows_failed INTEGER NOT NULL,
  result_summary TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS marks_change_log (
  id TEXT PRIMARY KEY,
  marks_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  subject_id TEXT NOT NULL,
  exam_id TEXT NOT NULL,
  old_value REAL,
  new_value REAL,
  old_absent INTEGER NOT NULL DEFAULT 0,
  new_absent INTEGER NOT NULL DEFAULT 0,
  changed_by TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('UPLOAD', 'MANUAL'))
);

CREATE INDEX IF NOT EXISTS idx_mcl_changed_at ON marks_change_log(changed_at DESC);

CREATE TABLE IF NOT EXISTS login_logs (
  id TEXT PRIMARY KEY,
  phone_attempted TEXT NOT NULL,
  user_id TEXT,
  user_type TEXT,
  result TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_logs_created ON login_logs(created_at DESC);

CREATE TABLE IF NOT EXISTS admin_action_logs (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_user_id TEXT,
  target_name TEXT,
  created_at TEXT NOT NULL,
  details TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS bulk_previews (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('TEACHERS', 'STUDENTS', 'MARKS')),
  created_by TEXT NOT NULL,
  payload TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_limits (
  ip TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (ip, window_start)
);
