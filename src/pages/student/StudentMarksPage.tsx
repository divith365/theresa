import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { AppShell } from '../../components/layout/AppShell';
import { LatestNoticesWidget, NoticeBellButton } from '../../components/notices/LatestNoticesWidget';
import { StudentMarksMatrix } from '../../components/students/StudentMarksMatrix';
import { Badge } from '../../components/ui/Badge';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';

export function StudentMarksPage() {
  const [noticesOpen, setNoticesOpen] = useState(false);

  const modulesQuery = useModuleSettings();
  const notificationsEnabled = modulesQuery.data?.studentNotificationsEnabled ?? true;

  const query = useQuery({
    queryKey: queryKeys.myStudentMarks,
    queryFn: () => api.getMyStudentMarks(),
  });

  const data = query.data;

  return (
    <AppShell
      title="My Marks"
      subtitle={data ? `${data.student.rollNumber} · ${data.student.program} (Year ${data.student.year})` : 'BSc Nursing · 1st Year'}
      headerRight={
        notificationsEnabled ? (
          <NoticeBellButton open={noticesOpen} onToggle={() => setNoticesOpen((v) => !v)} />
        ) : undefined
      }
    >
      <div className="space-y-4">
        {notificationsEnabled && noticesOpen && (
          <LatestNoticesWidget onClose={() => setNoticesOpen(false)} />
        )}
        <CollegeBanner compact />
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={query.error instanceof ApiError ? query.error.message : 'Failed to load your marks.'}
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
            <div>
              <p className="text-sm font-bold text-slate-900">{data.student.name}</p>
              <p className="text-xs text-slate-500 tabular-nums">
                Roll No: {data.student.rollNumber}
                {data.student.registrationNumber ? ` · Reg: ${data.student.registrationNumber}` : ''}
              </p>
            </div>
            <Badge tone="teal">Read-Only · Max 75 / Subject</Badge>
          </div>

          <StudentMarksMatrix subjects={data.subjects} exams={data.exams} marks={data.marks} />

          <p className="text-xs text-slate-500">
            <span className="font-semibold">AB</span> indicates Absent. <span className="font-semibold">–</span> indicates marks not yet entered.
          </p>
        </div>
      ) : null}
      </div>
    </AppShell>
  );
}
