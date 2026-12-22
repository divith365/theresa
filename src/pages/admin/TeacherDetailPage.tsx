import { ProfilePhotoUpload } from '../../components/common/ProfilePhotoUpload';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, KeyRound, LockOpen, Mail, Phone, UserMinus } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { AppShell } from '../../components/layout/AppShell';
import { TeacherFormModal } from '../../components/teachers/TeacherFormModal';
import { Badge, StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { formatDateDMY, formatIST } from '../../utils/date';
import { formatPhoneDisplay } from '../../utils/phone';

export function TeacherDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { data: moduleSettings } = useModuleSettings();

  const [editOpen, setEditOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<'RESET_PIN' | 'UNLOCK' | 'LOCK' | 'DELETE' | null>(null);
  const [actionLoading, setActionLoading] = useState(false);

  const query = useQuery({
    queryKey: queryKeys.teacher(id),
    queryFn: () => api.getTeacherById(id),
    enabled: Boolean(id),
  });

  const teacher = query.data;

  const handleConfirm = async () => {
    if (!teacher || !confirmAction) return;
    setActionLoading(true);
    try {
      if (confirmAction === 'RESET_PIN') {
        await api.resetUserPin(teacher.userId);
        showToast('PIN cleared. Teacher will set a new PIN on next login.');
      } else if (confirmAction === 'UNLOCK') {
        await api.unlockUser(teacher.userId);
        showToast('Teacher account unlocked.');
      } else if (confirmAction === 'LOCK') {
        await api.lockUser(teacher.userId);
        showToast('Teacher account locked.');
      } else if (confirmAction === 'DELETE') {
        await api.deleteTeacher(teacher.id);
        showToast('Teacher deactivated.');
        void queryClient.invalidateQueries({ queryKey: ['teachers'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
        navigate('/admin/teachers', { replace: true });
        return;
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.teacher(id) });
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.lockedUsers });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      setConfirmAction(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <AppShell
      title={teacher?.name ?? 'Teacher Profile'}
      subtitle="Teacher account management"
      showBack
      backTo="/admin/teachers"
      headerRight={
        teacher ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Edit3 className="h-4 w-4" />}
            onClick={() => setEditOpen(true)}
          >
            Edit
          </Button>
        ) : undefined
      }
    >
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={query.error instanceof ApiError ? query.error.message : 'Teacher not found.'}
          onRetry={() => void query.refetch()}
        />
      ) : teacher ? (
        <div className="space-y-4">
          {/* Header Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-3 sm:p-5">
            <div className="flex items-start gap-2.5 sm:gap-4">
              <ProfilePhotoUpload kind="teacher" id={teacher.id} name={teacher.name} photoUrl={teacher.photoUrl}
                compact onSaved={() => {
                  void queryClient.invalidateQueries({ queryKey: queryKeys.teacher(id) });
                  void queryClient.invalidateQueries({ queryKey: ['teachers'] });
                }} />

              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="break-words text-base font-bold text-slate-900 sm:text-lg">{teacher.name}</h2>
                  <StatusBadge status={teacher.status} />
                  {teacher.roleLabelName && <Badge tone="teal">{teacher.roleLabelName}</Badge>}
                </div>
                <p className="flex items-center gap-1.5 break-all text-xs text-slate-600 sm:text-sm tabular-nums">
                  <Phone className="h-4 w-4 shrink-0 text-slate-400" />
                  {formatPhoneDisplay(teacher.phone)}
                </p>
                {teacher.email && (
                  <p className="flex items-center gap-1.5 break-all text-xs text-slate-600 sm:text-sm">
                    <Mail className="h-4 w-4 text-slate-400" />
                    {teacher.email}
                  </p>
                )}
                {teacher.emergencyContact && (
                  <p className="flex items-center gap-1.5 break-all text-xs text-slate-600 sm:text-sm">
                    <Phone className="h-4 w-4 text-slate-400" />
                    Emergency: <a className="underline" href={`tel:${teacher.emergencyContact}`}>{formatPhoneDisplay(teacher.emergencyContact)}</a>
                  </p>
                )}
                <dl className="grid grid-cols-2 gap-2 border-t border-slate-100 pt-2 text-xs sm:gap-4 sm:text-sm">
                  <div>
                    <dt className="text-xs font-medium text-slate-500">Designation</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-900">{teacher.designation || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500">Date of Joining</dt>
                    <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">{formatDateDMY(teacher.joiningDate)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500">Qualification</dt>
                    <dd className="mt-0.5 break-words font-medium text-slate-900">
                      {teacher.qualification || 'Not provided'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs font-medium text-slate-500">Last Updated</dt>
                    <dd className="mt-0.5 font-medium text-slate-900 tabular-nums">
                      {formatIST(teacher.updatedAt)}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>

          {/* Admin Account Actions */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5">
            <h3 className="text-sm font-bold text-slate-900">Account Controls</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Resetting a PIN requires the teacher to set a new 6-digit PIN on next login.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {teacher.status === 'LOCKED' && (
                <Button
                  variant="primary"
                  leftIcon={<LockOpen className="h-4 w-4" />}
                  onClick={() => setConfirmAction('UNLOCK')}
                >
                  Unlock Account
                </Button>
              )}
              {moduleSettings?.accountLockControlsEnabled && teacher.status !== 'LOCKED' && (
                <Button variant="outline" onClick={() => setConfirmAction('LOCK')}>Lock Account</Button>
              )}
              <Button
                variant="outline"
                leftIcon={<KeyRound className="h-4 w-4" />}
                aria-label="Reset PIN" title="Reset PIN" className="max-sm:gap-0 max-sm:px-3"
                onClick={() => setConfirmAction('RESET_PIN')}
              >
                <span className="hidden sm:inline">Reset PIN</span>
              </Button>
              <Button
                variant="danger"
                leftIcon={<UserMinus className="h-4 w-4" />}
                aria-label="Deactivate Teacher" title="Deactivate Teacher" className="max-sm:gap-0 max-sm:px-3"
                onClick={() => setConfirmAction('DELETE')}
              >
                <span className="hidden sm:inline">Deactivate Teacher</span>
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      <TeacherFormModal open={editOpen} onClose={() => setEditOpen(false)} teacher={teacher} />

      <ConfirmDialog
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => void handleConfirm()}
        loading={actionLoading}
        variant={confirmAction === 'DELETE' ? 'danger' : 'primary'}
        title={
          confirmAction === 'RESET_PIN'
            ? 'Reset Teacher PIN?'
            : confirmAction === 'UNLOCK'
              ? 'Unlock Teacher Account?'
              : confirmAction === 'LOCK'
                ? 'Lock Teacher Account?'
              : 'Deactivate Teacher?'
        }
        description={
          confirmAction === 'RESET_PIN'
            ? `This will clear ${teacher?.name}'s existing PIN and require them to set a new 6-digit PIN on next login.`
            : confirmAction === 'UNLOCK'
              ? `Unlock ${teacher?.name}'s account and reset failed login attempts? Their existing PIN will remain unchanged.`
              : confirmAction === 'LOCK'
                ? `Lock ${teacher?.name}'s account? They will lose access until an admin unlocks it.`
              : `Deactivate ${teacher?.name}? They will immediately lose access and cannot log in.`
        }
        confirmLabel={
          confirmAction === 'RESET_PIN'
            ? 'Reset PIN'
            : confirmAction === 'UNLOCK'
              ? 'Unlock'
              : confirmAction === 'LOCK'
                ? 'Lock Account'
              : 'Deactivate'
        }
      />
    </AppShell>
  );
}
