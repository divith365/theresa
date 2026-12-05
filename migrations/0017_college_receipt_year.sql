ALTER TABLE student_fee_receipts ADD COLUMN college_year INTEGER CHECK (college_year BETWEEN 1 AND 4);

-- Use the first recorded move after submission to recover the student's year at that time.
UPDATE student_fee_receipts AS receipt
SET college_year = COALESCE(
  (
    SELECT (CAST(json_extract(log.details, '$.fromSemester') AS INTEGER) + 1) / 2
    FROM admin_action_logs AS log
    WHERE log.action = 'STUDENT_SEMESTER_CHANGED'
      AND log.target_user_id = receipt.user_id
      AND log.created_at > receipt.created_at
      AND json_extract(log.details, '$.fromSemester') BETWEEN 1 AND 8
    ORDER BY log.created_at, log.id
    LIMIT 1
  ),
  (SELECT year FROM students WHERE id = receipt.student_id)
)
WHERE receipt.fee_type = 'COLLEGE';

CREATE TRIGGER set_college_fee_receipt_year
AFTER INSERT ON student_fee_receipts
WHEN NEW.fee_type = 'COLLEGE' AND NEW.college_year IS NULL
BEGIN
  UPDATE student_fee_receipts
  SET college_year = (SELECT year FROM students WHERE id = NEW.student_id)
  WHERE id = NEW.id;
END;
