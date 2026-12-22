import { MAX_ROSTER_SELECTION } from '../../shared/roster';
import { sortStudents, type StudentSort, type TeacherSort } from '../../shared/rosterSort';
import { isNewPin } from '../../shared/pin';
import { hasStudentContactPatch, parseStudentContact, type StudentContactPatch } from '../../shared/studentContact';
import { MARKS_STUDENT_ID, marksImportDecision, marksOriginalColumn, marksUpdateHeadersMatch, marksWorkbookValue, type MarksImportMode } from '../../shared/semesterTemplates';
import { FEE_ACCOUNTS, passbookBalance, type FeeAccount, type PassbookEntry, type PassbookPosting, type PassbookReportScope } from '../../shared/feePassbook';
import {
  type AccountStatus,
  type AdminActionLog,
  type AdminAttendanceExportResponse,
  type AdminAttendanceResponse,
  type AdminLeaveRecord,
  type AdminStats,
  type AttendanceLocation,
  type AttendanceMode,
  type CollegeHoliday,
  type FeeReceiptStatus,
  type ModuleSettings,
  type ModuleFeatureKey,
  type SuperAdminAccount,
  type TeacherAttendanceRecord,
  type TeacherAttendanceState,
  type AuthSession,
  type BulkConfirmResult,
  type Exam,
  type HolidayCategory,
  type HolidayListResponse,
  type LeaveBalance,
  type LockedUserItem,
  type LoginLog,
  type LoginResult,
  type MarksBulkPreview,
  type MarksChangeLog,
  type CurriculumRow,
  type MarksGridResponse,
  type MarksGridRow,
  type MarksPreviewChange,
  type NoticeAudienceType,
  type NoticePayload,
  type NoticeReadsResponse,
  type NoticeRecord,
  type PaginatedResult,
  type RoleLabel,
  type StudentActivityLog,
  type StudentBulkPreview,
  type StudentBulkPreviewRow,
  type StudentFeeReceipt,
  type StudentFeesResponse,
  type StudentMarkCellEdit,
  type StudentRecord,
  type Subject,
  type TeacherBulkPreview,
  type TeacherBulkPreviewRow,
  type TeacherLeaveAllocation,
  type TeacherLeaveRecord,
  type TeacherProfile,
  type TeacherWfhPermission,
  type TodayLeaveResponse,
  type UploadLog,
  type UploadRowError,
  type UserRecord,
  type UserType,
  type RosterAccount,
  type RosterAccountAction,
  type RosterSecurityAction,
  type RosterUserType,
} from '../types';
import { createInitialDatabaseState, mockHashPin, type MockDatabaseState, verifyMockPin } from './seed';
import { isBillingMonth, type StudentHostelFilter, type StudentHostelStatusChange } from '../../shared/studentHostelStatus';
import { isValidIndianPhone, normalizeIndianPhone } from '../utils/phone';
import { parseSpreadsheetFile } from '../utils/excel';
import { calculateLeaveDays, getISTDateKey } from '../utils/date';
import { parseFeeAmount } from '../../shared/feeAmounts';
import { parseTeacherEmployment, type TeacherEmploymentPatch } from '../../shared/teacherEmployment';
import { BIRTHDAY_FORMAT_ERROR, normalizeBirthday } from '../../shared/birthday';
import { isValidEmail } from '../../shared/email';
import { teacherBulkAddDetails } from '../../shared/teacherBulkUpdate';
import { greetingDateInIST, parseScheduledGreeting, type ScheduledGreeting, type ScheduledGreetingInput } from '../../shared/scheduledGreetings';
import {
  DEFAULT_RECEIPT_START, MAX_RECEIPT_NUMBER,
  parseHostelAllocations, parseReceiptNumber,
} from '../../shared/hostelFees';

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
      const parsed = JSON.parse(raw) as MockDatabaseState;
      parsed.exams = parsed.exams
        .filter((e) => e.id !== 'exam-ia3')
        .map((e) => (e.id === 'exam-model' ? { ...e, displayOrder: 3 } : e));
      parsed.marks = parsed.marks.filter((m) => m.examId !== 'exam-ia3');
      return parsed;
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

const MOCK_SCHEDULED_GREETINGS = 'theresa-mock-scheduled-greetings';

function loadMockGreetings(): ScheduledGreeting[] {
  return JSON.parse(localStorage.getItem(MOCK_SCHEDULED_GREETINGS) ?? '[]');
}

export async function apiGetScheduledGreetings() {
  requireSession(['ADMIN']);
  return loadMockGreetings().sort((a, b) => b.startsOn.localeCompare(a.startsOn));
}

export async function apiGetDashboardGreetings() {
  const { user } = requireSession(['STUDENT', 'TEACHER']);
  const day = greetingDateInIST();
  return loadMockGreetings()
    .filter((greeting) => greeting.startsOn <= day && day <= greeting.endsOn &&
      (greeting.audience === 'BOTH' || greeting.audience === user.userType))
    .sort((a, b) => b.startsOn.localeCompare(a.startsOn))
    .map(({ id, message, animate }) => ({ id, message, animate }));
}

export async function apiSaveScheduledGreeting(input: ScheduledGreetingInput, id?: string) {
  requireSession(['ADMIN']);
  const parsed = parseScheduledGreeting(input);
  if ('error' in parsed) throw new ApiError(400, parsed.error);
  const greetings = loadMockGreetings();
  if (id && !greetings.some((greeting) => greeting.id === id)) throw new ApiError(404, 'Greeting not found.');
  const saved = { id: id ?? uid('greet'), ...parsed.greeting };
  localStorage.setItem(MOCK_SCHEDULED_GREETINGS, JSON.stringify([saved, ...greetings.filter((greeting) => greeting.id !== id)]));
  return saved;
}

export async function apiDeleteScheduledGreeting(id: string) {
  requireSession(['ADMIN']);
  const greetings = loadMockGreetings();
  if (!greetings.some((greeting) => greeting.id === id)) throw new ApiError(404, 'Greeting not found.');
  localStorage.setItem(MOCK_SCHEDULED_GREETINGS, JSON.stringify(greetings.filter((greeting) => greeting.id !== id)));
  return { deleted: true };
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

function mockDayScholar(db: MockDatabaseState, studentId: string, month = getISTDateKey(new Date().toISOString()).slice(0, 7)) {
  const changes = db.hostelStatuses?.[studentId] ?? {};
  const latest = Object.keys(changes).filter((effective) => effective <= month).sort().at(-1);
  return latest ? changes[latest] : false;
}

function saveMockHostelStatus(db: MockDatabaseState, studentId: string, change: StudentHostelStatusChange) {
  if (mockDayScholar(db, studentId, change.effectiveMonth) === change.dayScholar) return false;
  const statuses = db.hostelStatuses ??= {};
  (statuses[studentId] ??= {})[change.effectiveMonth] = change.dayScholar;
  return true;
}

export async function apiUpdateRosterHostelStatus(ids: string[], hostelStatus: StudentHostelStatusChange) {
  const { db } = requireSession(['ADMIN']);
  if (!isBillingMonth(hostelStatus.effectiveMonth)) throw new ApiError(400, 'Choose a valid effective month.');
  const students = db.students.filter(({ userId, isActive }) => ids.includes(userId) && isActive);
  if (students.length !== new Set(ids).size) throw new ApiError(409, 'A selected student is no longer active.');
  const changed = students.filter(({ id }) => saveMockHostelStatus(db, id, hostelStatus)).length;
  saveDb(db);
  return { changed };
}

export async function apiGetRosterAccounts(userType: RosterUserType, inactive: boolean, q: string, page: number, semester?: number, allMatching = false, hostelStatus: StudentHostelFilter = 'ALL'):
Promise<PaginatedResult<RosterAccount> & { pendingFiles: number }> {
  const { db } = requireSession(['ADMIN']);
  const term = q.trim().toLowerCase();
  const profiles = userType === 'STUDENT' ? db.students : db.teachers;
  const rows = profiles.flatMap((profile) => {
    const user = db.users.find((entry) => entry.id === profile.userId);
    if (!user || user.userType !== userType || user.isActive === inactive) return [];
    const student = 'rollNumber' in profile ? profile : undefined;
    if (student && semester !== undefined && (student.semester ?? 1) !== semester) return [];
    const dayScholar = student ? mockDayScholar(db, student.id) : false;
    if (student && hostelStatus !== 'ALL' && dayScholar !== (hostelStatus === 'DAY_SCHOLAR')) return [];
    if (![profile.name, user.phone, student?.rollNumber ?? ''].some((value) => value.toLowerCase().includes(term))) return [];
    return [{
      id: user.id, name: profile.name, phone: user.phone,
      semester: student ? student.semester ?? 1 : null, rollNumber: student?.rollNumber ?? null,
      roleLabelName: 'roleLabelName' in profile ? profile.roleLabelName : null,
      dayScholar,
    }];
  }).sort((a, b) => a.name.localeCompare(b.name));
  if (allMatching && rows.length > MAX_ROSTER_SELECTION) {
    throw new ApiError(400, `Refine your filters to select up to ${MAX_ROSTER_SELECTION} accounts at once.`);
  }
  const pageSize = allMatching ? MAX_ROSTER_SELECTION : 25;
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const currentPage = allMatching ? 1 : Math.min(totalPages, Math.max(1, page));
  return { items: rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    total: rows.length, totalPages, page: currentPage, pageSize, pendingFiles: 0 };
}

export async function apiUpdateRosterSecurity(ids: string[], action: RosterSecurityAction, lockedOnly: boolean) {
  const { db, user: admin } = requireSession(['ADMIN']);
  if (!ids.length || ids.length > MAX_ROSTER_SELECTION) throw new ApiError(400, `Select up to ${MAX_ROSTER_SELECTION} accounts.`);
  if (action === 'LOCK' && !loadMockModuleSettings().accountLockControlsEnabled) {
    throw new ApiError(403, 'Manual account lock controls are disabled.');
  }
  const selected = new Set(ids);
  const now = new Date().toISOString();
  let changed = 0;
  for (const user of db.users) {
    if (!selected.has(user.id) || !user.isActive || user.userType === 'ADMIN') continue;
    if ((lockedOnly || action === 'UNLOCK') && user.status !== 'LOCKED') continue;
    if (action === 'LOCK' && user.status === 'LOCKED') continue;
    if (action === 'RESET_PIN' && user.status === 'PENDING_PIN' && user.pinHash === null) continue;
    if (action === 'RESET_PIN') user.pinHash = null;
    user.status = action === 'LOCK' ? 'LOCKED' : user.pinHash ? 'ACTIVE' : 'PENDING_PIN';
    user.lockedAt = action === 'LOCK' ? now : null;
    user.failedAttempts = 0;
    const profile = (user.userType === 'STUDENT' ? db.students : db.teachers).find((entry) => entry.userId === user.id);
    if (profile) {
      profile.status = user.status;
      profile.failedAttempts = 0;
    }
    recordAdminAction(db, admin, action === 'LOCK' ? 'ACCOUNT_LOCKED_BY_ADMIN' : action, user, profile?.name ?? 'User', { bulk: true });
    changed += 1;
  }
  if (changed) saveDb(db);
  return { changed };
}

export async function apiMoveRosterStudents(ids: string[], semester: number) {
  const { db, user: admin } = requireSession(['ADMIN']);
  if (!ids.length || ids.length > MAX_ROSTER_SELECTION || !loadMockModuleSettings().activeSemesters.includes(semester)) {
    throw new ApiError(400, 'Select accounts and choose an enabled destination semester.');
  }
  const selected = new Set(ids);
  const activeUsers = new Map(db.users.filter((user) => user.isActive && user.userType === 'STUDENT').map((user) => [user.id, user]));
  const active = db.students.filter((student) => activeUsers.has(student.userId));
  const accounts = active.filter((student) => selected.has(student.userId));
  if (accounts.length !== selected.size) throw new ApiError(409, 'A selected account is no longer active. Refresh the list and try again.');
  const moving = accounts.filter((student) => (student.semester ?? 1) !== semester);
  const destinations = active.filter((student) => (student.semester ?? 1) === semester || selected.has(student.userId));
  for (const student of moving) {
    if (destinations.some((other) => other.id !== student.id && other.rollNumber.toLowerCase() === student.rollNumber.toLowerCase())) {
      throw new ApiError(409, `Roll number ${student.rollNumber} would be duplicated in Semester ${semester}. No students were moved.`);
    }
  }
  for (const student of moving) {
    const fromSemester = student.semester ?? 1;
    student.semester = semester;
    student.year = Math.ceil(semester / 2);
    recordAdminAction(db, admin, 'STUDENT_SEMESTER_CHANGED', activeUsers.get(student.userId)!, student.name,
      { studentId: student.id, fromSemester, toSemester: semester });
  }
  if (moving.length) saveDb(db);
  return { changed: moving.length };
}

export async function apiAssignRosterTeacherRole(ids: string[], roleLabelId: string | null) {
  const { db, user: admin } = requireSession(['ADMIN']);
  assertMockTeacherRoleLabelsEnabled();
  if (ids.length === 0 || ids.length > MAX_ROSTER_SELECTION) throw new ApiError(400, 'Select up to 50 teacher accounts.');
  const role = roleLabelId === null ? null : db.roleLabels.find((entry) => entry.id === roleLabelId);
  if (role === undefined) throw new ApiError(404, 'Selected teacher role no longer exists.');
  const selected = new Set(ids);
  let changed = 0;
  for (const teacher of db.teachers) {
    if (!selected.has(teacher.userId) || teacher.roleLabelId === roleLabelId) continue;
    const user = db.users.find((entry) => entry.id === teacher.userId && entry.userType === 'TEACHER' && entry.isActive);
    if (!user) continue;
    teacher.roleLabelId = roleLabelId;
    teacher.roleLabelName = role?.name ?? null;
    teacher.updatedAt = new Date().toISOString();
    recordAdminAction(db, admin, 'ROLE_ASSIGNED', user, teacher.name, { roleLabel: teacher.roleLabelName });
    changed += 1;
  }
  if (changed) saveDb(db);
  return { changed };
}

export async function apiUpdateRosterAccounts(userType: RosterUserType, action: RosterAccountAction, ids: string[]):
Promise<{ changed: number; pendingFiles?: number }> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const active = action === 'DEACTIVATE';
  if (!ids.length || ids.length > MAX_ROSTER_SELECTION) {
    throw new ApiError(400, `Select up to ${MAX_ROSTER_SELECTION} accounts.`);
  }
  const profiles = userType === 'STUDENT' ? db.students : db.teachers;
  const targets = db.users.filter((user) => user.userType === userType && ids.includes(user.id) &&
    user.isActive === active && profiles.some((profile) => profile.userId === user.id));
  if (!active && targets.length !== new Set(ids).size) {
    throw new ApiError(409, 'One or more accounts are no longer inactive. Refresh the list.');
  }

  if (action === 'REACTIVATE' && userType === 'STUDENT') {
    const activeOrSelected = db.students.filter((student) => student.isActive || ids.includes(student.userId));
    for (const student of activeOrSelected.filter((entry) => ids.includes(entry.userId))) {
      if (activeOrSelected.some((other) => other.id !== student.id && (other.semester ?? 1) === (student.semester ?? 1) &&
        other.rollNumber.toLowerCase() === student.rollNumber.toLowerCase())) {
        throw new ApiError(409, `Roll number ${student.rollNumber} would be duplicated. No accounts were reactivated.`);
      }
    }
  }

  for (const user of targets) {
    const profile = profiles.find((entry) => entry.userId === user.id)!;
    if (action === 'PURGE') {
      purgeMockRosterAccount(db, user, profile.id);
      recordAdminAction(db, admin, `${userType}_PERMANENTLY_DELETED`, null, null);
    } else {
      user.isActive = !active;
      profile.isActive = !active;
      recordAdminAction(db, admin, `${userType}_${active ? 'DEACTIVATED' : 'REACTIVATED'}`, user, profile.name);
    }
  }
  saveDb(db);
  return { changed: targets.length, pendingFiles: 0 };
}

