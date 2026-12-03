import { HttpError } from './types';

export interface AppModuleSettings {
  attendanceEnabled: boolean;
  leaveEnabled: boolean;
  allowWfh: boolean;
  notificationsEnabled: boolean;
}

export const SETTING_KEYS = {
  ATTENDANCE_ENABLED: 'teacher_attendance_enabled',
  LEAVE_ENABLED: 'teacher_leave_enabled',
  ALLOW_WFH: 'attendance_allow_wfh',
  NOTIFICATIONS_ENABLED: 'notifications_enabled',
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
    .prepare('SELECT key, value FROM app_settings WHERE key IN (?, ?, ?, ?)')
    .bind(
      SETTING_KEYS.ATTENDANCE_ENABLED,
      SETTING_KEYS.LEAVE_ENABLED,
      SETTING_KEYS.ALLOW_WFH,
      SETTING_KEYS.NOTIFICATIONS_ENABLED
    )
    .all<{ key: string; value: string }>();

  const map = new Map(rows.results.map((r) => [r.key, r.value]));
  const readBool = (key: string, fallback: boolean) => {
    const val = map.get(key);
    if (val === undefined) return fallback;
    return val === 'true' || val === '1';
  };

  return {
    attendanceEnabled: readBool(SETTING_KEYS.ATTENDANCE_ENABLED, true),
    leaveEnabled: readBool(SETTING_KEYS.LEAVE_ENABLED, true),
    allowWfh: readBool(SETTING_KEYS.ALLOW_WFH, true),
    notificationsEnabled: readBool(SETTING_KEYS.NOTIFICATIONS_ENABLED, true),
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

export function assertNotificationsEnabled(settings: AppModuleSettings): void {
  if (!settings.notificationsEnabled) {
    throw new HttpError(403, 'Notifications & notices module is currently disabled by admin.');
  }
}
