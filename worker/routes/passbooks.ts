import { FEE_ACCOUNTS, type FeeAccount, type PassbookEntry, type PassbookPostingKind, type PassbookStudent, type StudentPassbook } from '../../shared/feePassbook';
import { parseFeeAmount } from '../../shared/feeAmounts';
import { isBillingMonth } from '../../shared/studentHostelStatus';
import { json, readJson } from '../helpers';
import { HttpError, uid, type Env } from '../types';
import { getAppModuleSettings } from '../settings';
import { currentBillingMonthSql, dayScholarFor } from '../studentHostelStatus';

const STUDENT_FIELDS = 's.id, s.name, s.roll_number AS rollNumber, s.registration_number AS registrationNumber, u.phone AS phone, s.semester';
const ACTIVE_STUDENTS = 'FROM students s JOIN users u ON u.id = s.user_id AND u.is_active = 1';
const ENTRY_FIELDS = `e.id AS entryId, e.account, e.kind, e.amount_paise AS amountPaise, e.posted_at AS date,
  e.reason, e.period, e.receipt_id AS receiptId, e.receipt_number AS receiptNumber, e.historical, e.related_account AS relatedAccount,
  r.student_comment AS studentNote, CASE WHEN e.kind = 'PAYMENT' THEN r.admin_comment ELSE e.reason END AS adminNote`;
type EntryRow = Omit<PassbookEntry, 'id' | 'historical'> & { entryId: string; historical: number };
function mapEntry({ entryId, historical, ...fields }: EntryRow): PassbookEntry {
  return { ...fields, id: entryId, historical: Boolean(historical) };
}

export function isFeeAccount(value: unknown): value is FeeAccount {
  return typeof value === 'string' && FEE_ACCOUNTS.includes(value as FeeAccount);
}

export async function getPassbook(db: D1Database, studentId: string) {
  const { results } = await db.prepare(
    `SELECT ${ENTRY_FIELDS} FROM fee_passbook_entries e
    LEFT JOIN student_fee_receipts r ON r.id = e.receipt_id
    WHERE e.student_id = ? ORDER BY e.posted_at, e.id`
  ).bind(studentId).all<EntryRow>();
  return results.map(mapEntry);
}

export async function getPassbookReport(db: D1Database, semester: string): Promise<StudentPassbook[]> {
  if (semester !== 'ALL' && !/^[1-8]$/.test(semester)) throw new HttpError(400, 'Choose a valid semester.');
  const { activeSemesters } = await getAppModuleSettings(db);
  if (semester !== 'ALL' && !activeSemesters.includes(Number(semester))) {
    throw new HttpError(400, `Semester ${semester} is disabled for fee reports.`);
  }
  const { results } = await db.prepare(`SELECT ${STUDENT_FIELDS}, ${ENTRY_FIELDS} ${ACTIVE_STUDENTS}
    LEFT JOIN fee_passbook_entries e ON e.student_id = s.id
    LEFT JOIN student_fee_receipts r ON r.id = e.receipt_id
    WHERE s.semester IN (SELECT value FROM json_each(?)) AND (? IS NULL OR s.semester = ?)
    ORDER BY s.semester, s.roll_number, s.id, e.posted_at, e.id`)
    .bind(JSON.stringify(activeSemesters), semester === 'ALL' ? null : Number(semester), Number(semester === 'ALL' ? 0 : semester))
    .all<PassbookStudent & EntryRow>();
  const passbooks = new Map<string, StudentPassbook>();
  for (const { id, name, rollNumber, registrationNumber, phone, semester, ...entry } of results) {
    const passbook = passbooks.get(id) ?? { student: { id, name, rollNumber, registrationNumber, phone, semester }, entries: [] };
    if (entry.entryId) passbook.entries.push(mapEntry(entry));
    passbooks.set(id, passbook);
  }
  return [...passbooks.values()];
}

export async function getPassbookOverview(db: D1Database) {
  const { results } = await db.prepare(`SELECT semester, account,
      COALESCE(SUM(MAX(balance, 0)), 0) AS due, COALESCE(SUM(received), 0) AS received
    FROM (SELECT s.semester, e.account, s.id AS student_id,
        SUM(CASE WHEN e.historical = 0 THEN e.amount_paise ELSE 0 END) AS balance,
        SUM(CASE WHEN e.kind = 'PAYMENT' THEN -e.amount_paise ELSE 0 END) AS received
      FROM fee_passbook_entries e JOIN students s ON s.id = e.student_id
      JOIN users u ON u.id = s.user_id AND u.is_active = 1
      GROUP BY s.semester, e.account, s.id)
    GROUP BY semester, account`).all<{ semester: number; account: FeeAccount; due: number; received: number }>();
  const semesters = Array.from({ length: 8 }, (_, index) => ({
    semester: index + 1,
    accounts: Object.fromEntries(FEE_ACCOUNTS.map((account) => {
      const row = results.find((item) => item.semester === index + 1 && item.account === account);
      return [account, { due: (row?.due ?? 0) / 100, received: (row?.received ?? 0) / 100 }];
    })) as Record<FeeAccount, { due: number; received: number }>,
  }));
  return { semesters };
}

