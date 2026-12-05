ALTER TABLE student_fee_receipts ADD COLUMN hostel_allocations TEXT CHECK (hostel_allocations IS NULL OR json_valid(hostel_allocations));
ALTER TABLE student_fee_receipts ADD COLUMN official_number INTEGER CHECK (official_number BETWEEN 1 AND 999999999);
ALTER TABLE student_fee_receipts ADD COLUMN issued_at TEXT;

-- Retain issued numbers after a correction, rejection, or deletion so they cannot be reused.
CREATE TABLE fee_receipt_numbers (
  number INTEGER PRIMARY KEY CHECK (number BETWEEN 1 AND 999999999),
  issued_at TEXT NOT NULL
);

CREATE TRIGGER register_official_fee_receipt_number
AFTER UPDATE OF official_number ON student_fee_receipts
WHEN NEW.official_number IS NOT NULL AND NEW.official_number IS NOT OLD.official_number
BEGIN
  INSERT INTO fee_receipt_numbers (number, issued_at) VALUES (NEW.official_number, NEW.issued_at);
END;

CREATE TRIGGER audit_official_fee_receipt_review
AFTER UPDATE OF reviewed_at ON student_fee_receipts
WHEN NEW.reviewed_at IS NOT OLD.reviewed_at AND NEW.reviewed_by IS NOT NULL
BEGIN
  INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details)
  SELECT 'aal-' || lower(hex(randomblob(16))), NEW.reviewed_by,
         CASE NEW.status WHEN 'RECEIVED' THEN 'FEE_RECEIPT_RECEIVED' ELSE 'FEE_RECEIPT_REJECTED' END,
         NEW.user_id, s.roll_number || ' ' || s.name, NEW.reviewed_at,
         json_object('receiptId', NEW.id, 'feeType', NEW.fee_type, 'receivedAmount', NEW.received_amount,
           'balanceAmount', NEW.balance_amount, 'receivedDate', NEW.received_date, 'officialReceiptNumber', NEW.official_number)
  FROM students s WHERE s.id = NEW.student_id;
END;

CREATE TABLE hostel_fee_targets (
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  component TEXT NOT NULL CHECK (component IN ('ACCOMMODATION', 'FOOD')),
  monthly_fee REAL NOT NULL CHECK (monthly_fee >= 0),
  PRIMARY KEY (student_id, component)
);
