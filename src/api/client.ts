import * as mock from '../mock/store';
import type { StudentContactPatch } from '../../shared/studentContact';
import type { StudentHostelFilter, StudentHostelStatusChange } from '../../shared/studentHostelStatus';
import type { RosterBulkAuditRecord } from '../../shared/studentBulkUpdate';
import type { BackupOverview, BackupZipStatus } from '../../shared/backups';
import type { MarksImportMode } from '../../shared/semesterTemplates';
import type { DashboardGreeting, ScheduledGreeting, ScheduledGreetingInput } from '../../shared/scheduledGreetings';
import type { MarksVersion, MarksVersionPreview } from '../../shared/marksVersions';
import type { StudentSort, TeacherSort } from '../../shared/rosterSort';
import type { FeeAccount, PassbookEntry, PassbookPosting, PassbookReportScope, PassbookStudent, StudentPassbook } from '../../shared/feePassbook';
import type {
  AdminActionLog,
  AdminAttendanceExportResponse,
  AdminAttendanceResponse,
  AdminLeaveRecord,
  AdminStats,
  AttendanceLocation,
  AttendanceMode,
  AuthSession,
  BulkConfirmResult,
  CurriculumRow,
  CollegeHoliday,
  Exam,
  FeeReceiptStatus,
  HolidayCategory,
  HolidayListResponse,
  LeaveBalance,
  LockedUserItem,
  LoginLog,
  RosterAccount,
  RosterAccountAction,
  RosterSecurityAction,
  RosterUserType,
  MarksBulkPreview,
  MarksUploadAudit,
  MarksChangeLog,
  MarksGridResponse,
  ModuleSettings,
  ModuleFeatureKey,
  SuperAdminAccount,
  NoticeAudienceType,
  NoticePayload,
  NoticeReadsResponse,
  NoticeRecord,
  PaginatedResult,
  PaymentHistoryItem,
  RoleLabel,
  StudentActivityLog,
  StudentBulkPreview,
  StudentFeeReceipt,
  StudentFeesResponse,
  StudentMarkCellEdit,
  StudentRecord,
  Subject,
  TeacherAttendanceRecord,
  TeacherAttendanceState,
  TeacherBulkPreview,
  TeacherLeaveAllocation,
  TeacherLeaveRecord,
  TeacherProfile,
  TeacherWfhPermission,
  TodayLeaveResponse,
  UploadLog,
} from '../types';

export { ApiError, resetMockDatabase } from '../mock/store';

const USE_MOCK = import.meta.env.VITE_USE_MOCK === 'true';
const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
const CLIENT_SESSION_KEY = 'theresa_nursing_client_session_v1';

