import { isExistingPin, isNewPin } from '../shared/pin';
import { extractSessionToken, verifySessionJwt } from './crypto';
import { type AuthedUser, type Env, HttpError, uid, type UserType } from './types';

export function json(data: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  });
}

export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError(400, 'Invalid JSON request body.');
  }
}

export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

export function isValidIndianPhone(raw: string): boolean {
  return /^[6-9]\d{9}$/.test(normalizeIndianPhone(raw));
}

export function validatePinFormat(pin: string, allowLegacy = false): void {
  if (!(allowLegacy ? isExistingPin(pin) : isNewPin(pin))) {
    throw new HttpError(400, allowLegacy ? 'Enter your 4- or 6-digit PIN.' : 'PIN must be exactly 6 digits.');
  }
}

export function getJwtSecret(env: Env): string {
  return env.JWT_SECRET || 'st-theresa-poc-dev-secret-change-in-prod';
}

export async function getUserDisplayName(db: D1Database, userId: string, userType: UserType): Promise<string> {
  if (userType === 'ADMIN') {
    const row = await db.prepare('SELECT is_super_admin FROM users WHERE id = ?').bind(userId).first<{ is_super_admin: number }>();
    return row?.is_super_admin === 1 ? 'Super Admin' : 'College Admin';
  }
  if (userType === 'TEACHER') {
    const row = await db.prepare('SELECT name FROM teachers WHERE user_id = ?').bind(userId).first<{ name: string }>();
    return row?.name ?? 'Teacher';
  }
  const row = await db.prepare('SELECT name FROM students WHERE user_id = ?').bind(userId).first<{ name: string }>();
  return row?.name ?? 'Student';
}

export async function requireAuth(
  request: Request,
  env: Env,
  allowedRoles?: UserType[]
): Promise<AuthedUser> {
  const token = extractSessionToken(request);
  if (!token) {
    throw new HttpError(401, 'Authentication required.');
  }

  const claims = await verifySessionJwt(token, getJwtSecret(env));
  if (!claims) {
    throw new HttpError(401, 'Session expired. Please log in again.');
  }

  const user = await env.DB.prepare(
    `SELECT u.id, u.phone, u.user_type, u.status, u.is_active, u.is_super_admin, u.session_version, u.must_change_pin,
            CASE WHEN u.user_type = 'ADMIN' THEN CASE WHEN u.is_super_admin = 1 THEN 'Super Admin' ELSE 'College Admin' END
                 WHEN u.user_type = 'TEACHER' THEN COALESCE((SELECT name FROM teachers WHERE user_id = u.id), 'Teacher')
                 ELSE COALESCE((SELECT name FROM students WHERE user_id = u.id), 'Student') END AS name
     FROM users u WHERE u.id = ?`
  )
    .bind(claims.sub)
    .first<{
      id: string;
      phone: string;
      user_type: UserType;
      status: 'PENDING_PIN' | 'ACTIVE' | 'LOCKED';
      is_active: number;
      is_super_admin: number;
      session_version: number;
      must_change_pin: number;
      name: string;
    }>();

  if (!user || user.is_active !== 1) {
    throw new HttpError(401, 'Account is inactive or no longer exists.');
  }
  if (user.must_change_pin || user.session_version !== (claims.sessionVersion ?? 0)) {
    throw new HttpError(401, 'Session expired. Please log in again.');
  }
  if (user.status === 'LOCKED') {
    throw new HttpError(403, 'Account locked. Contact admin.', 'LOCKED');
  }
  if (allowedRoles && !allowedRoles.includes(user.user_type)) {
    throw new HttpError(403, 'You do not have permission to access this resource.');
  }

  return {
    id: user.id,
    phone: user.phone,
    userType: user.user_type,
    status: user.status,
    name: user.name,
    isSuperAdmin: user.is_super_admin === 1,
  };
}

export async function isPhoneTaken(db: D1Database, phone: string, excludeUserId?: string): Promise<boolean> {
  const row = excludeUserId
    ? await db.prepare('SELECT id FROM users WHERE phone = ? AND id != ?').bind(phone, excludeUserId).first()
    : await db.prepare('SELECT id FROM users WHERE phone = ?').bind(phone).first();
  return Boolean(row);
}

