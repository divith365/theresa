import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export const queryKeys = {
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
};

export function useExamsAndSubjects(year = 1) {
  return useQuery({
    queryKey: queryKeys.examsAndSubjects(year),
    queryFn: () => api.getExamsAndSubjects(year),
    staleTime: 5 * 60 * 1000,
  });
}
