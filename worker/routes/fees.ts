import {
  decodeBase64Bytes,
  decodeDataUriBytes,
  MAX_UPLOAD_BYTES,
  readR2ObjectBytes,
  type ReceiptInputFile,
  sanitizeFilename,
  serveR2ObjectResponse,
  storeReceiptFileWithFallback,
} from '../files';
import { json, readJson, recordAdminAction, recordStudentActivity, requireAuth } from '../helpers';
import { assertFeeAccess, getAppModuleSettings, upsertAppSetting } from '../settings';
import { type AttachmentType, type Env, type UserType, HttpError, uid } from '../types';
import { buildZipArchive, type ZipEntry } from '../zip';
import { parseFeeAmount } from '../../shared/feeAmounts';
import {
  DEFAULT_RECEIPT_START, HOSTEL_COMPONENTS, MAX_RECEIPT_NUMBER, monthlyAllocations,
  parseHostelAllocations, parseReceiptNumber, readHostelAllocations,
  type HostelAllocation, type HostelComponent,
} from '../../shared/hostelFees';

export type FeeType = 'COLLEGE' | 'HOSTEL';
export type FeeReceiptStatus = 'PENDING' | 'RECEIVED' | 'REJECTED';

const FEE_RECEIPT_COLS = `id, student_id, user_id, fee_type, college_year, hostel_month, payment_date,
  receipt_url, receipt_r2_key, receipt_type, receipt_name, student_comment, paid_amount,
  status, received_amount, balance_amount, received_date, admin_comment,
  reviewed_by, reviewed_at, created_at, updated_at, hostel_allocations, official_number, issued_at`;

const FEE_RECEIPT_R_COLS = `r.id, r.student_id, r.user_id, r.fee_type, r.college_year, r.hostel_month, r.payment_date,
  r.receipt_url, r.receipt_r2_key, r.receipt_type, r.receipt_name, r.student_comment, r.paid_amount,
  r.status, r.received_amount, r.balance_amount, r.received_date, r.admin_comment,
  r.reviewed_by, r.reviewed_at, r.created_at, r.updated_at, r.hostel_allocations, r.official_number, r.issued_at`;

const ACTIVE_STUDENT_JOIN = 'JOIN users u ON u.id = s.user_id AND u.is_active = 1';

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
}

interface AdminFeeReceiptDbRow extends FeeReceiptDbRow {
  student_name: string;
  roll_number: string;
  student_year: number;
  student_semester: number;
  receipt_data?: string | null;
}

function getISTTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function getHostelMonths(receipts: FeeReceiptDbRow[]): string[] {
  const receiptMonths = receipts.flatMap((receipt) => {
    const allocations = readHostelAllocations(receipt.hostel_allocations);
    return allocations.length
      ? allocations.flatMap((allocation) => monthlyAllocations(allocation).map((line) => line.month))
      : receipt.hostel_month ? [receipt.hostel_month] : [];
  }).filter((month) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month));
  const currentMonth = getISTTodayDate().slice(0, 7);
  const start = receiptMonths.sort()[0] ?? currentMonth;
  const end = [currentMonth, ...receiptMonths].sort().at(-1) ?? currentMonth;
  const months: string[] = [];
  const [startYear, startMonth] = start.split('-').map(Number);
  const [endYear, endMonth] = end.split('-').map(Number);
  for (let year = startYear, month = startMonth; year < endYear || (year === endYear && month <= endMonth);) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    if (++month > 12) { month = 1; year += 1; }
  }
  return months;
}

function defaultKey(feeType: FeeType | HostelComponent, year: number): string {
  return `fee_default_${feeType}_y${year}`;
}