function purgeMockRosterAccount(db: MockDatabaseState, user: UserRecord, profileId: string) {
  if (user.userType === 'STUDENT') {
    db.students = db.students.filter((student) => student.id !== profileId);
    if (db.hostelStatuses) delete db.hostelStatuses[profileId];
    db.marks = db.marks.filter((mark) => mark.studentId !== profileId);
    db.marksChangeLogs = db.marksChangeLogs.filter((log) => log.studentId !== profileId);
    localStorage.setItem(MOCK_PASSBOOK_KEY, JSON.stringify(loadMockPostings().filter((posting) => posting.studentId !== profileId)));
    localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(loadMockFeeReceipts().filter((receipt) => receipt.studentId !== profileId)));
  } else {
    db.teachers = db.teachers.filter((teacher) => teacher.id !== profileId);
    localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(loadMockLeaves().filter((leave) => leave.teacherId !== profileId)));
    localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(loadMockAttendance().filter((record) => record.teacherId !== profileId)));
    const allocations = loadMockLeaveAllocs();
    const permissions = loadMockWfhPerms();
    delete allocations[profileId];
    delete permissions[profileId];
    localStorage.setItem(MOCK_LEAVE_ALLOC_KEY, JSON.stringify(allocations));
    localStorage.setItem(MOCK_WFH_PERMS_KEY, JSON.stringify(permissions));
  }
  const notices = loadMockNotices().filter((notice) => notice.createdBy !== user.id);
  for (const notice of notices) delete notice.readByUsers[user.id];
  localStorage.setItem(MOCK_NOTICES_KEY, JSON.stringify(notices));
  db.users = db.users.filter((entry) => entry.id !== user.id);
  db.loginLogs = db.loginLogs.filter((log) => log.userId !== user.id && log.phoneAttempted !== user.phone);
  db.adminActionLogs = db.adminActionLogs.filter((log) => log.targetUserId !== user.id);
  db.uploadLogs = db.uploadLogs.filter((log) => log.uploadedBy !== user.id);
  db.studentActivityLogs = db.studentActivityLogs.filter((log) => log.studentUserId !== user.id && log.actorUserId !== user.id);
  for (const mark of db.marks) if (mark.updatedBy === user.id) mark.updatedBy = '';
  for (const log of db.marksChangeLogs) {
    if (log.changedBy !== user.id) continue;
    log.changedBy = '';
    log.changedByName = 'User';
  }
}

function cleanupExpiredPreviews() {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [key, item] of previewCache.entries()) {
    if (item.createdAt < cutoff) {
      previewCache.delete(key);
    }
  }
}

function validatePinFormat(pin: string): void {
  if (!isNewPin(pin)) throw new ApiError(400, 'PIN must be exactly 6 digits.');
}

// =======================
// AUTH ENDPOINTS
// =======================