function feePostingAudit(db: D1Database, adminId: string, postedAt: string, posting: {
  operationId: string;
  kind: PassbookPostingKind;
  account: FeeAccount;
  targetAccount?: FeeAccount;
  amountPaise: number;
  reason: string;
  semester: number | null;
  period?: string | null;
  billingMonth?: string;
}) {
  // Run directly after the passbook insert in the same batch. A no-op or retry writes no audit row.
  return db.prepare(`INSERT INTO admin_action_logs (id, admin_id, action, created_at, details)
    SELECT ?, ?, 'FEE_PASSBOOK_POSTED', ?, json_set(?, '$.studentCount', changes())
    WHERE changes() > 0`).bind(uid('aal'), adminId, postedAt, JSON.stringify(posting));
}

async function postAdvanceTransfers(db: D1Database, adminId: string, input: {
  operationId: string;
  sourceAccount: FeeAccount;
  targetAccount: FeeAccount;
  amountPaise: number;
  reason: string;
  studentIds: string[];
  semester: number | null;
  activeSemesters: number[];
}) {
  const postedAt = new Date().toISOString();
  const [transfer] = await db.batch([
    db.prepare(`
    WITH selected AS (SELECT value AS id FROM json_each(?)),
    eligible AS (
      SELECT s.id ${ACTIVE_STUDENTS} JOIN selected sel ON sel.id = s.id
      WHERE s.semester IN (SELECT value FROM json_each(?)) AND (? IS NULL OR s.semester = ?)
    ), new_students AS (
      SELECT e.id FROM eligible e WHERE NOT EXISTS (
        SELECT 1 FROM fee_passbook_transfers t WHERE t.student_id = e.id AND t.operation_id = ?
      )
    ), insufficient AS (
      SELECT n.id FROM new_students n WHERE COALESCE((
        SELECT SUM(amount_paise) FROM fee_passbook_entries
        WHERE student_id = n.id AND account = ? AND historical = 0
      ), 0) > -?
    )
    INSERT INTO fee_passbook_transfers
      (operation_id, student_id, source_account, target_account, amount_paise, reason, transferred_at, transferred_by)
    SELECT ?, n.id, ?, ?, ?, ?, ?, ? FROM new_students n
    WHERE (SELECT COUNT(*) FROM eligible) = (SELECT COUNT(*) FROM selected)
      AND NOT EXISTS (SELECT 1 FROM insufficient)
      AND NOT EXISTS (SELECT 1 FROM fee_passbook_transfers WHERE operation_id = ?)
    ON CONFLICT DO NOTHING`)
    .bind(JSON.stringify(input.studentIds), JSON.stringify(input.activeSemesters), input.semester, input.semester,
      input.operationId, input.sourceAccount, input.amountPaise, input.operationId, input.sourceAccount,
      input.targetAccount, input.amountPaise, input.reason, postedAt, adminId, input.operationId),
    feePostingAudit(db, adminId, postedAt, {
      operationId: input.operationId, kind: 'TRANSFER', account: input.sourceAccount, targetAccount: input.targetAccount,
      amountPaise: input.amountPaise, reason: input.reason, semester: input.semester,
    }),
  ]);

  if (transfer.meta.changes) return { posted: transfer.meta.changes, selected: input.studentIds.length };
  const prior = await db.prepare('SELECT COUNT(*) AS total FROM fee_passbook_transfers WHERE operation_id = ?')
    .bind(input.operationId).first<{ total: number }>();
  if (prior?.total) return { posted: 0, selected: input.studentIds.length };

  const eligible = await db.prepare(`SELECT COUNT(*) AS total ${ACTIVE_STUDENTS} JOIN json_each(?) j ON j.value = s.id
    WHERE s.semester IN (SELECT value FROM json_each(?)) AND (? IS NULL OR s.semester = ?)`)
    .bind(JSON.stringify(input.studentIds), JSON.stringify(input.activeSemesters), input.semester, input.semester)
    .first<{ total: number }>();
  if (eligible?.total !== input.studentIds.length) {
    throw new HttpError(409, 'A selected student is inactive, moved semesters, or is in a disabled semester. Refresh the list and try again.');
  }
  const insufficient = await db.prepare(`SELECT COUNT(*) AS total FROM students s
    WHERE s.id IN (SELECT value FROM json_each(?)) AND COALESCE((
      SELECT SUM(amount_paise) FROM fee_passbook_entries
      WHERE student_id = s.id AND account = ? AND historical = 0
    ), 0) > -?`)
    .bind(JSON.stringify(input.studentIds), input.sourceAccount, input.amountPaise).first<{ total: number }>();
  if ((insufficient?.total ?? 0) > 0) {
    throw new HttpError(409, `Every selected student needs at least ${input.amountPaise / 100} in advance credit in ${input.sourceAccount}.`);
  }
  return { posted: 0, selected: input.studentIds.length };
}

