-- Student Fee Management (College Fee & Monthly Hostel Fee receipts + targets)

CREATE TABLE IF NOT EXISTS student_fee_targets (
  student_id TEXT NOT NULL REFERENCES students(id),
  fee_type TEXT NOT NULL CHECK (fee_type IN ('COLLEGE', 'HOSTEL')),
  total_fee REAL NOT NULL CHECK (total_fee >= 0),
  updated_at TEXT NOT NULL,
  updated_by TEXT REFERENCES users(id),
  PRIMARY KEY (student_id, fee_type)
);

CREATE TABLE IF NOT EXISTS student_fee_receipts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  fee_type TEXT NOT NULL CHECK (fee_type IN ('COLLEGE', 'HOSTEL')),
  hostel_month TEXT,
  payment_date TEXT,
  receipt_url TEXT NOT NULL,
  receipt_r2_key TEXT NOT NULL,
  receipt_type TEXT NOT NULL CHECK (receipt_type IN ('IMAGE', 'PDF')),
  receipt_name TEXT NOT NULL,
  student_comment TEXT,
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'RECEIVED', 'REJECTED')),
  received_amount REAL,
  balance_amount REAL,
  received_date TEXT,
  admin_comment TEXT,
  reviewed_by TEXT REFERENCES users(id),
  reviewed_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_fee_receipts_student ON student_fee_receipts(student_id, fee_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fee_receipts_admin ON student_fee_receipts(fee_type, status, created_at DESC);
