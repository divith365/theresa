import {
  decodeBase64Bytes,
  decodeDataUriBytes,
  MAX_UPLOAD_BYTES,
  type ReceiptInputFile,
  sanitizeFilename,
  serveR2ObjectResponse,
  storeReceiptFileWithFallback,
} from '../files';
import { json, readJson, recordAdminAction, recordStudentActivity, requireAuth } from '../helpers';
import { assertFeeAccess, getAppModuleSettings, upsertAppSetting } from '../settings';
import { type AttachmentType, type Env, type UserType, HttpError, uid } from '../types';
import { parseFeeAmount } from '../../shared/feeAmounts';
import { FEE_ACCOUNT_LABELS, type FeeAccount } from '../../shared/feePassbook';
import { getPassbook, getPassbookOverview, getPassbookReport, handleAdminPassbooks, isFeeAccount } from './passbooks';
import { cleanDeletedAttachments } from './accounts';
import {
  DEFAULT_RECEIPT_START, MAX_RECEIPT_NUMBER,
  parseHostelAllocations, parseReceiptNumber, readHostelAllocations,
  type HostelAllocation, type HostelComponent,
} from '../../shared/hostelFees';

export type FeeType = 'COLLEGE' | 'HOSTEL';
export type FeeReceiptStatus = 'PENDING' | 'RECEIVED' | 'REJECTED';

const FEE_RECEIPT_COLS = `id, student_id, user_id, fee_type, college_year, hostel_month, payment_date,
  receipt_url, receipt_r2_key, receipt_type, receipt_name, student_comment, paid_amount,
  status, received_amount, balance_amount, received_date, admin_comment,
  reviewed_by, reviewed_at, created_at, updated_at, hostel_allocations, official_number, issued_at, passbook_account`;

const FEE_RECEIPT_R_COLS = `r.id, r.student_id, r.user_id, r.fee_type, r.college_year, r.hostel_month, r.payment_date,
  r.receipt_url, r.receipt_r2_key, r.receipt_type, r.receipt_name, r.student_comment, r.paid_amount,
  r.status, r.received_amount, r.balance_amount, r.received_date, r.admin_comment,
  r.reviewed_by, r.reviewed_at, r.created_at, r.updated_at, r.hostel_allocations, r.official_number, r.issued_at, r.passbook_account`;

interface FeeReceiptDbRow {
  id: string;
  student_id: string;
  user_id: string;
  fee_type: FeeType;
  college_year: number | null;
  hostel_month: string | null;
  payment_date: string | null;
  receipt_url: string;
  receipt_r2_key: string;
  receipt_type: AttachmentType;
  receipt_name: string;
  student_comment: string | null;
  paid_amount: number | null;
  status: FeeReceiptStatus;
  received_amount: number | null;
  balance_amount: number | null;
  received_date: string | null;
  admin_comment: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
  updated_at: string;
  hostel_allocations: string | null;
  official_number: number | null;
  issued_at: string | null;
  passbook_account: FeeAccount | null;
}

function mapFeeReceipt(r: FeeReceiptDbRow) {
  return {
    id: r.id,
    studentId: r.student_id,
    userId: r.user_id,
    feeType: r.fee_type,
    account: r.passbook_account ?? (r.fee_type === 'COLLEGE' ? 'COLLEGE' : null),
    collegeYear: r.college_year,
    hostelMonth: r.hostel_month,
    paymentDate: r.payment_date,
    receiptUrl: r.receipt_url,
    receiptType: r.receipt_type,
    receiptName: r.receipt_name,
    studentComment: r.student_comment,
    paidAmount: r.paid_amount,
    status: r.status,
    receivedAmount: r.received_amount,
    balanceAmount: r.balance_amount,
    receivedDate: r.received_date,
    adminComment: r.admin_comment,
    reviewedBy: r.reviewed_by,
    reviewedAt: r.reviewed_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    hostelAllocations: readHostelAllocations(r.hostel_allocations),
    officialReceiptNumber: r.status === 'RECEIVED' ? r.official_number : null,
    issuedAt: r.status === 'RECEIVED' ? r.issued_at : null,
    canRemoveSubmission: r.status !== 'RECEIVED' && r.official_number == null,
  };
}

const receiptStartSql = `COALESCE((SELECT CAST(value AS INTEGER) FROM app_settings WHERE key = 'official_receipt_start'), ${DEFAULT_RECEIPT_START})`;
const nextReceiptNumberSql = `MAX(${receiptStartSql}, COALESCE((SELECT MAX(number) + 1 FROM fee_receipt_numbers), 1))`;

function validatedAllocations(value: unknown, total: number | null): HostelAllocation[] {
  try {
    return parseHostelAllocations(value, total);
  } catch (error) {
    throw new HttpError(400, error instanceof Error ? error.message : 'Invalid hostel allocations.');
  }
}

function validateDateOpt(raw: string | undefined | null, label: string): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new HttpError(400, `${label} must be in YYYY-MM-DD format.`);
  }
  return trimmed;
}

