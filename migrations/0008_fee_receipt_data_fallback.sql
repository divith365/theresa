-- Add D1 inline fallback column for receipt files when R2 is unavailable
ALTER TABLE student_fee_receipts ADD COLUMN receipt_data TEXT;
