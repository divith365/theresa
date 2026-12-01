import { useNavigate } from 'react-router-dom';
import { Award, CalendarCheck, Clock, IndianRupee } from 'lucide-react';
import { CollegeBanner } from '../../components/common/CollegeBanner';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';

interface StudentPendingModulePageProps {
  module: 'attendance' | 'fee';
}

export function StudentPendingModulePage({ module }: StudentPendingModulePageProps) {
  const navigate = useNavigate();
  const isAttendance = module === 'attendance';

  return (
    <AppShell
      title={isAttendance ? 'Attendance' : 'Fee & Payments'}
      subtitle="BSc Nursing · Student Portal Preview"
    >
      <div className="space-y-4">
        <CollegeBanner compact />

        <div className="flex flex-col items-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-10 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
            {isAttendance ? (
              <CalendarCheck className="h-7 w-7" />
            ) : (
              <IndianRupee className="h-7 w-7" />
            )}
          </div>

          <div className="mt-4">
            <Badge tone="amber">
              <Clock className="h-3 w-3" />
              Implementation Pending
            </Badge>
          </div>

          <h2 className="mt-3 text-lg font-bold text-slate-900">
            {isAttendance ? 'Student Attendance Module' : 'Student Fee & Receipts Module'}
          </h2>
          <p className="mt-1.5 max-w-md text-sm leading-relaxed text-slate-600">
            {isAttendance
              ? 'Implementation pending. Subject-wise theory and clinical attendance logs will be available here in the next phase.'
              : 'Implementation pending. Tuition fee schedule, payment history, and downloadable receipts will be available here in the next phase.'}
          </p>

          <div className="mt-6">
            <Button
              variant="primary"
              leftIcon={<Award className="h-4 w-4" />}
              onClick={() => navigate('/student/marks')}
            >
              View My Marks
            </Button>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
