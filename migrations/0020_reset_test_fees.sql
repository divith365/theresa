-- One-time cutover. The college confirmed that the existing fee data is test data.
INSERT OR IGNORE INTO account_attachment_cleanup (object_key)
SELECT receipt_r2_key FROM student_fee_receipts WHERE receipt_r2_key <> '';

DELETE FROM fee_passbook_postings;
DELETE FROM student_fee_receipts;
DELETE FROM fee_receipt_numbers;
DELETE FROM student_fee_targets;
DELETE FROM hostel_fee_targets;
DELETE FROM student_activity_logs WHERE category = 'FEE';
DELETE FROM admin_action_logs WHERE action GLOB 'FEE_*';
DELETE FROM app_settings WHERE key = 'official_receipt_start' OR key GLOB 'fee_default_*';