export async function recordLoginLog(
  db: D1Database,
  params: {
    phoneAttempted: string;
    userId: string | null;
    userType: UserType | null;
    result: string;
    request: Request;
  }
): Promise<void> {
  const ip = params.request.headers.get('CF-Connecting-IP') || '127.0.0.1';
  const ua = (params.request.headers.get('User-Agent') || '').slice(0, 120);
  await db
    .prepare(
      'INSERT INTO login_logs (id, phone_attempted, user_id, user_type, result, ip, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      uid('log'),
      params.phoneAttempted,
      params.userId,
      params.userType,
      params.result,
      ip,
      ua,
      new Date().toISOString()
    )
    .run();
}

export async function recordAdminAction(
  db: D1Database,
  adminId: string,
  action: string,
  targetUserId: string | null,
  targetName: string | null,
  details: Record<string, unknown> = {}
): Promise<void> {
  await db
    .prepare(
      'INSERT INTO admin_action_logs (id, admin_id, action, target_user_id, target_name, created_at, details) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .bind(
      uid('aal'),
      adminId,
      action,
      targetUserId,
      targetName,
      new Date().toISOString(),
      JSON.stringify(details)
    )
    .run();
}

export type StudentActivityCategory = 'FEE' | 'MARKS' | 'NOTICE' | 'PROFILE' | 'AUTH' | 'ACCOUNT';

export async function recordStudentActivity(
  db: D1Database,
  params: {
    studentId?: string;
    studentUserId?: string;
    rollNumber?: string;
    studentName?: string;
    studentYear?: number;
    actorUserId: string;
    actorName: string;
    actorRole: UserType;
    category: StudentActivityCategory;
    action: string;
    summary: string;
    details?: Record<string, unknown>;
  }
): Promise<void> {
  let studentId = params.studentId;
  let studentUserId = params.studentUserId;
  let rollNumber = params.rollNumber;
  let studentName = params.studentName;
  let studentYear = params.studentYear;

  if (!studentId || !studentUserId || !rollNumber || !studentName || studentYear === undefined) {
    const row = studentId
      ? await db
          .prepare('SELECT id, user_id, roll_number, name, year FROM students WHERE id = ?')
          .bind(studentId)
          .first<{ id: string; user_id: string; roll_number: string; name: string; year: number }>()
      : studentUserId
        ? await db
            .prepare('SELECT id, user_id, roll_number, name, year FROM students WHERE user_id = ?')
            .bind(studentUserId)
            .first<{ id: string; user_id: string; roll_number: string; name: string; year: number }>()
        : null;

    if (!row) return;
    studentId = row.id;
    studentUserId = row.user_id;
    rollNumber = row.roll_number;
    studentName = row.name;
    studentYear = row.year;
  }

  await db
    .prepare(
      `INSERT INTO student_activity_logs (
        id, student_id, student_user_id, roll_number, student_name, student_year,
        actor_user_id, actor_name, actor_role, category, action, summary, details, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      uid('sal'),
      studentId,
      studentUserId,
      rollNumber,
      studentName,
      studentYear,
      params.actorUserId,
      params.actorName,
      params.actorRole,
      params.category,
      params.action,
      params.summary,
      JSON.stringify(params.details ?? {}),
      new Date().toISOString()
    )
    .run();
}

export async function enforceLoginRateLimit(db: D1Database, request: Request): Promise<void> {
  const ip = request.headers.get('CF-Connecting-IP') || '127.0.0.1';
  const windowSeconds = 300; // 5-minute window
  const maxAttemptsPerWindow = 25;
  const windowStart = Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds;

  const row = await db
    .prepare('SELECT count FROM rate_limits WHERE ip = ? AND window_start = ?')
    .bind(ip, windowStart)
    .first<{ count: number }>();

  if (row && row.count >= maxAttemptsPerWindow) {
    throw new HttpError(429, 'Too many login attempts from this IP. Please wait a few minutes.');
  }

  await db
    .prepare(
      'INSERT INTO rate_limits (ip, window_start, count) VALUES (?, ?, 1) ON CONFLICT(ip, window_start) DO UPDATE SET count = count + 1'
    )
    .bind(ip, windowStart)
    .run();
}
