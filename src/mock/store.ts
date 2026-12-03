import {
  type AccountStatus,
  type AdminActionLog,
  type AdminLeaveRecord,
  type AdminStats,
  type AuthSession,
  type BulkConfirmResult,
  type Exam,
  type LeaveBalance,
  type LockedUserItem,
  type LoginLog,
  type LoginResult,
  type MarksBulkPreview,
  type MarksChangeLog,
  type MarksGridResponse,
  type MarksGridRow,
  type MarksPreviewChange,
  type NoticeAudienceType,
  type NoticePayload,
  type NoticeReadsResponse,
  type NoticeRecord,
  type PaginatedResult,
  type RoleLabel,
  type StudentBulkPreview,
  type StudentBulkPreviewRow,
  type StudentMarkCellEdit,
  type StudentRecord,
  type Subject,
  type TeacherBulkPreview,
  type TeacherBulkPreviewRow,
  type TeacherLeaveAllocation,
  type TeacherLeaveRecord,
  type TeacherProfile,
  type TodayLeaveResponse,
  type UploadLog,
  type UploadRowError,
  type UserRecord,
  type UserType,
} from '../types';
import { createInitialDatabaseState, mockHashPin, type MockDatabaseState, verifyMockPin } from './seed';
import { isValidIndianPhone, normalizeIndianPhone } from '../utils/phone';
import { parseSpreadsheetFile } from '../utils/excel';
import { getISTDateKey } from '../utils/date';

const STORAGE_KEY = 'theresa_nursing_poc_db_v1';
const SESSION_KEY = 'theresa_nursing_poc_session_v1';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface StoredPreview {
  id: string;
  kind: 'TEACHERS' | 'STUDENTS' | 'MARKS';
  createdAt: number;
  createdBy: string;
  payload: unknown;
}

const previewCache = new Map<string, StoredPreview>();

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function loadDb(): MockDatabaseState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return JSON.parse(raw) as MockDatabaseState;
    }
  } catch {
    // fallback to fresh seed
  }
  const initial = createInitialDatabaseState();
  saveDb(initial);
  return initial;
}

function saveDb(db: MockDatabaseState): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
}

export function resetMockDatabase(): void {
  const initial = createInitialDatabaseState();
  saveDb(initial);
  localStorage.removeItem(SESSION_KEY);
  previewCache.clear();
}

export function getStoredSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw) as AuthSession;
    if (new Date(session.expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

function saveSession(session: AuthSession | null): void {
  if (!session) {
    localStorage.removeItem(SESSION_KEY);
  } else {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
}

function getUserDisplayName(db: MockDatabaseState, user: UserRecord): string {
  if (user.userType === 'ADMIN') return 'College Admin';
  if (user.userType === 'TEACHER') {
    return db.teachers.find((t) => t.userId === user.id)?.name ?? 'Teacher';
  }
  return db.students.find((s) => s.userId === user.id)?.name ?? 'Student';
}

function requireSession(allowed?: UserType[]): { db: MockDatabaseState; session: AuthSession; user: UserRecord } {
  const session = getStoredSession();
  if (!session) {
    throw new ApiError(401, 'Session expired. Please log in again.');
  }
  const db = loadDb();
  const user = db.users.find((u) => u.id === session.userId);
  if (!user || !user.isActive) {
    saveSession(null);
    throw new ApiError(401, 'Account is inactive or no longer exists.');
  }
  if (user.status === 'LOCKED') {
    saveSession(null);
    throw new ApiError(403, 'Account locked. Contact admin.');
  }
  if (allowed && !allowed.includes(user.userType)) {
    throw new ApiError(403, 'You do not have permission to access this resource.');
  }
  return { db, session, user };
}

function recordLoginLog(
  db: MockDatabaseState,
  phoneAttempted: string,
  user: UserRecord | null,
  result: LoginResult
) {
  const entry: LoginLog = {
    id: uid('log'),
    phoneAttempted,
    userId: user?.id ?? null,
    userName: user ? getUserDisplayName(db, user) : null,
    userType: user?.userType ?? null,
    result,
    ip: '127.0.0.1',
    userAgent: navigator.userAgent.slice(0, 80),
    createdAt: new Date().toISOString(),
  };
  db.loginLogs.unshift(entry);
}

function recordAdminAction(
  db: MockDatabaseState,
  adminUser: UserRecord,
  action: string,
  targetUser: UserRecord | null,
  targetName: string | null,
  details: Record<string, unknown> = {}
) {
  const entry: AdminActionLog = {
    id: uid('aal'),
    adminId: adminUser.id,
    adminName: getUserDisplayName(db, adminUser),
    action,
    targetUserId: targetUser?.id ?? null,
    targetName,
    createdAt: new Date().toISOString(),
    details,
  };
  db.adminActionLogs.unshift(entry);
}

function isPhoneTaken(db: MockDatabaseState, phone: string, excludeUserId?: string): boolean {
  return db.users.some((u) => u.phone === phone && u.id !== excludeUserId);
}

function cleanupExpiredPreviews() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, item] of previewCache.entries()) {
    if (item.createdAt < cutoff) {
      previewCache.delete(key);
    }
  }
}

function validatePinFormat(pin: string) {
  if (!/^\d{4}$/.test(pin)) {
    throw new ApiError(400, 'PIN must be exactly 4 digits.');
  }
}

// =======================
// AUTH ENDPOINTS
// =======================

export async function apiCheckPhone(rawPhone: string): Promise<{ status: AccountStatus | 'NOT_FOUND' }> {
  const phone = normalizeIndianPhone(rawPhone);
  if (!isValidIndianPhone(phone)) {
    throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
  }
  const db = loadDb();
  const user = db.users.find((u) => u.phone === phone && u.isActive);
  if (!user) {
    return { status: 'NOT_FOUND' };
  }
  return { status: user.status };
}

export async function apiSetPin(rawPhone: string, pin: string): Promise<AuthSession> {
  const phone = normalizeIndianPhone(rawPhone);
  validatePinFormat(pin);

  const db = loadDb();
  const user = db.users.find((u) => u.phone === phone && u.isActive);
  if (!user) {
    throw new ApiError(404, 'Phone number not registered. Contact your college admin.');
  }
  if (user.status !== 'PENDING_PIN') {
    throw new ApiError(400, 'PIN is already set for this account. Please log in with your PIN.');
  }

  user.pinHash = mockHashPin(pin);
  user.status = 'ACTIVE';
  user.failedAttempts = 0;
  user.lastLoginAt = new Date().toISOString();

  // Mirror status onto teacher/student projection
  const teacher = db.teachers.find((t) => t.userId === user.id);
  if (teacher) {
    teacher.status = 'ACTIVE';
    teacher.failedAttempts = 0;
  }
  const student = db.students.find((s) => s.userId === user.id);
  if (student) {
    student.status = 'ACTIVE';
    student.failedAttempts = 0;
  }

  recordLoginLog(db, phone, user, 'PIN_SET');
  saveDb(db);

  const session: AuthSession = {
    token: uid('tok'),
    userId: user.id,
    userType: user.userType,
    phone: user.phone,
    name: getUserDisplayName(db, user),
    status: user.status,
    expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
  };
  saveSession(session);
  return session;
}

