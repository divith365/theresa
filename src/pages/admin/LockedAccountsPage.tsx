import { useEffect, useId, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, LockOpen, ShieldCheck, UsersRound } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { LockedUserItem, RosterSecurityAction } from '../../types';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { refreshRosterSecurity, rosterSecurity } from '../../utils/rosterSecurity';
import { formatIST } from '../../utils/date';
import { formatPhoneDisplay } from '../../utils/phone';

export function LockedAccountsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { data: moduleSettings } = useModuleSettings();
  const [selected, setSelected] = useState<{ item: LockedUserItem; action: 'UNLOCK' | 'RESET_PIN' } | null>(
    null
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedAction, setSelectedAction] = useState<Exclude<RosterSecurityAction, 'LOCK'> | null>(null);
  const [busy, setBusy] = useState(false);
  const [groupActionsOpen, setGroupActionsOpen] = useState(false);
  const groupActionsRef = useRef<HTMLDivElement>(null);
  const groupActionsId = useId();
  const [bulkAction, setBulkAction] = useState<{ userType: 'TEACHER' | 'STUDENT'; action: 'LOCK' | 'UNLOCK' } | null>(null);

  useEffect(() => {
    if (!groupActionsOpen) return;
    const dismissOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !groupActionsRef.current?.contains(event.target)) {
        setGroupActionsOpen(false);
      }
    };
    const dismissOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setGroupActionsOpen(false);
      groupActionsRef.current?.querySelector('button')?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissOnEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissOnEscape);
    };
  }, [groupActionsOpen]);

  const query = useQuery({
    queryKey: queryKeys.lockedUsers,
    queryFn: () => api.getLockedUsers(),
  });

  const eligible = (query.data ?? []).filter((item) => item.userType === 'TEACHER' || item.userType === 'STUDENT');
  const selectedAccounts = eligible.filter((item) => selectedIds.includes(item.userId));
  const pageSelection = eligible.slice(0, 50);
  const allSelected = pageSelection.length > 0 && pageSelection.every((item) => selectedIds.includes(item.userId));

  async function applySelectedAction() {
    if (!selectedAction || !selectedAccounts.length || busy) return;
    setBusy(true);
    try {
      const { changed } = await api.updateRosterSecurity(
        selectedAccounts.map((item) => item.userId), selectedAction, true
      );
      refreshRosterSecurity(queryClient);
      showToast(changed
        ? `${changed} of ${selectedAccounts.length} accounts ${rosterSecurity[selectedAction].result}.`
        : 'The selected accounts are no longer locked.');
      setSelectedAction(null);
      setSelectedIds([]);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Action failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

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
      subtitle="Manual locks and failed PIN attempts"
      showBack
      backTo="/admin"
      headerRight={moduleSettings?.accountLockControlsEnabled && (
        <div ref={groupActionsRef} className="relative">
          <Button size="sm" variant="outline" disabled={busy}
            aria-label="Group account actions" aria-expanded={groupActionsOpen} aria-controls={groupActionsOpen ? groupActionsId : undefined} title="Group account actions"
            className="max-sm:gap-0 max-sm:px-2.5" leftIcon={<UsersRound aria-hidden="true" className="h-4 w-4" />}
            onClick={() => setGroupActionsOpen((open) => !open)}>
            <span className="hidden sm:inline">Group Actions</span>
          </Button>
          {groupActionsOpen && (
            <div id={groupActionsId} className="absolute right-0 top-full z-30 mt-1 w-60 divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
              {(['TEACHER', 'STUDENT'] as const).map((userType) => (
                <div key={userType} className="px-2 py-1.5">
                  <p className="px-1.5 text-xs font-semibold text-slate-600">
                    {userType === 'TEACHER' ? 'Teachers' : 'Students & parents'}
                  </p>
                  <div className="mt-1 grid grid-cols-2 gap-1.5">
                    <Button type="button" size="sm" variant="outline"
                      className="gap-1.5 whitespace-nowrap px-2 text-rose-700"
                      aria-label={`Lock all ${userType === 'TEACHER' ? 'teachers' : 'students and parents'}`} title="Lock all"
                      leftIcon={<Lock aria-hidden="true" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setGroupActionsOpen(false);
                        setBulkAction({ userType, action: 'LOCK' });
                      }}>
                      All
                    </Button>
                    <Button type="button" size="sm" variant="primary"
                      className="gap-1.5 whitespace-nowrap px-2"
                      aria-label={`Unlock all ${userType === 'TEACHER' ? 'teachers' : 'students and parents'}`} title="Unlock all"
                      leftIcon={<LockOpen aria-hidden="true" className="h-3.5 w-3.5" />}
                      onClick={() => {
                        setGroupActionsOpen(false);
                        setBulkAction({ userType, action: 'UNLOCK' });
                      }}>
                      All
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    >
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
        <div className="space-y-2">
          {eligible.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex min-h-9 shrink-0 items-center gap-2 text-xs text-slate-700">
                <input type="checkbox" aria-label="Select locked student and teacher accounts" checked={allSelected}
                  disabled={busy} onChange={(event) => setSelectedIds(event.target.checked ? pageSelection.map((item) => item.userId) : [])} />
                {selectedAccounts.length ? `${selectedAccounts.length} selected` : eligible.length > 50 ? 'Select first 50' : 'Select all'}
              </label>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" disabled={busy || !selectedAccounts.length} title="Unlock selected"
                  aria-label="Unlock selected accounts" className="max-sm:gap-0 max-sm:px-2.5"
                  leftIcon={<LockOpen aria-hidden="true" className="h-4 w-4" />} onClick={() => setSelectedAction('UNLOCK')}>
                  <span className="hidden sm:inline">Unlock Selected</span>
                </Button>
                <Button size="sm" variant="outline" disabled={busy || !selectedAccounts.length} title="Reset PIN and unlock selected"
                  aria-label="Reset PIN and unlock selected accounts" className="max-sm:gap-0 max-sm:px-2.5"
                  leftIcon={<KeyRound aria-hidden="true" className="h-4 w-4" />} onClick={() => setSelectedAction('RESET_PIN')}>
                  <span className="hidden sm:inline">Reset PIN &amp; Unlock</span>
                </Button>
              </div>
            </div>
          )}
          {query.data.map((item) => (
            <div
              key={item.userId}
              className="flex flex-col justify-between gap-3 rounded-2xl border border-rose-200 bg-white p-4 sm:flex-row sm:items-center"
            >
              <div className="flex min-w-0 items-start gap-2">
                {item.userType !== 'ADMIN' && <input type="checkbox" aria-label={`Select ${item.name}`}
                  className="mt-1 shrink-0" checked={selectedIds.includes(item.userId)}
                  disabled={busy || (selectedAccounts.length >= 50 && !selectedIds.includes(item.userId))}
                  onChange={(event) => setSelectedIds((ids) => event.target.checked
                    ? [...ids, item.userId] : ids.filter((id) => id !== item.userId))} />}
                <div className="min-w-0 space-y-1">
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
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  leftIcon={<LockOpen className="h-4 w-4" />}
                  aria-label={`Unlock ${item.name}`} title="Unlock" className="max-sm:gap-0 max-sm:px-3"
                  onClick={() => setSelected({ item, action: 'UNLOCK' })}
                >
                  <span className="hidden sm:inline">Unlock</span>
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
        open={selectedAction !== null}
        onClose={() => setSelectedAction(null)}
        onConfirm={() => void applySelectedAction()}
        loading={busy}
        variant={selectedAction === 'RESET_PIN' ? 'danger' : 'primary'}
        title={`${selectedAction === 'RESET_PIN' ? 'Reset PIN & Unlock' : 'Unlock'} (${selectedAccounts.length})?`}
        description={selectedAction ? rosterSecurity[selectedAction].description : ''}
        confirmLabel={selectedAction === 'RESET_PIN' ? 'Reset PIN & Unlock' : 'Unlock Selected'}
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