export async function apiCheckPhone(rawPhone: string): Promise<{ status: AccountStatus | 'NOT_FOUND'; userType: UserType | null }> {
  const phone = normalizeIndianPhone(rawPhone);
  if (!isValidIndianPhone(phone)) {
    throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
  }
  const db = loadDb();
  const user = db.users.find((u) => u.phone === phone && u.isActive);
  if (!user) {
    return { status: 'NOT_FOUND', userType: null };
  }
  return { status: user.status, userType: user.userType };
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
    throw new ApiError(400, 'Please set your 6-digit PIN first.', 'PENDING_PIN');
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

export async function apiLockUser(targetUserId: string): Promise<void> {
  const { db, user: admin } = requireSession(['ADMIN']);
  if (!loadMockModuleSettings().accountLockControlsEnabled) {
    throw new ApiError(403, 'Manual account lock controls are disabled by admin.');
  }
  const target = db.users.find((u) => u.id === targetUserId && u.isActive && u.userType !== 'ADMIN');
  if (!target) throw new ApiError(404, 'User not found.');
  target.status = 'LOCKED';
  target.failedAttempts = 0;
  target.lockedAt = new Date().toISOString();
  const teacher = db.teachers.find((t) => t.userId === target.id);
  if (teacher) teacher.status = 'LOCKED';
  const student = db.students.find((s) => s.userId === target.id);
  if (student) student.status = 'LOCKED';
  recordAdminAction(db, admin, 'ACCOUNT_LOCKED_BY_ADMIN', target, getUserDisplayName(db, target));
  saveDb(db);
}

export async function apiBulkLockUsers(userType: 'TEACHER' | 'STUDENT', action: 'LOCK' | 'UNLOCK'): Promise<{ changed: number }> {
  const { db, user: admin } = requireSession(['ADMIN']);
  if (!loadMockModuleSettings().accountLockControlsEnabled) {
    throw new ApiError(403, 'Manual account lock controls are disabled by admin.');
  }
  const targets = db.users.filter((u) => u.isActive && u.userType === userType &&
    (action === 'LOCK' ? u.status !== 'LOCKED' : u.status === 'LOCKED'));
  for (const target of targets) {
    target.status = action === 'LOCK' ? 'LOCKED' : target.pinHash ? 'ACTIVE' : 'PENDING_PIN';
    target.failedAttempts = 0;
    target.lockedAt = action === 'LOCK' ? new Date().toISOString() : null;
    const nextStatus = target.status;
    const teacher = db.teachers.find((t) => t.userId === target.id);
    if (teacher) { teacher.status = nextStatus; teacher.failedAttempts = 0; }
    const student = db.students.find((s) => s.userId === target.id);
    if (student) { student.status = nextStatus; student.failedAttempts = 0; }
  }
  recordAdminAction(db, admin, action === 'LOCK' ? 'ACCOUNTS_BULK_LOCKED' : 'ACCOUNTS_BULK_UNLOCKED', null,
    `${userType === 'TEACHER' ? 'Teachers' : 'Students'} (${targets.length} accounts)`);
  saveDb(db);
  return { changed: targets.length };
}

// =======================
// ROLES (ADMIN ONLY)
// =======================

export async function apiGetRoles(): Promise<RoleLabel[]> {
  const { db } = requireSession(['ADMIN']);
  assertMockTeacherRoleLabelsEnabled();
  return [...db.roleLabels].sort((a, b) => a.name.localeCompare(b.name));
}

export async function apiCreateRole(name: string): Promise<RoleLabel> {
  const { db, user: admin } = requireSession(['ADMIN']);
  assertMockTeacherRoleLabelsEnabled();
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
  assertMockTeacherRoleLabelsEnabled();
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
  assertMockTeacherRoleLabelsEnabled();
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
  sort?: TeacherSort;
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

  list.sort((a, b) => {
    const statusOrder = sort === 'status_asc' ? a.status.localeCompare(b.status)
      : sort === 'status_desc' ? b.status.localeCompare(a.status) : 0;
    const nameOrder = sort === 'name_desc' ? b.name.localeCompare(a.name) : a.name.localeCompare(b.name);
    return statusOrder || nameOrder || a.id.localeCompare(b.id);
  });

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

export async function apiCreateTeacher(input: TeacherEmploymentPatch & {
  birthday?: string | null;
  name: string;
  phone: string;
  roleLabelId?: string | null;
  qualification?: string;
  emergencyContact?: string | null;
  email?: string | null;
}): Promise<TeacherProfile> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const employment = parseTeacherEmployment(input);
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new ApiError(400, BIRTHDAY_FORMAT_ERROR);
  if (employment.error) throw new ApiError(400, employment.error);
  const name = input.name.trim();
  const phone = normalizeIndianPhone(input.phone);

  if (!name) throw new ApiError(400, 'Teacher name is required.');
  if (!isValidIndianPhone(phone)) throw new ApiError(400, 'Enter a valid 10-digit Indian mobile number.');
  const email = (input.email ?? "").trim() || null;
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new ApiError(400, "Enter a valid email address.");
  const qualification = (input.qualification ?? '').trim();
  if (qualification.length > 160) throw new ApiError(400, 'Qualification must be 160 characters or fewer.');
  const rawEmergencyContact = (input.emergencyContact ?? '').trim();
  const emergencyContact = rawEmergencyContact ? normalizeIndianPhone(rawEmergencyContact) : null;
  if (rawEmergencyContact && !isValidIndianPhone(rawEmergencyContact)) {
    throw new ApiError(400, 'Enter a valid 10-digit Indian emergency contact number.');
  }
  if (isPhoneTaken(db, phone)) {
    throw new ApiError(409, `Phone number ${phone} is already registered to another account.`);
  }

  if (input.roleLabelId) assertMockTeacherRoleLabelsEnabled();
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
    qualification: qualification || null,
    designation: employment.designation ?? null,
    birthday,
    joiningDate: employment.joiningDate ?? null,
    emergencyContact,
    email,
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
  input: TeacherEmploymentPatch & { name?: string; phone?: string; roleLabelId?: string | null; qualification?: string; emergencyContact?: string | null; email?: string | null; birthday?: string | null }
): Promise<TeacherProfile> {
  const { db, user: admin } = requireSession(['ADMIN']);
  const teacher = db.teachers.find((t) => t.id === teacherId && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher not found.');
  const employment = parseTeacherEmployment(input);
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new ApiError(400, BIRTHDAY_FORMAT_ERROR);
  if (employment.error) throw new ApiError(400, employment.error);
  const user = db.users.find((u) => u.id === teacher.userId);
  if (!user) throw new ApiError(404, 'Associated user record not found.');
  const previousRoleId = teacher.roleLabelId;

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

  if (input.roleLabelId !== undefined && (input.roleLabelId || null) !== teacher.roleLabelId) {
    assertMockTeacherRoleLabelsEnabled();
    if (input.roleLabelId === null || input.roleLabelId === '') {
      teacher.roleLabelId = null;
      teacher.roleLabelName = null;
    } else {
      const role = db.roleLabels.find((r) => r.id === input.roleLabelId);
      if (!role) throw new ApiError(404, 'Selected role label not found.');
      teacher.roleLabelId = role.id;
      teacher.roleLabelName = role.name;
    }
  }

  if (input.email !== undefined) {
    const email = (input.email ?? "").trim() || null;
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw new ApiError(400, "Enter a valid email address.");
    teacher.email = email;
  }

  if (input.qualification !== undefined) {
    const qualification = input.qualification.trim();
    if (qualification.length > 160) throw new ApiError(400, 'Qualification must be 160 characters or fewer.');
    teacher.qualification = qualification || null;
  }
  if (employment.designation !== undefined) teacher.designation = employment.designation;
  if (employment.joiningDate !== undefined) teacher.joiningDate = employment.joiningDate;
  if (input.birthday !== undefined) teacher.birthday = birthday;
  if (input.emergencyContact !== undefined) {
    const raw = (input.emergencyContact ?? '').trim();
    const emergencyContact = raw ? normalizeIndianPhone(raw) : null;
    if (raw && !isValidIndianPhone(raw)) {
      throw new ApiError(400, 'Enter a valid 10-digit Indian emergency contact number.');
    }
    teacher.emergencyContact = emergencyContact;
  }

  teacher.updatedAt = new Date().toISOString();
  if (teacher.roleLabelId !== previousRoleId) {
    recordAdminAction(db, admin, 'ROLE_ASSIGNED', user, teacher.name, { roleLabel: teacher.roleLabelName });
  }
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
  if (parsed.headers.some((header) => ['teacher id', 'status', 'new name', 'new phone', 'new qualification'].includes(header))) {
    throw new ApiError(400, 'This is a teacher export. Use Bulk Update to edit teachers.');
  }
  if (parsed.rows.some((row) => row.values['role label'])) assertMockTeacherRoleLabelsEnabled();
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
    const { details, error } = teacherBulkAddDetails(row.values);
    if (!details) {
      errors.push({ rowNumber: row.rowNumber, field: 'Details', identifier: rawName, reason: error });
      continue;
    }
    if (details.roleLabelName && !db.roleLabels.some(({ name }) => name === details.roleLabelName)) {
      errors.push({ rowNumber: row.rowNumber, field: 'Role Label', identifier: rawName, reason: 'Role Label must match an existing teacher role.' });
      continue;
    }
    validRows.push({ rowNumber: row.rowNumber, name: rawName, phone, ...details });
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
  if (preview.validRows.some((row) => row.roleLabelName)) assertMockTeacherRoleLabelsEnabled();
  if (preview.validRows.some((row) => row.roleLabelName && !db.roleLabels.some(({ name }) => name === row.roleLabelName))) {
    throw new ApiError(409, 'A role changed after preview. Upload the workbook again.');
  }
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
      roleLabelId: db.roleLabels.find(({ name }) => name === row.roleLabelName)?.id ?? null,
      roleLabelName: row.roleLabelName ?? null,
      photoUrl: null,
      qualification: row.qualification ?? null,
      designation: row.designation ?? null,
      joiningDate: row.joiningDate ?? null,
      birthday: row.birthday ?? null,
      emergencyContact: row.emergencyContact ?? null,
      email: row.email ?? null,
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

function attachMockAdminFeeSummaries(
  userType: UserType,
  students: StudentRecord[]
): StudentRecord[] {
  if (userType !== 'ADMIN' || students.length === 0 || !loadMockModuleSettings().feeManagementEnabled) return students;
  return students.map((student) => {
    const entries = mockPassbookEntries(student.id);
    const receipts = loadMockFeeReceipts().filter((receipt) => receipt.studentId === student.id);
    const college = entries.filter((entry) => entry.account === 'COLLEGE');
    const received = (rows: PassbookEntry[]) => -rows.filter((entry) => entry.kind === 'PAYMENT').reduce((sum, entry) => sum + entry.amountPaise, 0) / 100;
    return { ...student, feeSummary: {
      collegeTotalFee: college.filter((entry) => entry.kind === 'BILL' || entry.kind === 'CHARGE').reduce((sum, entry) => sum + entry.amountPaise, 0) / 100,
      collegeReceived: received(college), collegePending: Math.max(0, passbookBalance(entries, 'COLLEGE')) / 100,
      hostelMonthlyFee: null, hostelRates: { FOOD: null, ACCOMMODATION: null },
      hostelReceived: received(entries.filter((entry) => entry.account !== 'COLLEGE')),
      hostelAccounts: {
        ACCOMMODATION: { received: received(entries.filter((entry) => entry.account === 'ACCOMMODATION')), pending: Math.max(0, passbookBalance(entries, 'ACCOMMODATION')) / 100 },
        FOOD: { received: received(entries.filter((entry) => entry.account === 'FOOD')), pending: Math.max(0, passbookBalance(entries, 'FOOD')) / 100 },
      },
      pendingReceiptCount: receipts.filter((receipt) => receipt.status === 'PENDING').length,
    } };
  });
}

export async function apiGetStudents(params?: {
  year?: number | 'ALL';
  q?: string;
  sort?: StudentSort;
  page?: number;
  pageSize?: number;
}): Promise<PaginatedResult<StudentRecord>> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  const year = params?.year ?? 1;
  const q = (params?.q ?? '').trim().toLowerCase();
  const sort = params?.sort ?? 'roll_asc';
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = params?.pageSize ?? 25;

  let list = db.students.filter((s) => s.isActive && (year === 'ALL' || (s.semester ?? 1) === year));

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

  sortStudents(list, sort);

  const total = list.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const items = attachMockAdminFeeSummaries(
    session.userType,
    list.slice((safePage - 1) * pageSize, safePage * pageSize).map((student) => ({ ...student, birthday: undefined }))
  );

  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGlobalSearchStudents(
  qRaw: string,
  page = 1,
  pageSize = 20
): Promise<PaginatedResult<StudentRecord>> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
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
  const items = attachMockAdminFeeSummaries(
    session.userType,
    matches.slice((safePage - 1) * pageSize, safePage * pageSize).map((student) => ({ ...student, birthday: undefined }))
  );
  return { items, total, page: safePage, pageSize, totalPages };
}

export async function apiGetStudentById(studentId: string): Promise<{
  student: StudentRecord;
  subjects: Subject[];
  exams: Exam[];
  marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
}> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  const student = db.students.find((s) => s.id === studentId && s.isActive);
  if (!student) {
    throw new ApiError(404, 'Student not found.');
  }
  const [enrichedStudent] = attachMockAdminFeeSummaries(session.userType, [{
    ...student, birthday: session.userType === 'ADMIN' ? student.birthday : undefined, dayScholar: mockDayScholar(db, student.id),
  }]);
  const settings = loadMockModuleSettings();
  if (!settings.marksEnabled || !settings.featureEntitlements.marksEnabled) {
    return { student: enrichedStudent, subjects: [], exams: [], marks: [] };
  }
  const marks = db.marks
    .filter((m) => m.studentId === student.id)
    .map((m) => ({
      subjectId: m.subjectId,
      examId: m.examId,
      marksObtained: m.marksObtained,
      isAbsent: m.isAbsent,
    }));

  const markedSubjectIds = new Set(marks.map((mark) => mark.subjectId));
  const subjects = db.subjects
    .filter((subject) => (subject.semester ?? 1) === (student.semester ?? 1) || markedSubjectIds.has(subject.id))
    .sort((a, b) => (a.semester ?? 1) - (b.semester ?? 1) || a.displayOrder - b.displayOrder);
  const exams = [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder);
  return { student: enrichedStudent, subjects, exams, marks };
}

export async function apiCreateStudent(input: {
  birthday?: string | null;
  rollNumber: string;
  registrationNumber?: string;
  name: string;
  phone: string;
  parentPhone?: string;
  semester?: number;
  year?: number;
  hostelStatus?: StudentHostelStatusChange;
}): Promise<StudentRecord> {
  const { db, user: actor } = requireSession(['ADMIN']);
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new ApiError(400, BIRTHDAY_FORMAT_ERROR);
  if (input.hostelStatus && actor.userType !== 'ADMIN') throw new ApiError(403, 'Only an administrator can change hostel status.');
  if (input.hostelStatus && !isBillingMonth(input.hostelStatus.effectiveMonth)) throw new ApiError(400, 'Choose a valid effective month.');
  const semester = input.semester ?? input.year ?? 1;
  validateCurriculumSemester(semester);
  if (!loadMockModuleSettings().activeSemesters.includes(semester)) throw new ApiError(400, `Semester ${semester} is disabled for new students.`);
  const year = Math.ceil(semester / 2);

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
  if (db.students.some((s) => s.isActive && (s.semester ?? 1) === semester && s.rollNumber.toLowerCase() === rollNumber.toLowerCase())) {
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
    birthday,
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
    semester,
    status: 'PENDING_PIN',
    failedAttempts: 0,
    isActive: true,
    createdAt: now,
    createdBy: actor.id,
  };
  db.students.push(student);
  if (input.hostelStatus) saveMockHostelStatus(db, student.id, input.hostelStatus);
  saveDb(db);
  return { ...student, dayScholar: mockDayScholar(db, student.id) };
}

export async function apiUpdateStudent(
  studentId: string,
  input: {
    birthday?: string | null;
    rollNumber?: string;
    registrationNumber?: string | null;
    name?: string;
    phone?: string;
    parentPhone?: string | null;
    semester?: number;
    hostelStatus?: StudentHostelStatusChange;
  } & StudentContactPatch
): Promise<StudentRecord> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  if (input.birthday !== undefined && session.userType !== 'ADMIN') throw new ApiError(403, 'Only an administrator can edit student birthdays.');
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new ApiError(400, BIRTHDAY_FORMAT_ERROR);
  if (input.hostelStatus && session.userType !== 'ADMIN') throw new ApiError(403, 'Only an administrator can change hostel status.');
  if (input.hostelStatus && !isBillingMonth(input.hostelStatus.effectiveMonth)) throw new ApiError(400, 'Choose a valid effective month.');
  if (hasStudentContactPatch(input) && session.userType !== 'ADMIN') {
    throw new ApiError(403, 'Only an administrator can edit student contact details.');
  }
  const { contact, error } = parseStudentContact(input, normalizeIndianPhone);
  if (!contact) throw new ApiError(400, error);
  const student = db.students.find((s) => s.id === studentId && s.isActive);
  if (!student) throw new ApiError(404, 'Student not found.');
  const user = db.users.find((u) => u.id === student.userId);
  if (!user) throw new ApiError(404, 'User record not found.');

  const semester = input.semester ?? student.semester ?? 1;
  const previousSemester = student.semester ?? 1;
  validateCurriculumSemester(semester);
  if (semester !== (student.semester ?? 1) && !loadMockModuleSettings().activeSemesters.includes(semester)) {
    throw new ApiError(400, `Semester ${semester} is disabled.`);
  }
  if (semester !== (student.semester ?? 1) && session.userType !== 'ADMIN') {
    throw new ApiError(403, 'Only an administrator can move a student to another semester.');
  }
  if (input.rollNumber !== undefined || semester !== (student.semester ?? 1)) {
    const roll = input.rollNumber?.trim() ?? student.rollNumber;
    if (!roll) throw new ApiError(400, 'Roll number is required.');
    if (
      db.students.some(
        (s) => s.id !== studentId && s.isActive && (s.semester ?? 1) === semester && s.rollNumber.toLowerCase() === roll.toLowerCase()
      )
    ) {
      throw new ApiError(409, `Roll number ${roll} already exists in Year ${student.year}.`);
    }
    student.rollNumber = roll;
    student.semester = semester;
    student.year = Math.ceil(semester / 2);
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

  Object.assign(student, contact);
  if (input.birthday !== undefined) student.birthday = birthday;
  if (input.hostelStatus) saveMockHostelStatus(db, student.id, input.hostelStatus);
  if (semester !== previousSemester) loadMockFeeReceipts();
  saveDb(db);
  return { ...student, birthday: session.userType === 'ADMIN' ? student.birthday : undefined, dayScholar: mockDayScholar(db, student.id) };
}

export async function apiDeactivateStudent(studentId: string): Promise<void> {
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

export async function apiDeletePastSemesterResults(studentId: string, semester: number): Promise<{ deletedCount: number; semester: number }> {
  const { db, user: admin } = requireSession(['ADMIN']);
  assertMockFeatureEnabled('marksEnabled', 'Marks & Results');
  const student = db.students.find((item) => item.id === studentId && item.isActive);
  if (!student) throw new ApiError(404, 'Student not found.');
  if (!Number.isInteger(semester) || semester < 1 || semester >= (student.semester ?? 1)) {
    throw new ApiError(400, 'Only results from a past semester can be deleted.');
  }
  const subjectIds = new Set(db.subjects.filter((subject) => (subject.semester ?? 1) === semester).map((subject) => subject.id));
  const before = db.marks.length;
  db.marks = db.marks.filter((mark) => mark.studentId !== studentId || !subjectIds.has(mark.subjectId));
  const deletedCount = before - db.marks.length;
  if (!deletedCount) throw new ApiError(409, 'These past results are no longer available to delete. Refresh the student record.');
  recordAdminAction(db, admin, 'PAST_SEMESTER_RESULTS_DELETED', db.users.find((user) => user.id === student.userId) ?? null, student.name,
    { studentId, semester, deletedCount, auditHistoryRetained: true });
  saveDb(db);
  return { deletedCount, semester };
}

export async function apiPreviewStudentsBulk(file: File, year = 1): Promise<StudentBulkPreview> {
  const { db, user: actor } = requireSession(['ADMIN']);
  cleanupExpiredPreviews();
  validateCurriculumSemester(year);
  if (!loadMockModuleSettings().activeSemesters.includes(year)) throw new ApiError(400, `Semester ${year} is disabled for student uploads.`);

  const parsed = await parseSpreadsheetFile(file);
  if (parsed.templateSemester !== undefined && parsed.templateSemester !== year) {
    throw new ApiError(400, `This template is for Semester ${parsed.templateSemester}. Select that semester before uploading.`);
  }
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
    if (db.students.some((s) => s.isActive && (s.semester ?? 1) === year && s.rollNumber.toLowerCase() === rollKey)) {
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
  const { db, user: actor } = requireSession(['ADMIN']);
  cleanupExpiredPreviews();

  const entry = previewCache.get(previewId);
  if (!entry || entry.kind !== 'STUDENTS') {
    throw new ApiError(404, 'Upload preview expired or invalid. Please upload the file again.');
  }

  const preview = entry.payload as StudentBulkPreview;
  if (!loadMockModuleSettings().activeSemesters.includes(preview.year)) throw new ApiError(409, `Semester ${preview.year} was disabled after this preview.`);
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
      year: Math.ceil(preview.year / 2),
      semester: preview.year,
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
  const { db, user } = requireSession();
  return {
    exams: [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder),
    subjects: db.subjects.filter((s) => (s.semester ?? 1) === year)
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((subject) => user.userType === 'ADMIN'
        ? { ...subject, canDelete: subject.program === 'BSc Nursing' && !subjectHasMarks(db, subject.id) }
        : subject),
  };
}

export async function apiGetMarksGrid(year = 1, examId: string): Promise<MarksGridResponse> {
  const { db } = requireSession(['ADMIN', 'TEACHER']);
  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new ApiError(404, 'Exam not found.');

  const subjects = [...db.subjects]
    .filter((s) => (s.semester ?? 1) === year)
    .sort((a, b) => a.displayOrder - b.displayOrder);

  const students = db.students
    .filter((s) => s.isActive && (s.semester ?? 1) === year)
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
  if (!Number.isFinite(marksObtained) || marksObtained < 0 || marksObtained > maxMarks) {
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
    const student = db.students.find((s) => s.id === edit.studentId && s.isActive);
    const subject = db.subjects.find((s) => s.id === edit.subjectId);
    if (!student || !subject || (student.semester ?? 1) !== (subject.semester ?? 1)) {
      throw new ApiError(404, 'Invalid student or subject in marks edit.');
    }

    validateMarkInput(edit.marksObtained, edit.isAbsent, subject.maxMarks ?? exam.maxMarks);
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
  examId: string,
  mode: MarksImportMode = 'add',
): Promise<MarksBulkPreview> {
  const { db, user: actor } = requireSession(['ADMIN', 'TEACHER']);
  cleanupExpiredPreviews();

  const exam = db.exams.find((e) => e.id === examId);
  if (!exam) throw new ApiError(404, 'Selected exam not found.');

  const subjects = db.subjects.filter((s) => (s.semester ?? 1) === year);
  if (!loadMockModuleSettings().activeSemesters.includes(year)) throw new ApiError(400, `Semester ${year} is disabled for marks uploads.`);
  const parsed = await parseSpreadsheetFile(file, { semester: year, assessment: exam.name, mode });

  const studentsByRoll = new Map(
    db.students
      .filter((s) => s.isActive && (s.semester ?? 1) === year)
      .map((s) => [s.rollNumber.toLowerCase(), s])
  );
  const studentsById = new Map([...studentsByRoll.values()].map((student) => [student.id, student]));
  if (mode === 'update' && !marksUpdateHeadersMatch(parsed.headers, subjects)) {
    throw new ApiError(400, 'The export columns no longer match the selected semester. Export a fresh workbook.');
  }

  const newEntries: MarksPreviewChange[] = [];
  const updates: MarksPreviewChange[] = [];
  const errors: UploadRowError[] = [];
  let unchangedCount = 0;
  const seenStudents = new Set<string>();
  const existingByKey = new Map(db.marks.filter((mark) => mark.examId === examId)
    .map((mark) => [`${mark.studentId}:${mark.subjectId}`, mark]));

  for (const row of parsed.rows) {
    const rollRaw = row.values['roll number'] ?? '';
    if (!rollRaw) {
      errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', reason: 'Roll Number is required.' });
      continue;
    }
    const student = mode === 'update' ? studentsById.get(row.values[MARKS_STUDENT_ID]) : studentsByRoll.get(rollRaw.toLowerCase());
    if (!student) {
      errors.push({
        rowNumber: row.rowNumber,
        field: 'Roll Number',
        identifier: rollRaw,
        reason: mode === 'update' ? 'This student is no longer in the selected semester, or the workbook is missing their ID.'
          : `Unknown Roll Number "${rollRaw}" for Semester ${year}.`,
      });
      continue;
    }

    if (seenStudents.has(student.id)) {
      errors.push({ rowNumber: row.rowNumber, field: 'Roll Number', identifier: rollRaw,
        reason: 'Duplicate roll number within this file. Use one row per student.' });
      continue;
    }
    seenStudents.add(student.id);

    for (const sub of subjects) {
      const cellRaw = row.values[sub.name.toLowerCase()] ?? '';
      const original = row.values[marksOriginalColumn(sub.id)] ?? '';
      if (cellRaw.trim() === '' || (mode === 'update' && cellRaw === original)) {
        unchangedCount += 1;
        continue;
      }

      const parsedCell = parseMarksCell(cellRaw, sub.maxMarks ?? exam.maxMarks);
      if (!parsedCell.valid) {
        errors.push({
          rowNumber: row.rowNumber,
          field: sub.name,
          identifier: student.rollNumber,
          reason: parsedCell.reason,
        });
        continue;
      }

      const existing = existingByKey.get(`${student.id}:${sub.id}`);

      const hasExisting = existing && (existing.isAbsent || existing.marksObtained !== null);
      const oldValue = existing?.marksObtained ?? null;
      const oldAbsent = existing?.isAbsent ?? false;

      const decision = marksImportDecision(mode, original,
        String(marksWorkbookValue(oldValue, oldAbsent)), String(marksWorkbookValue(parsedCell.value, parsedCell.isAbsent)));
      if (decision === 'unchanged') {
        unchangedCount += 1;
        continue;
      }
      if (decision !== 'change') {
        errors.push({ rowNumber: row.rowNumber, field: sub.name, identifier: student.rollNumber, reason: decision });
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

  const preview: MarksBulkPreview & { mode: MarksImportMode } = {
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
    mode,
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
  if (!entry || entry.kind !== 'MARKS' || entry.createdBy !== actor.id) {
    throw new ApiError(404, 'Marks preview expired or invalid. Please upload the file again.');
  }

  const preview = entry.payload as MarksBulkPreview & { mode?: MarksImportMode };
  if (preview.mode === 'update' && preview.errors.length > 0) {
    throw new ApiError(400, 'Resolve the workbook errors before applying marks updates.');
  }
  if (preview.mode === 'update' ? preview.newEntries.length > 0 : preview.updates.length > 0) {
    throw new ApiError(409, 'This preview uses the wrong marks workflow. Preview the file again.');
  }
  if (!loadMockModuleSettings().activeSemesters.includes(preview.year)) throw new ApiError(409, `Semester ${preview.year} was disabled after this preview.`);
  const now = new Date().toISOString();
  const allChanges = [...preview.newEntries, ...preview.updates];
  if (!allChanges.length) throw new ApiError(400, 'There are no valid mark changes to apply.');
  const existingByKey = new Map(db.marks.filter((mark) => mark.examId === preview.examId)
    .map((mark) => [`${mark.studentId}:${mark.subjectId}`, mark]));
  const seen = new Set<string>();

  let added = 0;
  let updated = 0;

  const exam = db.exams.find((item) => item.id === preview.examId);
  if (!exam) throw new ApiError(404, 'Exam not found.');
  for (const ch of allChanges) {
    const subject = db.subjects.find((item) => item.id === ch.subjectId);
    const student = db.students.find((item) => item.id === ch.studentId && item.isActive);
    if (!subject || !student || (subject.semester ?? 1) !== preview.year || (student.semester ?? 1) !== preview.year) {
      throw new ApiError(409, 'The student or subject semester changed. Create a new upload preview.');
    }
    validateMarkInput(ch.newValue, ch.newAbsent, subject.maxMarks ?? exam.maxMarks);
    const key = `${ch.studentId}:${ch.subjectId}`;
    const existing = existingByKey.get(key);
    if (seen.has(key) || (existing?.marksObtained ?? null) !== ch.oldValue || (existing?.isAbsent ?? false) !== ch.oldAbsent) {
      throw new ApiError(409, 'Marks changed after preview, or the preview contains duplicate entries. Upload the file again.');
    }
    seen.add(key);
  }
  for (const ch of allChanges) {
    const existing = existingByKey.get(`${ch.studentId}:${ch.subjectId}`);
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

export async function apiUpdateMyTeacherProfile(input: TeacherEmploymentPatch & {
  qualification?: string;
  birthday?: string | null;
  email?: string;
  emergencyContact?: string;
  photoUrl?: string | null;
}): Promise<TeacherProfile> {
  const { db, user } = requireSession(['TEACHER']);
  const teacher = db.teachers.find((t) => t.userId === user.id && t.isActive);
  if (!teacher) throw new ApiError(404, 'Teacher profile not found.');

  const employment = parseTeacherEmployment(input);
  if (employment.error) throw new ApiError(400, employment.error);
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday != null && !birthday) throw new ApiError(400, BIRTHDAY_FORMAT_ERROR);
  if (input.qualification !== undefined && input.qualification.trim().length > 160) {
    throw new ApiError(400, 'Qualification must be 160 characters or fewer.');
  }
  const emergencyContact = input.emergencyContact?.trim();
  if (emergencyContact && !/^[6-9]\d{9}$/.test(emergencyContact)) {
    throw new ApiError(400, 'Enter a valid 10-digit Indian emergency contact number.');
  }
  if (input.email !== undefined) {
    const trimmedEmail = input.email.trim();
    if (trimmedEmail && !isValidEmail(trimmedEmail)) {
      throw new ApiError(400, 'Please enter a valid email address.');
    }
    teacher.email = trimmedEmail || null;
  }
  if (emergencyContact !== undefined) {
    teacher.emergencyContact = emergencyContact || null;
  }
  if (input.qualification !== undefined) {
    teacher.qualification = input.qualification.trim() || null;
  }
  if (employment.designation !== undefined) teacher.designation = employment.designation;
  if (employment.joiningDate !== undefined) teacher.joiningDate = employment.joiningDate;
  if (input.birthday !== undefined) teacher.birthday = birthday;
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

export async function apiUpdateMyStudentProfile(input: StudentContactPatch): Promise<StudentRecord> {
  const { db, user } = requireSession(['STUDENT']);
  const student = db.students.find((s) => s.userId === user.id && s.isActive);
  if (!student) throw new ApiError(404, 'Student profile not found.');

  const { contact, error } = parseStudentContact(input, normalizeIndianPhone);
  if (!contact) throw new ApiError(400, error);
  Object.assign(student, contact);

  saveDb(db);
  return student;
}

export async function apiGetMyStudentMarks(semester?: number): Promise<{
  student: StudentRecord;
  subjects: Subject[];
  exams: Exam[];
  marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
  availableSemesters: number[];
  resultSemester: number;
}> {
  const { db, user } = requireSession(['STUDENT']);
  assertMockFeatureEnabled('marksEnabled', 'Marks & Results');
  const student = db.students.find((s) => s.userId === user.id && s.isActive);
  if (!student) throw new ApiError(404, 'Student profile not found.');

  const availableSemesters = [...new Set([
    student.semester ?? 1,
    ...db.marks.filter((mark) => mark.studentId === student.id)
      .map((mark) => db.subjects.find((subject) => subject.id === mark.subjectId)?.semester ?? 1),
  ])].sort((a, b) => a - b);
  const resultSemester = semester ?? student.semester ?? 1;
  const subjects = [...db.subjects]
    .filter((s) => (s.semester ?? 1) === resultSemester)
    .sort((a, b) => a.displayOrder - b.displayOrder);
  const exams = [...db.exams].sort((a, b) => a.displayOrder - b.displayOrder);
  const marks = db.marks
    .filter((m) => m.studentId === student.id && subjects.some((subject) => subject.id === m.subjectId))
    .map((m) => ({
      subjectId: m.subjectId,
      examId: m.examId,
      marksObtained: m.marksObtained,
      isAbsent: m.isAbsent,
    }));

  return { student, subjects, exams, marks, availableSemesters, resultSemester };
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
  assertMockFeatureEnabled('marksEnabled', 'Marks & Results');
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

export async function apiGetStudentActivityLogs(filters?: {
  category?: string;
  actorRole?: string;
  q?: string;
  date?: string;
  studentId?: string;
}): Promise<StudentActivityLog[]> {
  const { db } = requireSession(['ADMIN']);
  let list = [...(db.studentActivityLogs ?? [])];
  const settings = loadMockModuleSettings();
  if (!settings.feeManagementEnabled) list = list.filter((log) => log.category !== 'FEE');
  if (!settings.marksEnabled || !settings.featureEntitlements.marksEnabled) {
    list = list.filter((log) => log.category !== 'MARKS');
  }
  if (filters?.category && filters.category !== 'ALL') {
    list = list.filter((l) => l.category === filters.category);
  }
  if (filters?.actorRole && filters.actorRole !== 'ALL') {
    list = list.filter((l) => l.actorRole === filters.actorRole);
  }
  if (filters?.studentId) {
    list = list.filter((l) => l.studentId === filters.studentId);
  }
  if (filters?.q?.trim()) {
    const q = filters.q.trim().toLowerCase();
    list = list.filter(
      (l) =>
        l.studentName.toLowerCase().includes(q) ||
        l.rollNumber.toLowerCase().includes(q) ||
        l.actorName.toLowerCase().includes(q) ||
        l.action.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q)
    );
  }
  if (filters?.date) {
    list = list.filter((l) => getISTDateKey(l.createdAt) === filters.date);
  }
  return list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function apiClearLogs(
  scope: 'uploads' | 'marks' | 'logins' | 'actions' | 'studentActivity' | 'all'
): Promise<{ deletedCount: number }> {
  const { db, session } = requireSession(['ADMIN']);
  if ((scope === 'logins' || scope === 'actions') && !session.isSuperAdmin) {
    throw new ApiError(403, 'Only Super Admin can clear these audit logs.');
  }
  let deletedCount = 0;

  if (scope === 'uploads' || scope === 'all') {
    deletedCount += db.uploadLogs.length;
    db.uploadLogs = [];
  }
  if (scope === 'marks' || scope === 'all') {
    deletedCount += db.marksChangeLogs.length;
    db.marksChangeLogs = [];
  }
  if (scope === 'logins') {
    deletedCount += db.loginLogs.length;
    db.loginLogs = [];
  }
  if (scope === 'actions') {
    const clearHistory = db.adminActionLogs.filter((log) => log.action === 'LOGS_CLEARED');
    deletedCount += db.adminActionLogs.length - clearHistory.length;
    db.adminActionLogs = clearHistory;
  }
  if (scope === 'studentActivity' || scope === 'all') {
    const list = db.studentActivityLogs ?? [];
    deletedCount += list.length;
    db.studentActivityLogs = [];
  }

  if (deletedCount > 0) {
    db.adminActionLogs.unshift({
      id: uid('aal'),
      adminId: session.userId,
      adminName: session.name,
      action: 'LOGS_CLEARED',
      targetUserId: null,
      targetName: `${scope} logs`,
      createdAt: new Date().toISOString(),
      details: { scope, deletedCount },
    });
  }

  saveDb(db);
  return { deletedCount };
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

function isMockNotificationsEnabledForRole(userType: UserType): boolean {
  const settings = loadMockModuleSettings();
  if (userType === 'TEACHER') return settings.teacherNotificationsEnabled;
  if (userType === 'STUDENT') return settings.studentNotificationsEnabled;
  return settings.teacherNotificationsEnabled || settings.studentNotificationsEnabled;
}

function assertMockNotificationsEnabled(userType: UserType): void {
  if (!isMockNotificationsEnabledForRole(userType)) {
    throw new ApiError(403, 'Notifications & notices module is currently disabled by admin.');
  }
}

export async function apiGetNotices(params?: {
  page?: number;
  pageSize?: number;
  filter?: 'all' | 'mine' | 'expired';
}): Promise<PaginatedResult<NoticeRecord>> {
  const { db, session } = requireSession();
  assertMockNotificationsEnabled(session.userType);
  const page = Math.max(1, params?.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params?.pageSize ?? 20));
  const nowMs = Date.now();
  const filter = params?.filter ?? 'all';
  const list = loadMockNotices()
    .filter((n) => {
      if (filter === 'expired') {
        if (session.userType !== 'ADMIN') return false;
        return !n.deletedAt && Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= nowMs);
      }
      return isMockNoticeVisible(n, session, db, false);
    })
    .filter((n) => (filter === 'mine' ? n.createdBy === session.userId : true))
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
  assertMockNotificationsEnabled(session.userType);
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
  assertMockNotificationsEnabled(session.userType);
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
  assertMockNotificationsEnabled(session.userType);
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
  assertMockNotificationsEnabled(session.userType);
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

export async function apiBulkDeleteNotices(
  scope: 'expired' | 'all' | 'ids',
  ids?: string[]
): Promise<{ deletedCount: number }> {
  const { db, session } = requireSession(['ADMIN']);
  assertMockNotificationsEnabled(session.userType);
  const list = loadMockNotices();
  const now = new Date().toISOString();
  const nowMs = Date.now();
  const idSet = new Set(ids ?? []);
  let deletedCount = 0;
  for (const n of list) {
    if (n.deletedAt) continue;
    const isExpired = Boolean(n.expiresAt && new Date(n.expiresAt).getTime() <= nowMs);
    if (
      scope === 'all' ||
      (scope === 'expired' && isExpired) ||
      (scope === 'ids' && idSet.has(n.id))
    ) {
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
      targetName:
        scope === 'expired'
          ? 'Expired notices'
          : scope === 'all'
            ? 'All notices'
            : `${deletedCount} selected notices`,
      createdAt: now,
      details: { scope, deletedCount },
    });
    saveDb(db);
  }
  return { deletedCount };
}

export async function apiGetNoticeReads(id: string): Promise<NoticeReadsResponse> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  assertMockNotificationsEnabled(session.userType);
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
  if (!isMockNotificationsEnabledForRole(session.userType)) {
    return { unreadCount: 0 };
  }
  const unreadCount = loadMockNotices().filter(
    (n) => isMockNoticeVisible(n, session, db, false) && !n.readByUsers[session.userId]
  ).length;
  return { unreadCount };
}

export async function apiGetNoticeAudienceCount(
  audienceType: NoticeAudienceType,
  audienceYear?: number | null
): Promise<{ count: number; audienceType: NoticeAudienceType; audienceYear: number | null }> {
  const { db, session } = requireSession(['ADMIN', 'TEACHER']);
  assertMockNotificationsEnabled(session.userType);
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
const MOCK_HOLIDAYS_KEY = 'theresa_mock_holidays_v1';
const MOCK_WEEKLY_OFF_KEY = 'theresa_mock_weekly_off_v1';

interface MockLeaveItem extends TeacherLeaveRecord {
  teacherId: string;
  userId: string;
}

function loadMockWeeklyOffDays(): number[] {
  try {
    const raw = localStorage.getItem(MOCK_WEEKLY_OFF_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return Array.from(
          new Set(
            parsed.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6)
          )
        ).sort((a, b) => a - b);
      }
    }
  } catch {
    // ignore
  }
  return [0]; // Sunday off by default
}

function loadMockHolidays(): CollegeHoliday[] {
  try {
    const raw = localStorage.getItem(MOCK_HOLIDAYS_KEY);
    if (raw) return JSON.parse(raw) as CollegeHoliday[];
  } catch {
    // ignore
  }
  return [];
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
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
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
  const { calendarDays, chargeableDays } = calculateLeaveDays(
    input.startDate,
    input.endDate,
    loadMockWeeklyOffDays(),
    loadMockHolidays().map((h) => h.holidayDate)
  );
  if (calendarDays <= 0) {
    throw new ApiError(400, 'End date cannot be earlier than start date.');
  }
  if (calendarDays > 90) {
    throw new ApiError(400, 'A single leave request cannot span more than 90 calendar days.');
  }
  if (chargeableDays <= 0) {
    throw new ApiError(
      400,
      'Selected dates fall entirely on weekly off days or published holidays (0 working days).'
    );
  }
  const daysCount = chargeableDays;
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

export async function apiAdminCancelLeave(id: string, reason?: string): Promise<void> {
  requireSession(['ADMIN']);
  const list = loadMockLeaves();
  const item = list.find((l) => l.id === id);
  if (!item || (item.status !== 'APPROVED' && item.status !== 'PENDING')) {
    throw new ApiError(400, 'Only approved or pending leaves can be cancelled.');
  }
  item.status = 'CANCELLED';
  if (reason?.trim()) item.adminReason = reason.trim();
  item.reviewedAt = new Date().toISOString();
  item.updatedAt = item.reviewedAt;
  localStorage.setItem(MOCK_LEAVES_KEY, JSON.stringify(list));
}

// Mock Module Settings & Teacher Attendance (for VITE_USE_MOCK=true)
const MOCK_MODULE_SETTINGS_KEY = 'theresa_mock_module_settings_v1';
const MOCK_ATT_LOCATIONS_KEY = 'theresa_mock_att_locations_v1';
const MOCK_ATTENDANCE_KEY = 'theresa_mock_attendance_v1';
const MOCK_WFH_PERMS_KEY = 'theresa_mock_wfh_perms_v1';

function loadMockWfhPerms(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(MOCK_WFH_PERMS_KEY);
    if (raw) return JSON.parse(raw) as Record<string, boolean>;
  } catch {
    // ignore
  }
  return {};
}

function isMockTeacherWfhAllowed(teacherId: string, globalAllowWfh: boolean): boolean {
  if (!globalAllowWfh) return false;
  const map = loadMockWfhPerms();
  return map[teacherId] !== false;
}

function assertMockFeatureEnabled(feature: ModuleFeatureKey, label: string): void {
  const settings = loadMockModuleSettings();
  if (!settings[feature] || !settings.featureEntitlements[feature]) {
    throw new ApiError(403, `${label} is currently disabled.`);
  }
}

function loadMockModuleSettings(): ModuleSettings {
  try {
    const raw = localStorage.getItem(MOCK_MODULE_SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ModuleSettings> & { notificationsEnabled?: boolean };
      const legacyNotif = parsed.notificationsEnabled ?? true;
      return {
        attendanceEnabled: parsed.attendanceEnabled ?? true,
        leaveEnabled: parsed.leaveEnabled ?? true,
        allowWfh: parsed.allowWfh ?? true,
        teacherNotificationsEnabled: parsed.teacherNotificationsEnabled ?? legacyNotif,
        teacherRoleLabelsEnabled: parsed.teacherRoleLabelsEnabled ?? true,
        studentAttendanceEnabled: parsed.studentAttendanceEnabled ?? true,
        feeManagementEnabled: parsed.feeManagementEnabled ?? true,
        studentFeeEnabled: parsed.studentFeeEnabled ?? true,
        studentNotificationsEnabled: parsed.studentNotificationsEnabled ?? legacyNotif,
        accountLockControlsEnabled: parsed.accountLockControlsEnabled ?? false,
        marksEnabled: parsed.marksEnabled ?? true,
        activeSemesters: parsed.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8],
        featureEntitlements: {
          attendanceEnabled: true, leaveEnabled: true, allowWfh: true,
          teacherNotificationsEnabled: true, teacherRoleLabelsEnabled: true, studentAttendanceEnabled: true,
          feeManagementEnabled: true, studentFeeEnabled: true, studentNotificationsEnabled: true,
          accountLockControlsEnabled: false, marksEnabled: true, ...parsed.featureEntitlements,
        },
      };
    }
  } catch {
    // ignore
  }
  return {
    attendanceEnabled: true,
    leaveEnabled: true,
    allowWfh: true,
    teacherNotificationsEnabled: true,
    teacherRoleLabelsEnabled: true,
    studentAttendanceEnabled: true,
    feeManagementEnabled: true,
    studentFeeEnabled: true,
    studentNotificationsEnabled: true,
    accountLockControlsEnabled: false,
    marksEnabled: true,
    activeSemesters: [1, 2, 3, 4, 5, 6, 7, 8],
    featureEntitlements: {
      attendanceEnabled: true, leaveEnabled: true, allowWfh: true,
      teacherNotificationsEnabled: true, teacherRoleLabelsEnabled: true, studentAttendanceEnabled: true,
      feeManagementEnabled: true, studentFeeEnabled: true, studentNotificationsEnabled: true,
      accountLockControlsEnabled: false, marksEnabled: true,
    },
  };
}

function effectiveMockModuleSettings(settings: ModuleSettings): ModuleSettings {
  return { ...settings, teacherRoleLabelsEnabled: settings.teacherRoleLabelsEnabled && settings.featureEntitlements.teacherRoleLabelsEnabled };
}

function assertMockTeacherRoleLabelsEnabled() {
  if (!effectiveMockModuleSettings(loadMockModuleSettings()).teacherRoleLabelsEnabled) {
    throw new ApiError(403, 'Teacher role management is currently disabled.');
  }
}

function loadMockAttLocations(): AttendanceLocation[] {
  try {
    const raw = localStorage.getItem(MOCK_ATT_LOCATIONS_KEY);
    if (raw) return JSON.parse(raw) as AttendanceLocation[];
  } catch {
    // ignore
  }
  const now = new Date().toISOString();
  const defaults: AttendanceLocation[] = [
    {
      id: 'loc-main',
      name: "St. Theresa's Main Campus",
      latitude: 12.9915,
      longitude: 77.5521,
      radiusMeters: 200,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'loc-hospital',
      name: 'Clinical Hospital Block',
      latitude: 12.9892,
      longitude: 77.5565,
      radiusMeters: 200,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
  localStorage.setItem(MOCK_ATT_LOCATIONS_KEY, JSON.stringify(defaults));
  return defaults;
}

function loadMockAttendance(): TeacherAttendanceRecord[] {
  try {
    const raw = localStorage.getItem(MOCK_ATTENDANCE_KEY);
    if (raw) return JSON.parse(raw) as TeacherAttendanceRecord[];
  } catch {
    // ignore
  }
  return [];
}

function mockHaversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function apiGetModuleSettings(): Promise<ModuleSettings> {
  requireSession();
  return effectiveMockModuleSettings(loadMockModuleSettings());
}

export async function apiUpdateModuleSettings(
  patch: Partial<ModuleSettings>
): Promise<ModuleSettings> {
  requireSession(['ADMIN']);
  const cur = loadMockModuleSettings();
  if (patch.teacherRoleLabelsEnabled === true && !cur.featureEntitlements.teacherRoleLabelsEnabled) {
    throw new ApiError(403, 'This feature is not available. Contact Super Admin.');
  }
  const next: ModuleSettings = {
    attendanceEnabled: patch.attendanceEnabled ?? cur.attendanceEnabled,
    leaveEnabled: patch.leaveEnabled ?? cur.leaveEnabled,
    allowWfh: patch.allowWfh ?? cur.allowWfh,
    teacherNotificationsEnabled:
      patch.teacherNotificationsEnabled ?? cur.teacherNotificationsEnabled,
    teacherRoleLabelsEnabled: patch.teacherRoleLabelsEnabled ?? cur.teacherRoleLabelsEnabled,
    studentAttendanceEnabled: patch.studentAttendanceEnabled ?? cur.studentAttendanceEnabled,
    feeManagementEnabled: patch.feeManagementEnabled ?? cur.feeManagementEnabled,
    studentFeeEnabled: patch.studentFeeEnabled ?? cur.studentFeeEnabled,
    studentNotificationsEnabled:
      patch.studentNotificationsEnabled ?? cur.studentNotificationsEnabled,
    accountLockControlsEnabled: patch.accountLockControlsEnabled ?? cur.accountLockControlsEnabled,
    marksEnabled: patch.marksEnabled ?? cur.marksEnabled,
    activeSemesters: patch.activeSemesters ?? cur.activeSemesters,
    featureEntitlements: cur.featureEntitlements,
  };
  localStorage.setItem(MOCK_MODULE_SETTINGS_KEY, JSON.stringify(next));
  return effectiveMockModuleSettings(next);
}

export async function apiSetFeatureEntitlement(feature: ModuleFeatureKey, enabled: boolean): Promise<ModuleSettings> {
  return apiSetFeatureEntitlements([feature], enabled);
}

export async function apiSetFeatureEntitlements(features: ModuleFeatureKey[], enabled: boolean): Promise<ModuleSettings> {
  const { session } = requireSession(['ADMIN']);
  if (!session.isSuperAdmin) throw new ApiError(403, 'Super Admin access required.');
  const current = loadMockModuleSettings();
  const entitlements = { ...current.featureEntitlements };
  for (const feature of features) entitlements[feature] = enabled;
  const next = { ...current, featureEntitlements: entitlements };
  localStorage.setItem(MOCK_MODULE_SETTINGS_KEY, JSON.stringify(next));
  return effectiveMockModuleSettings(next);
}

export async function apiGetSuperAdminAccounts(): Promise<SuperAdminAccount[]> {
  const { session } = requireSession(['ADMIN']);
  if (!session.isSuperAdmin) throw new ApiError(403, 'Super Admin access required.');
  return [];
}

export async function apiGetAttendanceLocations(): Promise<{
  allowWfh: boolean;
  items: AttendanceLocation[];
}> {
  requireSession(['ADMIN']);
  return {
    allowWfh: loadMockModuleSettings().allowWfh,
    items: loadMockAttLocations(),
  };
}

export async function apiCreateAttendanceLocation(input: {
  name: string;
  latitude: number;
  longitude: number;
  radiusMeters: number;
  isActive?: boolean;
}): Promise<AttendanceLocation> {
  requireSession(['ADMIN']);
  const list = loadMockAttLocations();
  const now = new Date().toISOString();
  const created: AttendanceLocation = {
    id: uid('loc'),
    name: input.name.trim(),
    latitude: input.latitude,
    longitude: input.longitude,
    radiusMeters: input.radiusMeters,
    isActive: input.isActive !== false,
    createdAt: now,
    updatedAt: now,
  };
  list.push(created);
  localStorage.setItem(MOCK_ATT_LOCATIONS_KEY, JSON.stringify(list));
  return created;
}

export async function apiUpdateAttendanceLocation(
  id: string,
  patch: Partial<{
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    isActive: boolean;
  }>
): Promise<AttendanceLocation> {
  requireSession(['ADMIN']);
  const list = loadMockAttLocations();
  const loc = list.find((l) => l.id === id);
  if (!loc) throw new ApiError(404, 'Location not found.');
  if (patch.name !== undefined) loc.name = patch.name.trim();
  if (patch.latitude !== undefined) loc.latitude = patch.latitude;
  if (patch.longitude !== undefined) loc.longitude = patch.longitude;
  if (patch.radiusMeters !== undefined) loc.radiusMeters = patch.radiusMeters;
  if (patch.isActive !== undefined) loc.isActive = patch.isActive;
  loc.updatedAt = new Date().toISOString();
  localStorage.setItem(MOCK_ATT_LOCATIONS_KEY, JSON.stringify(list));
  return loc;
}

export async function apiDeleteAttendanceLocation(id: string): Promise<void> {
  requireSession(['ADMIN']);
  const list = loadMockAttLocations().filter((l) => l.id !== id);
  localStorage.setItem(MOCK_ATT_LOCATIONS_KEY, JSON.stringify(list));
}

export async function apiGetAdminAttendance(date?: string): Promise<AdminAttendanceResponse> {
  const { db } = requireSession(['ADMIN']);
  const targetDate = date || getISTDateKey(new Date().toISOString());
  const settings = loadMockModuleSettings();
  const locations = loadMockAttLocations();
  const recs = loadMockAttendance().filter((r) => r.attendanceDate === targetDate);
  const leaves = loadMockLeaves().filter(
    (l) => l.status === 'APPROVED' && l.startDate <= targetDate && l.endDate >= targetDate
  );
  const onLeaveSet = new Set(leaves.map((l) => l.teacherId));

  let campusCount = 0;
  let wfhCount = 0;
  let onLeaveCount = 0;
  let absentCount = 0;

  const items = db.teachers.map((t) => {
    const u = db.users.find((x) => x.id === t.userId);
    const role = db.roleLabels.find((r) => r.id === t.roleLabelId);
    const rec = recs.find((r) => r.teacherId === t.id) ?? null;
    const onApprovedLeave = onLeaveSet.has(t.id);
    if (rec) {
      if (rec.mode === 'CAMPUS') campusCount += 1;
      else wfhCount += 1;
    } else if (onApprovedLeave) {
      onLeaveCount += 1;
    } else {
      absentCount += 1;
    }
    return {
      teacherId: t.id,
      userId: t.userId,
      name: t.name,
      phone: u?.phone ?? '',
      roleLabelName: role?.name ?? null,
      onApprovedLeave,
      record: rec,
    };
  });

  return {
    date: targetDate,
    allowWfh: settings.allowWfh,
    locations,
    summary: {
      totalTeachers: db.teachers.length,
      campusCount,
      wfhCount,
      onLeaveCount,
      absentCount,
    },
    items,
  };
}

export async function apiGetMyAttendance(): Promise<TeacherAttendanceState> {
  const { db, session } = requireSession(['TEACHER']);
  const settings = loadMockModuleSettings();
  if (!settings.attendanceEnabled) {
    throw new ApiError(403, 'Teacher attendance module is currently disabled by admin.');
  }
  const t = db.teachers.find((x) => x.userId === session.userId);
  if (!t) throw new ApiError(404, 'Teacher not found.');
  const todayDate = getISTDateKey(new Date().toISOString());
  const locations = loadMockAttLocations().filter((l) => l.isActive);
  const history = loadMockAttendance()
    .filter((r) => r.teacherId === t.id)
    .sort((a, b) => b.attendanceDate.localeCompare(a.attendanceDate))
    .slice(0, 30);
  const todayRecord = history.find((r) => r.attendanceDate === todayDate) ?? null;
  const effectiveAllowWfh = isMockTeacherWfhAllowed(t.id, settings.allowWfh);
  return { todayDate, allowWfh: effectiveAllowWfh, locations, todayRecord, history };
}

export async function apiPunchInAttendance(input: {
  mode: AttendanceMode;
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
  wfhNote?: string;
}): Promise<TeacherAttendanceRecord> {
  const { db, session } = requireSession(['TEACHER']);
  const settings = loadMockModuleSettings();
  if (!settings.attendanceEnabled) {
    throw new ApiError(403, 'Teacher attendance module is currently disabled by admin.');
  }
  const t = db.teachers.find((x) => x.userId === session.userId);
  if (!t) throw new ApiError(404, 'Teacher not found.');

  const todayDate = getISTDateKey(new Date().toISOString());
  const list = loadMockAttendance();
  if (list.some((r) => r.teacherId === t.id && r.attendanceDate === todayDate)) {
    throw new ApiError(409, 'You have already punched in today.');
  }

  const effectiveAllowWfh = isMockTeacherWfhAllowed(t.id, settings.allowWfh);

  let locId: string | null = null;
  let locName: string | null = null;
  let distM: number | null = null;
  if (input.mode === 'WFH') {
    if (!effectiveAllowWfh) {
      throw new ApiError(
        403,
        settings.allowWfh
          ? 'Work From Home attendance is disabled for your account by admin.'
          : 'Work From Home attendance is currently disabled by admin.'
      );
    }
    locName = 'Work From Home';
  } else {
    const active = loadMockAttLocations().filter((l) => l.isActive);
    if (active.length === 0) throw new ApiError(400, 'No active campus locations configured.');
    const lat = Number(input.latitude);
    const lng = Number(input.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new ApiError(400, 'GPS coordinates are required for campus attendance.');
    }
    let matched: { id: string; name: string; dist: number } | null = null;
    let nearest: { name: string; dist: number; radius: number } | null = null;
    for (const loc of active) {
      const dist = mockHaversineMeters(lat, lng, loc.latitude, loc.longitude);
      if (!nearest || dist < nearest.dist) nearest = { name: loc.name, dist, radius: loc.radiusMeters };
      if (dist <= loc.radiusMeters && (!matched || dist < matched.dist)) {
        matched = { id: loc.id, name: loc.name, dist };
      }
    }
    if (!matched) {
      throw new ApiError(
        403,
        `Outside campus geo-fence. Nearest: ${nearest?.name} (${Math.round(nearest?.dist ?? 0)}m away; allowed ${nearest?.radius}m).`
      );
    }
    locId = matched.id;
    locName = matched.name;
    distM = Math.round(matched.dist);
  }

  const now = new Date().toISOString();
  const created: TeacherAttendanceRecord = {
    id: uid('att'),
    teacherId: t.id,
    userId: session.userId,
    attendanceDate: todayDate,
    mode: input.mode,
    punchInAt: now,
    punchInLat: input.latitude ?? null,
    punchInLng: input.longitude ?? null,
    punchInAccuracy: input.accuracy ?? null,
    punchInLocationId: locId,
    punchInLocationName: locName,
    punchInDistanceM: distM,
    punchOutAt: null,
    punchOutLat: null,
    punchOutLng: null,
    punchOutAccuracy: null,
    punchOutLocationId: null,
    punchOutLocationName: null,
    punchOutDistanceM: null,
    wfhNote: input.mode === 'WFH' ? input.wfhNote?.trim() || null : null,
  };
  list.unshift(created);
  localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(list));
  return created;
}

export async function apiPunchOutAttendance(input: {
  latitude?: number | null;
  longitude?: number | null;
  accuracy?: number | null;
}): Promise<TeacherAttendanceRecord> {
  const { db, session } = requireSession(['TEACHER']);
  const settings = loadMockModuleSettings();
  if (!settings.attendanceEnabled) {
    throw new ApiError(403, 'Teacher attendance module is currently disabled by admin.');
  }
  const t = db.teachers.find((x) => x.userId === session.userId);
  if (!t) throw new ApiError(404, 'Teacher not found.');

  const todayDate = getISTDateKey(new Date().toISOString());
  const list = loadMockAttendance();
  const rec = list.find((r) => r.teacherId === t.id && r.attendanceDate === todayDate);
  if (!rec) throw new ApiError(400, 'Punch in first.');
  if (rec.punchOutAt) throw new ApiError(409, 'Already punched out today.');

  if (rec.mode === 'CAMPUS') {
    const active = loadMockAttLocations().filter((l) => l.isActive);
    const lat = Number(input.latitude);
    const lng = Number(input.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      throw new ApiError(400, 'GPS coordinates required for campus punch out.');
    }
    let matched: { id: string; name: string; dist: number } | null = null;
    for (const loc of active) {
      const dist = mockHaversineMeters(lat, lng, loc.latitude, loc.longitude);
      if (dist <= loc.radiusMeters && (!matched || dist < matched.dist)) {
        matched = { id: loc.id, name: loc.name, dist };
      }
    }
    if (!matched) {
      throw new ApiError(403, 'You are outside all allowed campus geo-fence locations.');
    }
    rec.punchOutLocationId = matched.id;
    rec.punchOutLocationName = matched.name;
    rec.punchOutDistanceM = Math.round(matched.dist);
  } else {
    rec.punchOutLocationName = 'Work From Home';
  }

  rec.punchOutAt = new Date().toISOString();
  rec.punchOutLat = input.latitude ?? null;
  rec.punchOutLng = input.longitude ?? null;
  rec.punchOutAccuracy = input.accuracy ?? null;
  localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(list));
  return rec;
}

export async function apiExportAdminAttendance(
  startDate: string,
  endDate: string
): Promise<AdminAttendanceExportResponse> {
  const { db } = requireSession(['ADMIN']);
  const recs = loadMockAttendance().filter(
    (r) => r.attendanceDate >= startDate && r.attendanceDate <= endDate
  );
  const leaves = loadMockLeaves().filter(
    (l) => l.status === 'APPROVED' && !(l.endDate < startDate || l.startDate > endDate)
  );
  const rangeStartMs = Date.parse(`${startDate}T00:00:00Z`);
  const rangeEndMs = Date.parse(`${endDate}T00:00:00Z`);

  const teachers = db.teachers.map((t) => {
    const u = db.users.find((x) => x.id === t.userId);
    const role = db.roleLabels.find((r) => r.id === t.roleLabelId);
    const tRecs = recs.filter((r) => r.teacherId === t.id);
    const campusDays = tRecs.filter((r) => r.mode === 'CAMPUS').length;
    const wfhDays = tRecs.filter((r) => r.mode === 'WFH').length;
    const missingPunchOutDays = tRecs.filter((r) => !r.punchOutAt).length;
    let approvedLeaveDaysInRange = 0;
    for (const l of leaves.filter((x) => x.teacherId === t.id)) {
      const sMs = Math.max(rangeStartMs, Date.parse(`${l.startDate}T00:00:00Z`));
      const eMs = Math.min(rangeEndMs, Date.parse(`${l.endDate}T00:00:00Z`));
      if (eMs >= sMs) {
        approvedLeaveDaysInRange += Math.floor((eMs - sMs) / 86_400_000) + 1;
      }
    }
    return {
      teacherId: t.id,
      name: t.name,
      phone: u?.phone ?? '',
      roleLabelName: role?.name ?? null,
      campusDays,
      wfhDays,
      totalPunchedDays: tRecs.length,
      missingPunchOutDays,
      approvedLeaveDaysInRange,
    };
  });

  const logs = recs
    .map((r) => {
      const t = db.teachers.find((x) => x.id === r.teacherId);
      const u = db.users.find((x) => x.id === r.userId);
      const role = db.roleLabels.find((rl) => rl.id === t?.roleLabelId);
      return {
        ...r,
        teacherName: t?.name ?? 'Teacher',
        teacherPhone: u?.phone ?? '',
        roleLabelName: role?.name ?? null,
      };
    })
    .sort((a, b) => {
      const dCmp = b.attendanceDate.localeCompare(a.attendanceDate);
      return dCmp !== 0 ? dCmp : a.teacherName.localeCompare(b.teacherName);
    });

  return { startDate, endDate, teachers, logs };
}

export async function apiGetTeacherWfhPermissions(): Promise<{
  globalAllowWfh: boolean;
  items: TeacherWfhPermission[];
}> {
  const { db } = requireSession(['ADMIN']);
  const settings = loadMockModuleSettings();
  const perms = loadMockWfhPerms();
  const items: TeacherWfhPermission[] = db.teachers
    .map((t) => {
      const u = db.users.find((x) => x.id === t.userId);
      const role = db.roleLabels.find((r) => r.id === t.roleLabelId);
      return {
        teacherId: t.id,
        userId: t.userId,
        name: t.name,
        phone: u?.phone ?? '',
        roleLabelName: role?.name ?? null,
        allowWfh: perms[t.id] !== false,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return { globalAllowWfh: settings.allowWfh, items };
}

export async function apiUpdateTeacherWfhPermissions(input: {
  scope: 'selected' | 'all';
  teacherIds?: string[];
  allowWfh: boolean;
}): Promise<{ ok: boolean; updatedCount: number }> {
  const { db } = requireSession(['ADMIN']);
  const perms = loadMockWfhPerms();
  const ids =
    input.scope === 'all'
      ? db.teachers.map((t) => t.id)
      : Array.from(new Set(input.teacherIds ?? []));
  for (const id of ids) {
    perms[id] = input.allowWfh;
  }
  localStorage.setItem(MOCK_WFH_PERMS_KEY, JSON.stringify(perms));
  return { ok: true, updatedCount: ids.length };
}

export async function apiAdminMarkAttendance(input: {
  teacherId: string;
  attendanceDate: string;
  mode: AttendanceMode;
  punchInTime: string;
  punchOutTime?: string | null;
  locationId?: string | null;
  note?: string | null;
}): Promise<TeacherAttendanceRecord> {
  const { db } = requireSession(['ADMIN']);
  const t = db.teachers.find((x) => x.id === input.teacherId);
  if (!t) throw new ApiError(404, 'Teacher not found.');
  const list = loadMockAttendance();
  if (list.some((r) => r.teacherId === t.id && r.attendanceDate === input.attendanceDate)) {
    throw new ApiError(409, 'Attendance already exists for this date.');
  }
  const punchInAt = new Date(`${input.attendanceDate}T${input.punchInTime}:00.000+05:30`).toISOString();
  const punchOutAt = input.punchOutTime
    ? new Date(`${input.attendanceDate}T${input.punchOutTime}:00.000+05:30`).toISOString()
    : null;
  if (punchOutAt && Date.parse(punchOutAt) < Date.parse(punchInAt)) {
    throw new ApiError(400, 'Punch Out time cannot be earlier than Punch In time.');
  }
  let locName = 'Work From Home';
  if (input.mode === 'CAMPUS') {
    const loc = input.locationId
      ? loadMockAttLocations().find((l) => l.id === input.locationId)
      : null;
    locName = loc?.name ?? 'Campus (Marked by Admin)';
  }
  const created: TeacherAttendanceRecord = {
    id: uid('att'),
    teacherId: t.id,
    userId: t.userId,
    attendanceDate: input.attendanceDate,
    mode: input.mode,
    punchInAt,
    punchInLat: null,
    punchInLng: null,
    punchInAccuracy: null,
    punchInLocationId: input.mode === 'CAMPUS' ? (input.locationId ?? null) : null,
    punchInLocationName: locName,
    punchInDistanceM: null,
    punchOutAt,
    punchOutLat: null,
    punchOutLng: null,
    punchOutAccuracy: null,
    punchOutLocationId: punchOutAt && input.mode === 'CAMPUS' ? (input.locationId ?? null) : null,
    punchOutLocationName: punchOutAt ? locName : null,
    punchOutDistanceM: null,
    wfhNote: input.note?.trim() || null,
  };
  list.unshift(created);
  localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(list));
  return created;
}

export async function apiAdminAdjustAttendance(
  id: string,
  input: {
    mode?: AttendanceMode;
    punchInTime?: string;
    punchOutTime?: string | null;
    locationId?: string | null;
    note?: string | null;
  }
): Promise<TeacherAttendanceRecord> {
  requireSession(['ADMIN']);
  const list = loadMockAttendance();
  const rec = list.find((r) => r.id === id);
  if (!rec) throw new ApiError(404, 'Attendance record not found.');
  const mode = input.mode ?? rec.mode;
  const punchInAt = input.punchInTime
    ? new Date(`${rec.attendanceDate}T${input.punchInTime}:00.000+05:30`).toISOString()
    : rec.punchInAt;
  const punchOutAt =
    input.punchOutTime === undefined
      ? rec.punchOutAt
      : input.punchOutTime
        ? new Date(`${rec.attendanceDate}T${input.punchOutTime}:00.000+05:30`).toISOString()
        : null;
  if (punchOutAt && Date.parse(punchOutAt) < Date.parse(punchInAt)) {
    throw new ApiError(400, 'Punch Out time cannot be earlier than Punch In time.');
  }
  rec.mode = mode;
  rec.punchInAt = punchInAt;
  rec.punchOutAt = punchOutAt;
  if (mode === 'WFH') {
    rec.punchInLocationName = 'Work From Home';
    rec.punchOutLocationName = punchOutAt ? 'Work From Home' : null;
  } else if (input.locationId !== undefined) {
    const loc = input.locationId
      ? loadMockAttLocations().find((l) => l.id === input.locationId)
      : null;
    rec.punchInLocationId = loc?.id ?? null;
    rec.punchInLocationName = loc?.name ?? 'Campus (Adjusted by Admin)';
    rec.punchOutLocationId = punchOutAt ? (loc?.id ?? null) : null;
    rec.punchOutLocationName = punchOutAt ? (loc?.name ?? 'Campus (Adjusted by Admin)') : null;
  }
  if (input.note !== undefined) rec.wfhNote = input.note?.trim() || null;
  localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(list));
  return rec;
}

export async function apiAdminDeleteAttendance(id: string): Promise<void> {
  requireSession(['ADMIN']);
  const list = loadMockAttendance().filter((r) => r.id !== id);
  localStorage.setItem(MOCK_ATTENDANCE_KEY, JSON.stringify(list));
}

export async function apiGetLeaveHolidays(year?: number): Promise<HolidayListResponse> {
  requireSession(['TEACHER', 'ADMIN']);
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
  const targetYear =
    year && Number.isInteger(year) && year >= 2000 && year <= 2100
      ? year
      : new Date().getUTCFullYear();
  const weeklyOffDays = loadMockWeeklyOffDays();
  const items = loadMockHolidays()
    .filter((h) => h.year === targetYear)
    .sort((a, b) => a.holidayDate.localeCompare(b.holidayDate));
  return { year: targetYear, weeklyOffDays, items };
}

export async function apiUpdateWeeklyOffDays(
  weeklyOffDays: number[]
): Promise<{ weeklyOffDays: number[] }> {
  requireSession(['ADMIN']);
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
  const normalized = Array.from(
    new Set(weeklyOffDays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  ).sort((a, b) => a - b);
  if (normalized.length >= 7) {
    throw new ApiError(400, 'At least one working day per week is required.');
  }
  localStorage.setItem(MOCK_WEEKLY_OFF_KEY, JSON.stringify(normalized));
  return { weeklyOffDays: normalized };
}

export async function apiCreateHoliday(input: {
  holidayDate: string;
  name: string;
  category: HolidayCategory;
}): Promise<CollegeHoliday> {
  requireSession(['ADMIN']);
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
  const holidayDate = input.holidayDate.trim();
  const name = input.name.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) {
    throw new ApiError(400, 'Invalid holiday date format (YYYY-MM-DD required).');
  }
  if (!name || name.length > 100) {
    throw new ApiError(400, 'Holiday name is required (max 100 characters).');
  }
  const list = loadMockHolidays();
  if (list.some((h) => h.holidayDate === holidayDate)) {
    throw new ApiError(409, `A holiday is already published on ${holidayDate}.`);
  }
  const now = new Date().toISOString();
  const item: CollegeHoliday = {
    id: crypto.randomUUID(),
    holidayDate,
    name,
    category: input.category === 'GOVT' ? 'GOVT' : 'COLLEGE',
    year: Number(holidayDate.slice(0, 4)),
    createdAt: now,
    updatedAt: now,
  };
  list.push(item);
  localStorage.setItem(MOCK_HOLIDAYS_KEY, JSON.stringify(list));
  return item;
}

export async function apiUpdateHoliday(
  id: string,
  patch: Partial<{ holidayDate: string; name: string; category: HolidayCategory }>
): Promise<CollegeHoliday> {
  requireSession(['ADMIN']);
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
  const list = loadMockHolidays();
  const idx = list.findIndex((h) => h.id === id);
  if (idx === -1) throw new ApiError(404, 'Holiday not found.');
  const existing = list[idx];
  const holidayDate = patch.holidayDate !== undefined ? patch.holidayDate.trim() : existing.holidayDate;
  const name = patch.name !== undefined ? patch.name.trim() : existing.name;
  const category =
    patch.category !== undefined
      ? patch.category === 'GOVT'
        ? 'GOVT'
        : 'COLLEGE'
      : existing.category;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(holidayDate)) {
    throw new ApiError(400, 'Invalid holiday date format (YYYY-MM-DD required).');
  }
  if (!name || name.length > 100) {
    throw new ApiError(400, 'Holiday name is required (max 100 characters).');
  }
  if (list.some((h) => h.id !== id && h.holidayDate === holidayDate)) {
    throw new ApiError(409, `Another holiday is already published on ${holidayDate}.`);
  }
  const updated: CollegeHoliday = {
    ...existing,
    holidayDate,
    name,
    category,
    year: Number(holidayDate.slice(0, 4)),
    updatedAt: new Date().toISOString(),
  };
  list[idx] = updated;
  localStorage.setItem(MOCK_HOLIDAYS_KEY, JSON.stringify(list));
  return updated;
}

export async function apiDeleteHoliday(id: string): Promise<void> {
  requireSession(['ADMIN']);
  assertMockFeatureEnabled('leaveEnabled', 'Teacher Leave & Holidays');
  const list = loadMockHolidays().filter((h) => h.id !== id);
  localStorage.setItem(MOCK_HOLIDAYS_KEY, JSON.stringify(list));
}

// Mock Student Fees (for VITE_USE_MOCK=true)
const MOCK_FEE_RECEIPTS_KEY = 'theresa_mock_fee_receipts_v1';
const MOCK_PASSBOOK_KEY = 'theresa_mock_fee_passbooks_v1';
const MOCK_RECEIPT_NUMBERS_KEY = 'theresa_mock_receipt_numbers_v1';
const MOCK_RECEIPT_START_KEY = 'theresa_mock_receipt_start_v1';

type MockPassbookEntry = PassbookEntry & { studentId: string; operationId: string };

function loadMockPostings(): MockPassbookEntry[] {
  return JSON.parse(localStorage.getItem(MOCK_PASSBOOK_KEY) ?? '[]');
}

function mockPassbookEntries(studentId: string): PassbookEntry[] {
  const entries: PassbookEntry[] = loadMockPostings().filter((entry) => entry.studentId === studentId)
    .map((entry) => ({ ...entry, adminNote: entry.reason }));
  for (const receipt of loadMockFeeReceipts()) {
    if (receipt.studentId !== studentId || receipt.status !== 'RECEIVED' || !receipt.receivedAmount) continue;
    const account = receipt.account ?? (receipt.feeType === 'COLLEGE' ? 'COLLEGE' : null);
    const allocations = account ? [{ component: account, amount: receipt.receivedAmount }] : receipt.hostelAllocations ?? [];
    for (const allocation of allocations) {
      entries.push({ id: receipt.id + ':' + allocation.component, account: allocation.component, kind: 'PAYMENT',
        amountPaise: -Math.round(allocation.amount * 100), date: receipt.reviewedAt ?? receipt.createdAt,
        reason: 'Payment received', period: null, receiptId: receipt.id, receiptNumber: receipt.officialReceiptNumber ?? null,
        studentNote: receipt.studentComment, adminNote: receipt.adminComment, historical: receipt.historical });
    }
  }
  return entries.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

function loadMockFeeReceipts(): StudentFeeReceipt[] {
  try {
    const raw = localStorage.getItem(MOCK_FEE_RECEIPTS_KEY);
    if (raw) {
      const receipts = JSON.parse(raw) as StudentFeeReceipt[];
      const legacyReceipts = receipts.filter((receipt) => receipt.semesterAtSubmission === undefined ||
        (receipt.feeType === 'COLLEGE' && receipt.collegeYear === undefined));
      if (legacyReceipts.length) {
        const studentsById = new Map(loadDb().students.map((student) => [student.id, student]));
        for (const receipt of legacyReceipts) {
          const student = studentsById.get(receipt.studentId);
          if (receipt.feeType === 'COLLEGE' && receipt.collegeYear === undefined) receipt.collegeYear = student?.year ?? null;
          if (receipt.semesterAtSubmission === undefined) {
            receipt.semesterAtSubmission = student && (receipt.collegeYear == null || receipt.collegeYear === student.year)
              ? (student.semester ?? 1) : null;
          }
        }
        localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(receipts));
      }
      return receipts.map((receipt) => ({
        ...receipt,
        account: receipt.account ?? (receipt.feeType === 'COLLEGE' ? 'COLLEGE' : null),
        historical: receipt.historical ?? (receipt.status === 'RECEIVED' && receipt.account === undefined),
        canRemoveSubmission: receipt.status !== 'RECEIVED' && !receipt.officialReceiptNumber,
      }));
    }
  } catch {
    // ignore
  }
  return [];
}

function mockReceiptNumbers() {
  const configured = parseReceiptNumber(localStorage.getItem(MOCK_RECEIPT_START_KEY));
  const start = Number.isFinite(configured) ? configured : DEFAULT_RECEIPT_START;
  const used = new Set<number>(JSON.parse(localStorage.getItem(MOCK_RECEIPT_NUMBERS_KEY) ?? '[]'));
  for (const receipt of loadMockFeeReceipts()) if (receipt.officialReceiptNumber) used.add(receipt.officialReceiptNumber);
  return { start, used, next: [...used].reduce((number, issued) => Math.max(number, issued + 1), start) };
}

function readFileAsDataUrlMock(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file.'));
    reader.readAsDataURL(file);
  });
}

function requireMockFeeAccess(role: 'ADMIN' | 'STUDENT') {
  const auth = requireSession([role]);
  const settings = loadMockModuleSettings();
  if (!settings.feeManagementEnabled) {
    throw new ApiError(403, 'Fee management is currently disabled by admin.');
  }
  if (role === 'STUDENT' && !settings.studentFeeEnabled) {
    throw new ApiError(403, 'Student fee module is currently disabled by admin.');
  }
  return auth;
}

export async function apiGetMyFees(): Promise<StudentFeesResponse> {
  const { db, session } = requireMockFeeAccess('STUDENT');
  const stu = db.students.find((s) => s.userId === session.userId);
  if (!stu) throw new ApiError(404, 'Student not found.');

  const items = loadMockFeeReceipts().filter((receipt) => receipt.studentId === stu.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    student: { id: stu.id, name: stu.name, rollNumber: stu.rollNumber, registrationNumber: stu.registrationNumber, program: stu.program, year: stu.year, semester: stu.semester ?? 1 },
    items, entries: mockPassbookEntries(stu.id),
  };
}

export async function apiGetOfficialFeeReceipt(id: string) {
  const { db, session } = requireSession(['ADMIN', 'STUDENT']);
  requireMockFeeAccess(session.userType === 'ADMIN' ? 'ADMIN' : 'STUDENT');
  const receipt = loadMockFeeReceipts().find((item) => item.id === id && item.status === 'RECEIVED' &&
    item.officialReceiptNumber && (session.userType === 'ADMIN' || item.userId === session.userId));
  const student = receipt && db.students.find((item) => item.id === receipt.studentId);
  if (!receipt || !student) throw new ApiError(404, 'Official receipt not found.');
  return { receipt, student: {
    name: student.name, rollNumber: student.rollNumber, semesterAtSubmission: receipt.semesterAtSubmission ?? null,
  }, entries: mockPassbookEntries(student.id) };
}

export async function apiUploadFeeReceipt(input: {
  account: FeeAccount;
  submissionId?: string;
  paymentDate?: string;
  paidAmount: number;
  studentComment?: string;
  file: File;
}): Promise<StudentFeeReceipt> {
  const { db, session } = requireMockFeeAccess('STUDENT');
  const stu = db.students.find((s) => s.userId === session.userId);
  if (!stu) throw new ApiError(404, 'Student not found.');
  const paidAmount = parseFeeAmount(input.paidAmount);
  if (!(paidAmount > 0)) throw new ApiError(400, 'Enter a paid amount greater than zero, with up to two decimal places.');
  const studentComment = input.studentComment?.trim();
  if (!studentComment || studentComment.length > 400) throw new ApiError(400, 'Enter a payment note of 1 to 400 characters.');

  const dataUrl = await readFileAsDataUrlMock(input.file);
  const isPdf =
    input.file.type === 'application/pdf' || input.file.name.toLowerCase().endsWith('.pdf');
  const now = new Date().toISOString();
  const created: StudentFeeReceipt = {
    id: input.submissionId ? `fee-${stu.id}-${input.submissionId}` : uid('fee'),
    studentId: stu.id,
    userId: session.userId,
    account: input.account,
    feeType: input.account === 'COLLEGE' ? 'COLLEGE' : 'HOSTEL',
    collegeYear: input.account === 'COLLEGE' ? stu.year : null,
    semesterAtSubmission: stu.semester ?? 1,
    hostelMonth: null,
    paymentDate: input.paymentDate?.trim() || null,
    receiptUrl: dataUrl,
    receiptType: isPdf ? 'PDF' : 'IMAGE',
    receiptName: input.file.name,
    studentComment,
    paidAmount,
    status: 'PENDING',
    receivedAmount: null,
    balanceAmount: null,
    receivedDate: null,
    adminComment: null,
    reviewedBy: null,
    reviewedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const list = loadMockFeeReceipts();
  const prior = list.find((receipt) => receipt.id === created.id);
  if (prior) return prior;
  list.unshift(created);
  localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(list));
  return created;
}

export async function apiDeleteMyFeeReceipt(id: string): Promise<void> {
  const { session } = requireMockFeeAccess('STUDENT');
  const list = loadMockFeeReceipts();
  const target = list.find((r) => r.id === id);
  if (!target) throw new ApiError(404, 'Receipt not found.');
  if (target.userId !== session.userId) throw new ApiError(403, 'Forbidden.');
  if (target.status === 'RECEIVED' || target.officialReceiptNumber) {
    throw new ApiError(400, 'Verified receipts cannot be deleted.');
  }
  localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(list.filter((r) => r.id !== id)));
}

export async function apiGetPassbookRoster(semester: number | 'ALL' = 'ALL', billingMonth?: string) {
  const { db } = requireMockFeeAccess('ADMIN');
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  if (semester !== 'ALL' && !activeSemesters.includes(semester)) throw new ApiError(400, 'Choose an enabled semester.');
  return db.students.filter((student) => student.isActive && activeSemesters.includes(student.semester ?? 1) &&
    (semester === 'ALL' || (student.semester ?? 1) === semester))
    .map(({ id, name, rollNumber, registrationNumber, semester, userId }) => ({ id, name, rollNumber, registrationNumber,
      phone: db.users.find((user) => user.id === userId)?.phone ?? null, semester: semester ?? 1,
      dayScholar: mockDayScholar(db, id, billingMonth) }));
}

export async function apiGetStudentPassbook(studentId: string) {
  const { db } = requireMockFeeAccess('ADMIN');
  const student = db.students.find((item) => item.id === studentId);
  if (!student) throw new ApiError(404, 'Student not found.');
  return { student: { id: student.id, name: student.name, rollNumber: student.rollNumber, registrationNumber: student.registrationNumber,
    phone: db.users.find((user) => user.id === student.userId)?.phone ?? null, semester: student.semester ?? 1 },
    entries: mockPassbookEntries(studentId) };
}

export async function apiGetPassbookReport(semester: PassbookReportScope) {
  const roster = await apiGetPassbookRoster();
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  if (semester !== 'ALL' && !activeSemesters.includes(semester)) throw new ApiError(400, `Semester ${semester} is disabled for fee reports.`);
  return roster.filter((student) => activeSemesters.includes(student.semester) && (semester === 'ALL' || student.semester === semester))
    .sort((a, b) => a.semester - b.semester || a.rollNumber.localeCompare(b.rollNumber))
    .map((student) => ({ student, entries: mockPassbookEntries(student.id) }));
}

export async function apiGetPassbookPayments(semester: number | 'ALL') {
  const { db } = requireMockFeeAccess('ADMIN');
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  if (semester !== 'ALL' && !activeSemesters.includes(semester)) throw new ApiError(400, 'Choose an enabled semester.');
  return loadMockFeeReceipts().flatMap((receipt) => {
    const student = db.students.find((item) => item.id === receipt.studentId);
    if (!student ||
      (semester !== 'ALL' && (student.semester ?? 1) !== semester) ||
      (receipt.status !== 'PENDING' && !(receipt.status === 'RECEIVED' && !receipt.account && !receipt.hostelAllocations?.length))) return [];
    const user = db.users.find((item) => item.id === student.userId);
    return [{ ...receipt, studentName: student.name, rollNumber: student.rollNumber,
      semester: student.semester ?? 1, registrationNumber: student.registrationNumber ?? null, phone: user?.phone ?? '' }];
  }).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function apiGetFeePaymentHistory(query: string, semester: number | 'ALL', status: FeeReceiptStatus | 'ALL', requestedPage: number) {
  const { db } = requireMockFeeAccess('ADMIN');
  const term = query.trim().toLowerCase();
  const receiptTerm = term.replace(/^(?:receipt\s*#?\s*|#\s*)(?=\d)/, '');
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  if (semester !== 'ALL' && !activeSemesters.includes(semester)) throw new ApiError(400, 'Choose an enabled semester.');
  const rows = loadMockFeeReceipts().flatMap((receipt) => {
    if (status !== 'ALL' && receipt.status !== status) return [];
    const student = db.students.find((item) => item.id === receipt.studentId);
    const user = student && db.users.find((item) => item.id === student.userId);
    if (!student || !user || (semester !== 'ALL' && (receipt.semesterAtSubmission ?? student.semester ?? 1) !== semester)) return [];
    const reviewer = db.users.find((item) => item.id === receipt.reviewedBy);
    const row = { ...receipt, studentName: student.name, rollNumber: student.rollNumber,
      registrationNumber: student.registrationNumber ?? null, phone: user.phone,
      semester: student.semester ?? 1, semesterAtSubmission: receipt.semesterAtSubmission ?? null,
      reviewedByName: reviewer?.userType === 'ADMIN' ? 'College Admin' : null };
    if (term && ![row.studentName, row.rollNumber, row.registrationNumber ?? '', row.phone]
      .some((value) => value.toLowerCase().includes(term)) &&
      !(row.officialReceiptNumber != null && String(row.officialReceiptNumber).includes(receiptTerm))) return [];
    return [row];
  }).sort((a, b) => (b.issuedAt ?? b.reviewedAt ?? b.createdAt).localeCompare(a.issuedAt ?? a.reviewedAt ?? a.createdAt) ||
    b.id.localeCompare(a.id));
  const pageSize = 25;
  const total = rows.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(totalPages, Math.max(1, requestedPage));
  return { items: rows.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages };
}

export async function apiGetStudentPaymentRecord(studentId: string, range?: { from: string; to: string }) {
  const { student, entries } = await apiGetStudentPassbook(studentId);
  const items = loadMockFeeReceipts().filter((receipt) => receipt.studentId === studentId)
    .map((receipt) => ({
      ...receipt, semesterAtSubmission: receipt.semesterAtSubmission ?? null,
      recordDate: receipt.paymentDate ?? getISTDateKey(receipt.createdAt),
    }))
    .filter(({ recordDate }) => !range || (recordDate >= range.from && recordDate <= range.to))
    .sort((a, b) => a.recordDate.localeCompare(b.recordDate) || a.createdAt.localeCompare(b.createdAt));
  return { student, entries, items };
}

export async function apiGetFeeReceiptProof(id: string, includeUnreviewed = false): Promise<Blob> {
  requireMockFeeAccess('ADMIN');
  const receipt = loadMockFeeReceipts().find((item) => item.id === id && (includeUnreviewed || item.status === 'RECEIVED'));
  if (!receipt) throw new ApiError(404, 'Receipt proof not found.');
  const response = await fetch(receipt.receiptUrl);
  if (!response.ok) throw new ApiError(404, 'Receipt proof file is missing.');
  return response.blob();
}

export async function apiAssignHistoricalPayment(receiptId: string, account: FeeAccount): Promise<{ ok: true }> {
  requireMockFeeAccess('ADMIN');
  const receipts = loadMockFeeReceipts();
  const target = receipts.find((receipt) => receipt.id === receiptId && receipt.status === 'RECEIVED' &&
    receipt.feeType === 'HOSTEL' && !receipt.account && !receipt.hostelAllocations?.length);
  if (!target || account === 'COLLEGE') throw new ApiError(409, 'This historical payment cannot be assigned.');
  target.account = account;
  localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(receipts));
  return { ok: true };
}

export async function apiPostPassbookEntries(input: PassbookPosting) {
  const { db } = requireMockFeeAccess('ADMIN');
  const amount = parseFeeAmount(input.amount);
  const amountPaise = Math.round(amount * 100);
  const selected = [...new Set(input.studentIds)];
  const postings = loadMockPostings();
  const period = input.kind === 'BILL' ? input.period?.trim().toUpperCase() ?? null : null;
  const semester = input.semester;
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  if (semester !== undefined && (!Number.isInteger(semester) || semester < 1 || semester > 8)) {
    throw new ApiError(400, 'Choose a valid semester.');
  }
  if (semester !== undefined && !activeSemesters.includes(semester)) {
    throw new ApiError(400, `Semester ${semester} is disabled for fee postings.`);
  }
  if (!(amount > 0) || amount > 100_000_000 || !input.reason.trim() || input.reason.trim().length > 200) throw new ApiError(400, 'Enter a valid amount and reason.');
  if (input.kind === 'BILL' && (!period || !(input.account === 'FOOD' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(period) : /^[A-Z0-9][A-Z0-9-]{0,29}$/.test(period)))) {
    throw new ApiError(400, 'Enter a valid billing period.');
  }
  const eligible = new Set(db.students.filter((student) => student.isActive && activeSemesters.includes(student.semester ?? 1) &&
    (semester === undefined || student.semester === semester)).map((student) => student.id));
  if (!selected.length || selected.some((id) => !eligible.has(id))) {
    throw new ApiError(409, semester === undefined ? 'Select active students in enabled semesters.'
      : 'A selected student became inactive, moved semesters, or is in a disabled semester. Refresh the list and try again.');
  }
  const checkHostel = input.account !== 'COLLEGE' && (input.kind === 'BILL' || input.kind === 'CHARGE' && selected.length > 1);
  const billingMonth = isBillingMonth(period) ? period : input.billingMonth;
  const billable = checkHostel ? selected.filter((id) => !mockDayScholar(db, id, billingMonth)) : selected;
  const dayScholarSkipped = selected.length - billable.length;
  const targets = billable.filter((studentId) => !postings.some((entry) => entry.studentId === studentId &&
    (entry.operationId === input.operationId || (input.kind === 'BILL' && entry.kind === 'BILL' && entry.account === input.account && entry.period === period))));
  if (input.kind === 'REFUND' && targets.some((id) => passbookBalance(mockPassbookEntries(id), input.account) > -amountPaise)) {
    throw new ApiError(409, 'Every selected student needs enough advance credit for the refund.');
  }
  if (input.kind === 'TRANSFER') {
    if (!input.targetAccount || !FEE_ACCOUNTS.includes(input.targetAccount) || input.targetAccount === input.account) {
      throw new ApiError(400, 'Choose a different target account for the advance transfer.');
    }
    if (targets.some((id) => passbookBalance(mockPassbookEntries(id), input.account) > -amountPaise)) {
      throw new ApiError(409, `Every selected student needs enough advance credit in ${input.account}.`);
    }
  }
  const date = new Date().toISOString();
  for (const studentId of targets) {
    if (input.kind === 'TRANSFER') {
      postings.push({
        id: input.operationId + ':' + studentId + ':OUT', studentId, operationId: input.operationId,
        account: input.account, kind: 'TRANSFER_OUT', amountPaise, date, reason: input.reason, period: null,
        receiptId: null, receiptNumber: null, relatedAccount: input.targetAccount!,
      });
      postings.push({
        id: input.operationId + ':' + studentId + ':IN', studentId, operationId: input.operationId,
        account: input.targetAccount!, kind: 'TRANSFER_IN', amountPaise: -amountPaise, date, reason: input.reason, period: null,
        receiptId: null, receiptNumber: null, relatedAccount: input.account,
      });
    } else {
      postings.push({
        id: input.operationId + ':' + studentId, studentId, operationId: input.operationId,
        account: input.account, kind: input.kind, amountPaise: input.kind === 'CREDIT' ? -amountPaise : amountPaise,
        date, reason: input.reason, period, receiptId: null, receiptNumber: null,
      });
    }
  }
  localStorage.setItem(MOCK_PASSBOOK_KEY, JSON.stringify(postings));
  return { posted: targets.length, selected: selected.length, ...(dayScholarSkipped ? { dayScholarSkipped } : {}) };
}

export async function apiGetPassbookOverview() {
  const active = await apiGetPassbookRoster();
  const semesters = Array.from({ length: 8 }, (_, index) => {
    const semester = index + 1;
    const students = active.filter((student) => student.semester === semester);
    const accounts = Object.fromEntries(FEE_ACCOUNTS.map((account) => [account, {
      due: students.reduce((total, student) => total + Math.max(0, passbookBalance(mockPassbookEntries(student.id), account)), 0) / 100,
      received: students.reduce((total, student) => total - mockPassbookEntries(student.id)
        .filter((entry) => entry.account === account && entry.kind === 'PAYMENT')
        .reduce((sum, entry) => sum + entry.amountPaise, 0), 0) / 100,
    }])) as Record<FeeAccount, { due: number; received: number }>;
    return { semester, accounts };
  });
  return { semesters };
}

export async function apiReviewFeeReceipt(
  id: string,
  input: {
    status: Extract<FeeReceiptStatus, 'RECEIVED' | 'REJECTED'>;
    receivedAmount?: number | null;
    receivedDate?: string | null;
    adminComment?: string | null;
    officialReceiptNumber?: string;
    account?: FeeAccount;
    expectedUpdatedAt?: string;
  }
): Promise<StudentFeeReceipt> {
  const { db, session } = requireMockFeeAccess('ADMIN');
  const list = loadMockFeeReceipts();
  const idx = list.findIndex((r) => r.id === id);
  if (idx === -1) throw new ApiError(404, 'Fee receipt not found.');
  const now = new Date().toISOString();
  const target = list[idx];
  if (!input.adminComment?.trim() || input.adminComment.trim().length > 400) {
    throw new ApiError(400, 'Enter a review note of 1 to 400 characters.');
  }
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== target.updatedAt) {
    throw new ApiError(409, 'The receipt changed since you opened it.');
  }
  if (target.status !== 'PENDING') throw new ApiError(409, 'This payment was already reviewed.');
  const receivedAmount = parseFeeAmount(input.receivedAmount);
  let account = target.account;
  if (input.status === 'RECEIVED') {
    if (!(receivedAmount > 0) || !input.receivedDate) throw new ApiError(400, 'Enter the verified amount and date.');
    if (!account && target.hostelAllocations?.length) {
      parseHostelAllocations(target.hostelAllocations, receivedAmount);
    } else if (!account) {
      if (input.account !== 'FOOD' && input.account !== 'ACCOMMODATION') throw new ApiError(400, 'Choose a hostel account.');
      account = input.account;
    }
  }
  let number = target.officialReceiptNumber;
  if (input.status === 'RECEIVED') {
    const sequence = mockReceiptNumbers();
    number = input.officialReceiptNumber ? parseReceiptNumber(input.officialReceiptNumber) : number ?? sequence.next;
    if (!number || number > MAX_RECEIPT_NUMBER) throw new ApiError(400, 'Enter a valid receipt number.');
    if (number !== target.officialReceiptNumber && sequence.used.has(number)) {
      throw new ApiError(409, 'That receipt number has already been issued.');
    }
    sequence.used.add(number);
    localStorage.setItem(MOCK_RECEIPT_NUMBERS_KEY, JSON.stringify([...sequence.used]));
  }
  const updated: StudentFeeReceipt = {
    ...target,
    status: input.status,
    receivedAmount: input.status === 'RECEIVED' ? receivedAmount : null,
    balanceAmount: null,
    receivedDate: input.status === 'RECEIVED' ? (input.receivedDate || null) : null,
    adminComment: input.adminComment?.trim() || null,
    reviewedBy: session.userId,
    reviewedAt: now,
    updatedAt: now,
    account,
    officialReceiptNumber: number,
    issuedAt: number !== target.officialReceiptNumber ? now : target.issuedAt,
    canRemoveSubmission: input.status !== 'RECEIVED' && !number,
  };
  list[idx] = updated;
  localStorage.setItem(MOCK_FEE_RECEIPTS_KEY, JSON.stringify(list));
  db.adminActionLogs.unshift({
    id: uid('aal'),
    adminId: session.userId,
    adminName: session.name,
    action: input.status === 'RECEIVED' ? 'FEE_RECEIPT_RECEIVED' : 'FEE_RECEIPT_REJECTED',
    targetUserId: target.userId,
    targetName: target.feeType,
    createdAt: now,
    details: { receiptId: id, receivedAmount: updated.receivedAmount, balanceAmount: updated.balanceAmount },
  });
  saveDb(db);
  return updated;
}

export async function apiGetReceiptNumberSettings() {
  requireMockFeeAccess('ADMIN');
  const { start, next } = mockReceiptNumbers();
  return { start, next };
}

export async function apiUpdateReceiptNumberStart(start: number): Promise<{ ok: boolean }> {
  requireMockFeeAccess('ADMIN');
  if (!Number.isFinite(parseReceiptNumber(start))) throw new ApiError(400, 'Enter a valid starting receipt number.');
  localStorage.setItem(MOCK_RECEIPT_START_KEY, String(start));
  return { ok: true };
}

export async function apiLogMarksPdfDownload(): Promise<void> {
  const { db, session } = requireSession(['STUDENT']);
  const stu = db.students.find((s) => s.userId === session.userId);
  if (!stu) return;
  db.studentActivityLogs = db.studentActivityLogs ?? [];
  db.studentActivityLogs.unshift({
    id: uid('sal'),
    studentId: stu.id,
    studentUserId: session.userId,
    rollNumber: stu.rollNumber,
    studentName: stu.name,
    studentYear: stu.year,
    actorUserId: session.userId,
    actorName: session.name,
    actorRole: 'STUDENT',
    category: 'MARKS',
    action: 'MARKS_PDF_DOWNLOADED',
    summary: 'Downloaded official marks sheet PDF',
    details: {},
    createdAt: new Date().toISOString(),
  });
  saveDb(db);
}







function validateCurriculumSemester(semester: number) {
  if (!Number.isInteger(semester) || semester < 1 || semester > 8) {
    throw new ApiError(400, 'Semester must be between 1 and 8.');
  }
}

export async function apiSaveCurriculum(rows: CurriculumRow[]): Promise<{ saved: number; subjects: Subject[] }> {
  const { db } = requireSession(['ADMIN']);
  const activeSemesters = loadMockModuleSettings().activeSemesters;
  const seen = new Set<string>();
  const subjects = rows.map((row) => {
    validateCurriculumSemester(row.semester);
    if (!activeSemesters.includes(row.semester)) throw new ApiError(400, `Semester ${row.semester} is disabled for curriculum changes.`);
    const name = row.subject.trim();
    if (!name || !Number.isFinite(row.maxMarks) || row.maxMarks <= 0) {
      throw new ApiError(400, 'Each subject needs a name and a positive maximum.');
    }
    const key = `${row.semester}:${name.toLowerCase()}`;
    if (seen.has(key)) throw new ApiError(400, 'Duplicate subject in this semester.');
    seen.add(key);
    const existing = db.subjects.find((subject) => (subject.semester ?? 1) === row.semester &&
      subject.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (db.marks.some((mark) => mark.subjectId === existing.id && (mark.marksObtained ?? 0) > row.maxMarks)) {
        throw new ApiError(409, 'The maximum is below an existing score.');
      }
      existing.maxMarks = row.maxMarks;
      return { ...existing, semester: row.semester, canDelete: !subjectHasMarks(db, existing.id) };
    }
    const subject = {
      id: uid('sub'), name, program: 'BSc Nursing', year: Math.ceil(row.semester / 2),
      semester: row.semester, maxMarks: row.maxMarks, displayOrder: db.subjects.length + 1,
    };
    db.subjects.push(subject);
    return { ...subject, canDelete: true };
  });
  saveDb(db);
  return { saved: rows.length, subjects };
}

function subjectHasMarks(db: MockDatabaseState, subjectId: string) {
  return db.marks.some((mark) => mark.subjectId === subjectId) ||
    db.marksChangeLogs.some((change) => change.subjectId === subjectId);
}

export async function apiUpdateCurriculumSubject(
  subjectId: string,
  input: { subject: string; maxMarks?: number }
): Promise<Subject> {
  const { db } = requireSession(['ADMIN']);
  const subject = db.subjects.find((item) => item.id === subjectId && item.program === 'BSc Nursing');
  if (!subject) throw new ApiError(404, 'Subject not found.');
  const semester = subject.semester ?? 1;
  if (!loadMockModuleSettings().activeSemesters.includes(semester)) {
    throw new ApiError(400, `Semester ${semester} is disabled for curriculum changes.`);
  }

  const name = input.subject.trim();
  if (!name) throw new ApiError(400, 'Enter a subject name.');
  if (db.subjects.some((item) => item.id !== subjectId && item.program === subject.program &&
    (item.semester ?? 1) === semester && item.name.toLowerCase() === name.toLowerCase())) {
    throw new ApiError(409, 'A subject with this name already exists in the semester.');
  }
  const maximum = input.maxMarks;
  if (maximum !== undefined) {
    if (!Number.isFinite(maximum) || maximum <= 0) throw new ApiError(400, 'Maximum marks must be greater than zero.');
    if (db.marks.some((mark) => mark.subjectId === subjectId && (mark.marksObtained ?? 0) > maximum)) {
      throw new ApiError(409, 'The maximum is below an existing score. Correct that score before lowering the maximum.');
    }
    subject.maxMarks = maximum;
  }

  subject.name = name;
  saveDb(db);
  return { ...subject, semester, canDelete: !subjectHasMarks(db, subjectId) };
}

export async function apiDeleteCurriculumSubject(subjectId: string): Promise<{ deleted: true }> {
  const { db } = requireSession(['ADMIN']);
  const subject = db.subjects.find((item) => item.id === subjectId && item.program === 'BSc Nursing');
  if (!subject) throw new ApiError(404, 'Subject not found.');
  if (subjectHasMarks(db, subjectId)) {
    throw new ApiError(409, 'This subject has marks or mark history and cannot be deleted.');
  }
  db.subjects = db.subjects.filter((item) => item.id !== subjectId);
  saveDb(db);
  return { deleted: true };
}

export async function apiUploadProfilePhoto(kind: 'student' | 'teacher', id: string, photo: string) {
  const { db, user } = requireSession();
  const profile = (kind === 'student' ? db.students : db.teachers).find((record) => record.id === id && record.isActive);
  if (!profile || (user.userType !== 'ADMIN' && profile.userId !== user.id)) {
    throw new ApiError(404, 'Profile not found.');
  }
  profile.photoUrl = photo;
  saveDb(db);
  return { photoUrl: photo };
}
