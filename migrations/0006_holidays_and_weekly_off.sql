-- Yearly College/Govt Holiday List (weekly off stored in app_settings as 'weekly_off_days')

CREATE TABLE IF NOT EXISTS college_holidays (
  id TEXT PRIMARY KEY,
  holiday_date TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'COLLEGE' CHECK (category IN ('GOVT', 'COLLEGE')),
  year INTEGER NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_college_holidays_year_date ON college_holidays(year, holiday_date ASC);
