ALTER TABLE student_fee_receipts ADD COLUMN passbook_account TEXT
  CHECK (passbook_account IN ('COLLEGE', 'ACCOMMODATION', 'FOOD'));
ALTER TABLE student_fee_receipts ADD COLUMN passbook_historical INTEGER NOT NULL DEFAULT 0
  CHECK (passbook_historical IN (0, 1));

-- Existing approved receipts are proof of historical collections, not of unused credit.
UPDATE student_fee_receipts SET passbook_historical = 1 WHERE status = 'RECEIVED';

CREATE TABLE fee_passbook_postings (
  operation_id TEXT NOT NULL,
  student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  account TEXT NOT NULL CHECK (account IN ('COLLEGE', 'ACCOMMODATION', 'FOOD')),
  kind TEXT NOT NULL CHECK (kind IN ('BILL', 'CHARGE', 'CREDIT', 'REFUND')),
  amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
  period TEXT,
  reason TEXT NOT NULL,
  posted_at TEXT NOT NULL,
  posted_by TEXT NOT NULL,
  PRIMARY KEY (student_id, operation_id),
  CHECK ((kind = 'BILL' AND period IS NOT NULL) OR (kind <> 'BILL' AND period IS NULL))
);

CREATE UNIQUE INDEX fee_passbook_bill_period ON fee_passbook_postings(student_id, account, period)
  WHERE kind = 'BILL';

-- Approved receipts supply payment entries directly, so retries cannot credit a payment twice.
-- Older combined receipts retain the amounts allocated to their two hostel accounts.
CREATE VIEW fee_passbook_entries AS
SELECT operation_id || ':' || student_id AS id, student_id, account, kind,
  CASE WHEN kind = 'CREDIT' THEN -amount_paise ELSE amount_paise END AS amount_paise,
  posted_at AS posted_at, reason, period, NULL AS receipt_id, NULL AS receipt_number, 0 AS historical
FROM fee_passbook_postings
UNION ALL
SELECT id, student_id, COALESCE(passbook_account, 'COLLEGE'), 'PAYMENT',
  -CAST(ROUND(received_amount * 100) AS INTEGER),
  COALESCE(reviewed_at, created_at), 'Payment received', NULL, id, official_number, passbook_historical
FROM student_fee_receipts
WHERE status = 'RECEIVED' AND received_amount > 0 AND (fee_type = 'COLLEGE' OR passbook_account IS NOT NULL)
UNION ALL
SELECT r.id || ':' || j.key, r.student_id, json_extract(j.value, '$.component'), 'PAYMENT',
  -CAST(ROUND(json_extract(j.value, '$.amount') * 100) AS INTEGER),
  COALESCE(r.reviewed_at, r.created_at), 'Payment received', NULL, r.id, r.official_number, r.passbook_historical
FROM student_fee_receipts r, json_each(r.hostel_allocations) j
WHERE r.status = 'RECEIVED' AND r.received_amount > 0 AND r.fee_type = 'HOSTEL' AND r.passbook_account IS NULL
  AND json_extract(j.value, '$.component') IN ('ACCOMMODATION', 'FOOD');