export async function apiLogin(rawPhone: string, pin: string): Promise<AuthSession> {
  const phone = normalizeIndianPhone(rawPhone);
  if (!isValidIndianPhone(phone)) {
    throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
  }
  validatePinFormat(pin);

  const db = loadDb();
  const user = db.users.find((u) => u.phone === phone);

  if (!user) {
    recordLoginLog(db, phone, null, 'FAIL_UNKNOWN_PHONE');
    saveDb(db);
    throw new ApiError(401, 'Phone number not registered. Contact your college admin.', 'NOT_FOUND');
  }

  if (!user.isActive) {
    recordLoginLog(db, phone, user, 'FAIL_DEACTIVATED');
    saveDb(db);
    throw new ApiError(403, 'Account has been deactivated. Contact your college admin.', 'DEACTIVATED');
  }

  if (user.status === 'LOCKED') {
    recordLoginLog(db, phone, user, 'FAIL_LOCKED');
    saveDb(db);
    throw new ApiError(403, 'Account locked. Contact admin.', 'LOCKED');
  }

  if (user.status === 'PENDING_PIN') {
    throw new ApiError(400, 'Please set your 4-digit PIN first.', 'PENDING_PIN');
  }

  if (!verifyMockPin(pin, user.pinHash)) {
    recordLoginLog(db, phone, user, 'FAIL_WRONG_PIN');

    if (user.userType !== 'ADMIN') {
      user.failedAttempts += 1;
      const remaining = Math.max(0, 3 - user.failedAttempts);
      if (user.failedAttempts >= 3) {
        user.status = 'LOCKED';
        user.lockedAt = new Date().toISOString();
      }
      const teacher = db.teachers.find((t) => t.userId === user.id);
      if (teacher) {
        teacher.status = user.status;
        teacher.failedAttempts = user.failedAttempts;
      }
      const student = db.students.find((s) => s.userId === user.id);
      if (student) {
        student.status = user.status;
        student.failedAttempts = user.failedAttempts;
      }
      saveDb(db);

      if (user.status === 'LOCKED') {
        throw new ApiError(403, 'Account locked after 3 failed PIN attempts. Contact admin.', 'LOCKED', {
          remainingAttempts: 0,
        });
      }
      throw new ApiError(
        401,
        `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
        'WRONG_PIN',
        { remainingAttempts: remaining }
      );
    }

    saveDb(db);
    throw new ApiError(401, 'Invalid phone number or PIN.', 'WRONG_PIN');
  }

  // Success
  user.failedAttempts = 0;
  user.lastLoginAt = new Date().toISOString();
  const teacher = db.teachers.find((t) => t.userId === user.id);
  if (teacher) teacher.failedAttempts = 0;
  const student = db.students.find((s) => s.userId === user.id);
  if (student) student.failedAttempts = 0;

  recordLoginLog(db, phone, user, 'SUCCESS');
  saveDb(db);

  const session: AuthSession = {
    token: uid('tok'),
    userId: user.id,
    userType: user.userType,
    phone: user.phone,
    name: getUserDisplayName(db, user),
    status: user.status,
    expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
  };
  saveSession(session);
  return session;
}

export async function apiChangePin(currentPin: string, newPin: string): Promise<void> {
  const { db, user } = requireSession();
  validatePinFormat(currentPin);
  validatePinFormat(newPin);

  if (!verifyMockPin(currentPin, user.pinHash)) {
    throw new ApiError(400, 'Current PIN is incorrect.');
  }
  if (currentPin === newPin) {
    throw new ApiError(400, 'New PIN must be different from your current PIN.');
  }

  user.pinHash = mockHashPin(newPin);
  recordLoginLog(db, user.phone, user, 'PIN_CHANGED');
  saveDb(db);
}

export async function apiLogout(): Promise<void> {
  saveSession(null);
}

export async function apiGetMe(): Promise<AuthSession> {
  const { db, session, user } = requireSession();
  const updated: AuthSession = {
    ...session,
    phone: user.phone,
    name: getUserDisplayName(db, user),
    status: user.status,
  };
  saveSession(updated);
  return updated;
}

// =======================
// ADMIN STATS & LOGS
// =======================

export async function apiGetAdminStats(): Promise<AdminStats> {
  const { db } = requireSession(['ADMIN']);
  const activeStudents = db.students.filter((s) => s.isActive);
  const activeTeachers = db.teachers.filter((t) => t.isActive);
  const activeUsers = db.users.filter((u) => u.isActive);
  const cutoff24h = Date.now() - 24 * 3600 * 1000;

  const failedLogins24h = db.loginLogs.filter(
    (l) =>
      new Date(l.createdAt).getTime() >= cutoff24h &&
      (l.result === 'FAIL_WRONG_PIN' ||
        l.result === 'FAIL_LOCKED' ||
        l.result === 'FAIL_UNKNOWN_PHONE' ||
        l.result === 'FAIL_DEACTIVATED')
  ).length;

  const lastMarksUpload = db.uploadLogs
    .filter((u) => u.uploadType === 'MARKS')
    .sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime())[0];

  return {
    totalStudents: activeStudents.length,
    totalTeachers: activeTeachers.length,
    pendingPinCount: activeUsers.filter((u) => u.status === 'PENDING_PIN').length,
    lockedCount: activeUsers.filter((u) => u.status === 'LOCKED').length,
    failedLogins24h,
    lastMarksUploadAt: lastMarksUpload?.uploadedAt ?? null,
  };
}

export async function apiGetLockedUsers(): Promise<LockedUserItem[]> {
  const { db } = requireSession(['ADMIN']);
  return db.users
    .filter((u) => u.isActive && u.status === 'LOCKED')
    .map((u) => {
      const teacher = db.teachers.find((t) => t.userId === u.id);
      const student = db.students.find((s) => s.userId === u.id);
      return {
        userId: u.id,
        userType: u.userType,
        name: getUserDisplayName(db, u),
        phone: u.phone,
        rollNumber: student?.rollNumber,
        roleLabelName: teacher?.roleLabelName,
        failedAttempts: u.failedAttempts,
        lockedAt: u.lockedAt,
      };
    });
}

export async function apiResetUserPin(targetUserId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const target = db.users.find((u) => u.id === targetUserId && u.isActive);
  if (!target) {
    throw new ApiError(404, 'User not found.');
  }
  if (target.userType === 'ADMIN') {
    throw new ApiError(400, 'Use Change PIN in Profile to update the Admin PIN.');
  }

  target.pinHash = null;
  target.status = 'PENDING_PIN';
  target.failedAttempts = 0;
  target.lockedAt = null;

  const teacher = db.teachers.find((t) => t.userId === target.id);
  if (teacher) {
    teacher.status = 'PENDING_PIN';
    teacher.failedAttempts = 0;
  }
  const student = db.students.find((s) => s.userId === target.id);
  if (student) {
    student.status = 'PENDING_PIN';
    student.failedAttempts = 0;
  }

  recordAdminAction(db, admin, 'PIN_RESET', target, getUserDisplayName(db, target));
  saveDb(db);
}

export async function apiUnlockUser(targetUserId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const target = db.users.find((u) => u.id === targetUserId && u.isActive);
  if (!target) {
    throw new ApiError(404, 'User not found.');
  }
  if (target.status !== 'LOCKED') {
    throw new ApiError(400, 'Account is not locked.');
  }

  const nextStatus: AccountStatus = target.pinHash ? 'ACTIVE' : 'PENDING_PIN';
  target.status = nextStatus;
  target.failedAttempts = 0;
  target.lockedAt = null;

  const teacher = db.teachers.find((t) => t.userId === target.id);
  if (teacher) {
    teacher.status = nextStatus;
    teacher.failedAttempts = 0;
  }
  const student = db.students.find((s) => s.userId === target.id);
  if (student) {
    student.status = nextStatus;
    student.failedAttempts = 0;
  }

  recordAdminAction(db, admin, 'UNLOCK', target, getUserDisplayName(db, target));
  saveDb(db);
}

// =======================
// ROLES (ADMIN ONLY)
// =======================

export async function apiGetRoles(): Promise<RoleLabel[]> {
  const { db } = requireSession(['ADMIN']);
  return [...db.roleLabels].sort((a, b) => a.name.localeCompare(b.name));
}

export async function apiCreateRole(name: string): Promise<RoleLabel> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const trimmed = name.trim();
  if (!trimmed) {
    throw new ApiError(400, 'Role name is required.');
  }
  if (db.roleLabels.some((r) => r.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new ApiError(409, `Role "${trimmed}" already exists.`);
  }
  const role: RoleLabel = {
    id: uid('role'),
    name: trimmed,
    createdAt: new Date().toISOString(),
  };
  db.roleLabels.push(role);
  recordAdminAction(db, admin, 'ROLE_CREATED', null, trimmed);
  saveDb(db);
  return role;
}

export async function apiRenameRole(roleId: string, name: string): Promise<RoleLabel> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const trimmed = name.trim();
  if (!trimmed) {
    throw new ApiError(400, 'Role name is required.');
  }
  const role = db.roleLabels.find((r) => r.id === roleId);
  if (!role) {
    throw new ApiError(404, 'Role label not found.');
  }
  if (db.roleLabels.some((r) => r.id !== roleId && r.name.toLowerCase() === trimmed.toLowerCase())) {
    throw new ApiError(409, `Role "${trimmed}" already exists.`);
  }
  const oldName = role.name;
  role.name = trimmed;
  for (const t of db.teachers) {
    if (t.roleLabelId === roleId) {
      t.roleLabelName = trimmed;
    }
  }
  recordAdminAction(db, admin, 'ROLE_UPDATED', null, trimmed, { oldName, newName: trimmed });
  saveDb(db);
  return role;
}

export async function apiDeleteRole(roleId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const role = db.roleLabels.find((r) => r.id === roleId);
  if (!role) {
    throw new ApiError(404, 'Role label not found.');
  }
  const assignedCount = db.teachers.filter((t) => t.isActive && t.roleLabelId === roleId).length;
  if (assignedCount > 0) {
    throw new ApiError(
      409,
      `Cannot delete "${role.name}" because it is assigned to ${assignedCount} teacher${assignedCount > 1 ? 's' : ''}. Unassign first.`
    );
  }
  db.roleLabels = db.roleLabels.filter((r) => r.id !== roleId);
  recordAdminAction(db, admin, 'ROLE_DELETED', null, role.name);
  saveDb(db);
}

// =======================
// TEACHERS (ADMIN ONLY)
// =======================

export async function apiGetTeachers(params?: {
  q?: string;
  sort?: 'name_asc' | 'name_desc';
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<TeacherProfile>> {
  const { db } = requireSession(['ADMIN']);
  const q = (params?.q ?? '').trim().toLowerCase();
  const sort = params?.sort ?? 'name_asc';
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = params?.pageSize ?? 25;

  let list = db.teachers.filter((t) => t.isActive);
  if (q) {
    list = list.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.phone.includes(q) ||
        (t.roleLabelName?.toLowerCase().includes(q) ?? false)
    );
  }

  list.sort((a, b) =>
    sort === 'name_desc' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name)
  );

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const items = list.slice((safePage - 1) * pageSize, safePage * pageSize);

  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGetTeacherById(teacherId: string): Promise<TeacherProfile> {
  const { db } = requireSession(['ADMIN']);
  const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
  if (!teacher) {
    throw new ApiError(404, 'Teacher not found.');
  }
  return teacher;
}

export async function apiCreateTeacher(input: {
  name: string;
  phone: string;
  roleLabelId?: string | null;
}): Promise<TeacherProfile> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const name = input.name.trim();
  const phone = normalizeIndianPhone(input.phone);

  if (!name) throw new ApiError(400, 'Teacher name is required.');
  if (!isValidIndianPhone(phone)) throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
  if (isPhoneTaken(db, phone)) {
    throw new ApiError(409, `Phone number ${phone} is already registered to another account.`);
  }

  const role = input.roleLabelId ? db.roleLabels.find((r) => r.id === input.roleLabelId) ?? null : null;
  const now = new Date().toISOString();
  const userId = uid('usr-tch');
  const teacherId = uid('tch');

  const newUser: UserRecord = {
    id: userId,
    phone,
    userType: 'TEACHER',
    pinHash: null,
    status: 'PENDING_PIN',
    failedAttempts: 0,
    lockedAt: null,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    createdBy: admin.id,
  };

  const newTeacher: TeacherProfile = {
    id: teacherId,
    userId,
    name,
    phone,
    status: 'PENDING_PIN',
    failedAttempts: 0,
    isActive: true,
    roleLabelId: role?.id ?? null,
    roleLabelName: role?.name ?? null,
    photoUrl: null,
    qualification: null,
    email: null,
    updatedAt: now,
    createdAt: now,
  };

  db.users.push(newUser);
  db.teachers.push(newTeacher);
  recordAdminAction(db, admin, 'TEACHER_CREATED', newUser, name, { phone, roleLabel: role?.name ?? null });
  saveDb(db);
  return newTeacher;
}

export async function apiUpdateTeacher(
  teacherId: string,
  input: { name?: string; phone?: string; roleLabelId?: string | null }
): Promise<TeacherProfile> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher not found.');
  const user = db.users.find((u) => u.id === teacher.userId);
  if (!user) throw new ApiError(404, 'Associated user record not found.');

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new ApiError(400, 'Teacher name is required.');
    teacher.name = trimmed;
  }

  if (input.phone !== undefined) {
    const phone = normalizeIndianPhone(input.phone);
    if (!isValidIndianPhone(phone)) throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
    if (isPhoneTaken(db, phone, user.id)) {
      throw new ApiError(409, `Phone number ${phone} is already registered to another account.`);
    }
    teacher.phone = phone;
    user.phone = phone;
  }

  if (input.roleLabelId !== undefined) {
    if (input.roleLabelId === null || input.roleLabelId === '') {
      teacher.roleLabelId = null;
      teacher.roleLabelName = null;
    } else {
      const role = db.roleLabels.find((r) => r.id === input.roleLabelId);
      if (!role) throw new ApiError(404, 'Selected role label not found.');
      teacher.roleLabelId = role.id;
      teacher.roleLabelName = role.name;
    }
    recordAdminAction(db, admin, 'ROLE_ASSIGNED', user, teacher.name, {
      roleLabel: teacher.roleLabelName,
    });
  }

  teacher.updatedAt = new Date().toISOString();
  recordAdminAction(db, admin, 'TEACHER_UPDATED', user, teacher.name);
  saveDb(db);
  return teacher;
}

export async function apiDeleteTeacher(teacherId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher not found.');
  const user = db.users.find((u) => u.id === teacher.userId);

  teacher.isActive = false;
  teacher.updatedAt = new Date().toISOString();
  if (user) {
    user.isActive = false;
  }

  recordAdminAction(db, admin, 'TEACHER_DELETED', user ?? null, teacher.name);
  saveDb(db);
}

export async function apiPreviewTeachersBulk(file: File): Promise<TeacherBulkPreview> {
  const { db, user: admin } = requireSession(['ADMIN']);
  cleanupExpiredPreviews();

  const parsed = await parseSpreadsheetFile(file);
  const validRows: TeacherBulkPreviewRow[] = [];
  const errors: UploadRowError[] = [];
  const seenPhones = new Set<string>();

  for (const row of parsed.rows) {
    const rawName = row.values['name'] ?? '';
    const rawPhone = row.values['phone'] ?? '';
    const phone = normalizeIndianPhone(rawPhone);

    if (!rawName) {
      errors.push({ rowNumber: row.rowNumber, field: 'Name', identifier: rawPhone, reason: 'Name is required.' });
      continue;
    }
    if (!rawPhone || !isValidIndianPhone(phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Phone',
        identifier: rawName,
        reason: 'Phone must be a valid 10-digit Indian mobile number.',
      });
      continue;
    }
    if (seenPhones.has(phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Phone',
        identifier: phone,
        reason: 'Duplicate phone number within this upload file.',
      });
      continue;
    }
    if (isPhoneTaken(db, phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Phone',
        identifier: phone,
        reason: 'Phone number already exists in the system.',
      });
      continue;
    }

    seenPhones.add(phone);
    validRows.push({ rowNumber: row.rowNumber, name: rawName, phone });
  }

  const preview: TeacherBulkPreview = {
    previewId: uid('prev-tch'),
    fileName: file.name,
    totalRows: parsed.rows.length,
    validRows,
    errors,
  };

  previewCache.set(preview.previewId, {
    id: preview.previewId,
    kind: 'TEACHERS',
    createdAt: Date.now(),
    createdBy: admin.id,
    payload: preview,
  });

  return preview;
}

export async function apiConfirmTeachersBulk(previewId: string): Promise<BulkConfirmResult> {
  const { db, user: admin } = requireSession(['ADMIN']);
  cleanupExpiredPreviews();

  const entry = previewCache.get(previewId);
  if (!entry || entry.kind !== 'TEACHERS') {
    throw new ApiError(404, 'Upload preview expired or invalid. Please upload the file again.');
  }

  const preview = entry.payload as TeacherBulkPreview;
  const now = new Date().toISOString();
  let added = 0;

  for (const row of preview.validRows) {
    if (isPhoneTaken(db, row.phone)) continue;
    const userId = uid('usr-tch');
    db.users.push({
      id: userId,
      phone: row.phone,
      userType: 'TEACHER',
      pinHash: null,
      status: 'PENDING_PIN',
      failedAttempts: 0,
      lockedAt: null,
      isActive: true,
      lastLoginAt: null,
      createdAt: now,
      createdBy: admin.id,
    });
    db.teachers.push({
      id: uid('tch'),
      userId,
      name: row.name,
      phone: row.phone,
      status: 'PENDING_PIN',
      failedAttempts: 0,
      isActive: true,
      roleLabelId: null,
      roleLabelName: null,
      photoUrl: null,
      qualification: null,
      email: null,
      updatedAt: now,
      createdAt: now,
    });
    added += 1;
  }

  const uploadLog: UploadLog = {
    id: uid('upl'),
    uploadType: 'TEACHERS',
    uploadedBy: admin.id,
    uploadedByName: getUserDisplayName(db, admin),
    uploadedAt: now,
    fileName: preview.fileName,
    year: null,
    examId: null,
    examName: null,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: 0,
    rowsFailed: preview.errors.length,
    resultSummary: preview.errors,
  };
  db.uploadLogs.unshift(uploadLog);
  previewCache.delete(previewId);
  saveDb(db);

  return {
    uploadLogId: uploadLog.id,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: 0,
    rowsFailed: preview.errors.length,
    errors: preview.errors,
  };
}

// =======================
// STUDENTS (ADMIN + TEACHER)
// =======================

export async function apiGetStudents(params?: {
  year?: number;
  q?: string;
  sort?: 'roll_asc' | 'roll_desc' | 'name_asc' | 'name_desc';
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<StudentRecord>> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const year = params?.year ?? 1;
  const q = (params?.q ?? '').trim().toLowerCase();
  const sort = params?.sort ?? 'roll_asc';
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = params?.pageSize ?? 25;

  let list = db.students.filter((s) => s.isActive && s.year === year);

  if (q) {
    list = list.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.rollNumber.toLowerCase().includes(q) ||
        (s.registrationNumber?.toLowerCase().includes(q) ?? false) ||
        s.phone.includes(q) ||
        (s.parentPhone?.includes(q) ?? false)
    );
  }

  list.sort((a, b) => {
    switch (sort) {
      case 'roll_desc':
        return b.rollNumber.localeCompare(a.rollNumber, undefined, { numeric: true });
      case 'name_asc':
        return a.name.localeCompare(b.name);
      case 'name_desc':
        return b.name.localeCompare(a.name);
      case 'roll_asc':
      default:
        return a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true });
    }
  });

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const items = list.slice((safePage - 1) * pageSize, safePage * pageSize);

  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGlobalSearchStudents(
  qRaw: string,
  page = 1,
  pageSize = 20
): Promise<PaginatedResult<StudentRecord>> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const q = qRaw.trim().toLowerCase();
  if (!q) {
    return { items: [], total: 0, page: 1, pageSize, totalPages: 1 };
  }

  const matches = db.students
    .filter(
      (s) =>
        s.isActive &&
        (s.name.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q) ||
          (s.registrationNumber?.toLowerCase().includes(q) ?? false) ||
          s.phone.includes(q) ||
          (s.parentPhone?.includes(q) ?? false))
    )
    .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));

  const total = matches.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const items = matches.slice((safePage - 1) * pageSize, safePage * pageSize);
  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGetStudentById(studentId: string): Promise<{
  student: StudentRecord;
  subjects: Subject[];
  exams: Exam[];
  marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
}> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const student = db.students.find((s) => s.id === studentId && s.isActive);
  if (!student) {
    throw new ApiError(404, 'Student not found.');
  }
  const subjects = [...db.subjects]
    .filter((s) => s.year === student.year)
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const exams = [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder);
  const marks = db.marks
    .filter((m) => m.studentId === student.id)
    .map((m) => ({
      subjectId: m.subjectId,
      examId: m.examId,
      marksObtained: m.marksObtained,
      isAbsent: m.isAbsent,
    }));

  return { student, subjects, exams, marks };
}

export async function apiCreateStudent(input: {
  rollNumber: string;
  registrationNumber?: string;
  name: string;
  phone: string;
  parentPhone?: string;
  year?: number;
}): Promise<StudentRecord> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  const year = input.year ?? 1;
  if (year !== 1) {
    throw new ApiError(400, 'Only BSc Nursing 1st Year is enabled in the POC.');
  }

  const rollNumber = input.rollNumber.trim();
  const name = input.name.trim();
  const phone = normalizeIndianPhone(input.phone);
  const parentPhone = input.parentPhone?.trim() ? normalizeIndianPhone(input.parentPhone) : null;
  const registrationNumber = input.registrationNumber?.trim() || null;

  if (!rollNumber) throw new ApiError(400, 'Roll number is required.');
  if (!name) throw new ApiError(400, 'Student name is required.');
  if (!isValidIndianPhone(phone)) throw new ApiError(400, 'Enter a valid 10-digit student mobile number.');
  if (parentPhone && !isValidIndianPhone(parentPhone)) {
    throw new ApiError(400, 'Parent phone must be a valid 10-digit Indian mobile number.');
  }

  if (isPhoneTaken(db, phone)) {
    throw new ApiError(409, `Phone number ${phone} is already registered to another account.`);
  }
  if (db.students.some((s) => s.isActive && s.year === year && s.rollNumber.toLowerCase() === rollNumber.toLowerCase())) {
    throw new ApiError(409, `Roll number ${rollNumber} already exists in Year ${year}.`);
  }

  const now = new Date().toISOString();
  const userId = uid('usr-stu');
  const studentId = uid('stu');

  db.users.push({
    id: userId,
    phone,
    userType: 'STUDENT',
    pinHash: null,
    status: 'PENDING_PIN',
    failedAttempts: 0,
    lockedAt: null,
    isActive: true,
    lastLoginAt: null,
    createdAt: now,
    createdBy: actor.id,
  });

  const student: StudentRecord = {
    id: studentId,
    userId,
    rollNumber,
    registrationNumber,
    name,
    phone,
    parentPhone,
    address: null,
    emergencyContact: null,
    email: null,
    program: 'BSc Nursing',
    year,
    status: 'PENDING_PIN',
    failedAttempts: 0,
    isActive: true,
    createdAt: now,
    createdBy: actor.id,
  };
  db.students.push(student);
  saveDb(db);
  return student;
}

export async function apiUpdateStudent(
  studentId: string,
  input: {
    rollNumber?: string;
    registrationNumber?: string | null;
    name?: string;
    phone?: string;
    parentPhone?: string | null;
  }
): Promise<StudentRecord> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const student = db.students.find((s) => s.id === studentId && s.isActive);
  if (!student) throw new ApiError(404, 'Student not found.');
  const user = db.users.find((u) => u.id === student.userId);
  if (!user) throw new ApiError(404, 'User record not found.');

  if (input.rollNumber !== undefined) {
    const roll = input.rollNumber.trim();
    if (!roll) throw new ApiError(400, 'Roll number is required.');
    if (
      db.students.some(
        (s) => s.id !== studentId && s.isActive && s.year === student.year && s.rollNumber.toLowerCase() === roll.toLowerCase()
      )
    ) {
      throw new ApiError(409, `Roll number ${roll} already exists in Year ${student.year}.`);
    }
    student.rollNumber = roll;
  }

  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new ApiError(400, 'Student name is required.');
    student.name = trimmed;
  }

  if (input.phone !== undefined) {
    const phone = normalizeIndianPhone(input.phone);
    if (!isValidIndianPhone(phone)) throw new ApiError(400, 'Enter a valid 10-digit student mobile number.');
    if (isPhoneTaken(db, phone, user.id)) {
      throw new ApiError(409, `Phone number ${phone} is already registered to another account.`);
    }
    student.phone = phone;
    user.phone = phone;
  }

  if (input.parentPhone !== undefined) {
    const pp = input.parentPhone?.trim() ? normalizeIndianPhone(input.parentPhone) : null;
    if (pp && !isValidIndianPhone(pp)) {
      throw new ApiError(400, 'Parent phone must be a valid 10-digit Indian mobile number.');
    }
    student.parentPhone = pp;
  }

  if (input.registrationNumber !== undefined) {
    student.registrationNumber = input.registrationNumber?.trim() || null;
  }

  saveDb(db);
  return student;
}

export async function apiDeleteStudent(studentId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const student = db.students.find((s) => s.id === studentId && s.isActive);
  if (!student) throw new ApiError(404, 'Student not found.');
  const user = db.users.find((u) => u.id === student.userId);

  student.isActive = false;
  if (user) user.isActive = false;

  recordAdminAction(db, admin, 'STUDENT_DELETED', user ?? null, student.name, {
    rollNumber: student.rollNumber,
  });
  saveDb(db);
}

export async function apiPreviewStudentsBulk(file: File, year = 1): Promise<StudentBulkPreview> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  cleanupExpiredPreviews();
  if (year !== 1) {
    throw new ApiError(400, 'Only BSc Nursing 1st Year is enabled in the POC.');
  }

  const parsed = await parseSpreadsheetFile(file);
  const validRows: StudentBulkPreviewRow[] = [];
  const errors: UploadRowError[] = [];
  const seenPhones = new Set<string>();
  const seenRolls = new Set<string>();

  for (const row of parsed.rows) {
    const rollNumber = row.values['roll number'] ?? '';
    const registrationNumber = row.values['registration number'] || null;
    const name = row.values['name'] ?? '';
    const rawPhone = row.values['student phone'] ?? '';
    const rawParentPhone = row.values['parent phone'] ?? '';
    const phone = normalizeIndianPhone(rawPhone);
    const parentPhone = rawParentPhone ? normalizeIndianPhone(rawParentPhone) : null;

    if (!rollNumber) {
      errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', identifier: name, reason: 'Roll Number is required.' });
      continue;
    }
    if (!name) {
      errors.push({ rowNumber: row.rowNumber, field: 'Name', identifier: rollNumber, reason: 'Name is required.' });
      continue;
    }
    if (!rawPhone || !isValidIndianPhone(phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Student Phone',
        identifier: rollNumber,
        reason: 'Student Phone must be a valid 10-digit Indian mobile number.',
      });
      continue;
    }
    if (parentPhone && !isValidIndianPhone(parentPhone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Parent Phone',
        identifier: rollNumber,
        reason: 'Parent Phone must be a valid 10-digit Indian mobile number if provided.',
      });
      continue;
    }
    if (seenPhones.has(phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Student Phone',
        identifier: phone,
        reason: 'Duplicate student phone within this file.',
      });
      continue;
    }
    if (isPhoneTaken(db, phone)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Student Phone',
        identifier: phone,
        reason: 'Phone number already exists in the system (Admin/Teacher/Student).',
      });
      continue;
    }

    const rollKey = rollNumber.toLowerCase();
    if (seenRolls.has(rollKey)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Roll Number',
        identifier: rollNumber,
        reason: 'Duplicate roll number within this file.',
      });
      continue;
    }
    if (db.students.some((s) => s.isActive && s.year === year && s.rollNumber.toLowerCase() === rollKey)) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Roll Number',
        identifier: rollNumber,
        reason: `Roll number ${rollNumber} already exists in Year ${year}.`,
      });
      continue;
    }

    seenPhones.add(phone);
    seenRolls.add(rollKey);
    validRows.push({
      rowNumber: row.rowNumber,
      rollNumber,
      registrationNumber,
      name,
      phone,
      parentPhone,
    });
  }

  const preview: StudentBulkPreview = {
    previewId: uid('prev-stu'),
    fileName: file.name,
    year,
    totalRows: parsed.rows.length,
    validRows,
    errors,
  };

  previewCache.set(preview.previewId, {
    id: preview.previewId,
    kind: 'STUDENTS',
    createdAt: Date.now(),
    createdBy: actor.id,
    payload: preview,
  });

  return preview;
}

export async function apiConfirmStudentsBulk(previewId: string): Promise<BulkConfirmResult> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  cleanupExpiredPreviews();

  const entry = previewCache.get(previewId);
  if (!entry || entry.kind !== 'STUDENTS') {
    throw new ApiError(404, 'Upload preview expired or invalid. Please upload the file again.');
  }

  const preview = entry.payload as StudentBulkPreview;
  const now = new Date().toISOString();
  let added = 0;

  for (const row of preview.validRows) {
    if (isPhoneTaken(db, row.phone)) continue;
    const userId = uid('usr-stu');
    db.users.push({
      id: userId,
      phone: row.phone,
      userType: 'STUDENT',
      pinHash: null,
      status: 'PENDING_PIN',
      failedAttempts: 0,
      lockedAt: null,
      isActive: true,
      lastLoginAt: null,
      createdAt: now,
      createdBy: actor.id,
    });

    db.students.push({
      id: uid('stu'),
      userId,
      rollNumber: row.rollNumber,
      registrationNumber: row.registrationNumber,
      name: row.name,
      phone: row.phone,
      parentPhone: row.parentPhone,
      address: null,
      emergencyContact: null,
      email: null,
      program: 'BSc Nursing',
      year: preview.year,
      status: 'PENDING_PIN',
      failedAttempts: 0,
      isActive: true,
      createdAt: now,
      createdBy: actor.id,
    });
    added += 1;
  }

  const uploadLog: UploadLog = {
    id: uid('upl'),
    uploadType: 'STUDENTS',
    uploadedBy: actor.id,
    uploadedByName: getUserDisplayName(db, actor),
    uploadedAt: now,
    fileName: preview.fileName,
    year: preview.year,
    examId: null,
    examName: null,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: 0,
    rowsFailed: preview.errors.length,
    resultSummary: preview.errors,
  };
  db.uploadLogs.unshift(uploadLog);
  previewCache.delete(previewId);
  saveDb(db);

  return {
    uploadLogId: uploadLog.id,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: 0,
    rowsFailed: preview.errors.length,
    errors: preview.errors,
  };
}

// =======================
// MARKS (ADMIN + TEACHER)
// =======================

export async function apiGetExamsAndSubjects(year = 1): Promise<{ exams: Exam[]; subjects: Subject[] }> {
  const { db } = requireSession();
  return {
    exams: [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder),
    subjects: [...db.subjects].filter((s) => s.year === year).sort((a, b) => a.displayOrder - b.displayOrder),
  };
}

export async function apiGetMarksGrid(year = 1, examId: string): Promise<MarksGridResponse> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new ApiError(404, 'Exam not found.');

  const subjects = [...db.subjects]
    .filter((s) => s.year === year)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  const students = db.students
    .filter((s) => s.isActive && s.year === year)
    .sort((a, b) => a.rollNumber.localeCompare(b.rollNumber, undefined, { numeric: true }));

  const marksByKey = new Map(
    db.marks.filter((m) => m.examId === examId).map((m) => [`${m.studentId}:${m.subjectId}`, m])
  );

  const rows: MarksGridRow[] = students.map((stu) => {
    const cells: MarksGridRow['cells'] = {};
    for (const sub of subjects) {
      const m = marksByKey.get(`${stu.id}:${sub.id}`);
      cells[sub.id] = {
        marksObtained: m?.marksObtained ?? null,
        isAbsent: m?.isAbsent ?? false,
        updatedAt: m?.updatedAt ?? null,
      };
    }
    return {
      studentId: stu.id,
      rollNumber: stu.rollNumber,
      name: stu.name,
      cells,
    };
  });

  return { year, exam, subjects, rows };
}

function validateMarkInput(marksObtained: number | null, isAbsent: boolean, maxMarks: number) {
  if (isAbsent) {
    if (marksObtained !== null) {
      throw new ApiError(400, 'Absent entry cannot have numeric marks.');
    }
    return;
  }
  if (marksObtained === null) return;
  if (Number.isNaN(marksObtained) || marksObtained < 0 || marksObtained > maxMarks) {
    throw new ApiError(400, `Marks must be between 0 and ${maxMarks}.`);
  }
  // Max 1 decimal place
  if (Math.round(marksObtained * 10) !== marksObtained * 10) {
    throw new ApiError(400, 'Marks can have at most 1 decimal place.');
  }
}

export async function apiPatchMarks(
  examId: string,
  edits: StudentMarkCellEdit[]
): Promise<{ updatedCount: number }> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new ApiError(404, 'Exam not found.');

  const now = new Date().toISOString();
  let updatedCount = 0;

  for (const edit of edits) {
    validateMarkInput(edit.marksObtained, edit.isAbsent, exam.maxMarks);
    const student = db.students.find((s) => s.id === edit.studentId && s.isActive);
    const subject = db.subjects.find((s) => s.id === edit.subjectId);
    if (!student || !subject) {
      throw new ApiError(404, 'Invalid student or subject in marks edit.');
    }

    const existing = db.marks.find(
      (m) => m.studentId === edit.studentId && m.subjectId === edit.subjectId && m.examId === examId
    );

    const oldVal = existing?.marksObtained ?? null;
    const oldAbs = existing?.isAbsent ?? false;
    const newVal = edit.isAbsent ? null : edit.marksObtained;
    const newAbs = edit.isAbsent;

    if (oldVal === newVal && oldAbs === newAbs) {
      continue;
    }

    let marksId: string;
    if (existing) {
      existing.marksObtained = newVal;
      existing.isAbsent = newAbs;
      existing.updatedBy = actor.id;
      existing.updatedAt = now;
      marksId = existing.id;
    } else {
      marksId = uid('mrk');
      db.marks.push({
        id: marksId,
        studentId: student.id,
        subjectId: subject.id,
        examId: exam.id,
        marksObtained: newVal,
        isAbsent: newAbs,
        updatedBy: actor.id,
        updatedAt: now,
      });
    }

    db.marksChangeLogs.unshift({
      id: uid('mcl'),
      marksId,
      studentId: student.id,
      studentName: student.name,
      rollNumber: student.rollNumber,
      subjectId: subject.id,
      subjectName: subject.name,
      examId: exam.id,
      examName: exam.name,
      oldValue: oldVal,
      newValue: newVal,
      oldAbsent: oldAbs,
      newAbsent: newAbs,
      changedBy: actor.id,
      changedByName: getUserDisplayName(db, actor),
      changedAt: now,
      source: 'MANUAL',
    });

    updatedCount += 1;
  }

  saveDb(db);
  return { updatedCount };
}

function parseMarksCell(raw: string, maxMarks: number): { valid: true; value: number | null; isAbsent: boolean } | { valid: false; reason: string } {
  const trimmed = raw.trim();
  if (trimmed === '') {
    return { valid: true, value: null, isAbsent: false };
  }
  if (trimmed.toUpperCase() === 'AB') {
    return { valid: true, value: null, isAbsent: true };
  }
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { valid: false, reason: `"${trimmed}" is not a valid number or AB.` };
  }
  const num = Number(trimmed);
  if (num < 0 || num > maxMarks) {
    return { valid: false, reason: `Value ${num} is out of range (0–${maxMarks}).` };
  }
  if (Math.round(num * 10) !== num * 10) {
    return { valid: false, reason: `Value ${num} has more than 1 decimal place.` };
  }
  return { valid: true, value: num, isAbsent: false };
}

export async function apiPreviewMarksBulk(
  file: File,
  year: number,
  examId: string
): Promise<MarksBulkPreview> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  cleanupExpiredPreviews();

  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new ApiError(404, 'Selected exam not found.');

  const subjects = db.subjects.filter((s) => s.year === year);
  const parsed = await parseSpreadsheetFile(file);

  const studentsByRoll = new Map(
    db.students
      .filter((s) => s.isActive && s.year === year)
      .map((s) => [s.rollNumber.toLowerCase(), s])
  );

  const newEntries: MarksPreviewChange[] = [];
  const updates: MarksPreviewChange[] = [];
  const errors: UploadRowError[] = [];
  let unchangedCount = 0;

  for (const row of parsed.rows) {
    const rollRaw = row.values['roll number'] ?? '';
    if (!rollRaw) {
      errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', reason: 'Roll Number is required.' });
      continue;
    }
    const student = studentsByRoll.get(rollRaw.toLowerCase());
    if (!student) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Roll Number',
        identifier: rollRaw,
        reason: `Unknown Roll Number "${rollRaw}" for Year ${year}.`,
      });
      continue;
    }

    for (const sub of subjects) {
      const cellRaw = row.values[sub.name.toLowerCase()] ?? '';
      if (cellRaw.trim() === '') {
        // Blank cell = leave existing unchanged
        unchangedCount += 1;
        continue;
      }

      const parsedCell = parseMarksCell(cellRaw, exam.maxMarks);
      if (!parsedCell.valid) {
        errors.push({
          rowNumber: row.rowNumber,
          field: sub.name,
          identifier: student.rollNumber,
          reason: parsedCell.reason,
        });
        continue;
      }

      const existing = db.marks.find(
        (m) => m.studentId === student.id && m.subjectId === sub.id && m.examId === examId
      );

      const hasExisting = existing && (existing.isAbsent || existing.marksObtained !== null);
      const oldValue = existing?.marksObtained ?? null;
      const oldAbsent = existing?.isAbsent ?? false;

      if (hasExisting && oldValue === parsedCell.value && oldAbsent === parsedCell.isAbsent) {
        unchangedCount += 1;
        continue;
      }

      const change: MarksPreviewChange = {
        rowNumber: row.rowNumber,
        studentId: student.id,
        rollNumber: student.rollNumber,
        studentName: student.name,
        subjectId: sub.id,
        subjectName: sub.name,
        oldValue,
        oldAbsent,
        newValue: parsedCell.value,
        newAbsent: parsedCell.isAbsent,
        kind: hasExisting ? 'UPDATE' : 'NEW',
      };

      if (change.kind === 'NEW') {
        newEntries.push(change);
      } else {
        updates.push(change);
      }
    }
  }

  const preview: MarksBulkPreview = {
    previewId: uid('prev-mrk'),
    fileName: file.name,
    year,
    examId: exam.id,
    examName: exam.name,
    totalRows: parsed.rows.length,
    newEntries,
    updates,
    unchangedCount,
    errors,
  };

  previewCache.set(preview.previewId, {
    id: preview.previewId,
    kind: 'MARKS',
    createdAt: Date.now(),
    createdBy: actor.id,
    payload: preview,
  });

  return preview;
}

export async function apiConfirmMarksBulk(previewId: string): Promise<BulkConfirmResult> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  cleanupExpiredPreviews();

  const entry = previewCache.get(previewId);
  if (!entry || entry.kind !== 'MARKS') {
    throw new ApiError(404, 'Marks preview expired or invalid. Please upload the file again.');
  }

  const preview = entry.payload as MarksBulkPreview;
  const now = new Date().toISOString();
  const allChanges = [...preview.newEntries, ...preview.updates];

  let added = 0;
  let updated = 0;

  for (const ch of allChanges) {
    const existing = db.marks.find(
      (m) => m.studentId === ch.studentId && m.subjectId === ch.subjectId && m.examId === preview.examId
    );
    let marksId: string;
    if (existing) {
      existing.marksObtained = ch.newValue;
      existing.isAbsent = ch.newAbsent;
      existing.updatedBy = actor.id;
      existing.updatedAt = now;
      marksId = existing.id;
      updated += 1;
    } else {
      marksId = uid('mrk');
      db.marks.push({
        id: marksId,
        studentId: ch.studentId,
        subjectId: ch.subjectId,
        examId: preview.examId,
        marksObtained: ch.newValue,
        isAbsent: ch.newAbsent,
        updatedBy: actor.id,
        updatedAt: now,
      });
      added += 1;
    }

    db.marksChangeLogs.unshift({
      id: uid('mcl'),
      marksId,
      studentId: ch.studentId,
      studentName: ch.studentName,
      rollNumber: ch.rollNumber,
      subjectId: ch.subjectId,
      subjectName: ch.subjectName,
      examId: preview.examId,
      examName: preview.examName,
      oldValue: ch.oldValue,
      newValue: ch.newValue,
      oldAbsent: ch.oldAbsent,
      newAbsent: ch.newAbsent,
      changedBy: actor.id,
      changedByName: getUserDisplayName(db, actor),
      changedAt: now,
      source: 'UPLOAD',
    });
  }

  const uploadLog: UploadLog = {
    id: uid('upl'),
    uploadType: 'MARKS',
    uploadedBy: actor.id,
    uploadedByName: getUserDisplayName(db, actor),
    uploadedAt: now,
    fileName: preview.fileName,
    year: preview.year,
    examId: preview.examId,
    examName: preview.examName,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: updated,
    rowsFailed: preview.errors.length,
    resultSummary: preview.errors,
  };
  db.uploadLogs.unshift(uploadLog);
  previewCache.delete(previewId);
  saveDb(db);

  return {
    uploadLogId: uploadLog.id,
    rowsTotal: preview.totalRows,
    rowsAdded: added,
    rowsUpdated: updated,
    rowsFailed: preview.errors.length,
    errors: preview.errors,
  };
}

// =======================
// TEACHER SELF-SERVICE
// =======================

export async function apiGetMyTeacherProfile(): Promise<TeacherProfile> {
  const { db, user } = requireSession(['TEACHER']);
  const teacher = db.teachers.find((t) => t.userId === user.id && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher profile not found.');
  return teacher;
}

export async function apiUpdateMyTeacherProfile(input: {
  qualification?: string;
  email?: string;
  photoUrl?: string | null;
}): Promise<TeacherProfile> {
  const { db, user } = requireSession(['TEACHER']);
  const teacher = db.teachers.find((t) => t.userId === user.id && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher profile not found.');

  if (input.email !== undefined) {
    const trimmedEmail = input.email.trim();
    if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }
    teacher.email = trimmedEmail || null;
  }
  if (input.qualification !== undefined) {
    teacher.qualification = input.qualification.trim() || null;
  }
  if (input.photoUrl !== undefined) {
    teacher.photoUrl = input.photoUrl;
  }
  teacher.updatedAt = new Date().toISOString();
  saveDb(db);
  return teacher;
}

// =======================
// STUDENT SELF-SERVICE (STRICTLY SCOPED TO SESSION)
// =======================

export async function apiGetMyStudentProfile(): Promise<StudentRecord> {
  const { db, user } = requireSession(['STUDENT']);
  const student = db.students.find((s) => s.userId === user.id && s.isActive);
  if (!student) throw new ApiError(404, 'Student profile not found.');
  return student;
}

export async function apiUpdateMyStudentProfile(input: {
  address?: string | null;
  emergencyContact?: string | null;
  email?: string | null;
}): Promise<StudentRecord> {
  const { db, user } = requireSession(['STUDENT']);
  const student = db.students.find((s) => s.userId === user.id && s.isActive);
  if (!student) throw new ApiError(404, 'Student profile not found.');

  if (input.email !== undefined) {
    const trimmed = (input.email ?? '').trim();
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }
    student.email = trimmed || null;
  }

  if (input.emergencyContact !== undefined) {
    const raw = (input.emergencyContact ?? '').trim();
    if (raw) {
      const norm = normalizeIndianPhone(raw);
      if (!isValidIndianPhone(norm)) {
        throw new ApiError(400, 'Emergency contact must be a valid 10-digit Indian mobile number.');
      }
      student.emergencyContact = norm;
    } else {
      student.emergencyContact = null;
    }
  }

  if (input.address !== undefined) {
    const trimmed = (input.address ?? '').trim();
    if (trimmed.length > 300) {
      throw new ApiError(400, 'Address must be 300 characters or fewer.');
    }
    student.address = trimmed || null;
  }

  saveDb(db);
  return student;
}

export async function apiGetMyStudentMarks(): Promise<{
  student: StudentRecord;
  subjects: Subject[];
  exams: Exam[];
  marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
}> {
  const { db, user } = requireSession(['STUDENT']);
  const student = db.students.find((s) => s.userId === user.id && s.isActive);
  if (!student) throw new ApiError(404, 'Student profile not found.');

  const subjects = [...db.subjects]
    .filter((s) => s.year === student.year)
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const exams = [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder);
  const marks = db.marks
    .filter((m) => m.studentId === student.id)
    .map((m) => ({
      subjectId: m.subjectId,
      examId: m.examId,
      marksObtained: m.marksObtained,
      isAbsent: m.isAbsent,
    }));

  return { student, subjects, exams, marks };
}

// =======================
// ADMIN AUDIT LOGS
// =======================

export async function apiGetUploadLogs(filters?: {
  type?: string;
  user?: string;
  date?: string;
}): Promise<UploadLog[]> {
  const { db } = requireSession(['ADMIN']);
  let list = [...db.uploadLogs];
  if (filters?.type && filters.type !== 'ALL') {
    list = list.filter((u) => u.uploadType === filters.type);
  }
  if (filters?.user?.trim()) {
    const q = filters.user.trim().toLowerCase();
    list = list.filter((u) => u.uploadedByName.toLowerCase().includes(q));
  }
  if (filters?.date) {
    list = list.filter((u) => getISTDateKey(u.uploadedAt) === filters.date);
  }
  return list.sort((a, b) => new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime());
}

export async function apiGetMarksChangeLogs(filters?: { q?: string; source?: string }): Promise<MarksChangeLog[]> {
  const { db } = requireSession(['ADMIN']);
  let list = [...db.marksChangeLogs];
  if (filters?.source && filters.source !== 'ALL') {
    list = list.filter((l) => l.source === filters.source);
  }
  if (filters?.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    list = list.filter(
      (l) =>
        l.studentName.toLowerCase().includes(q) ||
        l.rollNumber.toLowerCase().includes(q) ||
        l.subjectName.toLowerCase().includes(q) ||
        l.changedByName.toLowerCase().includes(q)
    );
  }
  return list.sort((a, b) => new Date(b.changedAt).getTime() - new Date(a.changedAt).getTime());
}

export async function apiGetLoginLogs(filters?: {
  result?: string;
  phone?: string;
  date?: string;
}): Promise<LoginLog[]> {
  const { db } = requireSession(['ADMIN']);
  let list = [...db.loginLogs];
  if (filters?.result && filters.result !== 'ALL') {
    list = list.filter((l) => l.result === filters.result);
  }
  if (filters?.phone?.trim()) {
    const q = filters.phone.trim();
    list = list.filter((l) => l.phoneAttempted.includes(q));
  }
  if (filters?.date) {
    list = list.filter((l) => getISTDateKey(l.createdAt) === filters.date);
  }
  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function apiGetAdminActionLogs(): Promise<AdminActionLog[]> {
  const { db } = requireSession(['ADMIN']);
  return [...db.adminActionLogs].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

// Mock Notices & Push (for VITE_USE_MOCK=true)
const MOCK_NOTICES_KEY = 'theresa_mock_notices_v1';

interface MockNoticeInternal extends NoticeRecord {
  deletedAt: string | null;
  readByUsers: Record<string, string>;
}

function loadMockNotices(): MockNoticeInternal[] {
  try {
    const raw = localStorage.getItem(MOCK_NOTICES_KEY);
    if (raw) return JSON.parse(raw) as MockNoticeInternal[];
  } catch {
    // ignore
  }
  const now = Date.now();
  const initial: MockNoticeInternal[] = [
    {
      id: 'ntc-1',
      title: 'RGUHS Theory & Practical Exam Schedule',
      message:
        'All BSc Nursing students are informed that the upcoming university examination timetable has been released. Check https://www.rguhs.ac.in for updates.',
      link: 'https://www.rguhs.ac.in',
      attachmentUrl: null,
      attachmentType: null,
      attachmentName: null,
      audienceType: 'EVERYONE',
      audienceYear: null,
      isUrgent: false,
      isPinned: true,
      expiresAt: null,
      isExpired: false,
      createdBy: 'usr-admin-1',
      creatorName: 'College Admin',
      creatorRole: 'Admin',
      createdAt: new Date(now - 48 * 3600 * 1000).toISOString(),
      updatedAt: new Date(now - 48 * 3600 * 1000).toISOString(),
      isRead: false,
      canEdit: true,
      canDelete: true,
      canSeeReads: true,
      deletedAt: null,
      readByUsers: { 'usr-admin-1': new Date(now - 48 * 3600 * 1000).toISOString() },
    },
  ];
  localStorage.setItem(MOCK_NOTICES_KEY, JSON.stringify(initial));
  return initial;
}

function saveMockNotices(list: MockNoticeInternal[]): void {
  localStorage.setItem(MOCK_NOTICES_KEY, JSON.stringify(list));
}

function isMockNoticeVisible(
  n: MockNoticeInternal,
  session: AuthSession,
  db: MockDatabaseState,
  allowExpiredAdmin: boolean
): boolean {
  if (n.deletedAt) return false;
  const expired = Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= Date.now());
  if (expired && !(session.userType === 'ADMIN' && allowExpiredAdmin)) return false;
  if (session.userType === 'ADMIN') return true;
  if (session.userType === 'TEACHER') {
    return (
      n.audienceType === 'EVERYONE' ||
      n.audienceType === 'ALL_TEACHERS' ||
      n.createdBy === session.userId
    );
  }
  const stu = db.students.find((s) => s.userId === session.userId);
  return (
    n.audienceType === 'EVERYONE' ||
    n.audienceType === 'ALL_STUDENTS' ||
    (n.audienceType === 'YEAR' && Boolean(stu && stu.year === n.audienceYear))
  );
}

export async function apiGetNotices(params?: {
  page?: number;
  pageSize?: number;
  filter?: 'all' | 'mine';
}): Promise<PaginatedResult<NoticeRecord>> {
  const { db, session } = requireSession();
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params?.pageSize ?? 20));
  const list = loadMockNotices()
    .filter((n) => isMockNoticeVisible(n, session, db, true))
    .filter((n) => (params?.filter === 'mine' ? n.createdBy === session.userId : true))
    .sort((a, b) => {
      if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
      if (a.isUrgent !== b.isUrgent) return a.isUrgent ? -1 : 1;
      return b.createdAt.localeCompare(a.createdAt);
    });

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const items: NoticeRecord[] = list
    .slice((safePage - 1) * pageSize, safePage * pageSize)
    .map((n) => {
      const canManage = session.userType === 'ADMIN' || n.createdBy === session.userId;
      return {
        ...n,
        isExpired: Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= Date.now()),
        isRead: Boolean(n.readByUsers[session.userId]),
        canEdit: canManage,
        canDelete: canManage,
        canSeeReads: canManage,
        readCount: canManage ? Object.keys(n.readByUsers).length : undefined,
      };
    });

  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGetNoticeById(id: string): Promise<NoticeRecord> {
  const { db, session } = requireSession();
  const list = loadMockNotices();
  const n = list.find((item) => item.id === id);
  if (!n || n.deletedAt) throw new ApiError(404, 'Notice not found.');
  if (!isMockNoticeVisible(n, session, db, true)) {
    throw new ApiError(403, 'You do not have permission to view this notice.');
  }
  if (!n.readByUsers[session.userId]) {
    n.readByUsers[session.userId] = new Date().toISOString();
    saveMockNotices(list);
  }
  const canManage = session.userType === 'ADMIN' || n.createdBy === session.userId;
  return {
    ...n,
    isExpired: Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= Date.now()),
    isRead: true,
    canEdit: canManage,
    canDelete: canManage,
    canSeeReads: canManage,
    readCount: canManage ? Object.keys(n.readByUsers).length : undefined,
  };
}

export async function apiCreateNotice(payload: NoticePayload): Promise<NoticeRecord> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  if (session.userType === 'TEACHER' && payload.audienceType !== 'ALL_STUDENTS' && payload.audienceType !== 'YEAR') {
    throw new ApiError(403, 'Teachers can only post notices to All Students or a specific year.');
  }
  const now = new Date().toISOString();
  const list = loadMockNotices();
  const created: MockNoticeInternal = {
    id: uid('ntc'),
    title: payload.title.trim(),
    message: payload.message.trim(),
    link: payload.link?.trim() || null,
    attachmentUrl: null,
    attachmentType: null,
    attachmentName: null,
    audienceType: payload.audienceType,
    audienceYear: payload.audienceType === 'YEAR' ? (payload.audienceYear ?? 1) : null,
    isUrgent: Boolean(payload.isUrgent),
    isPinned: session.userType === 'ADMIN' ? Boolean(payload.isPinned) : false,
    expiresAt: payload.expiresAt || null,
    isExpired: false,
    createdBy: session.userId,
    creatorName: session.name,
    creatorRole: session.userType === 'ADMIN' ? 'Admin' : 'Faculty',
    createdAt: now,
    updatedAt: now,
    isRead: true,
    canEdit: true,
    canDelete: true,
    canSeeReads: true,
    readCount: 1,
    deletedAt: null,
    readByUsers: { [session.userId]: now },
  };
  list.unshift(created);
  saveMockNotices(list);
  db.adminActionLogs.unshift({
    id: uid('aal'),
    adminId: session.userId,
    adminName: session.name,
    action: 'NOTICE_POSTED',
    targetUserId: null,
    targetName: created.title,
    createdAt: now,
    details: { noticeId: created.id },
  });
  saveDb(db);
  return created;
}

export async function apiUpdateNotice(id: string, payload: Partial<NoticePayload>): Promise<NoticeRecord> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  const list = loadMockNotices();
  const n = list.find((item) => item.id === id);
  if (!n || n.deletedAt) throw new ApiError(404, 'Notice not found.');
  if (session.userType !== 'ADMIN' && n.createdBy !== session.userId) {
    throw new ApiError(403, 'You can only edit notices you posted.');
  }
  if (payload.title !== undefined) n.title = payload.title.trim();
  if (payload.message !== undefined) n.message = payload.message.trim();
  if (payload.link !== undefined) n.link = payload.link?.trim() || null;
  if (payload.audienceType !== undefined) n.audienceType = payload.audienceType;
  if (payload.audienceYear !== undefined) n.audienceYear = payload.audienceYear ?? null;
  if (payload.isUrgent !== undefined) n.isUrgent = Boolean(payload.isUrgent);
  if (payload.isPinned !== undefined && session.userType === 'ADMIN') n.isPinned = Boolean(payload.isPinned);
  if (payload.expiresAt !== undefined) n.expiresAt = payload.expiresAt || null;
  n.updatedAt = new Date().toISOString();
  saveMockNotices(list);
  db.adminActionLogs.unshift({
    id: uid('aal'),
    adminId: session.userId,
    adminName: session.name,
    action: 'NOTICE_EDITED',
    targetUserId: null,
    targetName: n.title,
    createdAt: n.updatedAt,
    details: { noticeId: n.id },
  });
  saveDb(db);
  return n;
}

export async function apiDeleteNotice(id: string): Promise<void> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  const list = loadMockNotices();
  const n = list.find((item) => item.id === id);
  if (!n || n.deletedAt) throw new ApiError(404, 'Notice not found.');
  if (session.userType !== 'ADMIN' && n.createdBy !== session.userId) {
    throw new ApiError(403, 'You can only delete notices you posted.');
  }
  n.deletedAt = new Date().toISOString();
  saveMockNotices(list);
  db.adminActionLogs.unshift({
    id: uid('aal'),
    adminId: session.userId,
    adminName: session.name,
    action: 'NOTICE_DELETED',
    targetUserId: null,
    targetName: n.title,
    createdAt: n.deletedAt,
    details: { noticeId: n.id },
  });
  saveDb(db);
}

export async function apiBulkDeleteNotices(scope: 'expired' | 'all'): Promise<{ deletedCount: number }> {
  const { db, session } = requireSession(['ADMIN']);
  const list = loadMockNotices();
  const now = new Date().toISOString();
  const nowMs = Date.now();
  let deletedCount = 0;
  for (const n of list) {
    if (n.deletedAt) continue;
    const isExpired = Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= nowMs);
    if (scope === 'all' || (scope === 'expired' && isExpired)) {
      n.deletedAt = now;
      deletedCount += 1;
    }
  }
  if (deletedCount > 0) {
    saveMockNotices(list);
    db.adminActionLogs.unshift({
      id: uid('aal'),
      adminId: session.userId,
      adminName: session.name,
      action: 'NOTICES_BULK_DELETED',
      targetUserId: null,
      targetName: scope === 'expired' ? 'Expired notices' : 'All notices',
      createdAt: now,
      details: { scope, deletedCount },
    });
    saveDb(db);
  }
  return { deletedCount };
}

export async function apiGetNoticeReads(id: string): Promise<NoticeReadsResponse> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  const n = loadMockNotices().find((item) => item.id === id);
  if (!n || n.deletedAt) throw new ApiError(404, 'Notice not found.');
  if (session.userType !== 'ADMIN' && n.createdBy !== session.userId) {
    throw new ApiError(403, 'Forbidden');
  }
  const activeStudents = db.students.map((s) => ({
    userId: s.userId,
    userType: 'STUDENT' as const,
    name: s.name,
    rollNumber: s.rollNumber,
    year: s.year,
  }));
  const readBy = activeStudents
    .filter((s) => Boolean(n.readByUsers[s.userId]))
    .map((s) => ({ ...s, readAt: n.readByUsers[s.userId] }));
  const unreadBy = activeStudents.filter((s) => !n.readByUsers[s.userId]);
  return {
    noticeId: id,
    totalTarget: activeStudents.length,
    readCount: readBy.length,
    unreadCount: unreadBy.length,
    readBy,
    unreadBy,
  };
}

export async function apiGetUnreadNoticeCount(): Promise<{ unreadCount: number }> {
  const { db, session } = requireSession();
  const unreadCount = loadMockNotices().filter(
    (n) => isMockNoticeVisible(n, session, db, false) && !n.readByUsers[session.userId]
  ).length;
  return { unreadCount };
}

export async function apiGetNoticeAudienceCount(
  audienceType: NoticeAudienceType,
  audienceYear?: number | null
): Promise<{ count: number; audienceType: NoticeAudienceType; audienceYear: number | null }> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  let count = 0;
  if (audienceType === 'EVERYONE') count = db.students.length + db.teachers.length;
  else if (audienceType === 'ALL_TEACHERS') count = db.teachers.length;
  else if (audienceType === 'ALL_STUDENTS') count = db.students.length;
  else count = db.students.filter((s) => s.year === audienceYear).length;
  return { count, audienceType, audienceYear: audienceYear ?? null };
}

// Mock Teacher Leaves (for VITE_USE_MOCK=true)
const MOCK_LEAVES_KEY = 'theresa_mock_leaves_v1';
const MOCK_LEAVE_ALLOC_KEY = 'theresa_mock_leave_alloc_v1';

interface MockLeaveItem extends TeacherLeaveRecord {
  teacherId: string;
  userId: string;
}

function loadMockLeaveAllocs(): Record<string, number> {
  try {
    const raw = localStorage.getItem(MOCK_LEAVE_ALLOC_KEY);
    if (raw) return JSON.parse(raw) as Record<string, number>;
  } catch {
    // ignore
  }
  return {};
}

function loadMockLeaves(): MockLeaveItem[] {
  try {
    const raw = localStorage.getItem(MOCK_LEAVES_KEY);
    if (raw) return JSON.parse(raw) as MockLeaveItem[];
  } catch {
    // ignore
  }
  return [];
}

export async function apiGetTodayLeaves(): Promise<TodayLeaveResponse> {
  const { db } = requireSession(['TEACHER', 'ADMIN']);
  const today = getISTDateKey(new Date().toISOString());
  const items = loadMockLeaves()
    .filter((l) => l.status === 'APPROVED' && l.startDate <= today && l.endDate >= today)
    .map((l) => {
      const t = db.teachers.find((x) => x.id === l.teacherId);
      const role = db.roleLabels.find((r) => r.id === t?.roleLabelId);
      return {
        leaveId: l.id,
        teacherId: l.teacherId,
        userId: l.userId,
        teacherName: t?.name ?? 'Teacher',
        roleLabelName: role?.name ?? null,
        startDate: l.startDate,
        endDate: l.endDate,
        daysCount: l.daysCount,
      };
    });
  return { today, items };
}

export async function apiGetMyLeaves(): Promise<{
  balance: LeaveBalance;
  items: TeacherLeaveRecord[];
}> {
  const { db, session } = requireSession(['TEACHER']);
  const t = db.teachers.find((x) => x.userId === session.userId);
  if (!t) throw new ApiError(404, 'Teacher not found.');
  const allocs = loadMockLeaveAllocs();
  const allocatedDays = allocs[t.id] ?? 12;
  const mine = loadMockLeaves().filter((l) => l.teacherId === t.id);
  const approvedUsedDays = mine
    .filter((l) => l.status === 'APPROVED')
    .reduce((s, l) => s + l.daysCount, 0);
  const pendingDays = mine
    .filter((l) => l.status === 'PENDING')
    .reduce((s, l) => s + l.daysCount, 0);
  return {
    balance: {
      allocatedDays,
      approvedUsedDays,
      pendingDays,
      availableDays: Math.max(0, allocatedDays - approvedUsedDays),
    },
    items: mine,
  };
}

export async function apiApplyLeave(input: {
  startDate: string;
  endDate: string;
  reason?: string;
}): Promise<TeacherLeaveRecord> {
  const { db, session } = requireSession(['TEACHER']);
  const t = db.teachers.find((x) => x.userId === session.userId);
  if (!t) throw new ApiError(404, 'Teacher not found.');
  const daysCount =
    Math.floor((Date.parse(input.endDate) - Date.parse(input.startDate)) / 86400000) + 1;
  if (Number.isNaN(daysCount) || daysCount <= 0) {
    throw new ApiError(400, 'End date cannot be earlier than start date.');
  }
  if (daysCount > 60) {
    throw new ApiError(400, 'A single leave request cannot exceed 60 days.');
  }
  const allocs = loadMockLeaveAllocs();
  const allocatedDays = allocs[t.id] ?? 12;
  const list = loadMockLeaves();
  const approvedUsedDays = list
    .filter((l) => l.teacherId === t.id && l.status === 'APPROVED')
    .reduce((s, l) => s + l.daysCount, 0);
  const availableDays = Math.max(0, allocatedDays - approvedUsedDays);
  if (daysCount > availableDays) {
    throw new ApiError(
      400,
      `Insufficient leave balance (${availableDays} day(s) available, ${daysCount} requested).`
    );
  }
  const overlap = list.find(
    (l) =>
      l.teacherId === t.id &&
      (l.status === 'PENDING' || l.status === 'APPROVED') &&
      !(l.endDate < input.startDate || l.startDate > input.endDate)
  );
  if (overlap) {
    throw new ApiError(
      409,
      `You already have a pending or approved leave covering ${overlap.startDate} to ${overlap.endDate}.`
    );
  }
  const now = new Date().toISOString();
  const created: MockLeaveItem = {
    id: uid('tlv'),
    teacherId: t.id,
    userId: session.userId,
    startDate: input.startDate,
    endDate: input.endDate,
    daysCount,
    reason: input.reason?.trim() || null,
    status: 'PENDING',
    adminReason: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  list.unshift(created);
  localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(list));
  return created;
}

export async function apiCancelLeave(id: string): Promise<void> {
  const { session } = requireSession(['TEACHER']);
  const list = loadMockLeaves();
  const item = list.find((l) => l.id === id && l.userId === session.userId);
  if (!item || item.status !== 'PENDING') throw new ApiError(400, 'Cannot cancel.');
  item.status = 'CANCELLED';
  item.updatedAt = new Date().toISOString();
  localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(list));
}

export async function apiGetAdminLeaves(status = 'ALL'): Promise<AdminLeaveRecord[]> {
  const { db } = requireSession(['ADMIN']);
  const allocs = loadMockLeaveAllocs();
  const list = loadMockLeaves();
  return list
    .filter((l) => (status === 'ALL' ? true : l.status === status))
    .map((l) => {
      const t = db.teachers.find((x) => x.id === l.teacherId);
      const u = db.users.find((x) => x.id === l.userId);
      const role = db.roleLabels.find((r) => r.id === t?.roleLabelId);
      const allocatedDays = allocs[l.teacherId] ?? 12;
      const approvedUsedDays = list
        .filter((x) => x.teacherId === l.teacherId && x.status === 'APPROVED')
        .reduce((s, x) => s + x.daysCount, 0);
      return {
        ...l,
        teacherName: t?.name ?? 'Teacher',
        teacherPhone: u?.phone ?? '',
        roleLabelName: role?.name ?? null,
        allocatedDays,
        approvedUsedDays,
        availableDays: Math.max(0, allocatedDays - approvedUsedDays),
      };
    });
}

export async function apiGetAdminLeaveAllocations(): Promise<TeacherLeaveAllocation[]> {
  const { db } = requireSession(['ADMIN']);
  const allocs = loadMockLeaveAllocs();
  const list = loadMockLeaves();
  return db.teachers.map((t) => {
    const u = db.users.find((x) => x.id === t.userId);
    const role = db.roleLabels.find((r) => r.id === t.roleLabelId);
    const allocatedDays = allocs[t.id] ?? 12;
    const approvedUsedDays = list
      .filter((x) => x.teacherId === t.id && x.status === 'APPROVED')
      .reduce((s, x) => s + x.daysCount, 0);
    const pendingDays = list
      .filter((x) => x.teacherId === t.id && x.status === 'PENDING')
      .reduce((s, x) => s + x.daysCount, 0);
    return {
      teacherId: t.id,
      userId: t.userId,
      name: t.name,
      phone: u?.phone ?? '',
      roleLabelName: role?.name ?? null,
      allocatedDays,
      approvedUsedDays,
      pendingDays,
      availableDays: Math.max(0, allocatedDays - approvedUsedDays),
    };
  });
}

export async function apiUpdateTeacherLeaveAllocation(
  teacherId: string,
  allocatedDays: number
): Promise<{ teacherId: string } & LeaveBalance> {
  requireSession(['ADMIN']);
  const allocs = loadMockLeaveAllocs();
  allocs[teacherId] = allocatedDays;
  localStorage.setItem(MOCK_LEAVE_ALLOC_KEY, JSON.stringify(allocs));
  const list = loadMockLeaves().filter((l) => l.teacherId === teacherId);
  const approvedUsedDays = list
    .filter((l) => l.status === 'APPROVED')
    .reduce((s, l) => s + l.daysCount, 0);
  const pendingDays = list
    .filter((l) => l.status === 'PENDING')
    .reduce((s, l) => s + l.daysCount, 0);
  return {
    teacherId,
    allocatedDays,
    approvedUsedDays,
    pendingDays,
    availableDays: Math.max(0, allocatedDays - approvedUsedDays),
  };
}

export async function apiApproveLeave(id: string, reason?: string): Promise<void> {
  requireSession(['ADMIN']);
  const list = loadMockLeaves();
  const item = list.find((l) => l.id === id);
  if (!item || item.status !== 'PENDING') throw new ApiError(400, 'Cannot approve.');
  const allocs = loadMockLeaveAllocs();
  const allocatedDays = allocs[item.teacherId] ?? 12;
  const approvedUsedDays = list
    .filter((l) => l.teacherId === item.teacherId && l.status === 'APPROVED')
    .reduce((s, l) => s + l.daysCount, 0);
  const availableDays = Math.max(0, allocatedDays - approvedUsedDays);
  if (item.daysCount > availableDays) {
    throw new ApiError(
      409,
      `Insufficient leave balance (${availableDays} available, ${item.daysCount} requested).`
    );
  }
  item.status = 'APPROVED';
  item.adminReason = reason?.trim() || null;
  item.reviewedAt = new Date().toISOString();
  item.updatedAt = item.reviewedAt;
  localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(list));
}

export async function apiDeclineLeave(id: string, reason?: string): Promise<void> {
  requireSession(['ADMIN']);
  const list = loadMockLeaves();
  const item = list.find((l) => l.id === id);
  if (!item || item.status !== 'PENDING') throw new ApiError(400, 'Cannot decline.');
  item.status = 'DECLINED';
  item.adminReason = reason?.trim() || null;
  item.reviewedAt = new Date().toISOString();
  item.updatedAt = item.reviewedAt;
  localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(list));
}

