CREATE TABLE scheduled_greetings (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  audience TEXT NOT NULL CHECK (audience IN ('STUDENT', 'TEACHER', 'BOTH')),
  starts_on TEXT NOT NULL,
  ends_on TEXT NOT NULL CHECK (ends_on >= starts_on),
  animate INTEGER NOT NULL CHECK (animate IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE INDEX scheduled_greetings_dates ON scheduled_greetings (ends_on, starts_on);
