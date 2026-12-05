ALTER TABLE student_fee_receipts
ADD COLUMN semester_at_submission INTEGER CHECK (semester_at_submission BETWEEN 1 AND 8);

-- Recover the semester from the next recorded move wherever its history is available.
UPDATE student_fee_receipts AS receipt
SET semester_at_submission = COALESCE(
  (
    SELECT CASE WHEN receipt.college_year IS NULL
      OR (CAST(json_extract(log.details, '$.fromSemester') AS INTEGER) + 1) / 2 = receipt.college_year
      THEN CAST(json_extract(log.details, '$.fromSemester') AS INTEGER) END
    FROM admin_action_logs AS log
    WHERE log.action = 'STUDENT_SEMESTER_CHANGED'
      AND log.target_user_id = receipt.user_id
      AND log.created_at > receipt.created_at
      AND json_extract(log.details, '$.fromSemester') BETWEEN 1 AND 8
    ORDER BY log.created_at, log.id
    LIMIT 1
  ),
  (
    SELECT semester FROM students
    WHERE id = receipt.student_id AND (receipt.college_year IS NULL OR year = receipt.college_year)
  )
);

CREATE TRIGGER set_fee_receipt_semester
AFTER INSERT ON student_fee_receipts
WHEN NEW.semester_at_submission IS NULL
BEGIN
  UPDATE student_fee_receipts
  SET semester_at_submission = (SELECT semester FROM students WHERE id = NEW.student_id)
  WHERE id = NEW.id;
END;
