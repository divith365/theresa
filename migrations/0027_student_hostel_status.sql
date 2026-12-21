CREATE TABLE student_hostel_status (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  effective_month TEXT NOT NULL CHECK (effective_month GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]'
    AND substr(effective_month, 6, 2) BETWEEN '01' AND '12'),
  day_scholar INTEGER NOT NULL CHECK (day_scholar IN (0, 1)),
  PRIMARY KEY (student_id, effective_month)
);
