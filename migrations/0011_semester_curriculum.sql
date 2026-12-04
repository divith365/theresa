ALTER TABLE students ADD COLUMN semester INTEGER NOT NULL DEFAULT 1 CHECK (semester BETWEEN 1 AND 8);
ALTER TABLE subjects ADD COLUMN semester INTEGER NOT NULL DEFAULT 1 CHECK (semester BETWEEN 1 AND 8);
ALTER TABLE subjects ADD COLUMN max_marks REAL CHECK (max_marks > 0);

CREATE INDEX idx_students_semester ON students(semester);
CREATE UNIQUE INDEX idx_subjects_curriculum ON subjects(program, semester, name COLLATE NOCASE);

CREATE TRIGGER marks_subject_limit_insert BEFORE INSERT ON marks
WHEN NEW.marks_obtained > (SELECT max_marks FROM subjects WHERE id = NEW.subject_id)
BEGIN
  SELECT RAISE(ABORT, 'Marks exceed the configured subject maximum');
END;

CREATE TRIGGER marks_subject_limit_update BEFORE UPDATE OF marks_obtained, subject_id ON marks
WHEN NEW.marks_obtained > (SELECT max_marks FROM subjects WHERE id = NEW.subject_id)
BEGIN
  SELECT RAISE(ABORT, 'Marks exceed the configured subject maximum');
END;

CREATE TRIGGER subject_limit_existing_marks BEFORE UPDATE OF max_marks ON subjects
WHEN EXISTS (SELECT 1 FROM marks WHERE subject_id = OLD.id AND marks_obtained > NEW.max_marks)
BEGIN
  SELECT RAISE(ABORT, 'Configured maximum is below existing marks');
END;
