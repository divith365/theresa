CREATE TABLE marks_scope_revisions (
  semester INTEGER NOT NULL,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  PRIMARY KEY (semester, exam_id)
);

CREATE TABLE marks_versions (
  id TEXT PRIMARY KEY NOT NULL,
  semester INTEGER NOT NULL,
  exam_id TEXT NOT NULL REFERENCES exams(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  scope TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('BASELINE', 'UPLOAD', 'UNDO', 'RESTORE', 'CHECKPOINT')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (semester, exam_id, version)
);

CREATE TABLE marks_version_cells (
  version_id TEXT NOT NULL REFERENCES marks_versions(id) ON DELETE CASCADE,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL REFERENCES subjects(id) ON DELETE CASCADE,
  score REAL,
  absent INTEGER NOT NULL,
  PRIMARY KEY (version_id, student_id, subject_id)
);
CREATE INDEX idx_marks_version_student ON marks_version_cells(student_id);
CREATE INDEX idx_marks_version_subject ON marks_version_cells(subject_id);

ALTER TABLE marks_change_log ADD COLUMN version_restore_id TEXT;
CREATE INDEX idx_mcl_version_restore ON marks_change_log(version_restore_id) WHERE version_restore_id IS NOT NULL;

CREATE TRIGGER marks_revision_insert AFTER INSERT ON marks
BEGIN
  INSERT INTO marks_scope_revisions (semester, exam_id, revision)
    SELECT semester, NEW.exam_id, 1 FROM subjects WHERE id = NEW.subject_id
    ON CONFLICT (semester, exam_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER marks_revision_update AFTER UPDATE OF marks_obtained, is_absent ON marks
WHEN NEW.marks_obtained IS NOT OLD.marks_obtained OR NEW.is_absent != OLD.is_absent
BEGIN
  INSERT INTO marks_scope_revisions (semester, exam_id, revision)
    SELECT semester, NEW.exam_id, 1 FROM subjects WHERE id = NEW.subject_id
    ON CONFLICT (semester, exam_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER marks_revision_delete AFTER DELETE ON marks
BEGIN
  INSERT INTO marks_scope_revisions (semester, exam_id, revision)
    SELECT semester, OLD.exam_id, 1 FROM subjects WHERE id = OLD.subject_id
    ON CONFLICT (semester, exam_id) DO UPDATE SET revision = revision + 1;
END;

CREATE TRIGGER marks_version_snapshot AFTER INSERT ON marks_versions
BEGIN
  INSERT INTO marks_version_cells (version_id, student_id, subject_id, score, absent)
  SELECT NEW.id, m.student_id, m.subject_id, m.marks_obtained, m.is_absent
  FROM marks m
  JOIN subjects sb ON sb.id = m.subject_id AND sb.semester = NEW.semester
  JOIN students st ON st.id = m.student_id AND st.semester = NEW.semester
  JOIN users u ON u.id = st.user_id AND u.is_active = 1
  WHERE m.exam_id = NEW.exam_id AND (m.marks_obtained IS NOT NULL OR m.is_absent = 1);
END;