export async function handleAdminPassbooks(request: Request, env: Env, adminId: string) {
  const db = env.DB;
  if (request.method === 'GET') {
    const url = new URL(request.url);
    const studentId = url.searchParams.get('studentId');
    if (studentId) {
      const student = await db.prepare(`SELECT ${STUDENT_FIELDS} FROM students s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?`)
        .bind(studentId).first<PassbookStudent>();
      if (!student) throw new HttpError(404, 'Student not found.');
      return json({ student, entries: await getPassbook(db, studentId) }, 200, { 'Cache-Control': 'no-store' });
    }
    const semesterParam = url.searchParams.get('semester') ?? 'ALL';
    const semester = semesterParam === 'ALL' ? null : Number(semesterParam);
    const billingMonth = url.searchParams.get('billingMonth');
    if (billingMonth !== null && !isBillingMonth(billingMonth)) throw new HttpError(400, 'Choose a valid billing month.');
    const { activeSemesters } = await getAppModuleSettings(db);
    if (semester !== null && (!Number.isInteger(semester) || !activeSemesters.includes(semester))) {
      throw new HttpError(400, 'Choose an enabled semester.');
    }
    const { results } = await db.prepare(`SELECT ${STUDENT_FIELDS},
      ${dayScholarFor('s.id', `COALESCE(?, ${currentBillingMonthSql})`)} AS dayScholar ${ACTIVE_STUDENTS}
      WHERE s.semester IN (SELECT value FROM json_each(?)) AND (? IS NULL OR s.semester = ?)
      ORDER BY s.semester, s.roll_number`)
      .bind(billingMonth, JSON.stringify(activeSemesters), semester, semester)
      .all<Omit<PassbookStudent, 'dayScholar'> & { dayScholar: number }>();
    return json(results.map((student) => ({ ...student, dayScholar: student.dayScholar === 1 })), 200, { 'Cache-Control': 'no-store' });
  }

  const body = await readJson<Record<string, unknown>>(request);
  const { account, kind, operationId } = body;
  const semester = body.semester ?? null;
  const amount = parseFeeAmount(body.amount);
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const period = kind === 'BILL' && typeof body.period === 'string' ? body.period.trim() : null;
  if (!isFeeAccount(account) || (kind !== 'BILL' && kind !== 'CHARGE' && kind !== 'CREDIT' && kind !== 'REFUND' && kind !== 'TRANSFER')) {
    throw new HttpError(400, 'Choose a fee account and entry type.');
  }
  const targetAccount = isFeeAccount(body.targetAccount) ? body.targetAccount : undefined;
  if (kind === 'TRANSFER' && (!targetAccount || targetAccount === account)) {
    throw new HttpError(400, 'Choose a different target account for the advance transfer.');
  }
  if (semester !== null && (typeof semester !== 'number' || !Number.isInteger(semester) || semester < 1 || semester > 8)) {
    throw new HttpError(400, 'Choose a valid semester.');
  }
  if (!(amount > 0) || amount > 100_000_000 || !reason || reason.length > 200) {
    throw new HttpError(400, 'Enter a positive amount up to ₹10 crore and a reason of 1 to 200 characters.');
  }
  if (kind === 'BILL' && (!period || (account === 'FOOD' ? !/^\d{4}-(0[1-9]|1[0-2])$/.test(period) : !/^[A-Za-z0-9][A-Za-z0-9-]{0,29}$/.test(period)))) {
    throw new HttpError(400, account === 'FOOD' ? 'Choose the food billing month.' : 'Enter a billing cycle such as 2026-27.');
  }
  if (typeof operationId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(operationId)) {
    throw new HttpError(400, 'Invalid posting ID.');
  }
  if (!Array.isArray(body.studentIds) || !body.studentIds.length ||
      body.studentIds.some((id) => typeof id !== 'string' || id.length > 160)) {
    throw new HttpError(400, 'Select at least one active student.');
  }
  const studentIds = [...new Set(body.studentIds)];
  const checksHostelStatus = account !== 'COLLEGE' && (kind === 'BILL' || (kind === 'CHARGE' && studentIds.length > 1));
  if (checksHostelStatus && body.billingMonth !== undefined && !isBillingMonth(body.billingMonth)) {
    throw new HttpError(400, 'Choose a valid month for hostel billing.');
  }
  const { activeSemesters } = await getAppModuleSettings(db);
  if (semester !== null && !activeSemesters.includes(semester)) {
    throw new HttpError(400, `Semester ${semester} is disabled for fee postings.`);
  }
  const amountPaise = Math.round(amount * 100);
  if (kind === 'TRANSFER') {
    const result = await postAdvanceTransfers(db, adminId, {
      operationId, sourceAccount: account, targetAccount: targetAccount!, amountPaise, reason, studentIds, semester, activeSemesters,
    });
    return json(result, 201);
  }
  // A refund requires existing advance credit for the full selection.
  const postedAt = new Date().toISOString();
  const billingPeriod = period?.toUpperCase() ?? null;
  const billingMonth = checksHostelStatus
    ? isBillingMonth(period) ? period : isBillingMonth(body.billingMonth) ? body.billingMonth
      : new Date(Date.parse(postedAt) + 330 * 60_000).toISOString().slice(0, 7)
    : null;
  const selection = [JSON.stringify(studentIds), JSON.stringify(activeSemesters), semester, billingMonth];
  const scope = `WITH input AS (SELECT ? AS ids, ? AS semesters, ? AS semester, ? AS billing_month),
     selected AS (SELECT value AS id FROM json_each((SELECT ids FROM input))),
     eligible AS (
       SELECT s.id, CASE WHEN input.billing_month IS NULL THEN 0 ELSE ${dayScholarFor('s.id', 'input.billing_month')} END AS day_scholar
       ${ACTIVE_STUDENTS} JOIN selected sel ON sel.id = s.id CROSS JOIN input
       WHERE s.semester IN (SELECT value FROM json_each(input.semesters)) AND (input.semester IS NULL OR s.semester = input.semester)
     )`;
  const [result, , skips] = await db.batch<{ count: number }>([
    db.prepare(`${scope} INSERT INTO fee_passbook_postings (operation_id, student_id, account, kind, amount_paise, period, reason, posted_at, posted_by)
     SELECT ?, e.id, ?, ?, ?, ?, ?, ?, ? FROM eligible e
     WHERE (SELECT COUNT(*) FROM eligible) = (SELECT COUNT(*) FROM selected)
       AND e.day_scholar = 0
       AND NOT EXISTS (SELECT 1 FROM fee_passbook_postings WHERE operation_id = ?)
       AND (? <> 'REFUND' OR NOT EXISTS (
         SELECT 1 FROM eligible r WHERE COALESCE((
           SELECT SUM(amount_paise) FROM fee_passbook_entries WHERE student_id = r.id AND account = ? AND historical = 0
         ), 0) > -?
       ))
     ON CONFLICT DO NOTHING`
    ).bind(...selection, operationId,
      account, kind, amountPaise, billingPeriod, reason, postedAt, adminId, operationId, kind, account, amountPaise),
    feePostingAudit(db, adminId, postedAt, { operationId, kind, account, amountPaise, reason, semester, period: billingPeriod,
      ...(billingMonth && billingMonth !== billingPeriod ? { billingMonth } : {}) }),
    ...(checksHostelStatus ? [db.prepare(`${scope} SELECT COUNT(*) AS count FROM eligible WHERE day_scholar = 1`).bind(...selection)] : []),
  ]);

  if (!result.meta.changes) {
    const prior = await db.prepare('SELECT COUNT(*) AS total FROM fee_passbook_postings WHERE operation_id = ?')
      .bind(operationId).first<{ total: number }>();
    if (!prior?.total) {
      const eligible = await db.prepare(`SELECT COUNT(*) AS total ${ACTIVE_STUDENTS} JOIN json_each(?) j ON j.value = s.id
        WHERE s.semester IN (SELECT value FROM json_each(?)) AND (? IS NULL OR s.semester = ?)`)
        .bind(JSON.stringify(studentIds), JSON.stringify(activeSemesters), semester, semester).first<{ total: number }>();
      if (eligible?.total !== studentIds.length) {
        throw new HttpError(409, semester === null
          ? 'The selection includes an inactive student or a student in a disabled semester. Refresh the list and try again.'
          : 'A selected student became inactive, moved semesters, or is in a disabled semester. Refresh the list and try again.');
      }
      if (kind === 'REFUND') throw new HttpError(409, 'Every selected student needs enough advance credit in this account for the refund.');
    }
  }
  const dayScholarSkipped = skips?.results[0]?.count ?? 0;
  return json({ posted: result.meta.changes ?? 0, selected: studentIds.length,
    ...(dayScholarSkipped ? { dayScholarSkipped } : {}) }, 201);
}
