ALTER TABLE students ADD COLUMN photo_url TEXT;

CREATE TABLE student_photos (
  student_id TEXT PRIMARY KEY REFERENCES students(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  data_base64 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
