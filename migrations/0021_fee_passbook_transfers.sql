CREATE TABLE fee_passbook_transfers (
  operation_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  source_account TEXT NOT NULL CHECK (source_account IN ('COLLEGE', 'ACCOMMODATION', 'FOOD')),
  target_account TEXT NOT NULL CHECK (target_account IN ('COLLEGE', 'ACCOMMODATION', 'FOOD')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  reason TEXT NOT NULL,
  transferred_at TEXT NOT NULL,
  transferred_by TEXT NOT NULL,
  PRIMARY KEY (student_id, operation_id),
  CHECK (source_account <> target_account)
);

DROP VIEW fee_passbook_entries;
CREATE VIEW fee_passbook_entries AS
SELECT operation_id || ':' || student_id AS id, student_id, account, kind,
  CASE WHEN kind = 'CREDIT' THEN -amount_paise ELSE amount_paise END AS amount_paise,
  posted_at AS posted_at, reason, period, NULL AS receipt_id, NULL AS receipt_number, 0 AS historical,
  NULL AS related_account
FROM fee_passbook_postings
UNION ALL
SELECT id, student_id, COALESCE(passbook_account, 'COLLEGE'), 'PAYMENT',
  -CAST(ROUND(received_amount * 100) AS INTEGER),
  COALESCE(reviewed_at, created_at), 'Payment received', NULL, id, official_number, passbook_historical,
  NULL AS related_account
FROM student_fee_receipts
WHERE status = 'RECEIVED' AND received_amount > 0 AND (fee_type = 'COLLEGE' OR passbook_account IS NOT NULL)
UNION ALL
SELECT r.id || ':' || j.key, r.student_id, json_extract(j.value, '$.component'), 'PAYMENT',
  -CAST(ROUND(json_extract(j.value, '$.amount') * 100) AS INTEGER),
  COALESCE(r.reviewed_at, r.created_at), 'Payment received', NULL, r.id, r.official_number, r.passbook_historical,
  NULL AS related_account
FROM student_fee_receipts r, json_each(r.hostel_allocations) j
WHERE r.status = 'RECEIVED' AND r.received_amount > 0 AND r.fee_type = 'HOSTEL' AND r.passbook_account IS NULL
  AND json_extract(j.value, '$.component') IN ('ACCOMMODATION', 'FOOD')
UNION ALL
SELECT operation_id || ':' || student_id || ':OUT', student_id, source_account, 'TRANSFER_OUT',
  amount_paise, transferred_at, reason, NULL, NULL, NULL, 0, target_account
FROM fee_passbook_transfers
UNION ALL
SELECT operation_id || ':' || student_id || ':IN', student_id, target_account, 'TRANSFER_IN',
  -amount_paise, transferred_at, reason, NULL, NULL, NULL, 0, source_account
FROM fee_passbook_transfers;