async function getYearDefaultFees(
  db: D1Database
): Promise<{
  college: Record<number, number | null>;
  hostel: Record<number, number | null>;
  accommodation: Record<number, number | null>;
  food: Record<number, number | null>;
}> {
  const keys = [
    ...[1, 2, 3, 4].map((y) => defaultKey('COLLEGE', y)),
    ...[1, 2, 3, 4].map((y) => defaultKey('HOSTEL', y)),
    ...HOSTEL_COMPONENTS.flatMap((component) => [1, 2, 3, 4].map((y) => defaultKey(component, y))),
  ];
  const placeholders = keys.map(() => '?').join(', ');
  const rows = await db
    .prepare(`SELECT key, value FROM app_settings WHERE key IN (${placeholders})`)
    .bind(...keys)
    .all<{ key: string; value: string }>();
  const map = new Map(rows.results.map((r) => [r.key, r.value]));

  const readFee = (key: string): number | null => {
    const raw = map.get(key);
    if (raw === undefined || raw === '') return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  return {
    college: {
      1: readFee(defaultKey('COLLEGE', 1)),
      2: readFee(defaultKey('COLLEGE', 2)),
      3: readFee(defaultKey('COLLEGE', 3)),
      4: readFee(defaultKey('COLLEGE', 4)),
    },
    hostel: {
      1: readFee(defaultKey('HOSTEL', 1)),
      2: readFee(defaultKey('HOSTEL', 2)),
      3: readFee(defaultKey('HOSTEL', 3)),
      4: readFee(defaultKey('HOSTEL', 4)),
    },
    accommodation: Object.fromEntries([1, 2, 3, 4].map((year) => [year, readFee(defaultKey('ACCOMMODATION', year))])),
    food: Object.fromEntries([1, 2, 3, 4].map((year) => [year, readFee(defaultKey('FOOD', year))])),
  };
}

function mapFeeReceipt(r: FeeReceiptDbRow) {
  return {
    id: r.id,
    studentId: r.student_id,
    userId: r.user_id,
    feeType: r.fee_type,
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

function hostelMonthMatches(receipt: Pick<FeeReceiptDbRow, 'hostel_month' | 'hostel_allocations'>, month: string | null) {
  if (!month) return true;
  const allocations = readHostelAllocations(receipt.hostel_allocations);
  return allocations.length
    ? allocations.some((allocation) => allocation.from <= month && month <= allocation.to)
    : receipt.hostel_month === month;
}

function hostelAmountForMonth(receipt: Pick<FeeReceiptDbRow, 'hostel_month' | 'hostel_allocations' | 'received_amount'>, month: string | null) {
  const allocations = readHostelAllocations(receipt.hostel_allocations);
  if (!month || !allocations.length) return hostelMonthMatches(receipt, month) ? receipt.received_amount ?? 0 : 0;
  return allocations.reduce((sum, allocation) =>
    sum + (monthlyAllocations(allocation).find((line) => line.month === month)?.amount ?? 0), 0);
}

function validateDateOpt(raw: string | undefined | null, label: string): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    throw new HttpError(400, `${label} must be in YYYY-MM-DD format.`);
  }
  return trimmed;
}

function csvCell(val: string | number | null | undefined): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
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

interface ReceiptFilterParams {
  feeType: FeeType;
  year: number | null;
  semester: number | null;
  status: FeeReceiptStatus | null;
  hostelMonth: string | null;
  startDate: string | null;
  endDate: string | null;
  q: string;
  sort: string;
}

function parseAdminFeeFilters(url: URL): ReceiptFilterParams {
  const feeTypeRaw = url.searchParams.get('feeType') ?? 'COLLEGE';
  const feeType: FeeType = feeTypeRaw === 'HOSTEL' ? 'HOSTEL' : 'COLLEGE';

  const yearRaw = url.searchParams.get('year') ?? 'ALL';
  let year: number | null = null;
  if (yearRaw !== 'ALL') {
    const y = Number(yearRaw);
    if (!Number.isInteger(y) || y < 1 || y > 4) {
      throw new HttpError(400, 'Year filter must be ALL or 1–4.');
    }
    year = y;
  }

  const semesterRaw = url.searchParams.get('semester') ?? 'ALL';
  const semester = semesterRaw === 'ALL' ? null : Number(semesterRaw);
  if (semester !== null && (!Number.isInteger(semester) || semester < 1 || semester > 8)) {
    throw new HttpError(400, 'Semester filter must be ALL or 1–8.');
  }

  const statusRaw = url.searchParams.get('status') ?? 'ALL';
  const status: FeeReceiptStatus | null =
    statusRaw === 'PENDING' || statusRaw === 'RECEIVED' || statusRaw === 'REJECTED'
      ? statusRaw
      : null;

  const monthRaw = (url.searchParams.get('hostelMonth') ?? 'ALL').trim();
  const hostelMonth =
    feeType === 'HOSTEL' && /^\d{4}-\d{2}$/.test(monthRaw) ? monthRaw : null;

  const startDate = validateDateOpt(url.searchParams.get('startDate'), 'Start date');
  const endDate = validateDateOpt(url.searchParams.get('endDate'), 'End date');
  const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
  const sort = url.searchParams.get('sort') ?? 'newest';

  return { feeType, year, semester, status, hostelMonth, startDate, endDate, q, sort };
}

function buildFilteredSql(filters: ReceiptFilterParams): { whereSql: string; bindings: unknown[] } {
  const conditions: string[] = ['r.fee_type = ?'];
  const bindings: unknown[] = [filters.feeType];

  if (filters.year !== null) {
    conditions.push('s.year = ?');
    bindings.push(filters.year);
  }
  if (filters.semester !== null) {
    conditions.push('s.semester = ?');
    bindings.push(filters.semester);
  }
  if (filters.status !== null) {
    conditions.push('r.status = ?');
    bindings.push(filters.status);
  }
  if (filters.hostelMonth !== null) {
    conditions.push(`((r.hostel_allocations IS NULL AND r.hostel_month = ?) OR EXISTS (
      SELECT 1 FROM json_each(r.hostel_allocations)
      WHERE json_extract(value, '$.from') <= ? AND json_extract(value, '$.to') >= ?
    ))`);
    bindings.push(filters.hostelMonth, filters.hostelMonth, filters.hostelMonth);
  }
  if (filters.startDate !== null) {
    conditions.push('COALESCE(r.received_date, r.payment_date, substr(r.created_at, 1, 10)) >= ?');
    bindings.push(filters.startDate);
  }
  if (filters.endDate !== null) {
    conditions.push('COALESCE(r.received_date, r.payment_date, substr(r.created_at, 1, 10)) <= ?');
    bindings.push(filters.endDate);
  }
  if (filters.q) {
    conditions.push('(LOWER(s.name) LIKE ? OR LOWER(s.roll_number) LIKE ?)');
    bindings.push(`%${filters.q}%`, `%${filters.q}%`);
  }

  return { whereSql: `WHERE ${conditions.join(' AND ')}`, bindings };
}

function computeBalanceFromReceipts(
  receipts: Array<{
    status: FeeReceiptStatus;
    receivedAmount: number | null;
    balanceAmount: number | null;
    receivedDate: string | null;
    reviewedAt: string | null;
    hostelMonth: string | null;
  }>,
  targetFee: number | null,
  filterMonth: string | null = null
): { paidTotal: number; balanceAmount: number | null; latestReceivedDate: string | null } {
  const received = receipts.filter(
    (r) => r.status === 'RECEIVED' && (filterMonth === null || r.hostelMonth === filterMonth)
  );
  const paidTotal = received.reduce((sum, r) => sum + (r.receivedAmount ?? 0), 0);

  if (received.length === 0) {
    return {
      paidTotal: 0,
      balanceAmount: targetFee,
      latestReceivedDate: null,
    };
  }

  const sorted = [...received].sort((a, b) => {
    const da = a.receivedDate || a.reviewedAt || '';
    const db = b.receivedDate || b.reviewedAt || '';
    return db.localeCompare(da);
  });
  const latest = sorted[0];

  const balanceAmount =
    latest.balanceAmount !== null && latest.balanceAmount !== undefined
      ? latest.balanceAmount
      : targetFee !== null
        ? Math.max(0, targetFee - paidTotal)
        : null;

  return {
    paidTotal,
    balanceAmount,
    latestReceivedDate: latest.receivedDate,
  };
}

export interface StudentFeeSummaryBrief {
  collegeTotalFee: number | null;
  collegeReceived: number;
  collegePending: number | null;
  hostelMonthlyFee: number | null;
  hostelRates: Record<HostelComponent, number | null>;
  hostelReceived: number;
  pendingReceiptCount: number;
}

export async function getStudentFeeSummariesMap(
  db: D1Database,
  students: Array<{ id: string; year: number }>
): Promise<Map<string, StudentFeeSummaryBrief>> {
  const result = new Map<string, StudentFeeSummaryBrief>();
  if (students.length === 0) return result;

  const placeholders = students.map(() => '?').join(', ');
  const studentIds = students.map((s) => s.id);

  const [defaults, customTargetsRes, receiptsRes, hostelTargetsRes] = await Promise.all([
    getYearDefaultFees(db),
    db
      .prepare(
        `SELECT student_id, fee_type, total_fee FROM student_fee_targets WHERE student_id IN (${placeholders})`
      )
      .bind(...studentIds)
      .all<{ student_id: string; fee_type: FeeType; total_fee: number }>(),
    db
      .prepare(
        `SELECT ${FEE_RECEIPT_COLS}
         FROM student_fee_receipts
         WHERE student_id IN (${placeholders})`
      )
      .bind(...studentIds)
      .all<FeeReceiptDbRow>(),
    db.prepare(`SELECT student_id, component, monthly_fee FROM hostel_fee_targets WHERE student_id IN (${placeholders})`)
      .bind(...studentIds).all<{ student_id: string; component: HostelComponent; monthly_fee: number }>(),
  ]);

  const customTargetMap = new Map<string, number>();
  for (const t of customTargetsRes.results) {
    customTargetMap.set(`${t.student_id}:${t.fee_type}`, t.total_fee);
  }
  const hostelTargets = new Map(hostelTargetsRes.results.map((target) =>
    [`${target.student_id}:${target.component}`, target.monthly_fee]));

  const receiptsByStudent = new Map<string, ReturnType<typeof mapFeeReceipt>[]>();
  for (const r of receiptsRes.results) {
    const arr = receiptsByStudent.get(r.student_id) ?? [];
    arr.push(mapFeeReceipt(r));
    receiptsByStudent.set(r.student_id, arr);
  }

  for (const stu of students) {
    const collegeTarget =
      customTargetMap.get(`${stu.id}:COLLEGE`) ?? defaults.college[stu.year] ?? null;
    const hostelTarget =
      customTargetMap.get(`${stu.id}:HOSTEL`) ?? defaults.hostel[stu.year] ?? null;
    const stuReceipts = receiptsByStudent.get(stu.id) ?? [];

    const collegeStats = computeBalanceFromReceipts(
      stuReceipts.filter((r) => r.feeType === 'COLLEGE' && r.collegeYear === stu.year),
      collegeTarget
    );
    const hostelReceived = stuReceipts
      .filter((r) => r.feeType === 'HOSTEL' && r.status === 'RECEIVED')
      .reduce((sum, r) => sum + (r.receivedAmount ?? 0), 0);
    const pendingReceiptCount = stuReceipts.filter((r) => r.status === 'PENDING').length;

    result.set(stu.id, {
      collegeTotalFee: collegeTarget,
      collegeReceived: collegeStats.paidTotal,
      collegePending: collegeStats.balanceAmount,
      hostelMonthlyFee: hostelTarget,
      hostelRates: {
        ACCOMMODATION: hostelTargets.get(`${stu.id}:ACCOMMODATION`) ?? defaults.accommodation[stu.year] ?? null,
        FOOD: hostelTargets.get(`${stu.id}:FOOD`) ?? defaults.food[stu.year] ?? null,
      },
      hostelReceived,
      pendingReceiptCount,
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
  env: Env
): Promise<Response | null> {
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
    return json({ receipt: mapFeeReceipt(row), student: {
      name: row.student_name, rollNumber: row.roll_number, semesterAtSubmission: row.semester_at_submission,
    } },
      200, { 'Cache-Control': 'no-store' });
  }
  // Student: view own fee summary & uploaded receipts
  if (path === '/api/v1/me/fees' && method === 'GET') {
    const user = await requireFeeAccess(request, env, ['STUDENT']);

    const stu = await env.DB.prepare(
      'SELECT id, name, roll_number, program, year, semester FROM students WHERE user_id = ?'
    )
      .bind(user.id)
      .first<{ id: string; name: string; roll_number: string; program: string; year: number; semester: number }>();

    if (!stu) throw new HttpError(404, 'Student profile not found.');

    const [defaults, customTargets, receiptRows, hostelTargets] = await Promise.all([
      getYearDefaultFees(env.DB),
      env.DB.prepare('SELECT fee_type, total_fee FROM student_fee_targets WHERE student_id = ?')
        .bind(stu.id)
        .all<{ fee_type: FeeType; total_fee: number }>(),
      env.DB.prepare(
        `SELECT ${FEE_RECEIPT_COLS}
         FROM student_fee_receipts
         WHERE student_id = ?
         ORDER BY created_at DESC`
      )
        .bind(stu.id)
        .all<FeeReceiptDbRow>(),
      env.DB.prepare('SELECT component, monthly_fee FROM hostel_fee_targets WHERE student_id = ?')
        .bind(stu.id).all<{ component: HostelComponent; monthly_fee: number }>(),
    ]);

    const targetMap = new Map(customTargets.results.map((t) => [t.fee_type, t.total_fee]));
    const collegeTarget = targetMap.get('COLLEGE') ?? defaults.college[stu.year] ?? null;
    const hostelTarget = targetMap.get('HOSTEL') ?? defaults.hostel[stu.year] ?? null;
    const hostelRateMap = new Map(hostelTargets.results.map((target) => [target.component, target.monthly_fee]));

    const items = receiptRows.results.map(mapFeeReceipt);
    const collegeStats = computeBalanceFromReceipts(
      items.filter((i) => i.feeType === 'COLLEGE' && i.collegeYear === stu.year),
      collegeTarget
    );
    const hostelPaid = items
      .filter((i) => i.feeType === 'HOSTEL' && i.status === 'RECEIVED')
      .reduce((s, i) => s + (i.receivedAmount ?? 0), 0);

    return json({
      student: {
        id: stu.id,
        name: stu.name,
        rollNumber: stu.roll_number,
        program: stu.program,
        year: stu.year,
        semester: stu.semester,
      },
      collegeSummary: {
        totalFee: collegeTarget,
        paidTotal: collegeStats.paidTotal,
        balanceAmount: collegeStats.balanceAmount,
      },
      hostelSummary: {
        monthlyFee: hostelTarget,
        paidTotal: hostelPaid,
        rates: {
          ACCOMMODATION: hostelRateMap.get('ACCOMMODATION') ?? defaults.accommodation[stu.year] ?? null,
          FOOD: hostelRateMap.get('FOOD') ?? defaults.food[stu.year] ?? null,
        },
      },
      items,
    });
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
    let allocationsRaw: unknown;
    let paymentDateRaw: string | null = null;
    let studentCommentRaw = '';
    let paidAmountRaw: unknown;
    let submissionId: unknown;
    let file: ReceiptInputFile | null = null;

    if (contentType.includes('multipart/form-data')) {
      const form = await request.formData();
      feeTypeRaw = String(form.get('feeType') ?? '');
      try {
        allocationsRaw = JSON.parse(String(form.get('hostelAllocations') ?? 'null'));
      } catch {
        throw new HttpError(400, 'Invalid hostel allocations.');
      }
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
        hostelAllocations?: unknown;
        submissionId?: string;
        paymentDate?: string;
        paidAmount?: number;
        studentComment?: string;
        fileName?: string;
        fileBase64?: string;
      }>(request);
      feeTypeRaw = String(body.feeType ?? '');
      allocationsRaw = body.hostelAllocations;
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

    if (feeTypeRaw !== 'COLLEGE' && feeTypeRaw !== 'HOSTEL') {
      throw new HttpError(400, "Fee category must be 'COLLEGE' or 'HOSTEL'.");
    }
    const feeType: FeeType = feeTypeRaw;

    const paymentDate = validateDateOpt(paymentDateRaw, 'Payment date');
    const paidAmount = paidAmountRaw == null ? null : parseFeeAmount(paidAmountRaw);
    if (paidAmount !== null && !(paidAmount > 0)) {
      throw new HttpError(400, 'Enter a paid amount greater than zero, with up to two decimal places.');
    }
    const allocations = feeType === 'HOSTEL' ? validatedAllocations(allocationsRaw, paidAmount) : null;
    const hostelMonth = allocations?.map((allocation) => allocation.from).sort()[0] ?? null;
    if (studentCommentRaw.length > 400) {
      throw new HttpError(400, 'Comment must be 400 characters or fewer.');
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
        reviewed_by, reviewed_at, created_at, updated_at, hostel_allocations
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, NULL, NULL, NULL, NULL, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`
    )
      .bind(
        receiptId,
        stu.id,
        user.id,
        feeType,
        hostelMonth,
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
        allocations ? JSON.stringify(allocations) : null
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
      summary: `Uploaded ${feeType === 'HOSTEL' ? `Hostel (${hostelMonth})` : 'College'} fee receipt`,
      details: {
        receiptId,
        feeType,
        hostelMonth,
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

  // Admin: download filtered receipts + CSV summary as ZIP
  if (path === '/api/v1/admin/fees/download-zip' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const filters = parseAdminFeeFilters(new URL(request.url));
    const { whereSql, bindings } = buildFilteredSql(filters);

    const rows = await env.DB.prepare(
      `SELECT ${FEE_RECEIPT_R_COLS}, r.receipt_data, s.name AS student_name, s.roll_number, s.year AS student_year, s.semester AS student_semester
       FROM student_fee_receipts r
       JOIN students s ON s.id = r.student_id
       ${ACTIVE_STUDENT_JOIN}
       ${whereSql}
       ORDER BY s.semester ASC, s.roll_number ASC, r.created_at DESC
       LIMIT 150`
    )
      .bind(...bindings)
      .all<AdminFeeReceiptDbRow>();

    if (rows.results.length === 0) {
      throw new HttpError(404, 'No fee receipts match the current filters.');
    }

    const entries: ZipEntry[] = [];
    const usedNames = new Set<string>();
    const csvLines: string[] = [
      [
        'Roll No',
        'Student Name',
        'BSc Year',
        'Fee Type',
        'Hostel Month',
        'Status',
        'Uploaded Date',
        'Received Amount',
        'Balance Amount',
        'Received Date',
        'Student Comment',
        'Admin Comment',
        'Zip Filename',
        'Semester',
        'Student-Reported Paid Amount',
        'Official Receipt Number',
        'Accommodation From',
        'Accommodation Through',
        'Accommodation Amount',
        'Food From',
        'Food Through',
        'Food Amount',
      ].join(','),
    ];

    for (let idx = 0; idx < rows.results.length; idx++) {
      const r = rows.results[idx];
      let bytes: Uint8Array | null = null;
      if (r.receipt_r2_key && env.ATTACHMENTS) {
        const obj = await env.ATTACHMENTS.get(r.receipt_r2_key);
        if (obj) bytes = await readR2ObjectBytes(obj);
      }
      if (!bytes && r.receipt_data) {
        const decoded = decodeDataUriBytes(r.receipt_data);
        if (decoded) bytes = decoded.bytes;
      }
      if (!bytes) continue;

      const baseName = buildReceiptDownloadName({
        rollNumber: r.roll_number,
        studentName: r.student_name,
        studentSemester: r.student_semester,
        feeType: r.fee_type,
        hostelMonth: r.hostel_month,
        receivedDate: r.received_date,
        paymentDate: r.payment_date,
        createdAt: r.created_at,
        receiptName: r.receipt_name,
        receiptType: r.receipt_type,
      });
      const dotIdx = baseName.lastIndexOf('.');
      const stem = dotIdx > 0 ? baseName.slice(0, dotIdx) : baseName;
      const ext = dotIdx > 0 ? baseName.slice(dotIdx) : '';

      let fileName = baseName;
      let suffix = 2;
      while (usedNames.has(fileName)) {
        fileName = `${stem}-${suffix}${ext}`;
        suffix += 1;
      }
      usedNames.add(fileName);
      entries.push({ name: fileName, data: bytes });

      const allocations = readHostelAllocations(r.hostel_allocations);
      const accommodation = allocations.find((allocation) => allocation.component === 'ACCOMMODATION');
      const food = allocations.find((allocation) => allocation.component === 'FOOD');
      csvLines.push(
        [
          csvCell(r.roll_number),
          csvCell(r.student_name),
          csvCell(`BSc ${r.student_year}`),
          csvCell(r.fee_type),
          csvCell(r.hostel_month ?? ''),
          csvCell(r.status),
          csvCell(r.created_at.slice(0, 10)),
          csvCell(r.received_amount ?? ''),
          csvCell(r.balance_amount ?? ''),
          csvCell(r.received_date ?? ''),
          csvCell(r.student_comment ?? ''),
          csvCell(r.admin_comment ?? ''),
          csvCell(fileName),
          csvCell(r.student_semester),
          csvCell(r.paid_amount),
          csvCell(r.status === 'RECEIVED' ? r.official_number : null),
          csvCell(accommodation?.from),
          csvCell(accommodation?.to),
          csvCell(accommodation?.amount),
          csvCell(food?.from),
          csvCell(food?.to),
          csvCell(food?.amount),
        ].join(',')
      );
    }

    if (entries.length === 0) {
      throw new HttpError(404, 'Receipt files could not be read from storage.');
    }

    entries.unshift({
      name: '00-Receipts-Summary.csv',
      data: new TextEncoder().encode(csvLines.join('\r\n')),
    });

    const zipBytes = buildZipArchive(entries);
    const groupSlug = filters.semester ? `Semester-${filters.semester}` : filters.year ? `BSc-${filters.year}` : 'All-Semesters';
    const monthSlug = filters.hostelMonth ? `-${filters.hostelMonth}` : '';
    const zipFilename = `${filters.feeType}-Receipts-${groupSlug}${monthSlug}-${getISTTodayDate()}.zip`;

    return new Response(zipBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    });
  }

  // Admin: list separated College / Hostel receipts + student balances
  if (path === '/api/v1/admin/fees' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const filters = parseAdminFeeFilters(url);
    const summaryOnly = url.searchParams.get('summaryOnly') === '1';
    const { whereSql, bindings } = buildFilteredSql(filters);

    const stuConditions: string[] = [];
    const stuBindings: unknown[] = [];
    if (filters.year !== null) {
      stuConditions.push('s.year = ?');
      stuBindings.push(filters.year);
    }
    if (filters.semester !== null) {
      stuConditions.push('s.semester = ?');
      stuBindings.push(filters.semester);
    }
    if (filters.q) {
      stuConditions.push('(LOWER(s.name) LIKE ? OR LOWER(s.roll_number) LIKE ?)');
      stuBindings.push(`%${filters.q}%`, `%${filters.q}%`);
    }
    const stuWhere = stuConditions.length > 0 ? `WHERE ${stuConditions.join(' AND ')}` : '';

    const [defaults, customTargetsRes, allTypeReceiptsRes, filteredRowsRes, studentsRes, componentTargets, numbering] =
      await Promise.all([
        getYearDefaultFees(env.DB),
        env.DB.prepare('SELECT student_id, total_fee FROM student_fee_targets WHERE fee_type = ?')
          .bind(filters.feeType)
          .all<{ student_id: string; total_fee: number }>(),
        env.DB.prepare(
          `SELECT ${FEE_RECEIPT_R_COLS}, s.name AS student_name, s.roll_number, s.year AS student_year, s.semester AS student_semester
           FROM student_fee_receipts r
           JOIN students s ON s.id = r.student_id
           ${ACTIVE_STUDENT_JOIN}
           WHERE r.fee_type = ?`
        )
          .bind(filters.feeType)
          .all<AdminFeeReceiptDbRow>(),
        summaryOnly ? Promise.resolve({ results: [] as AdminFeeReceiptDbRow[] }) : env.DB.prepare(
          `SELECT ${FEE_RECEIPT_R_COLS}, s.name AS student_name, s.roll_number, s.year AS student_year, s.semester AS student_semester
           FROM student_fee_receipts r
           JOIN students s ON s.id = r.student_id
           ${ACTIVE_STUDENT_JOIN}
           ${whereSql}
           ORDER BY r.created_at DESC
           LIMIT 300`
        )
          .bind(...bindings)
          .all<AdminFeeReceiptDbRow>(),
        env.DB.prepare(
          `SELECT s.id, s.name, s.roll_number, s.year, s.semester
           FROM students s
           ${ACTIVE_STUDENT_JOIN}
           ${stuWhere}
           ORDER BY s.semester ASC, s.roll_number ASC`
        )
          .bind(...stuBindings)
          .all<{ id: string; name: string; roll_number: string; year: number; semester: number }>(),
        filters.feeType === 'HOSTEL'
          ? env.DB.prepare('SELECT student_id, component, monthly_fee FROM hostel_fee_targets')
            .all<{ student_id: string; component: HostelComponent; monthly_fee: number }>()
          : Promise.resolve({ results: [] }),
        summaryOnly ? null : env.DB.prepare(`SELECT ${nextReceiptNumberSql} AS number`).first<{ number: number }>(),
      ]);

    const targetMap = new Map(customTargetsRes.results.map((t) => [t.student_id, t.total_fee]));
    const componentTargetMap = new Map(componentTargets.results.map((target) =>
      [`${target.student_id}:${target.component}`, target.monthly_fee]));
    const defaultsForType = filters.feeType === 'COLLEGE' ? defaults.college : defaults.hostel;

    const receiptsByStudent = new Map<string, AdminFeeReceiptDbRow[]>();
    for (const r of allTypeReceiptsRes.results) {
      const arr = receiptsByStudent.get(r.student_id) ?? [];
      arr.push(r);
      receiptsByStudent.set(r.student_id, arr);
    }

    const getStudentTarget = (studentId: string, year: number): number | null =>
      targetMap.get(studentId) ?? defaultsForType[year] ?? null;

    const studentBalanceMap = new Map<
      string,
      { totalFee: number | null; paidTotal: number; balanceAmount: number | null; latestReceivedDate: string | null }
    >();

    const studentBalances = studentsRes.results.map((stu) => {
      const legacyTarget = getStudentTarget(stu.id, stu.year);
      const stuReceipts = (receiptsByStudent.get(stu.id) ?? []).filter(
        (receipt) => receipt.fee_type !== 'COLLEGE' || receipt.college_year === stu.year
      );
      const mapped = stuReceipts.map(mapFeeReceipt);
      const hostelRates = filters.feeType === 'HOSTEL' ? {
        ACCOMMODATION: componentTargetMap.get(`${stu.id}:ACCOMMODATION`) ?? defaults.accommodation[stu.year] ?? null,
        FOOD: componentTargetMap.get(`${stu.id}:FOOD`) ?? defaults.food[stu.year] ?? null,
      } : undefined;
      const totalFee = hostelRates ? (hostelRates.ACCOMMODATION == null && hostelRates.FOOD == null
        ? legacyTarget : (hostelRates.ACCOMMODATION ?? 0) + (hostelRates.FOOD ?? 0)) : legacyTarget;
      const stats = computeBalanceFromReceipts(mapped, totalFee, filters.hostelMonth);
      const hostelComponentBalances = hostelRates && filters.hostelMonth ? Object.fromEntries(
        HOSTEL_COMPONENTS.map((component) => {
          const expected = hostelRates[component];
          const received = stuReceipts
            .filter((receipt) => receipt.status === 'RECEIVED')
            .flatMap((receipt) => readHostelAllocations(receipt.hostel_allocations))
            .filter((allocation) => allocation.component === component)
            .flatMap(monthlyAllocations)
            .filter((line) => line.month === filters.hostelMonth)
            .reduce((sum, line) => sum + line.amount, 0);
          return [component, {
            expected,
            received,
            pending: expected === null ? null : Math.max(0, Math.round((expected - received) * 100) / 100),
          }];
        })
      ) as Record<HostelComponent, { expected: number | null; received: number; pending: number | null }> : undefined;
      if (hostelRates) {
        const month = filters.hostelMonth;
        const matched = stuReceipts.filter((receipt) => receipt.status === 'RECEIVED' && hostelMonthMatches(receipt, month));
        stats.paidTotal = matched.reduce((sum, receipt) => sum + hostelAmountForMonth(receipt, month), 0);
        stats.latestReceivedDate = matched.map((receipt) => receipt.received_date ?? '').sort().at(-1) || null;
        if (month && (hostelRates.FOOD !== null || hostelRates.ACCOMMODATION !== null)) {
          stats.balanceAmount = HOSTEL_COMPONENTS.reduce((sum, component) => {
            const rate = hostelRates[component];
            if (rate === null) return sum;
            const paid = matched.flatMap((receipt) => readHostelAllocations(receipt.hostel_allocations))
              .filter((allocation) => allocation.component === component)
              .flatMap(monthlyAllocations)
              .filter((line) => line.month === month)
              .reduce((total, line) => total + line.amount, 0);
            return sum + Math.max(0, Math.round((rate - paid) * 100)) / 100;
          }, 0);
        } else if (!month) {
          stats.balanceAmount = null;
        }
      }
      const pendingReceiptCount = stuReceipts.filter(
        (r) =>
          r.status === 'PENDING' &&
          hostelMonthMatches(r, filters.hostelMonth)
      ).length;
      const receivedReceiptCount = stuReceipts.filter(
        (r) =>
          r.status === 'RECEIVED' &&
          hostelMonthMatches(r, filters.hostelMonth)
      ).length;

      studentBalanceMap.set(stu.id, {
        totalFee,
        paidTotal: stats.paidTotal,
        balanceAmount: stats.balanceAmount,
        latestReceivedDate: stats.latestReceivedDate,
      });

      return {
        studentId: stu.id,
        name: stu.name,
        rollNumber: stu.roll_number,
        year: stu.year,
        semester: stu.semester,
        totalFee,
        paidTotal: stats.paidTotal,
        balanceAmount: stats.balanceAmount,
        latestReceivedDate: stats.latestReceivedDate,
        pendingReceiptCount,
        receivedReceiptCount,
        hostelRates,
        hostelComponentBalances,
      };
    });

    const monthlyBalanceMap = new Map<string, ReturnType<typeof computeBalanceFromReceipts>>();
    const items = filteredRowsRes.results.map((r) => {
      const stuStats = studentBalanceMap.get(r.student_id) ?? {
        totalFee: getStudentTarget(r.student_id, r.student_year),
        paidTotal: 0,
        balanceAmount: null,
        latestReceivedDate: null,
      };
      let reviewStats = stuStats;
      if (r.fee_type === 'COLLEGE' && r.college_year !== null && r.college_year !== r.student_year) {
        const totalFee = getStudentTarget(r.student_id, r.college_year);
        const sameYear = (receiptsByStudent.get(r.student_id) ?? [])
          .filter((receipt) => receipt.college_year === r.college_year);
        reviewStats = { totalFee, ...computeBalanceFromReceipts(sameYear.map(mapFeeReceipt), totalFee) };
      }
      if (filters.feeType === 'HOSTEL' && !r.hostel_allocations && r.hostel_month && r.hostel_month !== filters.hostelMonth) {
        const key = `${r.student_id}:${r.hostel_month}`;
        let monthly = monthlyBalanceMap.get(key);
        if (!monthly) {
          const studentReceipts = receiptsByStudent.get(r.student_id) ?? [];
          monthly = computeBalanceFromReceipts(studentReceipts.map(mapFeeReceipt), stuStats.totalFee, r.hostel_month);
          monthlyBalanceMap.set(key, monthly);
        }
        reviewStats = { ...stuStats, ...monthly };
      }
      return {
        ...mapFeeReceipt(r),
        studentName: r.student_name,
        rollNumber: r.roll_number,
        studentYear: r.student_year,
        studentSemester: r.student_semester,
        studentTotalFee: reviewStats.totalFee,
        studentPaidTotal: reviewStats.paidTotal,
        studentCurrentBalance: reviewStats.balanceAmount,
      };
    });

    // Apply sort consistently to both receipts & studentBalances
    if (filters.sort === 'oldest') {
      items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    } else if (filters.sort === 'balance_desc') {
      items.sort(
        (a, b) =>
          (b.balanceAmount ?? b.studentCurrentBalance ?? -1) -
          (a.balanceAmount ?? a.studentCurrentBalance ?? -1)
      );
      studentBalances.sort((a, b) => (b.balanceAmount ?? -1) - (a.balanceAmount ?? -1));
    } else if (filters.sort === 'balance_asc') {
      items.sort(
        (a, b) =>
          (a.balanceAmount ?? a.studentCurrentBalance ?? Number.MAX_SAFE_INTEGER) -
          (b.balanceAmount ?? b.studentCurrentBalance ?? Number.MAX_SAFE_INTEGER)
      );
      studentBalances.sort(
        (a, b) =>
          (a.balanceAmount ?? Number.MAX_SAFE_INTEGER) -
          (b.balanceAmount ?? Number.MAX_SAFE_INTEGER)
      );
    } else if (filters.sort === 'received_desc') {
      items.sort((a, b) => (b.receivedAmount ?? -1) - (a.receivedAmount ?? -1));
      studentBalances.sort((a, b) => b.paidTotal - a.paidTotal);
    }

    // Summary counts & Total Received apply year/month/date/search filters across ALL statuses
    // so verifying a receipt updates both Received and Balance Due even on the Pending tab.
    const summaryReceipts = allTypeReceiptsRes.results.filter((r) => {
      if (filters.year !== null && r.student_year !== filters.year) return false;
      if (filters.semester !== null && r.student_semester !== filters.semester) return false;
      if (!hostelMonthMatches(r, filters.hostelMonth)) return false;
      const effectiveDate = r.received_date || r.payment_date || r.created_at.slice(0, 10);
      if (filters.startDate !== null && effectiveDate < filters.startDate) return false;
      if (filters.endDate !== null && effectiveDate > filters.endDate) return false;
      if (
        filters.q &&
        !r.student_name.toLowerCase().includes(filters.q) &&
        !r.roll_number.toLowerCase().includes(filters.q)
      ) {
        return false;
      }
      return true;
    });

    const pendingCount = summaryReceipts.filter((i) => i.status === 'PENDING').length;
    const receivedCount = summaryReceipts.filter((i) => i.status === 'RECEIVED').length;
    const rejectedCount = summaryReceipts.filter((i) => i.status === 'REJECTED').length;
    const totalReceivedAmount = summaryReceipts
      .filter((i) => i.status === 'RECEIVED' && (i.fee_type !== 'COLLEGE' || i.college_year === i.student_year))
      .reduce((s, i) => s + hostelAmountForMonth(i, filters.hostelMonth), 0);
    const totalPendingBalance = studentBalances.reduce(
      (s, stu) => s + (stu.balanceAmount ?? 0),
      0
    );
    const availableHostelMonths = filters.feeType === 'HOSTEL' ? getHostelMonths(allTypeReceiptsRes.results) : undefined;

    const summary = {
      totalReceipts: summaryOnly ? (filters.status === null ? summaryReceipts.length :
        summaryReceipts.filter((receipt) => receipt.status === filters.status).length) : items.length,
      pendingCount,
      receivedCount,
      rejectedCount,
      totalReceivedAmount,
      totalPendingBalance,
    };
    return summaryOnly ? json(summary) : json({
      feeType: filters.feeType, yearDefaults: defaults, summary, items, studentBalances, availableHostelMonths,
      nextReceiptNumber: numbering?.number ?? DEFAULT_RECEIPT_START,
    });
  }

  // Admin: verify/receive or reject a fee receipt
  const reviewMatch = path.match(/^\/api\/v1\/admin\/fees\/([^/]+)\/review$/);
  if (reviewMatch && method === 'POST') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const id = decodeURIComponent(reviewMatch[1]);
    const body = await readJson<{
      status?: string;
      receivedAmount?: number | null;
      balanceAmount?: number | null;
      receivedDate?: string | null;
      adminComment?: string | null;
      officialReceiptNumber?: string | number;
      hostelAllocations?: unknown;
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
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== existing.updated_at) {
      throw new HttpError(409, 'The receipt changed since you opened it. Refresh the list and review it again.');
    }

    const adminComment = body.adminComment?.trim() || null;
    if (adminComment && adminComment.length > 400) {
      throw new HttpError(400, 'Admin comment must be 400 characters or fewer.');
    }

    let receivedAmount: number | null = null;
    let balanceAmount: number | null = null;
    let receivedDate: string | null = null;
    let requestedNumber: number | null = null;
    let allocations = existing.hostel_allocations;

    if (body.status === 'RECEIVED') {
      const rec = parseFeeAmount(body.receivedAmount);
      const bal = parseFeeAmount(body.balanceAmount);
      if (!Number.isFinite(rec) || rec < 0) {
        throw new HttpError(400, 'Please enter a valid received amount (0 or more).');
      }
      if (existing.fee_type === 'COLLEGE' && (!Number.isFinite(bal) || bal < 0)) {
        throw new HttpError(400, 'Please enter a valid pending balance amount (0 or more).');
      }
      receivedDate = validateDateOpt(body.receivedDate, 'Received date');
      if (!receivedDate) {
        throw new HttpError(400, 'Please select the payment received date.');
      }
      receivedAmount = Math.round(rec * 100) / 100;
      balanceAmount = existing.fee_type === 'COLLEGE' ? Math.round(bal * 100) / 100 : null;
      if (existing.fee_type === 'HOSTEL' && (existing.hostel_allocations || body.hostelAllocations !== undefined)) {
        allocations = JSON.stringify(validatedAllocations(body.hostelAllocations ?? readHostelAllocations(allocations), receivedAmount));
      }
      if (body.officialReceiptNumber !== undefined && body.officialReceiptNumber !== '') {
        requestedNumber = parseReceiptNumber(body.officialReceiptNumber);
        if (!Number.isFinite(requestedNumber)) throw new HttpError(400, 'Enter a receipt number from 1 to 999999999.');
      } else if (!existing.official_number) {
        const next = await env.DB.prepare(`SELECT ${nextReceiptNumberSql} AS number`).first<{ number: number }>();
        if ((next?.number ?? 0) > MAX_RECEIPT_NUMBER) throw new HttpError(409, 'No automatic receipt numbers are available.');
      }
    } else if (!adminComment) {
      throw new HttpError(400, 'Please enter a reason when declining a receipt.');
    }

    const now = new Date(Math.max(Date.now(), (Date.parse(existing.updated_at) || 0) + 1)).toISOString();
    let updated: FeeReceiptDbRow | null;
    const action = body.status === 'RECEIVED' ? 'FEE_RECEIPT_RECEIVED' : 'FEE_RECEIPT_REJECTED';
    try {
      updated = await env.DB.prepare(
        `UPDATE student_fee_receipts
         SET status = ?, received_amount = ?, balance_amount = ?, received_date = ?,
             admin_comment = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?, hostel_allocations = ?,
             official_number = CASE WHEN ? = 'RECEIVED'
               THEN COALESCE(?, official_number, ${nextReceiptNumberSql}) ELSE official_number END,
             issued_at = CASE WHEN ? = 'RECEIVED' AND (official_number IS NULL OR (? IS NOT NULL AND ? <> official_number))
               THEN ? ELSE issued_at END
         WHERE id = ? AND updated_at = ?
         RETURNING *`
      ).bind(body.status, receivedAmount, balanceAmount, receivedDate, adminComment, admin.id, now, now,
        allocations, body.status, requestedNumber, body.status, requestedNumber, requestedNumber, now, id, existing.updated_at)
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
          ? `Admin verified ${feeLabel} fee receipt: ₹${receivedAmount} received${balanceAmount === null ? '' : `, ₹${balanceAmount} balance`}`
          : `Admin declined ${feeLabel} fee receipt${adminComment ? `: ${adminComment}` : ''}`,
      details: {
        receiptId: id,
        feeType: existing.fee_type,
        hostelMonth: existing.hostel_month,
        receivedAmount,
        balanceAmount,
        receivedDate,
        adminComment,
      },
    }).catch(() => {});

    return json(mapFeeReceipt(updated));
  }

  // Admin: read year default College & Hostel fees
  if (path === '/api/v1/admin/fees/targets' && method === 'GET') {
    await requireFeeAccess(request, env, ['ADMIN']);
    const defaults = await getYearDefaultFees(env.DB);
    const numbers = await env.DB.prepare(`SELECT ${receiptStartSql} AS start, ${nextReceiptNumberSql} AS next`)
      .first<{ start: number; next: number }>();
    return json({ ...defaults, receiptStart: numbers?.start ?? DEFAULT_RECEIPT_START, nextReceiptNumber: numbers?.next ?? DEFAULT_RECEIPT_START });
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

  // Admin: set year default or student-specific Total Fee (Annual College or Monthly Hostel)
  if (path === '/api/v1/admin/fees/targets' && method === 'PUT') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const body = await readJson<{
      scope?: 'year' | 'student';
      feeType?: FeeType | HostelComponent;
      year?: number;
      studentId?: string;
      totalFee?: number | null;
    }>(request);

    if (body.feeType !== 'COLLEGE' && body.feeType !== 'HOSTEL' && body.feeType !== 'ACCOMMODATION' && body.feeType !== 'FOOD') {
      throw new HttpError(400, 'Choose a valid fee type.');
    }

    const amount =
      body.totalFee === null || body.totalFee === undefined
        ? null
        : Math.round(Number(body.totalFee) * 100) / 100;
    if (amount !== null && (!Number.isFinite(amount) || amount < 0)) {
      throw new HttpError(400, 'Total fee must be 0 or greater.');
    }

    if (body.scope === 'year') {
      const year = Number(body.year);
      if (!Number.isInteger(year) || year < 1 || year > 4) {
        throw new HttpError(400, 'Year must be 1–4.');
      }
      await upsertAppSetting(
        env.DB,
        defaultKey(body.feeType, year),
        amount === null ? '' : String(amount),
        admin.id
      );
      await recordAdminAction(
        env.DB,
        admin.id,
        'FEE_TARGET_UPDATED',
        null,
        `BSc Year ${year} ${body.feeType}`,
        { scope: 'year', year, feeType: body.feeType, totalFee: amount }
      );
      return json({ ok: true, totalFee: amount });
    }

    if (body.scope === 'student' && body.studentId) {
      const stu = await env.DB.prepare('SELECT id, user_id, name, roll_number FROM students WHERE id = ?')
        .bind(body.studentId)
        .first<{ id: string; user_id: string; name: string; roll_number: string }>();
      if (!stu) throw new HttpError(404, 'Student not found.');

      const now = new Date().toISOString();
      if (body.feeType === 'ACCOMMODATION' || body.feeType === 'FOOD') {
        if (amount === null) {
          await env.DB.prepare('DELETE FROM hostel_fee_targets WHERE student_id = ? AND component = ?')
            .bind(stu.id, body.feeType).run();
        } else {
          await env.DB.prepare(
            `INSERT INTO hostel_fee_targets (student_id, component, monthly_fee) VALUES (?, ?, ?)
             ON CONFLICT(student_id, component) DO UPDATE SET monthly_fee = excluded.monthly_fee`
          ).bind(stu.id, body.feeType, amount).run();
        }
      } else if (amount === null) {
        await env.DB.prepare(
          'DELETE FROM student_fee_targets WHERE student_id = ? AND fee_type = ?'
        )
          .bind(stu.id, body.feeType)
          .run();
      } else {
        await env.DB.prepare(
          `INSERT INTO student_fee_targets (student_id, fee_type, total_fee, updated_at, updated_by)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(student_id, fee_type) DO UPDATE SET
             total_fee = excluded.total_fee,
             updated_at = excluded.updated_at,
             updated_by = excluded.updated_by`
        )
          .bind(stu.id, body.feeType, amount, now, admin.id)
          .run();
      }

      await recordAdminAction(
        env.DB,
        admin.id,
        'FEE_TARGET_UPDATED',
        stu.user_id,
        `${stu.roll_number} ${stu.name}`,
        { scope: 'student', feeType: body.feeType, totalFee: amount }
      );

      await recordStudentActivity(env.DB, {
        studentId: stu.id,
        studentUserId: stu.user_id,
        actorUserId: admin.id,
        actorName: admin.name,
        actorRole: 'ADMIN',
        category: 'FEE',
        action: 'FEE_TARGET_UPDATED',
        summary: `Admin set ${body.feeType === 'HOSTEL' ? 'Hostel' : 'College'} fee target to ${amount !== null ? `₹${amount}` : 'year default'}`,
        details: { feeType: body.feeType, totalFee: amount },
      }).catch(() => {});

      return json({ ok: true, totalFee: amount });
    }

    throw new HttpError(400, 'Invalid target scope.');
  }

  // Admin: delete any receipt
  const adminDeleteMatch = path.match(/^\/api\/v1\/admin\/fees\/([^/]+)$/);
  if (adminDeleteMatch && method === 'DELETE') {
    const admin = await requireFeeAccess(request, env, ['ADMIN']);
    const id = decodeURIComponent(adminDeleteMatch[1]);
    const existing = await env.DB.prepare(
      `SELECT r.id, r.student_id, r.user_id, r.receipt_r2_key, r.fee_type, r.hostel_month,
              s.name AS student_name, s.roll_number
       FROM student_fee_receipts r
       JOIN students s ON s.id = r.student_id
       WHERE r.id = ?`
    )
      .bind(id)
      .first<{
        id: string;
        student_id: string;
        user_id: string;
        receipt_r2_key: string;
        fee_type: FeeType;
        hostel_month: string | null;
        student_name: string;
        roll_number: string;
      }>();

    if (!existing) throw new HttpError(404, 'Fee receipt not found.');

    await env.DB.prepare('DELETE FROM student_fee_receipts WHERE id = ?').bind(id).run();
    if (env.ATTACHMENTS && existing.receipt_r2_key) {
      await env.ATTACHMENTS.delete(existing.receipt_r2_key).catch(() => {});
    }

    await recordAdminAction(
      env.DB,
      admin.id,
      'FEE_RECEIPT_DELETED',
      null,
      `${existing.roll_number} ${existing.student_name}`,
      { receiptId: id, feeType: existing.fee_type }
    );

    await recordStudentActivity(env.DB, {
      studentId: existing.student_id,
      studentUserId: existing.user_id,
      actorUserId: admin.id,
      actorName: admin.name,
      actorRole: 'ADMIN',
      category: 'FEE',
      action: 'FEE_RECEIPT_DELETED',
      summary: `Admin deleted ${existing.fee_type === 'HOSTEL' ? `Hostel (${existing.hostel_month})` : 'College'} fee receipt`,
      details: {
        receiptId: id,
        feeType: existing.fee_type,
        hostelMonth: existing.hostel_month,
      },
    }).catch(() => {});

    return json({ ok: true });
  }

  return null;
}
