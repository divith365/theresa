ALTER TABLE student_fee_receipts ADD COLUMN paid_amount REAL CHECK (paid_amount > 0);
