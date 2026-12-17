CREATE TABLE IF NOT EXISTS student_contact_details (
  student_id TEXT PRIMARY KEY REFERENCES students(id),
  address TEXT,
  emergency_contact TEXT,
  email TEXT,
  updated_at TEXT NOT NULL
);
