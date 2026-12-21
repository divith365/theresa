import { HttpError, type UserType } from './types';

export type ModuleFeatureKey =
  | 'attendanceEnabled' | 'leaveEnabled' | 'allowWfh' | 'teacherNotificationsEnabled'
  | 'studentAttendanceEnabled' | 'feeManagementEnabled' | 'studentFeeEnabled'
  | 'studentNotificationsEnabled' | 'accountLockControlsEnabled' | 'marksEnabled' | 'teacherRoleLabelsEnabled';

export interface AppModuleSettings {
  attendanceEnabled: boolean;
  leaveEnabled: boolean;
  allowWfh: boolean;
  teacherNotificationsEnabled: boolean;
  teacherRoleLabelsEnabled: boolean;
  studentAttendanceEnabled: boolean;
  feeManagementEnabled: boolean;
  studentFeeEnabled: boolean;
  studentNotificationsEnabled: boolean;
  accountLockControlsEnabled: boolean;
  marksEnabled: boolean;
  activeSemesters: number[];
  featureEntitlements: Record<ModuleFeatureKey, boolean>;
}

export const SETTING_KEYS = {
  ATTENDANCE_ENABLED: 'teacher_attendance_enabled',
  LEAVE_ENABLED: 'teacher_leave_enabled',
  ALLOW_WFH: 'attendance_allow_wfh',
  LEGACY_NOTIFICATIONS_ENABLED: 'notifications_enabled',
  TEACHER_NOTIFICATIONS_ENABLED: 'teacher_notifications_enabled',
  TEACHER_ROLE_LABELS_ENABLED: 'teacher_role_labels_enabled',
  STUDENT_ATTENDANCE_ENABLED: 'student_attendance_enabled',
  FEE_MANAGEMENT_ENABLED: 'fee_management_enabled',
  STUDENT_FEE_ENABLED: 'student_fee_enabled',
  STUDENT_NOTIFICATIONS_ENABLED: 'student_notifications_enabled',
  ACCOUNT_LOCK_CONTROLS_ENABLED: 'account_lock_controls_enabled',
  MARKS_ENABLED: 'marks_enabled',
  WEEKLY_OFF_DAYS: 'weekly_off_days',
} as const;

export const FEATURE_SETTING_KEYS: Record<ModuleFeatureKey, string> = {
  attendanceEnabled: SETTING_KEYS.ATTENDANCE_ENABLED,
  leaveEnabled: SETTING_KEYS.LEAVE_ENABLED,
  allowWfh: SETTING_KEYS.ALLOW_WFH,
  teacherNotificationsEnabled: SETTING_KEYS.TEACHER_NOTIFICATIONS_ENABLED,
  teacherRoleLabelsEnabled: SETTING_KEYS.TEACHER_ROLE_LABELS_ENABLED,
  studentAttendanceEnabled: SETTING_KEYS.STUDENT_ATTENDANCE_ENABLED,
  feeManagementEnabled: SETTING_KEYS.FEE_MANAGEMENT_ENABLED,
  studentFeeEnabled: SETTING_KEYS.STUDENT_FEE_ENABLED,
  studentNotificationsEnabled: SETTING_KEYS.STUDENT_NOTIFICATIONS_ENABLED,
  accountLockControlsEnabled: SETTING_KEYS.ACCOUNT_LOCK_CONTROLS_ENABLED,
  marksEnabled: SETTING_KEYS.MARKS_ENABLED,
};
export const ENTITLEMENT_SETTING_KEYS: Record<ModuleFeatureKey, string> = Object.fromEntries(
  Object.entries(FEATURE_SETTING_KEYS).map(([feature, setting]) => [feature, `entitlement_${setting}`])
) as Record<ModuleFeatureKey, string>;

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
  const rows = await db.prepare('SELECT key, value FROM app_settings').all<{ key: string; value: string }>();

  const map = new Map(rows.results.map((r) => [r.key, r.value]));
  const readBool = (key: string, fallback: boolean) => {
    const val = map.get(key);
    if (val === undefined) return fallback;
    return val === 'true' || val === '1';
  };

  const legacyNotifications = readBool(SETTING_KEYS.LEGACY_NOTIFICATIONS_ENABLED, true);
  const featureEntitlements = Object.fromEntries(
    Object.entries(ENTITLEMENT_SETTING_KEYS).map(([feature, key]) => [
      feature,
      readBool(key, feature !== 'accountLockControlsEnabled'),
    ])
  ) as Record<ModuleFeatureKey, boolean>;
  const enabled = (feature: ModuleFeatureKey, key: string, fallback: boolean) =>
    readBool(key, fallback) && featureEntitlements[feature];
  let activeSemesters = Array.from({ length: 8 }, (_, index) => index + 1);
  try {
    const configured = JSON.parse(map.get('active_semesters') ?? 'null');
    if (Array.isArray(configured)) {
      const valid = [...new Set(configured.filter((value): value is number => Number.isInteger(value) && value >= 1 && value <= 8))].sort((a, b) => a - b);
      if (valid.length) activeSemesters = valid;
    }
  } catch { /* Use all semesters if the saved setting is malformed. */ }

  return {
    attendanceEnabled: enabled('attendanceEnabled', SETTING_KEYS.ATTENDANCE_ENABLED, true),
    leaveEnabled: enabled('leaveEnabled', SETTING_KEYS.LEAVE_ENABLED, true),
    allowWfh: enabled('allowWfh', SETTING_KEYS.ALLOW_WFH, true),
    teacherNotificationsEnabled: enabled('teacherNotificationsEnabled', SETTING_KEYS.TEACHER_NOTIFICATIONS_ENABLED, legacyNotifications),
    teacherRoleLabelsEnabled: enabled('teacherRoleLabelsEnabled', SETTING_KEYS.TEACHER_ROLE_LABELS_ENABLED, true),
    studentAttendanceEnabled: enabled('studentAttendanceEnabled', SETTING_KEYS.STUDENT_ATTENDANCE_ENABLED, true),
    feeManagementEnabled: enabled('feeManagementEnabled', SETTING_KEYS.FEE_MANAGEMENT_ENABLED, true),
    studentFeeEnabled: enabled('studentFeeEnabled', SETTING_KEYS.STUDENT_FEE_ENABLED, true),
    studentNotificationsEnabled: enabled('studentNotificationsEnabled', SETTING_KEYS.STUDENT_NOTIFICATIONS_ENABLED, legacyNotifications),
    accountLockControlsEnabled: enabled('accountLockControlsEnabled', SETTING_KEYS.ACCOUNT_LOCK_CONTROLS_ENABLED, false),
    marksEnabled: enabled('marksEnabled', SETTING_KEYS.MARKS_ENABLED, true),
    activeSemesters,
    featureEntitlements,
  };
}

export async function assertTeacherRoleLabelsEnabled(db: D1Database): Promise<void> {
  if (!(await getAppModuleSettings(db)).teacherRoleLabelsEnabled) {
    throw new HttpError(403, 'Teacher role management is currently disabled.');
  }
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
