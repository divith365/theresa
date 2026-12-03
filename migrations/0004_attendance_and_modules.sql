-- Module feature flags + Teacher Geo-Fence & WFH Attendance

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS attendance_locations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  latitude REAL NOT NULL,
  longitude REAL NOT NULL,
  radius_meters INTEGER NOT NULL DEFAULT 150 CHECK (radius_meters >= 20 AND radius_meters <= 5000),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS teacher_attendance (
  id TEXT PRIMARY KEY,
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  attendance_date TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('CAMPUS', 'WFH')),
  punch_in_at TEXT NOT NULL,
  punch_in_lat REAL,
  punch_in_lng REAL,
  punch_in_accuracy REAL,
  punch_in_location_id TEXT REFERENCES attendance_locations(id),
  punch_in_location_name TEXT,
  punch_in_distance_m REAL,
  punch_out_at TEXT,
  punch_out_lat REAL,
  punch_out_lng REAL,
  punch_out_accuracy REAL,
  punch_out_location_id TEXT REFERENCES attendance_locations(id),
  punch_out_location_name TEXT,
  punch_out_distance_m REAL,
  wfh_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(teacher_id, attendance_date)
);

CREATE INDEX IF NOT EXISTS idx_teacher_attendance_date ON teacher_attendance(attendance_date DESC);
CREATE INDEX IF NOT EXISTS idx_teacher_attendance_teacher ON teacher_attendance(teacher_id, attendance_date DESC);