export function getStoredSession(): AuthSession | null {
  if (USE_MOCK) return mock.getStoredSession();
  try {
    const raw = localStorage.getItem(CLIENT_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(CLIENT_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function setClientSession(session: AuthSession | null) {
  if (USE_MOCK) return;
  if (!session) {
    localStorage.removeItem(CLIENT_SESSION_KEY);
  } else {
    localStorage.setItem(CLIENT_SESSION_KEY, JSON.stringify(session));
  }
}

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const stored = getStoredSession();
  if (stored?.token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${stored.token}`);
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });
  } catch (err) {
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    throw new mock.ApiError(
      0,
      isOffline
        ? 'You appear to be offline. Please check your internet connection and try again.'
        : 'Network error while contacting server. Please check your connection and try again.',
      'NETWORK_ERROR',
      { cause: err instanceof Error ? err.message : String(err) }
    );
  }

  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  if (!res.ok) {
    const errObj = (data ?? {}) as { error?: string; code?: string; details?: Record<string, unknown> };
    if (res.status === 401 && path === '/api/v1/me') {
      setClientSession(null);
    }
    throw new mock.ApiError(
      res.status,
      errObj.error || `Request failed (${res.status})`,
      errObj.code,
      errObj.details
    );
  }

  return data as T;
}

async function httpBlob(path: string): Promise<Blob> {
  const headers = new Headers();
  const stored = getStoredSession();
  if (stored?.token) headers.set('Authorization', `Bearer ${stored.token}`);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, { headers, credentials: 'include' });
  } catch {
    throw new mock.ApiError(0, 'Could not download the receipt proof. Check your connection.');
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try { message = ((await response.json()) as { error?: string }).error || message; } catch { /* keep fallback */ }
    throw new mock.ApiError(response.status, message);
  }
  return response.blob();
}

const delay = (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
async function runMock<T>(fn: () => Promise<T>): Promise<T> {
  await delay();
  return fn();
}

export const api = {
  getBackupOverview: () => http<BackupOverview>('/api/v1/superadmin/backups'),
  startBackup: () => http<{ queued: true }>('/api/v1/superadmin/backups', {
    method: 'POST',
    body: JSON.stringify({}),
  }),
  deleteBackup: (id: string, confirmation: string) =>
    http<{ deleted: true }>(`/api/v1/superadmin/backups/${encodeURIComponent(id)}/delete`, {
      method: 'POST', body: JSON.stringify({ confirmation }),
    }),
  restoreProductionBackup: (id: string, confirmation: string) =>
    http<{ queued: true }>(`/api/v1/superadmin/backups/${encodeURIComponent(id)}/restore`, {
      method: 'POST', body: JSON.stringify({ confirmation }),
    }),
  getBackupZipStatus: (id: string) =>
    http<BackupZipStatus>(`/api/v1/superadmin/backups/${encodeURIComponent(id)}/zip/status`),
  prepareBackupZip: (id: string) =>
    http<BackupZipStatus>(`/api/v1/superadmin/backups/${encodeURIComponent(id)}/zip`, {
      method: 'POST', body: JSON.stringify({}),
    }),
  backupZipUrl: (id: string) => `${API_BASE}/api/v1/superadmin/backups/${encodeURIComponent(id)}/zip`,
  getRosterAccounts: (userType: RosterUserType, inactive: boolean, q: string, page: number, semester?: number, allMatching = false, hostelStatus: StudentHostelFilter = 'ALL') => {
    if (USE_MOCK) return runMock(() => mock.apiGetRosterAccounts(userType, inactive, q, page, semester, allMatching, hostelStatus));
    const params = new URLSearchParams({ userType, inactive: String(inactive), q, page: String(page) });
    if (semester !== undefined) params.set('semester', String(semester));
    if (allMatching) params.set('selection', 'all');
    if (userType === 'STUDENT' && hostelStatus !== 'ALL') params.set('hostelStatus', hostelStatus);
    return http<PaginatedResult<RosterAccount> & { pendingFiles: number }>(`/api/v1/admin/roster-accounts?${params}`);
  },

  updateRosterHostelStatus: (ids: string[], hostelStatus: StudentHostelStatusChange) =>
    USE_MOCK ? runMock(() => mock.apiUpdateRosterHostelStatus(ids, hostelStatus))
      : http<{ changed: number }>('/api/v1/admin/roster-accounts', {
        method: 'POST', body: JSON.stringify({ userType: 'STUDENT', action: 'HOSTEL_STATUS', ids, hostelStatus }),
      }),

  updateRosterSecurity: (ids: string[], action: RosterSecurityAction, lockedOnly = false) =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateRosterSecurity(ids, action, lockedOnly))
      : http<{ changed: number }>('/api/v1/admin/roster-accounts/security', {
          method: 'POST',
          body: JSON.stringify({ ids, action, lockedOnly }),
        }),

  moveRosterStudents: (ids: string[], semester: number) =>
    USE_MOCK
      ? runMock(() => mock.apiMoveRosterStudents(ids, semester))
      : http<{ changed: number }>('/api/v1/admin/roster-accounts', {
          method: 'POST',
          body: JSON.stringify({ userType: 'STUDENT', action: 'MOVE_SEMESTER', ids, semester }),
        }),

  assignRosterTeacherRole: (ids: string[], roleLabelId: string | null) =>
    USE_MOCK
      ? runMock(() => mock.apiAssignRosterTeacherRole(ids, roleLabelId))
      : http<{ changed: number }>('/api/v1/admin/roster-accounts', {
          method: 'POST',
          body: JSON.stringify({ userType: 'TEACHER', action: 'ASSIGN_ROLE', ids, roleLabelId }),
        }),

  updateRosterAccounts: (userType: RosterUserType, action: RosterAccountAction, ids: string[]) =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateRosterAccounts(userType, action, ids))
      : http<{ changed: number; pendingFiles?: number | null }>('/api/v1/admin/roster-accounts', {
        method: 'POST', body: JSON.stringify({ userType, action, ids }),
      }),

  retryRosterAttachmentCleanup: () =>
    http<{ pendingFiles: number }>('/api/v1/admin/roster-accounts/cleanup', { method: 'POST' }),

  // Auth
  checkPhone: (phone: string) =>
    USE_MOCK
      ? runMock(() => mock.apiCheckPhone(phone))
      : http<{ status: 'PENDING_PIN' | 'ACTIVE' | 'LOCKED' | 'NOT_FOUND'; userType: 'ADMIN' | 'TEACHER' | 'STUDENT' | null }>('/api/v1/auth/check-phone', {
          method: 'POST',
          body: JSON.stringify({ phone }),
        }),

  setPin: async (phone: string, pin: string): Promise<AuthSession> => {
    if (USE_MOCK) return runMock(() => mock.apiSetPin(phone, pin));
    const session = await http<AuthSession>('/api/v1/auth/set-pin', {
      method: 'POST',
      body: JSON.stringify({ phone, pin }),
    });
    setClientSession(session);
    return session;
  },

  login: async (phone: string, pin: string, newPin?: string): Promise<AuthSession> => {
    if (USE_MOCK) return runMock(() => mock.apiLogin(phone, pin));
    const session = await http<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ phone, pin, newPin }),
    });
    setClientSession(session);
    return session;
  },

  changePin: (currentPin: string, newPin: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiChangePin(currentPin, newPin))
      : http<void>('/api/v1/auth/change-pin', {
          method: 'POST',
          body: JSON.stringify({ currentPin, newPin }),
        }),

  logout: async (): Promise<void> => {
    if (USE_MOCK) return runMock(() => mock.apiLogout());
    try {
      await http<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setClientSession(null);
    }
  },

  getMe: async (): Promise<AuthSession> => {
    if (USE_MOCK) return runMock(() => mock.apiGetMe());
    const prev = getStoredSession();
    const me = await http<AuthSession>('/api/v1/me');
    const merged: AuthSession = { ...me, token: prev?.token ?? me.token ?? '' };
    setClientSession(merged);
    return merged;
  },

  // Admin stats & lock/reset
  getScheduledGreetings: (): Promise<ScheduledGreeting[]> => USE_MOCK
    ? runMock(() => mock.apiGetScheduledGreetings()) : http('/api/v1/admin/scheduled-greetings'),

  getDashboardGreetings: (): Promise<DashboardGreeting[]> => USE_MOCK
    ? runMock(() => mock.apiGetDashboardGreetings()) : http('/api/v1/me/scheduled-greetings'),

  saveScheduledGreeting: (input: ScheduledGreetingInput, id?: string): Promise<ScheduledGreeting> => USE_MOCK
    ? runMock(() => mock.apiSaveScheduledGreeting(input, id))
    : http(id ? `/api/v1/admin/scheduled-greetings/${encodeURIComponent(id)}` : '/api/v1/admin/scheduled-greetings', {
      method: id ? 'PUT' : 'POST', body: JSON.stringify(input),
    }),

  deleteScheduledGreeting: (id: string): Promise<{ deleted: boolean }> => USE_MOCK
    ? runMock(() => mock.apiDeleteScheduledGreeting(id))
    : http(`/api/v1/admin/scheduled-greetings/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getAdminStats: (): Promise<AdminStats> =>
    USE_MOCK ? runMock(() => mock.apiGetAdminStats()) : http<AdminStats>('/api/v1/admin/stats'),

  getLockedUsers: (): Promise<LockedUserItem[]> =>
    USE_MOCK ? runMock(() => mock.apiGetLockedUsers()) : http<LockedUserItem[]>('/api/v1/admin/locked-users'),

  resetUserPin: (userId: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiResetUserPin(userId))
      : http<void>(`/api/v1/users/${encodeURIComponent(userId)}/reset-pin`, { method: 'POST' }),

  unlockUser: (userId: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiUnlockUser(userId))
      : http<void>(`/api/v1/users/${encodeURIComponent(userId)}/unlock`, { method: 'POST' }),

  lockUser: (userId: string): Promise<void> =>
    USE_MOCK ? runMock(() => mock.apiLockUser(userId)) :
      http<void>(`/api/v1/users/${encodeURIComponent(userId)}/lock`, { method: 'POST' }),

  bulkLockUsers: (userType: 'TEACHER' | 'STUDENT', action: 'LOCK' | 'UNLOCK'): Promise<{ changed: number }> =>
    USE_MOCK ? runMock(() => mock.apiBulkLockUsers(userType, action)) :
      http<{ changed: number }>('/api/v1/admin/accounts/bulk-lock', {
        method: 'POST', body: JSON.stringify({ userType, action }),
      }),

  // Roles
  getRoles: (): Promise<RoleLabel[]> =>
    USE_MOCK ? runMock(() => mock.apiGetRoles()) : http<RoleLabel[]>('/api/v1/roles'),

  createRole: (name: string): Promise<RoleLabel> =>
    USE_MOCK
      ? runMock(() => mock.apiCreateRole(name))
      : http<RoleLabel>('/api/v1/roles', { method: 'POST', body: JSON.stringify({ name }) }),

  renameRole: (id: string, name: string): Promise<RoleLabel> =>
    USE_MOCK
      ? runMock(() => mock.apiRenameRole(id, name))
      : http<RoleLabel>(`/api/v1/roles/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ name }),
        }),

  deleteRole: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteRole(id))
      : http<void>(`/api/v1/roles/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Teachers
  getTeachers: (params?: {
    q?: string;
    sort?: TeacherSort;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<TeacherProfile>> => {
    if (USE_MOCK) return runMock(() => mock.apiGetTeachers(params));
    const qs = new URLSearchParams();
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    return http<PaginatedResult<TeacherProfile>>(`/api/v1/teachers?${qs.toString()}`);
  },

  getTeacherById: (id: string): Promise<TeacherProfile> =>
    USE_MOCK
      ? runMock(() => mock.apiGetTeacherById(id))
      : http<TeacherProfile>(`/api/v1/teachers/${encodeURIComponent(id)}`),

  createTeacher: (input: {
    birthday?: string | null;
    name: string;
    phone: string;
    roleLabelId?: string | null;
    qualification?: string;
    designation?: string | null;
    joiningDate?: string | null;
    emergencyContact?: string | null;
    email?: string | null;
  }): Promise<TeacherProfile> =>
    USE_MOCK
      ? runMock(() => mock.apiCreateTeacher(input))
      : http<TeacherProfile>('/api/v1/teachers', { method: 'POST', body: JSON.stringify(input) }),

  updateTeacher: (
    id: string,
    input: {
      name?: string; phone?: string; roleLabelId?: string | null; qualification?: string;
      designation?: string | null; joiningDate?: string | null; emergencyContact?: string | null; email?: string | null;
      birthday?: string | null;
    }
  ): Promise<TeacherProfile> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateTeacher(id, input))
      : http<TeacherProfile>(`/api/v1/teachers/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),

  deleteTeacher: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteTeacher(id))
      : http<void>(`/api/v1/teachers/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  previewTeachersBulk: (file: File): Promise<TeacherBulkPreview> => {
    if (USE_MOCK) return runMock(() => mock.apiPreviewTeachersBulk(file));
    const form = new FormData();
    form.append('file', file);
    return http<TeacherBulkPreview>('/api/v1/teachers/bulk/preview', { method: 'POST', body: form });
  },

  confirmTeachersBulk: (previewId: string): Promise<BulkConfirmResult> =>
    USE_MOCK
      ? runMock(() => mock.apiConfirmTeachersBulk(previewId))
      : http<BulkConfirmResult>('/api/v1/teachers/bulk/confirm', {
          method: 'POST',
          body: JSON.stringify({ previewId }),
        }),

  // Students
  getStudents: (params?: {
    year?: number | 'ALL';
    q?: string;
    sort?: StudentSort;
    page?: number;
    pageSize?: number;
  }): Promise<PaginatedResult<StudentRecord>> => {
    if (USE_MOCK) return runMock(() => mock.apiGetStudents(params));
    const qs = new URLSearchParams();
    if (params?.year && params.year !== 'ALL') qs.set('year', String(params.year));
    if (params?.q) qs.set('q', params.q);
    if (params?.sort) qs.set('sort', params.sort);
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    return http<PaginatedResult<StudentRecord>>(`/api/v1/students?${qs.toString()}`);
  },

  globalSearch: (q: string, page = 1): Promise<PaginatedResult<StudentRecord>> =>
    USE_MOCK
      ? runMock(() => mock.apiGlobalSearchStudents(q, page))
      : http<PaginatedResult<StudentRecord>>(
          `/api/v1/search?q=${encodeURIComponent(q)}&page=${page}`
        ),

  getStudentById: (id: string) =>
    USE_MOCK
      ? runMock(() => mock.apiGetStudentById(id))
      : http<{
          student: StudentRecord;
          subjects: Subject[];
          exams: Exam[];
          marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
        }>(`/api/v1/students/${encodeURIComponent(id)}`),

  saveCurriculum: (rows: CurriculumRow[]): Promise<{ saved: number; subjects: Subject[] }> =>
    USE_MOCK
      ? runMock(() => mock.apiSaveCurriculum(rows))
      : http('/api/v1/curriculum', { method: 'PUT', body: JSON.stringify(rows) }),

  updateCurriculumSubject: (subjectId: string, input: { subject: string; maxMarks?: number }): Promise<Subject> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateCurriculumSubject(subjectId, input))
      : http(`/api/v1/curriculum/${encodeURIComponent(subjectId)}`, { method: 'PATCH', body: JSON.stringify(input) }),

  deleteCurriculumSubject: (subjectId: string): Promise<{ deleted: true }> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteCurriculumSubject(subjectId))
      : http(`/api/v1/curriculum/${encodeURIComponent(subjectId)}`, { method: 'DELETE' }),

  createStudent: (input: {
    birthday?: string | null;
    rollNumber: string;
    registrationNumber?: string;
    name: string;
    phone: string;
    parentPhone?: string;
    semester?: number;
    year?: number;
    hostelStatus?: StudentHostelStatusChange;
  }): Promise<StudentRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiCreateStudent(input))
      : http<StudentRecord>('/api/v1/students', { method: 'POST', body: JSON.stringify(input) }),

  updateStudent: (
    id: string,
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
  ): Promise<StudentRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateStudent(id, input))
      : http<StudentRecord>(`/api/v1/students/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),

  deactivateStudent: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeactivateStudent(id))
      : http<void>(`/api/v1/students/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  deletePastSemesterResults: (id: string, semester: number): Promise<{ deletedCount: number; semester: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiDeletePastSemesterResults(id, semester))
      : http<{ deletedCount: number; semester: number }>(`/api/v1/students/${encodeURIComponent(id)}/marks/semester/${semester}`, { method: 'DELETE' }),

  previewStudentsBulk: (file: File, year: number): Promise<StudentBulkPreview> => {
    if (USE_MOCK) return runMock(() => mock.apiPreviewStudentsBulk(file, year));
    const form = new FormData();
    form.append('file', file);
    form.append('year', String(year));
    return http<StudentBulkPreview>('/api/v1/students/bulk/preview', { method: 'POST', body: form });
  },

  confirmStudentsBulk: (previewId: string): Promise<BulkConfirmResult> =>
    USE_MOCK
      ? runMock(() => mock.apiConfirmStudentsBulk(previewId))
      : http<BulkConfirmResult>('/api/v1/students/bulk/confirm', {
          method: 'POST',
          body: JSON.stringify({ previewId }),
        }),

  previewStudentBulkUpdate: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return http<import('../../shared/studentBulkUpdate').StudentUpdatePreview>('/api/v1/students/bulk-update/preview', {
      method: 'POST', body: form,
    });
  },

  confirmStudentBulkUpdate: (previewId: string) =>
    http<{ updated: number }>('/api/v1/students/bulk-update/confirm', {
      method: 'POST', body: JSON.stringify({ previewId }),
    }),

  getRosterBulkAudit: (roster: 'students' | 'teachers', id: string) =>
    http<RosterBulkAuditRecord>(`/api/v1/${roster}/bulk-update/audit/${encodeURIComponent(id)}`),

  undoRosterBulkUpdate: (roster: 'students' | 'teachers', id: string) =>
    http<{ updated: number }>(`/api/v1/${roster}/bulk-update/audit/${encodeURIComponent(id)}/undo`, {
      method: 'POST', body: JSON.stringify({ confirm: true }),
    }),

  previewTeacherBulkUpdate: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return http<import('../../shared/studentBulkUpdate').RosterUpdatePreview<import('../../shared/teacherBulkUpdate').TeacherUpdateValues>>(
      '/api/v1/teachers/bulk-update/preview', { method: 'POST', body: form },
    );
  },

  confirmTeacherBulkUpdate: (previewId: string) =>
    http<{ updated: number }>('/api/v1/teachers/bulk-update/confirm', {
      method: 'POST', body: JSON.stringify({ previewId }),
    }),

  // Marks
  getExamsAndSubjects: (year = 1): Promise<{ exams: Exam[]; subjects: Subject[] }> =>
    USE_MOCK
      ? runMock(() => mock.apiGetExamsAndSubjects(year))
      : http<{ exams: Exam[]; subjects: Subject[] }>(`/api/v1/meta?year=${year}`),

  getMarksGrid: (year: number, examId: string): Promise<MarksGridResponse> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMarksGrid(year, examId))
      : http<MarksGridResponse>(`/api/v1/marks?year=${year}&exam=${encodeURIComponent(examId)}`),

  patchMarks: (examId: string, edits: StudentMarkCellEdit[]): Promise<{ updatedCount: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiPatchMarks(examId, edits))
      : http<{ updatedCount: number }>('/api/v1/marks', {
          method: 'PATCH',
          body: JSON.stringify({ examId, edits }),
        }),

  getMarksVersions: (semester: number, examId: string) =>
    http<MarksVersion[]>(`/api/v1/marks/versions?semester=${semester}&exam=${encodeURIComponent(examId)}`),
  previewMarksVersion: (id: string) =>
    http<MarksVersionPreview>(`/api/v1/marks/versions/${encodeURIComponent(id)}`),
  restoreMarksVersion: (id: string, revision: number) =>
    http<{ restored: number }>(`/api/v1/marks/versions/${encodeURIComponent(id)}/restore`, {
      method: 'POST', body: JSON.stringify({ confirm: true, revision }),
    }),

  previewMarksBulk: (file: File, year: number, examId: string, mode: MarksImportMode = 'add'): Promise<MarksBulkPreview> => {
    if (USE_MOCK) return runMock(() => mock.apiPreviewMarksBulk(file, year, examId, mode));
    const form = new FormData();
    form.append('file', file);
    form.append('year', String(year));
    form.append('examId', examId);
    form.append('mode', mode);
    return http<MarksBulkPreview>('/api/v1/marks/bulk/preview', { method: 'POST', body: form });
  },

  confirmMarksBulk: (previewId: string): Promise<BulkConfirmResult> =>
    USE_MOCK
      ? runMock(() => mock.apiConfirmMarksBulk(previewId))
      : http<BulkConfirmResult>('/api/v1/marks/bulk/confirm', {
          method: 'POST',
          body: JSON.stringify({ previewId }),
        }),

  uploadProfilePhoto: (kind: 'student' | 'teacher', id: string, photo: string) =>
    USE_MOCK
      ? runMock(() => mock.apiUploadProfilePhoto(kind, id, photo))
      : http<{ photoUrl: string }>(`/api/v1/profile-photos/${kind}/${encodeURIComponent(id)}`, {
          method: 'PUT',
          body: JSON.stringify({ photo }),
        }),

  // Teacher self
  getMyTeacherProfile: (): Promise<TeacherProfile> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyTeacherProfile())
      : http<TeacherProfile>('/api/v1/me/teacher-profile'),

  updateMyTeacherProfile: (input: {
    qualification?: string;
    designation?: string | null;
    joiningDate?: string | null;
    birthday?: string | null;
    email?: string;
    emergencyContact?: string;
    photoUrl?: string | null;
  }): Promise<TeacherProfile> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateMyTeacherProfile(input))
      : http<TeacherProfile>('/api/v1/me/teacher-profile', {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),

  // Student self
  getMyStudentProfile: (): Promise<StudentRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyStudentProfile())
      : http<StudentRecord>('/api/v1/me/student-profile'),

  updateMyStudentProfile: (input: {
    address?: string | null;
    emergencyContact?: string | null;
    email?: string | null;
  }): Promise<StudentRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateMyStudentProfile(input))
      : http<StudentRecord>('/api/v1/me/student-profile', {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),

  getMyStudentMarks: (semester?: number) =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyStudentMarks(semester))
      : http<{
          student: StudentRecord;
          subjects: Subject[];
          exams: Exam[];
          marks: Array<{ subjectId: string; examId: string; marksObtained: number | null; isAbsent: boolean }>;
          availableSemesters: number[];
          resultSemester: number;
        }>(`/api/v1/me/marks${semester ? `?semester=${semester}` : ''}`),

  logMarksPdfDownload: (): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiLogMarksPdfDownload())
      : http<void>('/api/v1/me/marks-pdf-log', { method: 'POST' }),

  // Admin logs
  getUploadLogs: (filters?: { type?: string; user?: string; date?: string }): Promise<UploadLog[]> => {
    if (USE_MOCK) return runMock(() => mock.apiGetUploadLogs(filters));
    const qs = new URLSearchParams();
    if (filters?.type) qs.set('type', filters.type);
    if (filters?.user) qs.set('user', filters.user);
    if (filters?.date) qs.set('date', filters.date);
    return http<UploadLog[]>(`/api/v1/admin/logs/uploads?${qs.toString()}`);
  },

  getMarksChangeLogs: (filters?: { q?: string; source?: string }): Promise<MarksChangeLog[]> => {
    if (USE_MOCK) return runMock(() => mock.apiGetMarksChangeLogs(filters));
    const qs = new URLSearchParams();
    if (filters?.q) qs.set('q', filters.q);
    if (filters?.source) qs.set('source', filters.source);
    return http<MarksChangeLog[]>(`/api/v1/admin/logs/marks-changes?${qs.toString()}`);
  },

  getMarksUploadAudit: (id: string) =>
    http<MarksUploadAudit>(`/api/v1/marks/bulk/audit/${encodeURIComponent(id)}`),

  undoMarksUpload: (id: string) =>
    http<{ restored: number; undoneAt: string }>(`/api/v1/marks/bulk/audit/${encodeURIComponent(id)}/undo`, {
      method: 'POST', body: JSON.stringify({ confirm: true }),
    }),

  getLoginLogs: (filters?: { result?: string; phone?: string; date?: string }): Promise<LoginLog[]> => {
    if (USE_MOCK) return runMock(() => mock.apiGetLoginLogs(filters));
    const qs = new URLSearchParams();
    if (filters?.result) qs.set('result', filters.result);
    if (filters?.phone) qs.set('phone', filters.phone);
    if (filters?.date) qs.set('date', filters.date);
    return http<LoginLog[]>(`/api/v1/admin/logs/logins?${qs.toString()}`);
  },

  getAdminActionLogs: (): Promise<AdminActionLog[]> =>
    USE_MOCK
      ? runMock(() => mock.apiGetAdminActionLogs())
      : http<AdminActionLog[]>('/api/v1/admin/logs/actions'),

  getStudentActivityLogs: (filters?: {
    category?: string;
    actorRole?: string;
    q?: string;
    date?: string;
    studentId?: string;
  }): Promise<StudentActivityLog[]> => {
    if (USE_MOCK) return runMock(() => mock.apiGetStudentActivityLogs(filters));
    const qs = new URLSearchParams();
    if (filters?.category) qs.set('category', filters.category);
    if (filters?.actorRole) qs.set('actorRole', filters.actorRole);
    if (filters?.q) qs.set('q', filters.q);
    if (filters?.date) qs.set('date', filters.date);
    if (filters?.studentId) qs.set('studentId', filters.studentId);
    return http<StudentActivityLog[]>(`/api/v1/admin/logs/student-activity?${qs.toString()}`);
  },

  clearLogs: (
    scope: 'uploads' | 'marks' | 'logins' | 'actions' | 'studentActivity' | 'all'
  ): Promise<{ deletedCount: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiClearLogs(scope))
      : http<{ deletedCount: number }>('/api/v1/admin/logs/clear', {
          method: 'POST',
          body: JSON.stringify({ scope }),
        }),

  // Notices
  getNotices: (params?: {
    page?: number;
    pageSize?: number;
    filter?: 'all' | 'mine' | 'expired';
  }): Promise<PaginatedResult<NoticeRecord>> => {
    if (USE_MOCK) return runMock(() => mock.apiGetNotices(params));
    const qs = new URLSearchParams();
    if (params?.page) qs.set('page', String(params.page));
    if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params?.filter) qs.set('filter', params.filter);
    return http<PaginatedResult<NoticeRecord>>(`/api/v1/notices?${qs.toString()}`);
  },

  getNoticeById: (id: string): Promise<NoticeRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiGetNoticeById(id))
      : http<NoticeRecord>(`/api/v1/notices/${encodeURIComponent(id)}`),

  getUnreadNoticeCount: (): Promise<{ unreadCount: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiGetUnreadNoticeCount())
      : http<{ unreadCount: number }>('/api/v1/notices/unread-count'),

  getNoticeAudienceCount: (
    audienceType: NoticeAudienceType,
    audienceYear?: number | null
  ): Promise<{ count: number; audienceType: NoticeAudienceType; audienceYear: number | null }> => {
    if (USE_MOCK) return runMock(() => mock.apiGetNoticeAudienceCount(audienceType, audienceYear));
    const qs = new URLSearchParams({ audienceType });
    if (audienceYear) qs.set('audienceYear', String(audienceYear));
    return http<{ count: number; audienceType: NoticeAudienceType; audienceYear: number | null }>(
      `/api/v1/notices/audience-count?${qs.toString()}`
    );
  },

  createNotice: (payload: NoticePayload): Promise<NoticeRecord> => {
    if (USE_MOCK) return runMock(() => mock.apiCreateNotice(payload));
    if (payload.file) {
      const form = new FormData();
      form.append('title', payload.title);
      form.append('message', payload.message);
      form.append('audienceType', payload.audienceType);
      if (payload.audienceYear) form.append('audienceYear', String(payload.audienceYear));
      if (payload.link) form.append('link', payload.link);
      form.append('isUrgent', String(Boolean(payload.isUrgent)));
      form.append('isPinned', String(Boolean(payload.isPinned)));
      if (payload.expiresAt) form.append('expiresAt', payload.expiresAt);
      form.append('file', payload.file);
      return http<NoticeRecord>('/api/v1/notices', { method: 'POST', body: form });
    }
    return http<NoticeRecord>('/api/v1/notices', {
      method: 'POST',
      body: JSON.stringify({
        title: payload.title,
        message: payload.message,
        link: payload.link ?? null,
        audienceType: payload.audienceType,
        audienceYear: payload.audienceYear ?? null,
        isUrgent: Boolean(payload.isUrgent),
        isPinned: Boolean(payload.isPinned),
        expiresAt: payload.expiresAt ?? null,
      }),
    });
  },

  updateNotice: (id: string, payload: Partial<NoticePayload>): Promise<NoticeRecord> => {
    if (USE_MOCK) return runMock(() => mock.apiUpdateNotice(id, payload));
    if (payload.file) {
      const form = new FormData();
      if (payload.title !== undefined) form.append('title', payload.title);
      if (payload.message !== undefined) form.append('message', payload.message);
      if (payload.audienceType !== undefined) form.append('audienceType', payload.audienceType);
      if (payload.audienceYear !== undefined) {
        form.append('audienceYear', payload.audienceYear ? String(payload.audienceYear) : '');
      }
      if (payload.link !== undefined) form.append('link', payload.link ?? '');
      if (payload.isUrgent !== undefined) form.append('isUrgent', String(Boolean(payload.isUrgent)));
      if (payload.isPinned !== undefined) form.append('isPinned', String(Boolean(payload.isPinned)));
      if (payload.expiresAt !== undefined) form.append('expiresAt', payload.expiresAt ?? '');
      if (payload.notifyAgain !== undefined) form.append('notifyAgain', String(Boolean(payload.notifyAgain)));
      form.append('file', payload.file);
      return http<NoticeRecord>(`/api/v1/notices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: form,
      });
    }
    return http<NoticeRecord>(`/api/v1/notices/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteNotice: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteNotice(id))
      : http<void>(`/api/v1/notices/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  bulkDeleteNotices: (
    scope: 'expired' | 'all' | 'ids',
    ids?: string[]
  ): Promise<{ deletedCount: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiBulkDeleteNotices(scope, ids))
      : http<{ deletedCount: number }>('/api/v1/notices/bulk-delete', {
          method: 'POST',
          body: JSON.stringify({ scope, ids }),
        }),

  getNoticeReads: (id: string): Promise<NoticeReadsResponse> =>
    USE_MOCK
      ? runMock(() => mock.apiGetNoticeReads(id))
      : http<NoticeReadsResponse>(`/api/v1/notices/${encodeURIComponent(id)}/reads`),

  // Push notifications
  getPushPublicKey: (): Promise<{ publicKey: string }> =>
    USE_MOCK
      ? Promise.resolve({ publicKey: '' })
      : http<{ publicKey: string }>('/api/v1/push/public-key'),

  subscribePush: (sub: { endpoint: string; keys: { p256dh: string; auth: string } }): Promise<{ ok: boolean }> =>
    USE_MOCK
      ? Promise.resolve({ ok: true })
      : http<{ ok: boolean }>('/api/v1/push/subscribe', {
          method: 'POST',
          body: JSON.stringify(sub),
        }),

  unsubscribePush: (endpoint: string): Promise<{ ok: boolean }> =>
    USE_MOCK
      ? Promise.resolve({ ok: true })
      : http<{ ok: boolean }>('/api/v1/push/unsubscribe', {
          method: 'POST',
          body: JSON.stringify({ endpoint }),
        }),

  // Teacher Leaves (Teacher & Admin only)
  getTodayLeaves: (): Promise<TodayLeaveResponse> =>
    USE_MOCK
      ? runMock(() => mock.apiGetTodayLeaves())
      : http<TodayLeaveResponse>('/api/v1/leaves/today'),

  getMyLeaves: (): Promise<{ balance: LeaveBalance; items: TeacherLeaveRecord[] }> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyLeaves())
      : http<{ balance: LeaveBalance; items: TeacherLeaveRecord[] }>('/api/v1/me/leaves'),

  applyLeave: (input: {
    startDate: string;
    endDate: string;
    reason?: string;
  }): Promise<TeacherLeaveRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiApplyLeave(input))
      : http<TeacherLeaveRecord>('/api/v1/me/leaves', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  cancelLeave: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiCancelLeave(id))
      : http<void>(`/api/v1/me/leaves/${encodeURIComponent(id)}/cancel`, { method: 'POST' }),

  getAdminLeaves: (status?: string): Promise<AdminLeaveRecord[]> => {
    if (USE_MOCK) return runMock(() => mock.apiGetAdminLeaves(status));
    const qs = status ? `?status=${encodeURIComponent(status)}` : '';
    return http<AdminLeaveRecord[]>(`/api/v1/admin/leaves${qs}`);
  },

  getAdminLeaveAllocations: (): Promise<TeacherLeaveAllocation[]> =>
    USE_MOCK
      ? runMock(() => mock.apiGetAdminLeaveAllocations())
      : http<TeacherLeaveAllocation[]>('/api/v1/admin/leave-allocations'),

  updateTeacherLeaveAllocation: (
    teacherId: string,
    allocatedDays: number
  ): Promise<{ teacherId: string } & LeaveBalance> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateTeacherLeaveAllocation(teacherId, allocatedDays))
      : http<{ teacherId: string } & LeaveBalance>(
          `/api/v1/admin/leave-allocations/${encodeURIComponent(teacherId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ allocatedDays }),
          }
        ),

  approveLeave: (id: string, reason?: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiApproveLeave(id, reason))
      : http<void>(`/api/v1/admin/leaves/${encodeURIComponent(id)}/approve`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason ?? null }),
        }),

  declineLeave: (id: string, reason?: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeclineLeave(id, reason))
      : http<void>(`/api/v1/admin/leaves/${encodeURIComponent(id)}/decline`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason ?? null }),
        }),

  adminCancelLeave: (id: string, reason?: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiAdminCancelLeave(id, reason))
      : http<void>(`/api/v1/admin/leaves/${encodeURIComponent(id)}/cancel`, {
          method: 'POST',
          body: JSON.stringify({ reason: reason ?? null }),
        }),

  getLeaveHolidays: (year?: number): Promise<HolidayListResponse> => {
    if (USE_MOCK) return runMock(() => mock.apiGetLeaveHolidays(year));
    const qs = year ? `?year=${encodeURIComponent(String(year))}` : '';
    return http<HolidayListResponse>(`/api/v1/leaves/holidays${qs}`);
  },

  updateWeeklyOffDays: (weeklyOffDays: number[]): Promise<{ weeklyOffDays: number[] }> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateWeeklyOffDays(weeklyOffDays))
      : http<{ weeklyOffDays: number[] }>('/api/v1/admin/holidays/weekly-off', {
          method: 'PATCH',
          body: JSON.stringify({ weeklyOffDays }),
        }),

  createHoliday: (input: {
    holidayDate: string;
    name: string;
    category: HolidayCategory;
  }): Promise<CollegeHoliday> =>
    USE_MOCK
      ? runMock(() => mock.apiCreateHoliday(input))
      : http<CollegeHoliday>('/api/v1/admin/holidays', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  updateHoliday: (
    id: string,
    patch: Partial<{ holidayDate: string; name: string; category: HolidayCategory }>
  ): Promise<CollegeHoliday> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateHoliday(id, patch))
      : http<CollegeHoliday>(`/api/v1/admin/holidays/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),

  deleteHoliday: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteHoliday(id))
      : http<void>(`/api/v1/admin/holidays/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),

  // Module feature settings & Teacher Attendance (Geo-Fence + WFH)
  getModuleSettings: (): Promise<ModuleSettings> =>
    USE_MOCK
      ? runMock(() => mock.apiGetModuleSettings())
      : http<ModuleSettings>('/api/v1/settings/modules'),

  updateModuleSettings: (patch: Partial<ModuleSettings>): Promise<ModuleSettings> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateModuleSettings(patch))
      : http<ModuleSettings>('/api/v1/admin/settings/modules', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),

  setFeatureEntitlement: (feature: ModuleFeatureKey, enabled: boolean): Promise<ModuleSettings> =>
    USE_MOCK
      ? runMock(() => mock.apiSetFeatureEntitlement(feature, enabled))
      : http<ModuleSettings>('/api/v1/admin/settings/feature-entitlements', {
          method: 'PATCH', body: JSON.stringify({ feature, enabled }),
        }),

  setFeatureEntitlements: (features: ModuleFeatureKey[], enabled: boolean): Promise<ModuleSettings> =>
    USE_MOCK
      ? runMock(() => mock.apiSetFeatureEntitlements(features, enabled))
      : http<ModuleSettings>('/api/v1/admin/settings/feature-entitlements', {
          method: 'PATCH', body: JSON.stringify({ features, enabled }),
        }),

  getSuperAdminAccounts: (): Promise<SuperAdminAccount[]> =>
    USE_MOCK ? runMock(() => mock.apiGetSuperAdminAccounts()) :
      http<SuperAdminAccount[]>('/api/v1/superadmin/admin-accounts'),

  createCollegeAdmin: (phone: string, temporaryPin: string): Promise<{ userId: string }> =>
    http<{ userId: string }>('/api/v1/superadmin/admin-accounts', {
      method: 'POST', body: JSON.stringify({ phone, temporaryPin }),
    }),

  resetCollegeAdminPin: (userId: string, temporaryPin: string): Promise<{ ok: true }> =>
    http<{ ok: true }>(`/api/v1/superadmin/admin-accounts/${encodeURIComponent(userId)}/reset-pin`, {
      method: 'POST', body: JSON.stringify({ temporaryPin }),
    }),

  updateCollegeAdminPhone: (userId: string, phone: string): Promise<{ ok: true; phone: string }> =>
    http<{ ok: true; phone: string }>(`/api/v1/superadmin/admin-accounts/${encodeURIComponent(userId)}`, {
      method: 'PATCH', body: JSON.stringify({ phone }),
    }),

  getAttendanceLocations: (): Promise<{ allowWfh: boolean; items: AttendanceLocation[] }> =>
    USE_MOCK
      ? runMock(() => mock.apiGetAttendanceLocations())
      : http<{ allowWfh: boolean; items: AttendanceLocation[] }>(
          '/api/v1/admin/attendance/locations'
        ),

  createAttendanceLocation: (input: {
    name: string;
    latitude: number;
    longitude: number;
    radiusMeters: number;
    isActive?: boolean;
  }): Promise<AttendanceLocation> =>
    USE_MOCK
      ? runMock(() => mock.apiCreateAttendanceLocation(input))
      : http<AttendanceLocation>('/api/v1/admin/attendance/locations', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  updateAttendanceLocation: (
    id: string,
    patch: Partial<{
      name: string;
      latitude: number;
      longitude: number;
      radiusMeters: number;
      isActive: boolean;
    }>
  ): Promise<AttendanceLocation> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateAttendanceLocation(id, patch))
      : http<AttendanceLocation>(`/api/v1/admin/attendance/locations/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }),

  deleteAttendanceLocation: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteAttendanceLocation(id))
      : http<void>(`/api/v1/admin/attendance/locations/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),

  getAdminAttendance: (date?: string): Promise<AdminAttendanceResponse> => {
    if (USE_MOCK) return runMock(() => mock.apiGetAdminAttendance(date));
    const qs = date ? `?date=${encodeURIComponent(date)}` : '';
    return http<AdminAttendanceResponse>(`/api/v1/admin/attendance${qs}`);
  },

  adminMarkAttendance: (input: {
    teacherId: string;
    attendanceDate: string;
    mode: AttendanceMode;
    punchInTime: string;
    punchOutTime?: string | null;
    locationId?: string | null;
    note?: string | null;
  }): Promise<TeacherAttendanceRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiAdminMarkAttendance(input))
      : http<TeacherAttendanceRecord>('/api/v1/admin/attendance', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  adminAdjustAttendance: (
    id: string,
    input: {
      mode?: AttendanceMode;
      punchInTime?: string;
      punchOutTime?: string | null;
      locationId?: string | null;
      note?: string | null;
    }
  ): Promise<TeacherAttendanceRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiAdminAdjustAttendance(id, input))
      : http<TeacherAttendanceRecord>(`/api/v1/admin/attendance/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify(input),
        }),

  adminDeleteAttendance: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiAdminDeleteAttendance(id))
      : http<void>(`/api/v1/admin/attendance/${encodeURIComponent(id)}`, {
          method: 'DELETE',
        }),

  exportAdminAttendance: (
    startDate: string,
    endDate: string
  ): Promise<AdminAttendanceExportResponse> => {
    if (USE_MOCK) return runMock(() => mock.apiExportAdminAttendance(startDate, endDate));
    const qs = new URLSearchParams({ startDate, endDate });
    return http<AdminAttendanceExportResponse>(
      `/api/v1/admin/attendance/export?${qs.toString()}`
    );
  },

  getTeacherWfhPermissions: (): Promise<{
    globalAllowWfh: boolean;
    items: TeacherWfhPermission[];
  }> =>
    USE_MOCK
      ? runMock(() => mock.apiGetTeacherWfhPermissions())
      : http<{ globalAllowWfh: boolean; items: TeacherWfhPermission[] }>(
          '/api/v1/admin/attendance/wfh-permissions'
        ),

  updateTeacherWfhPermissions: (input: {
    scope: 'selected' | 'all';
    teacherIds?: string[];
    allowWfh: boolean;
  }): Promise<{ ok: boolean; updatedCount: number }> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateTeacherWfhPermissions(input))
      : http<{ ok: boolean; updatedCount: number }>(
          '/api/v1/admin/attendance/wfh-permissions/bulk',
          {
            method: 'POST',
            body: JSON.stringify(input),
          }
        ),

  getMyAttendance: (): Promise<TeacherAttendanceState> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyAttendance())
      : http<TeacherAttendanceState>('/api/v1/me/attendance'),

  punchInAttendance: (input: {
    mode: AttendanceMode;
    latitude?: number | null;
    longitude?: number | null;
    accuracy?: number | null;
    wfhNote?: string;
  }): Promise<TeacherAttendanceRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiPunchInAttendance(input))
      : http<TeacherAttendanceRecord>('/api/v1/me/attendance/punch-in', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  punchOutAttendance: (input: {
    latitude?: number | null;
    longitude?: number | null;
    accuracy?: number | null;
  }): Promise<TeacherAttendanceRecord> =>
    USE_MOCK
      ? runMock(() => mock.apiPunchOutAttendance(input))
      : http<TeacherAttendanceRecord>('/api/v1/me/attendance/punch-out', {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  // Student Fee Receipts & Admin Fee Management
  getOfficialFeeReceipt: (id: string) =>
    USE_MOCK
      ? runMock(() => mock.apiGetOfficialFeeReceipt(id))
      : http<{ receipt: StudentFeeReceipt; student: { name: string; rollNumber: string; semesterAtSubmission: number | null }; entries: PassbookEntry[] }>(
        `/api/v1/fees/receipts/${encodeURIComponent(id)}/official`
      ),

  getMyFees: (): Promise<StudentFeesResponse> =>
    USE_MOCK
      ? runMock(() => mock.apiGetMyFees())
      : http<StudentFeesResponse>('/api/v1/me/fees'),

  uploadFeeReceipt: async (input: {
    account: FeeAccount;
    submissionId?: string;
    paymentDate?: string;
    paidAmount: number;
    studentComment?: string;
    file: File;
  }): Promise<StudentFeeReceipt> => {
    if (USE_MOCK) return runMock(() => mock.apiUploadFeeReceipt(input));

    const bytes = new Uint8Array(await input.file.arrayBuffer());
    const safeFile = new File([bytes], input.file.name || 'fee-receipt', {
      type: input.file.type || 'application/octet-stream',
      lastModified: input.file.lastModified,
    });

    const form = new FormData();
    form.set('account', input.account);
    if (input.submissionId) form.set('submissionId', input.submissionId);
    if (input.paymentDate) form.set('paymentDate', input.paymentDate);
    form.set('paidAmount', String(input.paidAmount));
    if (input.studentComment?.trim()) form.set('studentComment', input.studentComment.trim());
    form.set('file', safeFile);

    try {
      return await http<StudentFeeReceipt>('/api/v1/me/fees', { method: 'POST', body: form });
    } catch (err) {
      if (!(err instanceof mock.ApiError) || err.code !== 'NETWORK_ERROR') {
        throw err;
      }
      // Retry via JSON base64 in case multipart/form-data streaming failed on mobile/proxy
      let bin = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }
      return http<StudentFeeReceipt>('/api/v1/me/fees', {
        method: 'POST',
        body: JSON.stringify({
          account: input.account,
          submissionId: input.submissionId,
          paymentDate: input.paymentDate,
          paidAmount: input.paidAmount,
          studentComment: input.studentComment?.trim() || undefined,
          fileName: safeFile.name,
          fileBase64: btoa(bin),
        }),
      });
    }
  },

  deleteMyFeeReceipt: (id: string): Promise<void> =>
    USE_MOCK
      ? runMock(() => mock.apiDeleteMyFeeReceipt(id))
      : http<void>(`/api/v1/me/fees/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  getPassbookRoster: (semester: number | 'ALL' = 'ALL', billingMonth?: string): Promise<PassbookStudent[]> => {
    const params = new URLSearchParams({ semester: String(semester) });
    if (billingMonth) params.set('billingMonth', billingMonth);
    return USE_MOCK ? runMock(() => mock.apiGetPassbookRoster(semester, billingMonth)) : http(`/api/v1/admin/passbooks?${params}`);
  },

  getStudentPassbook: (studentId: string): Promise<StudentPassbook> =>
    USE_MOCK ? runMock(() => mock.apiGetStudentPassbook(studentId)) : http(`/api/v1/admin/passbooks?studentId=${encodeURIComponent(studentId)}`),

  getPassbookReport: (semester: PassbookReportScope): Promise<StudentPassbook[]> =>
    USE_MOCK ? runMock(() => mock.apiGetPassbookReport(semester)) : http(`/api/v1/admin/passbooks/report?semester=${semester}`),

  logPdfDownload: (details: { document: string; studentId?: string; semester?: string | number; account?: string; count?: number }) =>
    USE_MOCK ? Promise.resolve() : http<{ ok: true }>('/api/v1/fees/pdf-download-log', {
      method: 'POST', body: JSON.stringify(details),
    }),

  postPassbookEntries: (posting: PassbookPosting): Promise<{ posted: number; selected: number; dayScholarSkipped?: number }> =>
    USE_MOCK ? runMock(() => mock.apiPostPassbookEntries(posting)) : http('/api/v1/admin/passbooks', { method: 'POST', body: JSON.stringify(posting) }),

  getPassbookPayments: (semester: number | 'ALL'): Promise<(StudentFeeReceipt & { studentName: string; rollNumber: string; semester: number; registrationNumber: string | null; phone: string })[]> =>
    USE_MOCK ? runMock(() => mock.apiGetPassbookPayments(semester))
      : http(`/api/v1/admin/passbooks/payments?semester=${semester}`),

  getStudentPaymentRecord: (studentId: string, range?: { from: string; to: string }) => {
    const params = new URLSearchParams({ studentId });
    if (range) {
      params.set('from', range.from);
      params.set('to', range.to);
    }
    return USE_MOCK
      ? runMock(() => mock.apiGetStudentPaymentRecord(studentId, range))
      : http<{ student: PassbookStudent; entries: PassbookEntry[];
          items: (StudentFeeReceipt & { semesterAtSubmission: number | null; recordDate: string })[] }>(
          `/api/v1/admin/passbooks/payment-record?${params}`);
  },

  getFeePaymentHistory: (query: string, semester: number | 'ALL', status: FeeReceiptStatus | 'ALL', page: number) => {
    const params = new URLSearchParams({ q: query, semester: String(semester), status, page: String(page) });
    return USE_MOCK ? runMock(() => mock.apiGetFeePaymentHistory(query, semester, status, page))
      : http<PaginatedResult<PaymentHistoryItem>>(`/api/v1/admin/passbooks/payment-history?${params}`);
  },

  getFeeReceiptProof: (id: string): Promise<Blob> => USE_MOCK
    ? runMock(() => mock.apiGetFeeReceiptProof(id))
    : httpBlob(`/api/v1/fees/receipts/${encodeURIComponent(id)}/file?download=1`),

  getPaymentRecordProof: (id: string) => USE_MOCK
    ? runMock(() => mock.apiGetFeeReceiptProof(id, true))
    : httpBlob(`/api/v1/fees/receipts/${encodeURIComponent(id)}/file`),

  assignHistoricalPassbookPayment: (receiptId: string, account: FeeAccount): Promise<{ ok: true }> =>
    USE_MOCK ? runMock(() => mock.apiAssignHistoricalPayment(receiptId, account)) : http('/api/v1/admin/passbooks/assign-payment', { method: 'POST', body: JSON.stringify({ receiptId, account }) }),

  getPassbookOverview: (): Promise<{ semesters: Array<{ semester: number; accounts: Record<FeeAccount, { due: number; received: number }> }> }> =>
    USE_MOCK ? runMock(() => mock.apiGetPassbookOverview()) : http('/api/v1/admin/passbooks/overview'),

  getReceiptNumberSettings: (): Promise<{ start: number; next: number }> =>
    USE_MOCK ? runMock(mock.apiGetReceiptNumberSettings) : http('/api/v1/admin/fees/receipt-number'),

  reviewFeeReceipt: (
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
  ): Promise<StudentFeeReceipt> =>
    USE_MOCK
      ? runMock(() => mock.apiReviewFeeReceipt(id, input))
      : http<StudentFeeReceipt>(`/api/v1/admin/fees/${encodeURIComponent(id)}/review`, {
          method: 'POST',
          body: JSON.stringify(input),
        }),

  updateReceiptNumberStart: (start: number): Promise<{ ok: boolean }> =>
    USE_MOCK
      ? runMock(() => mock.apiUpdateReceiptNumberStart(start))
      : http('/api/v1/admin/fees/receipt-number', { method: 'PUT', body: JSON.stringify({ start }) }),


};

