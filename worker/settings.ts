import { HttpError, type UserType } from './types';

export interface AppModuleSettings {
  attendanceEnabled: boolean;
  leaveEnabled: boolean;
  allowWfh: boolean;
  teacherNotificationsEnabled: boolean;
  studentAttendanceEnabled: boolean;
  feeManagementEnabled: boolean;
  studentFeeEnabled: boolean;
  studentNotificationsEnabled: boolean;
  accountLockControlsEnabled: boolean;
}

export const SETTING_KEYS = {
  ATTENDANCE_ENABLED: 'teacher_attendance_enabled',
  LEAVE_ENABLED: 'teacher_leave_enabled',
  ALLOW_WFH: 'attendance_allow_wfh',
  LEGACY_NOTIFICATIONS_ENABLED: 'notifications_enabled',
  TEACHER_NOTIFICATIONS_ENABLED: 'teacher_notifications_enabled',
  STUDENT_ATTENDANCE_ENABLED: 'student_attendance_enabled',
  FEE_MANAGEMENT_ENABLED: 'fee_management_enabled',
  STUDENT_FEE_ENABLED: 'student_fee_enabled',
  STUDENT_NOTIFICATIONS_ENABLED: 'student_notifications_enabled',
  ACCOUNT_LOCK_CONTROLS_ENABLED: 'account_lock_controls_enabled',
  WEEKLY_OFF_DAYS: 'weekly_off_days',
} as const;

export async function getWeeklyOffDays(db: D1Database): Promise<number[]> {
  const row = await db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .bind(SETTING_KEYS.WEEKLY_OFF_DAYS)
    .first<{ value: string }>();
  if (!row) return [0]; // Default: Sunday
  const parsed = row.value
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  return Array.from(new Set(parsed)).sort((a, b) => a - b);
}

export async function getAppModuleSettings(db: D1Database): Promise<AppModuleSettings> {
  const rows = await db
    .prepare('SELECT key, value FROM app_settings WHERE key IN (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(
      SETTING_KEYS.ATTENDANCE_ENABLED,
      SETTING_KEYS.LEAVE_ENABLED,
      SETTING_KEYS.ALLOW_WFH,
      SETTING_KEYS.LEGACY_NOTIFICATIONS_ENABLED,
      SETTING_KEYS.TEACHER_NOTIFICATIONS_ENABLED,
      SETTING_KEYS.STUDENT_ATTENDANCE_ENABLED,
      SETTING_KEYS.FEE_MANAGEMENT_ENABLED,
      SETTING_KEYS.STUDENT_FEE_ENABLED,
      SETTING_KEYS.STUDENT_NOTIFICATIONS_ENABLED,
      SETTING_KEYS.ACCOUNT_LOCK_CONTROLS_ENABLED
    )
    .all<{ key: string; value: string }>();

  const map = new Map(rows.results.map((r) => [r.key, r.value]));
  const readBool = (key: string, fallback: boolean) => {
    const val = map.get(key);
    if (val === undefined) return fallback;
    return val === 'true' || val === '1';
  };

  const legacyNotifications = readBool(SETTING_KEYS.LEGACY_NOTIFICATIONS_ENABLED, true);

  return {
    attendanceEnabled: readBool(SETTING_KEYS.ATTENDANCE_ENABLED, true),
    leaveEnabled: readBool(SETTING_KEYS.LEAVE_ENABLED, true),
    allowWfh: readBool(SETTING_KEYS.ALLOW_WFH, true),
    teacherNotificationsEnabled: readBool(
      SETTING_KEYS.TEACHER_NOTIFICATIONS_ENABLED,
      legacyNotifications
    ),
    studentAttendanceEnabled: readBool(SETTING_KEYS.STUDENT_ATTENDANCE_ENABLED, true),
    feeManagementEnabled: readBool(SETTING_KEYS.FEE_MANAGEMENT_ENABLED, true),
    studentFeeEnabled: readBool(SETTING_KEYS.STUDENT_FEE_ENABLED, true),
    studentNotificationsEnabled: readBool(
      SETTING_KEYS.STUDENT_NOTIFICATIONS_ENABLED,
      legacyNotifications
    ),
    accountLockControlsEnabled: readBool(SETTING_KEYS.ACCOUNT_LOCK_CONTROLS_ENABLED, false),
  };
}

export async function upsertAppSetting(
  db: D1Database,
  key: string,
  value: string,
  updatedBy: string
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`
    )
    .bind(key, value, now, updatedBy)
    .run();
}

export function assertLeaveEnabled(settings: AppModuleSettings): void {
  if (!settings.leaveEnabled) {
    throw new HttpError(403, 'Teacher leave module is currently disabled by admin.');
  }
}

export function assertAttendanceEnabled(settings: AppModuleSettings): void {
  if (!settings.attendanceEnabled) {
    throw new HttpError(403, 'Teacher attendance module is currently disabled by admin.');
  }
}

export function isNotificationsEnabledForRole(
  settings: AppModuleSettings,
  userType: UserType
): boolean {
  if (userType === 'TEACHER') return settings.teacherNotificationsEnabled;
  if (userType === 'STUDENT') return settings.studentNotificationsEnabled;
  return settings.teacherNotificationsEnabled || settings.studentNotificationsEnabled;
}

export function assertNotificationsEnabledForRole(
  settings: AppModuleSettings,
  userType: UserType
): void {
  if (!isNotificationsEnabledForRole(settings, userType)) {
    throw new HttpError(403, 'Notifications & notices module is currently disabled by admin.');
  }
}

export function assertFeeAccess(settings: AppModuleSettings, role: UserType): void {
  if (!settings.feeManagementEnabled) {
    throw new HttpError(403, 'Fee management is currently disabled by admin.');
  }
  if (role === 'STUDENT' && !settings.studentFeeEnabled) {
    throw new HttpError(403, 'Student fee module is currently disabled by admin.');
  }
}
