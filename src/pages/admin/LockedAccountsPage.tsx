import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LockOpen, ShieldCheck } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { LockedUserItem } from '../../types';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { formatIST } from '../../utils/date';
import { formatPhoneDisplay } from '../../utils/phone';

export function LockedAccountsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { data: moduleSettings } = useModuleSettings();
  const [selected, setSelected] = useState<{ item: LockedUserItem; action: 'UNLOCK' | 'RESET_PIN' } | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [bulkAction, setBulkAction] = useState<{ userType: 'TEACHER' | 'STUDENT'; action: 'LOCK' | 'UNLOCK' } | null>(null);

  const query = useQuery({
    queryKey: queryKeys.lockedUsers,
    queryFn: () => api.getLockedUsers(),
  });

  const handleConfirm = async () => {
    if (!selected) return;
    setBusy(true);
    try {
      if (selected.action === 'UNLOCK') {
        await api.unlockUser(selected.item.userId);
        showToast(`${selected.item.name} unlocked.`);
      } else {
        await api.resetUserPin(selected.item.userId);
        showToast(`PIN reset for ${selected.item.name}. They will set a new PIN on next login.`);
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.lockedUsers });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      setSelected(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkConfirm = async () => {
    if (!bulkAction) return;
    setBusy(true);
    try {
      const result = await api.bulkLockUsers(bulkAction.userType, bulkAction.action);
      const group = bulkAction.userType === 'TEACHER' ? 'teacher' : 'student';
      showToast(`${result.changed} ${group}${result.changed === 1 ? '' : 's'} ${bulkAction.action === 'LOCK' ? 'locked' : 'unlocked'}.`);
      void queryClient.invalidateQueries({ queryKey: queryKeys.lockedUsers });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      setBulkAction(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AppShell
      title="Locked Accounts"
      subtitle="Accounts locked after 3 failed PIN attempts"
      showBack
      backTo="/admin"
    >
      {moduleSettings?.accountLockControlsEnabled && <section className="mb-5 rounded-2xl border border-slate-200 bg-white p-4">
        <h2 className="text-sm font-bold text-slate-900">Bulk account controls</h2>
        <p className="mt-1 text-xs text-slate-500">Lock or unlock all active accounts in a group. Unlock also clears failed-attempt locks.</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(['TEACHER', 'STUDENT'] as const).map((userType) => {
            const label = userType === 'TEACHER' ? 'Teachers' : 'Students & parents';
            return <div key={userType} className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-sm font-medium text-slate-700">{label}</span>
              <Button size="sm" variant="outline" onClick={() => setBulkAction({ userType, action: 'LOCK' })}>Lock all</Button>
              <Button size="sm" variant="primary" onClick={() => setBulkAction({ userType, action: 'UNLOCK' })}>Unlock all</Button>
            </div>;
          })}
        </div>
      </section>}
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={query.error instanceof ApiError ? query.error.message : 'Failed to load locked accounts.'}
          onRetry={() => void query.refetch()}
        />
      ) : !query.data || query.data.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck className="h-6 w-6 text-emerald-600" />}
          title="No locked accounts"
          description="All teacher and student accounts are currently unlocked."
        />
      ) : (
        <div className="space-y-3">
          {query.data.map((item) => (
            <div
              key={item.userId}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-white p-4 sm:flex-row sm:items-center"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-slate-900">{item.name}</p>
                  <Badge tone="rose">{item.userType}</Badge>
                  {item.rollNumber && <Badge tone="slate">{item.rollNumber}</Badge>}
                </div>
                <p className="text-xs text-slate-600 tabular-nums">
                  Phone: {formatPhoneDisplay(item.phone)} · {item.failedAttempts} failed attempts
                </p>
                <p className="text-xs text-slate-400 tabular-nums">
                  Locked at: {formatIST(item.lockedAt)}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  leftIcon={<LockOpen className="h-4 w-4" />}
                  onClick={() => setSelected({ item, action: 'UNLOCK' })}
                >
                  Unlock
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  leftIcon={<KeyRound className="h-4 w-4" />}
                  aria-label={`Reset PIN for ${item.name}`} title="Reset PIN" className="max-sm:gap-0 max-sm:px-3"
                  onClick={() => setSelected({ item, action: 'RESET_PIN' })}
                >
                  <span className="hidden sm:inline">Reset PIN</span>
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <ConfirmDialog
        open={selected !== null}
        onClose={() => setSelected(null)}
        onConfirm={() => void handleConfirm()}
        loading={busy}
        variant="primary"
        title={selected?.action === 'UNLOCK' ? 'Unlock Account?' : 'Reset PIN & Unlock?'}
        description={
          selected?.action === 'UNLOCK'
            ? `Unlock ${selected?.item.name}? Their existing PIN will stay unchanged and failed attempts will reset to 0.`
            : `Clear ${selected?.item.name}'s PIN and unlock? They will set a new 6-digit PIN on next login.`
        }
        confirmLabel={selected?.action === 'UNLOCK' ? 'Unlock Account' : 'Reset PIN'}
      />
      <ConfirmDialog
        open={bulkAction !== null}
        onClose={() => setBulkAction(null)}
        onConfirm={() => void handleBulkConfirm()}
        loading={busy}
        variant={bulkAction?.action === 'LOCK' ? 'danger' : 'primary'}
        title={`${bulkAction?.action === 'LOCK' ? 'Lock' : 'Unlock'} all ${bulkAction?.userType === 'TEACHER' ? 'teachers' : 'students and parents'}?`}
        description={bulkAction?.action === 'LOCK'
          ? 'This blocks login for every active account in this group until an admin unlocks them.'
          : 'This unlocks every locked active account in this group, including accounts locked after failed PIN attempts.'}
        confirmLabel={bulkAction?.action === 'LOCK' ? 'Lock all' : 'Unlock all'}
      />
    </AppShell>
  );
}
