import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { greetingDateInIST } from '../../shared/scheduledGreetings';
import { api } from './client';
import type { ModuleSettings, UserType } from '../types';

export const queryKeys = {
  scheduledGreetings: ['scheduled-greetings'] as const,
  adminStats: ['admin', 'stats'] as const,
  lockedUsers: ['admin', 'locked'] as const,
  roles: ['admin', 'roles'] as const,
  teachers: (params?: Record<string, unknown>) => ['teachers', params ?? {}] as const,
  teacher: (id: string) => ['teacher', id] as const,
  students: (params?: Record<string, unknown>) => ['students', params ?? {}] as const,
  student: (id: string) => ['student', id] as const,
  globalSearch: (q: string, page: number) => ['search', q, page] as const,
  examsAndSubjects: (year: number) => ['meta', year] as const,
  marksGrid: (year: number, examId: string) => ['marks', year, examId] as const,
  myTeacherProfile: ['me', 'teacher'] as const,
  myStudentProfile: ['me', 'student'] as const,
  myStudentMarks: ['me', 'marks'] as const,
  uploadLogs: (filters?: Record<string, unknown>) => ['logs', 'uploads', filters ?? {}] as const,
  marksChangeLogs: (filters?: Record<string, unknown>) => ['logs', 'marks-changes', filters ?? {}] as const,
  loginLogs: (filters?: Record<string, unknown>) => ['logs', 'logins', filters ?? {}] as const,
  adminActionLogs: ['logs', 'admin-actions'] as const,
  studentActivityLogs: (filters?: Record<string, unknown>) =>
    ['logs', 'student-activity', filters ?? {}] as const,
  notices: (params?: Record<string, unknown>) => ['notices', 'list', params ?? {}] as const,
  notice: (id: string) => ['notices', 'detail', id] as const,
  noticeReads: (id: string) => ['notices', 'reads', id] as const,
  unreadNoticeCount: ['notices', 'unread-count'] as const,
  myLeaves: ['leaves', 'me'] as const,
  todayLeaves: ['leaves', 'today'] as const,
  adminLeaves: (status?: string) => ['leaves', 'admin', status ?? 'ALL'] as const,
  adminLeaveAllocations: ['leaves', 'admin', 'allocations'] as const,
  leaveHolidays: (year?: number) => ['leaves', 'holidays', year ?? 'current'] as const,
  moduleSettings: ['settings', 'modules'] as const,
  myAttendance: ['attendance', 'me'] as const,
  adminAttendance: (date?: string) => ['attendance', 'admin', date ?? 'today'] as const,
  adminAttendanceLocations: ['attendance', 'admin', 'locations'] as const,
  adminWfhPermissions: ['attendance', 'admin', 'wfh-permissions'] as const,
  myFees: ['fees', 'me'] as const,
};

export function useExamsAndSubjects(year = 1, enabled = true) {
  return useQuery({
    queryKey: queryKeys.examsAndSubjects(year),
    queryFn: () => api.getExamsAndSubjects(year),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

export function useDashboardGreetings(userId?: string) {
  const [day, setDay] = useState(greetingDateInIST);

  useEffect(() => {
    const midnight = Date.parse(`${day}T00:00:00+05:30`) + 86_400_000;
    const timer = window.setTimeout(() => setDay(greetingDateInIST()), Math.max(100, midnight - Date.now()));
    return () => window.clearTimeout(timer);
  }, [day]);

  return useQuery({
    queryKey: [...queryKeys.scheduledGreetings, 'dashboard', userId, day],
    queryFn: api.getDashboardGreetings,
    enabled: Boolean(userId),
  });
}

export function useModuleSettings(enabled = true) {
  return useQuery({
    queryKey: queryKeys.moduleSettings,
    queryFn: () => api.getModuleSettings(),
    enabled,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: 'always',
  });
}

export function isNotificationsEnabledForRole(
  settings: ModuleSettings | undefined,
  userType?: UserType
): boolean {
  if (!settings) return true;
  if (userType === 'TEACHER') return settings.teacherNotificationsEnabled;
  if (userType === 'STUDENT') return settings.studentNotificationsEnabled;
  return settings.teacherNotificationsEnabled || settings.studentNotificationsEnabled;
}

export function useUnreadNoticeCount(enabled = true) {
  const query = useQuery({
    queryKey: queryKeys.unreadNoticeCount,
    queryFn: () => api.getUnreadNoticeCount(),
    enabled,
    refetchInterval: 60 * 1000,
    staleTime: 15 * 1000,
  });

  const unreadCount = enabled ? (query.data?.unreadCount ?? 0) : 0;

  useEffect(() => {
    const nav = navigator as Navigator & {
      setAppBadge?: (count?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (!enabled) {
      nav.clearAppBadge?.().catch(() => {});
      return;
    }
    if (unreadCount > 0) {
      nav.setAppBadge?.(unreadCount).catch(() => {});
    } else {
      nav.clearAppBadge?.().catch(() => {});
    }
  }, [enabled, unreadCount]);

  return { ...query, unreadCount };
}