function buildReceiptDownloadName(info: {
  rollNumber: string;
  studentName: string;
  studentSemester: number;
  feeType: FeeType;
  hostelMonth: string | null;
  receivedDate: string | null;
  paymentDate: string | null;
  createdAt: string;
  receiptName: string;
  receiptType: AttachmentType;
}): string {
  const extMatch = info.receiptName.match(/(\.[a-zA-Z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : info.receiptType === 'PDF' ? '.pdf' : '.webp';
  const cleanId = sanitizeFilename(info.rollNumber).replace(/\s+/g, '_');
  const cleanName = sanitizeFilename(info.studentName).replace(/\s+/g, '_');
  const cleanClass = `BSc-Sem${info.studentSemester}`;
  const feeTag =
    info.feeType === 'HOSTEL' && info.hostelMonth
      ? `HOSTEL-${info.hostelMonth}`
      : info.feeType;
  const dateTag = info.receivedDate || info.paymentDate || info.createdAt.slice(0, 10);
  return `${cleanId}-${cleanName}-${cleanClass}-${feeTag}-${dateTag}${ext}`;
}

export interface StudentFeeSummaryBrief {
  collegeTotalFee: number | null;
  collegeReceived: number;
  collegePending: number | null;
  hostelMonthlyFee: number | null;
  hostelRates: Record<HostelComponent, number | null>;
  hostelReceived: number;
  hostelAccounts: Record<HostelComponent, { received: number; pending: number }>;
  pendingReceiptCount: number;
}

export async function getStudentFeeSummariesMap(
  db: D1Database,
  students: Array<{ id: string; year: number }>
): Promise<Map<string, StudentFeeSummaryBrief>> {
  const result = new Map<string, StudentFeeSummaryBrief>();
  if (students.length === 0) return result;

  const ids = JSON.stringify(students.map((student) => student.id));
  const [entries, pending] = await Promise.all([
    db.prepare(`SELECT student_id, account, SUM(CASE WHEN historical = 0 THEN amount_paise ELSE 0 END) AS balance,
      SUM(CASE WHEN kind = 'PAYMENT' THEN -amount_paise ELSE 0 END) AS received,
      SUM(CASE WHEN kind IN ('BILL', 'CHARGE') THEN amount_paise ELSE 0 END) AS charges
      FROM fee_passbook_entries WHERE student_id IN (SELECT value FROM json_each(?))
      GROUP BY student_id, account`).bind(ids)
      .all<{ student_id: string; account: FeeAccount; balance: number; received: number; charges: number }>(),
    db.prepare(`SELECT student_id, COUNT(*) AS total FROM student_fee_receipts
      WHERE status = 'PENDING' AND student_id IN (SELECT value FROM json_each(?))
      GROUP BY student_id`).bind(ids).all<{ student_id: string; total: number }>(),
  ]);
  const pendingByStudent = new Map(pending.results.map((row) => [row.student_id, row.total]));
  const byAccount = new Map(entries.results.map((row) => [`${row.student_id}:${row.account}`, row]));
  for (const student of students) {
    const college = byAccount.get(`${student.id}:COLLEGE`);
    const accommodation = byAccount.get(`${student.id}:ACCOMMODATION`);
    const food = byAccount.get(`${student.id}:FOOD`);
    result.set(student.id, {
      collegeTotalFee: college ? college.charges / 100 : null,
      collegeReceived: (college?.received ?? 0) / 100,
      collegePending: Math.max(0, college?.balance ?? 0) / 100,
      hostelMonthlyFee: null,
      hostelRates: { ACCOMMODATION: null, FOOD: null },
      hostelReceived: ((accommodation?.received ?? 0) + (food?.received ?? 0)) / 100,
      hostelAccounts: {
        ACCOMMODATION: { received: (accommodation?.received ?? 0) / 100, pending: Math.max(0, accommodation?.balance ?? 0) / 100 },
        FOOD: { received: (food?.received ?? 0) / 100, pending: Math.max(0, food?.balance ?? 0) / 100 },
      },
      pendingReceiptCount: pendingByStudent.get(student.id) ?? 0,
    });
  }
  return result;
}

async function requireFeeAccess(request: Request, env: Env, roles: UserType[]) {
  const user = await requireAuth(request, env, roles);
  assertFeeAccess(await getAppModuleSettings(env.DB), user.userType);
  return user;
}

export async function handleFeeRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env,
  ctx?: Pick<ExecutionContext, 'waitUntil'>,
): Promise<Response | null> {
  if (path === '/api/v1/fees/pdf-download-log' && method === 'POST') {
    const user = await requireFeeAccess(request, env, ['ADMIN', 'STUDENT']);
    const body = await readJson<{ document?: unknown; studentId?: unknown; semester?: unknown; account?: unknown; count?: unknown }>(request);
    const allowedDocuments = new Set(['STUDENT_PASSBOOK', 'OFFICIAL_RECEIPT', 'RECEIPT_WITH_PROOF', 'PASSBOOK_REPORT', 'OUTSTANDING_DUES', 'NO_DUES_REPORT']);
    if (typeof body.document !== 'string' || !allowedDocuments.has(body.document)) {
      throw new HttpError(400, 'Choose a valid PDF document.');
    }
    const details = {
      document: body.document,
      semester: typeof body.semester === 'string' || typeof body.semester === 'number' ? String(body.semester).slice(0, 20) : undefined,
      account: typeof body.account === 'string' ? body.account.slice(0, 30) : undefined,
      count: typeof body.count === 'number' && Number.isInteger(body.count) ? Math.max(0, Math.min(body.count, 10000)) : undefined,
    };
    if (user.userType === 'STUDENT') {
      const student = await env.DB.prepare('SELECT id FROM students WHERE user_id = ?').bind(user.id).first<{ id: string }>();
      if (!student) throw new HttpError(404, 'Student profile not found.');
      await recordStudentActivity(env.DB, {
        studentId: student.id, actorUserId: user.id, actorName: user.name, actorRole: user.userType,
        category: 'FEE', action: `${body.document}_PDF_DOWNLOADED`, summary: `Downloaded ${body.document.replaceAll('_', ' ').toLowerCase()} PDF`, details,
      });
    } else {
      let targetUserId: string | null = null;
      let targetName: string | null = null;
      if (typeof body.studentId === 'string' && body.studentId.length <= 80) {
        const target = await env.DB.prepare('SELECT s.name, s.user_id FROM students s WHERE s.id = ?').bind(body.studentId)
          .first<{ name: string; user_id: string }>();
        if (!target) throw new HttpError(404, 'Student not found.');
        targetUserId = target.user_id;
        targetName = target.name;
      }
      await recordAdminAction(env.DB, user.id, `${body.document}_PDF_DOWNLOADED`, targetUserId, targetName, details);
    }
    return json({ ok: true });
  }
  if (path === '/api/v1/admin/passbooks' && (method === 'GET' || method === 'POST')) {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    return handleAdminPassbooks(request, env, admin.id);
  }
  if (path === '/api/v1/admin/passbooks/payment-record' && method === 'GET') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const { searchParams } = new URL(request.url);
    const studentId = searchParams.get('studentId');
    if (!studentId) throw new HttpError(400, 'Choose a student.');
    const from = validateDateOpt(searchParams.get('from'), 'Start date');
    const to = validateDateOpt(searchParams.get('to'), 'End date');
    const validDay = (value: string) => {
      const parsed = new Date(`${value}T00:00:00Z`);
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if ((from || to) && (!from || !to || !validDay(from) || !validDay(to) || from > to)) {
      throw new HttpError(400, 'Choose a valid payment date range.');
    }
    const db = env.DB;
    const student = await db.prepare(`SELECT id, user_id, name, roll_number AS rollNumber,
      registration_number AS registrationNumber, semester FROM students WHERE id = ?`)
      .bind(studentId).first<{ id: string; user_id: string; name: string; rollNumber: string; registrationNumber: string | null; semester: number }>();
    if (!student) throw new HttpError(404, 'Student not found.');
    const [receipts, entries] = await Promise.all([
      db.prepare(`SELECT ${FEE_RECEIPT_COLS}, semester_at_submission,
        COALESCE(payment_date, date(created_at, '+330 minutes')) AS record_date
        FROM student_fee_receipts WHERE student_id = ?
          AND (? IS NULL OR COALESCE(payment_date, date(created_at, '+330 minutes')) BETWEEN ? AND ?)
        ORDER BY record_date, created_at, id`)
        .bind(student.id, from, from, to).all<FeeReceiptDbRow & { semester_at_submission: number | null; record_date: string }>(),
      getPassbook(db, student.id),
    ]);
    const items = receipts.results.map((row) => ({
      ...mapFeeReceipt(row), semesterAtSubmission: row.semester_at_submission, recordDate: row.record_date,
    }));
    const { user_id: studentUserId, ...profile } = student;
    if (items.length) await recordAdminAction(db, admin.id, 'FEE_PAYMENT_RECORD_REQUESTED', studentUserId, student.name,
      { from, to, count: items.length });
    return json({ student: profile, items, entries }, 200, { 'Cache-Control': 'no-store' });
  }
  if (path === '/api/v1/admin/passbooks/overview' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    return json(await getPassbookOverview(env.DB), 200, { 'Cache-Control': 'no-store' });
  }
  if (path === '/api/v1/admin/passbooks/report' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const semester = new URL(request.url).searchParams.get('semester') ?? 'ALL';
    return json(await getPassbookReport(env.DB, semester), 200, { 'Cache-Control': 'no-store' });
  }
  if (path === '/api/v1/admin/passbooks/payments' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const semesterParam = new URL(request.url).searchParams.get('semester') ?? 'ALL';
    const semester = semesterParam === 'ALL' ? null : Number(semesterParam);
    if (semester !== null && (!Number.isInteger(semester) || !(await getAppModuleSettings(env.DB)).activeSemesters.includes(semester))) {
      throw new HttpError(400, 'Choose an enabled semester.');
    }
    ctx?.waitUntil(cleanDeletedAttachments(env, 'fees/*').catch((error) => {
      console.error('Fee attachment cleanup failed:', error);
    }));
    const { results } = await env.DB.prepare(
      `SELECT ${FEE_RECEIPT_R_COLS}, s.name AS student_name, s.roll_number, s.semester AS student_semester,
          s.registration_number, u.phone
       FROM student_fee_receipts r JOIN students s ON s.id = r.student_id
       JOIN users u ON u.id = r.user_id
       WHERE (r.status = 'PENDING'
         OR (r.status = 'RECEIVED' AND r.fee_type = 'HOSTEL' AND r.passbook_account IS NULL
           AND COALESCE(json_array_length(r.hostel_allocations), 0) = 0))
         AND (? IS NULL OR s.semester = ?)
       ORDER BY r.created_at, r.id`
    ).bind(semester, semester)
      .all<FeeReceiptDbRow & { student_name: string; roll_number: string; student_semester: number; registration_number: string | null; phone: string }>();
    return json(results.map((row) => ({ ...mapFeeReceipt(row), studentName: row.student_name,
      rollNumber: row.roll_number, semester: row.student_semester, registrationNumber: row.registration_number, phone: row.phone })),
      200, { 'Cache-Control': 'no-store' });
  }
  const paymentHistory = path === '/api/v1/admin/passbooks/payment-history';
  if ((paymentHistory || path === '/api/v1/admin/passbooks/receipt-history') && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const query = url.searchParams.get('q')?.trim().toLowerCase().slice(0, 100) ?? '';
    const receiptQuery = query.replace(/^(?:receipt\s*#?\s*|#\s*)(?=\d)/, '');
    const semesterParam = url.searchParams.get('semester') ?? 'ALL';
    const semester = semesterParam === 'ALL' ? null : Number(semesterParam);
    const { activeSemesters } = await getAppModuleSettings(env.DB);
    if (semester !== null && (!Number.isInteger(semester) || !activeSemesters.includes(semester))) {
      throw new HttpError(400, 'Choose an enabled semester.');
    }
    const status = paymentHistory ? url.searchParams.get('status') ?? 'ALL' : 'RECEIVED';
    if (!['ALL', 'PENDING', 'RECEIVED', 'REJECTED'].includes(status)) throw new HttpError(400, 'Choose a valid payment status.');
    const conditions: string[] = [];
    const bindings: Array<string | number> = [];
    if (status !== 'ALL') {
      conditions.push('r.status = ?');
      bindings.push(status);
    }
    if (!paymentHistory) {
      conditions.push('r.official_number IS NOT NULL', 's.semester IN (SELECT value FROM json_each(?))');
      bindings.push(JSON.stringify(activeSemesters));
    }
    if (semester !== null) {
      conditions.push(`${paymentHistory ? 'COALESCE(r.semester_at_submission, s.semester)' : 's.semester'} = ?`);
      bindings.push(semester);
    }
    if (query) {
      conditions.push(`(lower(s.name) LIKE ? OR lower(s.roll_number) LIKE ?
        OR lower(COALESCE(s.registration_number, '')) LIKE ? OR u.phone LIKE ? OR CAST(r.official_number AS TEXT) LIKE ?)`);
      bindings.push(...Array<string>(4).fill(`%${query}%`), `%${receiptQuery}%`);
    }
    const from = `FROM student_fee_receipts r
       JOIN students s ON s.id = r.student_id
       JOIN users u ON u.id = r.user_id
       LEFT JOIN users reviewer ON reviewer.id = r.reviewed_by
       ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}`;
    const ordered = `SELECT ${FEE_RECEIPT_R_COLS}, r.semester_at_submission, s.semester AS student_semester, s.name AS student_name,
        s.roll_number, s.registration_number, u.phone,
        CASE WHEN reviewer.is_super_admin = 1 THEN 'Super Admin'
          WHEN reviewer.user_type = 'ADMIN' THEN 'College Admin' END AS reviewer_name
      ${from}
      ORDER BY COALESCE(r.issued_at, r.reviewed_at, r.created_at) DESC, r.id DESC`;
    type HistoryRow = FeeReceiptDbRow & {
        semester_at_submission: number | null;
        student_semester: number;
        student_name: string;
        roll_number: string;
        registration_number: string | null;
        phone: string;
        reviewer_name: string | null;
    };
    const mapHistory = (row: HistoryRow) => ({ ...mapFeeReceipt(row), semester: row.student_semester,
      semesterAtSubmission: row.semester_at_submission,
      studentName: row.student_name, rollNumber: row.roll_number, registrationNumber: row.registration_number,
      phone: row.phone, reviewedByName: row.reviewer_name });
    if (!paymentHistory) {
      const { results } = await env.DB.prepare(ordered).bind(...bindings).all<HistoryRow>();
      return json(results.map(mapHistory), 200, { 'Cache-Control': 'no-store' });
    }
    const requestedPage = Number(url.searchParams.get('page') ?? 1);
    const pageSize = 25;
    const total = (await env.DB.prepare(`SELECT COUNT(*) AS total ${from}`).bind(...bindings).first<{ total: number }>())?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(totalPages, Math.max(1, Number.isSafeInteger(requestedPage) ? requestedPage : 1));
    const { results } = await env.DB.prepare(`${ordered} LIMIT ? OFFSET ?`)
      .bind(...bindings, pageSize, (page - 1) * pageSize).all<HistoryRow>();
    return json({ items: results.map(mapHistory), total, page, pageSize, totalPages }, 200, { 'Cache-Control': 'no-store' });
  }
  if (path === '/api/v1/admin/passbooks/assign-payment' && method === 'POST') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const { receiptId, account } = await readJson<{ receiptId?: string; account?: string }>(request);
    if (typeof receiptId !== 'string' || (account !== 'FOOD' && account !== 'ACCOMMODATION')) {
      throw new HttpError(400, 'Choose the hostel account for this historical payment.');
    }
    const updated = await env.DB.prepare(
      `UPDATE student_fee_receipts SET passbook_account = ?
       WHERE id = ? AND status = 'RECEIVED' AND fee_type = 'HOSTEL' AND passbook_account IS NULL
         AND COALESCE(json_array_length(hostel_allocations), 0) = 0
       RETURNING user_id`
    ).bind(account, receiptId).first<{ user_id: string }>();
    if (!updated) throw new HttpError(409, 'This payment has already been assigned or is unavailable.');
    await recordStudentActivity(env.DB, {
      studentUserId: updated.user_id, actorUserId: admin.id, actorName: admin.name, actorRole: 'ADMIN',
      category: 'FEE', action: 'FEE_RECEIPT_ASSIGNED', summary: `Assigned historical payment to ${FEE_ACCOUNT_LABELS[account]}`,
      details: { receiptId, account },
    }).catch(() => {});
    return json({ ok: true });
  }
  const officialReceiptMatch = path.match(/^\/api\/v1\/fees\/receipts\/([^/]+)\/official$/);
  if (officialReceiptMatch && method === 'GET') {
    const user = await requireFeeAccess(request, env, ['ADMIN', 'STUDENT']);
    const id = decodeURIComponent(officialReceiptMatch[1]);
    const row = await env.DB.prepare(
      `SELECT ${FEE_RECEIPT_R_COLS}, r.semester_at_submission, s.name AS student_name, s.roll_number
       FROM student_fee_receipts r JOIN students s ON s.id = r.student_id
       WHERE r.id = ? AND r.status = 'RECEIVED' AND r.official_number IS NOT NULL
         AND (? = 'ADMIN' OR r.user_id = ?)`
    ).bind(id, user.userType, user.id).first<FeeReceiptDbRow & {
      student_name: string;
      roll_number: string;
      semester_at_submission: number | null;
    }>();
    if (!row) throw new HttpError(404, 'Official receipt not found.');
    const entries = await getPassbook(env.DB, row.student_id);
    return json({ receipt: mapFeeReceipt(row), student: {
      name: row.student_name, rollNumber: row.roll_number, semesterAtSubmission: row.semester_at_submission,
    }, entries },
      200, { 'Cache-Control': 'no-store' });
  }
  // Student: view own fee summary & uploaded receipts
  if (path === '/api/v1/me/fees' && method === 'GET') {
    const user = await requireFeeAccess(request, env, ['STUDENT']);

    const stu = await env.DB.prepare(
      'SELECT id, name, roll_number, registration_number, program, year, semester FROM students WHERE user_id = ?'
    )
      .bind(user.id)
      .first<{ id: string; name: string; roll_number: string; registration_number: string | null; program: string; year: number; semester: number }>();

    if (!stu) throw new HttpError(404, 'Student profile not found.');

    const [receiptRows, entries] = await Promise.all([
      env.DB.prepare(`SELECT ${FEE_RECEIPT_COLS} FROM student_fee_receipts
        WHERE student_id = ? ORDER BY created_at DESC`).bind(stu.id).all<FeeReceiptDbRow>(),
      getPassbook(env.DB, stu.id),
    ]);

    return json({
      student: {
        id: stu.id,
        name: stu.name,
        rollNumber: stu.roll_number,
        registrationNumber: stu.registration_number,
        program: stu.program,
        year: stu.year,
        semester: stu.semester,
      },
      items: receiptRows.results.map(mapFeeReceipt),
      entries,
    }, 200, { 'Cache-Control': 'no-store' });
  }

  // Student: upload fee receipt (multipart form or JSON base64 fallback with WebP/JPEG/PNG image or PDF)
  if (path === '/api/v1/me/fees' && method === 'POST') {
    const user = await requireFeeAccess(request, env, ['STUDENT']);

    const stu = await env.DB.prepare('SELECT id FROM students WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!stu) throw new HttpError(404, 'Student profile not found.');

    const contentType = request.headers.get('Content-Type') || '';
    let feeTypeRaw = '';
    let accountRaw: unknown;
    let paymentDateRaw: string | null = null;
    let studentCommentRaw = '';
    let paidAmountRaw: unknown;
    let submissionId: unknown;
    let file: ReceiptInputFile | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      feeTypeRaw = String(form.get('feeType') ?? '');
      accountRaw = form.get('account');
      paidAmountRaw = form.get('paidAmount');
      submissionId = form.get('submissionId');
      paymentDateRaw =
        typeof form.get('paymentDate') === 'string' ? String(form.get('paymentDate')) : null;
      studentCommentRaw =
        typeof form.get('studentComment') === 'string'
          ? String(form.get('studentComment')).trim()
          : '';
      const rawFile = form.get('file');
      file = rawFile && typeof rawFile !== 'string' && rawFile.size > 0 ? rawFile : null;
    } else if (contentType.includes('application/json')) {
      const body = await readJson<{
        feeType?: string;
        account?: unknown;
        submissionId?: string;
        paymentDate?: string;
        paidAmount?: number;
        studentComment?: string;
        fileName?: string;
        fileBase64?: string;
      }>(request);
      feeTypeRaw = String(body.feeType ?? '');
      accountRaw = body.account;
      paymentDateRaw = typeof body.paymentDate === 'string' ? body.paymentDate : null;
      paidAmountRaw = body.paidAmount;
      submissionId = body.submissionId;
      studentCommentRaw =
        typeof body.studentComment === 'string' ? body.studentComment.trim() : '';

      const rawB64 = typeof body.fileBase64 === 'string' ? body.fileBase64.trim() : '';
      const commaIdx = rawB64.indexOf(',');
      const cleanB64 = rawB64.startsWith('data:') && commaIdx !== -1 ? rawB64.slice(commaIdx + 1) : rawB64;
      if (cleanB64) {
        if (Math.floor((cleanB64.length * 3) / 4) > MAX_UPLOAD_BYTES + 1024) {
          throw new HttpError(400, 'File exceeds the 5 MB size limit.');
        }
        let bytes: Uint8Array;
        try {
          bytes = decodeBase64Bytes(cleanB64);
        } catch {
          throw new HttpError(400, 'Invalid receipt file encoding.');
        }
        if (bytes.byteLength > 0) {
          const buf = new ArrayBuffer(bytes.byteLength);
          new Uint8Array(buf).set(bytes);
          file = {
            name: typeof body.fileName === 'string' && body.fileName.trim() ? body.fileName : 'fee-receipt',
            size: bytes.byteLength,
            arrayBuffer: async () => buf,
          };
        }
      }
    } else {
      throw new HttpError(400, 'Receipt upload must be multipart/form-data or application/json.');
    }

    const account = accountRaw ?? (feeTypeRaw === 'COLLEGE' ? 'COLLEGE' : null);
    if (!isFeeAccount(account)) {
      throw new HttpError(400, 'Choose College Fee, Hostel Accommodation, or Hostel Food. Refresh the portal if these options are missing.');
    }
    const feeType: FeeType = account === 'COLLEGE' ? 'COLLEGE' : 'HOSTEL';

    const paymentDate = validateDateOpt(paymentDateRaw, 'Payment date');
    const paidAmount = paidAmountRaw == null ? null : parseFeeAmount(paidAmountRaw);
    if (paidAmount === null || !(paidAmount > 0)) {
      throw new HttpError(400, 'Enter a paid amount greater than zero, with up to two decimal places.');
    }
    if (!studentCommentRaw || studentCommentRaw.length > 400) {
      throw new HttpError(400, 'Enter a payment note of 1 to 400 characters.');
    }
    const studentComment = studentCommentRaw || null;

    if (!file) {
      throw new HttpError(400, 'Please attach a receipt image or PDF.');
    }

    if (submissionId != null && (typeof submissionId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(submissionId))) {
      throw new HttpError(400, 'Invalid receipt submission ID.');
    }
    const receiptId = submissionId ? `fee-${stu.id}-${submissionId}` : uid('fee');
    if (submissionId) {
      const prior = await env.DB.prepare(`SELECT ${FEE_RECEIPT_COLS} FROM student_fee_receipts WHERE id = ? AND user_id = ?`)
        .bind(receiptId, user.id).first<FeeReceiptDbRow>();
      if (prior) return json(mapFeeReceipt(prior));
    }
    const saved = await storeReceiptFileWithFallback(env, `fees/${stu.id}/${receiptId}/${uid('upload')}`, file);
    const now = new Date().toISOString();
    const receiptUrl = `/api/v1/fees/receipts/${receiptId}/file?v=${Date.now()}`;

    const inserted = await env.DB.prepare(
      `INSERT INTO student_fee_receipts (
        id, student_id, user_id, fee_type, hostel_month, payment_date,
        receipt_url, receipt_r2_key, receipt_data, receipt_type, receipt_name, student_comment, paid_amount,
        status, received_amount, balance_amount, received_date, admin_comment,
        reviewed_by, reviewed_at, created_at, updated_at, passbook_account
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`
    )
      .bind(
        receiptId,
        stu.id,
        user.id,
        feeType,
        null,
        paymentDate,
        receiptUrl,
        saved.r2Key,
        saved.receiptData,
        saved.attachmentType,
        saved.attachmentName,
        studentComment,
        paidAmount,
        now,
        now,
        account
      )
      .run();

    if (!inserted.meta.changes && saved.r2Key && env.ATTACHMENTS) {
      await env.ATTACHMENTS.delete(saved.r2Key).catch(() => {});
    }
    if (inserted.meta.changes) await recordStudentActivity(env.DB, {
      studentId: stu.id,
      studentUserId: user.id,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: 'STUDENT',
      category: 'FEE',
      action: 'FEE_RECEIPT_UPLOADED',
      summary: `Uploaded ${FEE_ACCOUNT_LABELS[account]} payment proof`,
      details: {
        receiptId,
        feeType,
        account,
        paymentDate,
        paidAmount,
        fileName: saved.attachmentName,
      },
    }).catch(() => {});

    const created = await env.DB.prepare(
      `SELECT ${FEE_RECEIPT_COLS}
       FROM student_fee_receipts WHERE id = ?`
    )
      .bind(receiptId)
      .first<FeeReceiptDbRow>();

    return json(created ? mapFeeReceipt(created) : { id: receiptId }, 201);
  }

  // Student: delete own PENDING or REJECTED receipt
  const studentDeleteMatch = path.match(/^\/api\/v1\/me\/fees\/([^/]+)$/);
  if (studentDeleteMatch && method === 'DELETE') {
    const user = await requireFeeAccess(request, env, ['STUDENT']);
    const id = decodeURIComponent(studentDeleteMatch[1]);

    const existing = await env.DB.prepare(
      'SELECT id, student_id, user_id, fee_type, hostel_month, status, receipt_r2_key, receipt_name FROM student_fee_receipts WHERE id = ?'
    )
      .bind(id)
      .first<{
        id: string;
        student_id: string;
        user_id: string;
        fee_type: FeeType;
        hostel_month: string | null;
        status: FeeReceiptStatus;
        receipt_r2_key: string;
        receipt_name: string;
      }>();

    if (!existing) throw new HttpError(404, 'Receipt not found.');
    if (existing.user_id !== user.id) throw new HttpError(403, 'You can only remove your own receipts.');
    if (existing.status === 'RECEIVED') {
      throw new HttpError(400, 'Verified/received receipts cannot be deleted.');
    }

    const removed = await env.DB.prepare(
      "DELETE FROM student_fee_receipts WHERE id = ? AND user_id = ? AND status <> 'RECEIVED' AND official_number IS NULL"
    ).bind(id, user.id).run();
    if (!removed.meta.changes) throw new HttpError(409, 'This receipt has already been issued or removed.');
    if (env.ATTACHMENTS && existing.receipt_r2_key) {
      await env.ATTACHMENTS.delete(existing.receipt_r2_key).catch(() => {});
    }

    await recordStudentActivity(env.DB, {
      studentId: existing.student_id,
      studentUserId: user.id,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: 'STUDENT',
      category: 'FEE',
      action: 'FEE_RECEIPT_DELETED',
      summary: `Removed ${existing.fee_type === 'HOSTEL' ? `Hostel (${existing.hostel_month})` : 'College'} fee receipt`,
      details: {
        receiptId: id,
        feeType: existing.fee_type,
        hostelMonth: existing.hostel_month,
        fileName: existing.receipt_name,
      },
    }).catch(() => {});

    return json({ ok: true });
  }

  // Shared: serve receipt image / PDF file (Admin all, Student own)
  const receiptFileMatch = path.match(/^\/api\/v1\/fees\/receipts\/([^/]+)\/file$/);
  if (receiptFileMatch && method === 'GET') {
    const user = await requireFeeAccess(request, env, ['STUDENT', 'ADMIN']);
    const id = decodeURIComponent(receiptFileMatch[1]);
    const row = await env.DB.prepare(
      `SELECT r.id, r.user_id, r.fee_type, r.hostel_month, r.payment_date, r.received_date, r.created_at,
              r.receipt_r2_key, r.receipt_data, r.receipt_type, r.receipt_name,
              s.roll_number, s.name AS student_name, s.year AS student_year, s.semester AS student_semester
       FROM student_fee_receipts r
       JOIN students s ON s.id = r.student_id
       WHERE r.id = ?`
    )
      .bind(id)
      .first<{
        id: string;
        user_id: string;
        fee_type: FeeType;
        hostel_month: string | null;
        payment_date: string | null;
        received_date: string | null;
        created_at: string;
        receipt_r2_key: string;
        receipt_data: string | null;
        receipt_type: AttachmentType;
        receipt_name: string;
        roll_number: string;
        student_name: string;
        student_semester: number;
      }>();

    if (!row) throw new HttpError(404, 'Receipt not found.');
    if (user.userType === 'STUDENT' && row.user_id !== user.id) {
      throw new HttpError(403, 'You do not have permission to view this receipt.');
    }

    const url = new URL(request.url);
    const forceDownload = url.searchParams.get('download') === '1';
    const fallbackMime = row.receipt_type === 'PDF' ? 'application/pdf' : 'image/webp';
    const downloadFilename = buildReceiptDownloadName({
      rollNumber: row.roll_number,
      studentName: row.student_name,
      studentSemester: row.student_semester,
      feeType: row.fee_type,
      hostelMonth: row.hostel_month,
      receivedDate: row.received_date,
      paymentDate: row.payment_date,
      createdAt: row.created_at,
      receiptName: row.receipt_name,
      receiptType: row.receipt_type,
    });

    const logReceiptDownload = async () => {
      if (forceDownload && user.userType === 'STUDENT') {
        await recordStudentActivity(env.DB, {
          studentUserId: user.id,
          actorUserId: user.id,
          actorName: user.name,
          actorRole: 'STUDENT',
          category: 'FEE',
          action: 'FEE_RECEIPT_DOWNLOADED',
          summary: `Downloaded fee receipt: ${downloadFilename}`,
          details: {
            receiptId: id,
            feeType: row.fee_type,
            hostelMonth: row.hostel_month,
            fileName: downloadFilename,
          },
        }).catch(() => {});
      }
    };

    if (row.receipt_r2_key && env.ATTACHMENTS) {
      const obj = await env.ATTACHMENTS.get(row.receipt_r2_key);
      if (obj) {
        await logReceiptDownload();
        return serveR2ObjectResponse(obj, downloadFilename, fallbackMime, forceDownload);
      }
    }

    if (row.receipt_data) {
      const decoded = decodeDataUriBytes(row.receipt_data);
      if (decoded) {
        await logReceiptDownload();
        const disposition = forceDownload ? 'attachment' : 'inline';
        return new Response(decoded.bytes, {
          status: 200,
          headers: {
            'Content-Type': decoded.contentType || fallbackMime,
            'Content-Disposition': `${disposition}; filename="${downloadFilename.replace(/"/g, '')}"`,
            'X-Content-Type-Options': 'nosniff',
            'Cache-Control': 'private, max-age=300',
          },
        });
      }
    }

    throw new HttpError(404, 'Receipt file is missing from storage.');
  }

  // Admin: verify/receive or reject a fee receipt
  const reviewMatch = path.match(/^\/api\/v1\/admin\/fees\/([^/]+)\/review$/);
  if (reviewMatch && method === 'POST') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const id = decodeURIComponent(reviewMatch[1]);
    const body = await readJson<{
      status?: string;
      receivedAmount?: number | null;
      receivedDate?: string | null;
      adminComment?: string | null;
      officialReceiptNumber?: string | number;
      account?: unknown;
      expectedUpdatedAt?: string;
    }>(request);

    if (body.status !== 'RECEIVED' && body.status !== 'REJECTED') {
      throw new HttpError(400, "Status must be 'RECEIVED' or 'REJECTED'.");
    }

    const existing = await env.DB.prepare(
      `SELECT r.*, s.name AS student_name, s.roll_number
       FROM student_fee_receipts r
       JOIN students s ON s.id = r.student_id
       WHERE r.id = ?`
    )
      .bind(id)
      .first<FeeReceiptDbRow & { student_name: string; roll_number: string }>();

    if (!existing) throw new HttpError(404, 'Fee receipt not found.');
    if (existing.status !== 'PENDING') throw new HttpError(409, 'This payment has already been reviewed. Post a passbook adjustment to correct its balance.');
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== existing.updated_at) {
      throw new HttpError(409, 'The receipt changed since you opened it. Refresh the list and review it again.');
    }

    const adminComment = typeof body.adminComment === 'string' ? body.adminComment.trim() : '';
    if (!adminComment || adminComment.length > 400) {
      throw new HttpError(400, 'Enter a review note of 1 to 400 characters.');
    }

    let receivedAmount: number | null = null;
    let receivedDate: string | null = null;
    let requestedNumber: number | null = null;
    let account = existing.passbook_account ?? (existing.fee_type === 'COLLEGE' ? 'COLLEGE' : null);

    if (body.status === 'RECEIVED') {
      const rec = parseFeeAmount(body.receivedAmount);
      if (!(rec > 0)) throw new HttpError(400, 'Enter the verified amount received.');
      receivedDate = validateDateOpt(body.receivedDate, 'Received date');
      if (!receivedDate) {
        throw new HttpError(400, 'Please select the payment received date.');
      }
      receivedAmount = Math.round(rec * 100) / 100;
      if (!account) {
        const historicalSplit = readHostelAllocations(existing.hostel_allocations);
        if (historicalSplit.length) {
          validatedAllocations(historicalSplit, receivedAmount);
        } else {
          if (body.account !== 'FOOD' && body.account !== 'ACCOMMODATION') {
            throw new HttpError(400, 'Choose Food or Accommodation for this historical payment.');
          }
          account = body.account;
        }
      }
      if (body.officialReceiptNumber !== undefined && body.officialReceiptNumber !== '') {
        requestedNumber = parseReceiptNumber(body.officialReceiptNumber);
        if (!Number.isFinite(requestedNumber)) throw new HttpError(400, 'Enter a receipt number from 1 to 999999999.');
      } else if (!existing.official_number) {
        const next = await env.DB.prepare(`SELECT ${nextReceiptNumberSql} AS number`).first<{ number: number }>();
        if ((next?.number ?? 0) > MAX_RECEIPT_NUMBER) throw new HttpError(409, 'No automatic receipt numbers are available.');
      }
    }

    const now = new Date(Math.max(Date.now(), (Date.parse(existing.updated_at) || 0) + 1)).toISOString();
    let updated: FeeReceiptDbRow | null;
    const action = body.status === 'RECEIVED' ? 'FEE_RECEIPT_RECEIVED' : 'FEE_RECEIPT_REJECTED';
    try {
      updated = await env.DB.prepare(
        `UPDATE student_fee_receipts
         SET status = ?, received_amount = ?, balance_amount = NULL, received_date = ?,
             admin_comment = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?, passbook_account = ?,
             official_number = CASE WHEN ? = 'RECEIVED'
               THEN COALESCE(?, official_number, ${nextReceiptNumberSql}) ELSE official_number END,
             issued_at = CASE WHEN ? = 'RECEIVED' AND (official_number IS NULL OR (? IS NOT NULL AND ? <> official_number))
               THEN ? ELSE issued_at END
         WHERE id = ? AND updated_at = ?
         RETURNING *`
      ).bind(body.status, receivedAmount, receivedDate, adminComment, admin.id, now, now,
        account, body.status, requestedNumber, body.status, requestedNumber, requestedNumber, now, id, existing.updated_at)
        .first<FeeReceiptDbRow>();
    } catch (error) {
      if (String(error).includes('fee_receipt_numbers.number')) {
        throw new HttpError(409, 'That receipt number has already been issued. Use a different number or leave it automatic.');
      }
      throw error;
    }
    if (!updated) throw new HttpError(409, 'The receipt changed while you were reviewing it. Refresh and try again.');

    const feeLabel =
      existing.fee_type === 'HOSTEL' && existing.hostel_month
        ? `Hostel (${existing.hostel_month})`
        : existing.fee_type === 'HOSTEL'
          ? 'Hostel'
          : 'College';
    await recordStudentActivity(env.DB, {
      studentId: existing.student_id,
      studentUserId: existing.user_id,
      actorUserId: admin.id,
      actorName: admin.name,
      actorRole: 'ADMIN',
      category: 'FEE',
      action,
      summary:
        body.status === 'RECEIVED'
          ? `Admin verified ${feeLabel} fee receipt: ₹${receivedAmount} received`
          : `Admin declined ${feeLabel} fee receipt${adminComment ? `: ${adminComment}` : ''}`,
      details: {
        receiptId: id,
        feeType: existing.fee_type,
        hostelMonth: existing.hostel_month,
        receivedAmount,
        account,
        receivedDate,
        adminComment,
      },
    }).catch(() => {});

    return json(mapFeeReceipt(updated));
  }

  if (path === '/api/v1/admin/fees/receipt-number' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const row = await env.DB.prepare(`SELECT ${receiptStartSql} AS start, ${nextReceiptNumberSql} AS next`)
      .first<{ start: number; next: number }>();
    return json(row);
  }

  if (path === '/api/v1/admin/fees/receipt-number' && method === 'PUT') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const body = await readJson<{ start?: number }>(request);
    const start = parseReceiptNumber(body.start);
    if (!Number.isFinite(start)) throw new HttpError(400, 'Enter a starting receipt number from 1 to 999999999.');
    await upsertAppSetting(env.DB, 'official_receipt_start', String(start), admin.id);
    await recordAdminAction(env.DB, admin.id, 'FEE_RECEIPT_START_UPDATED', null, 'Official receipt numbering', { start });
    return json({ ok: true });
  }

  return null;
}
