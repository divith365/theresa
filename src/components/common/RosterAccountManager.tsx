import { Trash2, UserMinus } from 'lucide-react';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { RosterAccount, RosterAccountAction, RosterUserType } from '../../types';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { Pagination } from '../ui/States';

export function RosterAccountManager({ userType, onClose }: { userType: RosterUserType; onClose: () => void }) {
  const [inactive, setInactive] = useState(false);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{ action: RosterAccountAction | 'MOVE_SEMESTER'; accounts: RosterAccount[] } | null>(null);
  const [destinationSemester, setDestinationSemester] = useState<number | null>(null);
  const [roleSelection, setRoleSelection] = useState('');
  const [assigningRole, setAssigningRole] = useState(false);
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [error, setError] = useState('');
  const { showToast } = useToast();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ['roster-accounts', userType, inactive, q, page],
    queryFn: () => api.getRosterAccounts(userType, inactive, q, page),
  });
  const semesters = useModuleSettings(userType === 'STUDENT' && !inactive);
  const roles = useQuery({ queryKey: queryKeys.roles, queryFn: api.getRoles,
    enabled: userType === 'TEACHER' && !inactive, staleTime: 5 * 60 * 1000 });
  const accounts = query.data?.items ?? [];
  const chosen = accounts.filter((account) => selected.includes(account.id));
  const plural = userType === 'STUDENT' ? 'students' : 'teachers';

  function confirm(action: RosterAccountAction | 'MOVE_SEMESTER', accountsToChange: RosterAccount[]) {
    setError('');
    setConfirmation({ action, accounts: accountsToChange });
  }

  async function applyAction() {
    if (!confirmation || busy) return;
    setBusy(true);
    setError('');
    setProcessed(0);
    const { action, accounts: targets } = confirmation;
    if (action === 'MOVE_SEMESTER') {
      try {
        if (destinationSemester === null) throw new Error('Choose a destination semester.');
        const result = await api.moveRosterStudents(targets.map((account) => account.id), destinationSemester);
        for (const key of ['roster-accounts', 'students', 'student', 'search', 'marks', 'fees', 'logs']) {
          void client.invalidateQueries({ queryKey: [key] });
        }
        showToast(result.changed
          ? `Moved ${result.changed} students to Semester ${destinationSemester}.`
          : 'The selected students are already in that semester.');
        setConfirmation(null);
        setSelected([]);
        setDestinationSemester(null);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not move the selected students.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const batches = action === 'DEACTIVATE' ? [targets] : targets.map((account) => [account]);
    const failed: RosterAccount[] = [];
    let firstError = '';
    let changed = 0;
    let pendingFiles: number | null | undefined;
    try {
      for (const batch of batches) {
        try {
          const result = await api.updateRosterAccounts(userType, action, batch.map((account) => account.id));
          changed += result.changed;
          pendingFiles = result.pendingFiles ?? pendingFiles;
        } catch (cause) {
          failed.push(...batch);
          if (!firstError) firstError = cause instanceof Error ? cause.message : 'Could not update the selected accounts.';
        }
        setProcessed((count) => count + batch.length);
      }
      const verb = action === 'DEACTIVATE' ? 'Deactivated' : action === 'REACTIVATE' ? 'Reactivated' : 'Permanently deleted';
      const resultText = `${verb} ${changed} of ${targets.length} selected.`;
      if (changed || !failed.length) showToast(pendingFiles ? `${resultText} File cleanup is pending.` : resultText);
      for (const key of ['roster-accounts', 'students', 'student', 'teachers', 'teacher', 'search', 'marks', 'fees', 'admin', 'logs']) {
        void client.invalidateQueries({ queryKey: [key] });
      }
      setConfirmation(failed.length ? { action, accounts: failed } : null);
      setSelected(failed.map((account) => account.id));
      if (failed.length) {
        setError(failed.length === 1 ? `${failed[0].name}: ${firstError}` : `${failed.length} accounts could not be updated. First error: ${firstError}`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function assignRole() {
    if (busy || !chosen.length || !roleSelection) return;
    setBusy(true);
    setAssigningRole(true);
    setError('');
    try {
      const result = await api.assignRosterTeacherRole(
        chosen.map((account) => account.id),
        roleSelection === 'clear' ? null : roleSelection
      );
      void client.invalidateQueries({ queryKey: ['roster-accounts', 'TEACHER'] });
      void client.invalidateQueries({ queryKey: ['teachers'] });
      void client.invalidateQueries({ queryKey: ['teacher'] });
      void client.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(result.changed
        ? `Role updated for ${result.changed} of ${chosen.length} selected teachers.`
        : 'None of the selected teachers needed a role update.');
      setSelected([]);
      setRoleSelection('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not update teacher roles.');
    } finally {
      setAssigningRole(false);
      setBusy(false);
    }
  }

  async function retryFiles() {
    setBusy(true);
    setError('');
    try {
      const { pendingFiles } = await api.retryRosterAttachmentCleanup();
      await query.refetch();
      if (pendingFiles) setError(`${pendingFiles} files are still pending. Try again when file storage is available.`);
      else showToast('File cleanup complete.');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not retry file cleanup.');
    } finally {
      setBusy(false);
    }
  }

  const action = confirmation?.action;
  const label = action === 'MOVE_SEMESTER' ? 'Move' : action === 'PURGE' ? 'Permanently Delete' : action === 'REACTIVATE' ? 'Reactivate' : 'Deactivate';
  const relatedRecords = userType === 'STUDENT' ? 'marks, fee records, and uploaded receipts' : 'attendance, leave, and teacher profile data';

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={confirmation ? `${label} accounts?` : `Manage ${plural}`} maxWidthClass="max-w-2xl">
      <div className="space-y-4">
        {confirmation ? (
          <>
            <p className="text-sm text-slate-700">
              {action === 'MOVE_SEMESTER'
                ? `Move the selected students to Semester ${destinationSemester}? Their marks stay in the original semesters.`
                : action === 'PURGE'
                ? `This permanently removes the selected accounts and their records, including ${relatedRecords}. This cannot be undone.`
                : action === 'REACTIVATE'
                  ? 'Move the selected accounts back to the active list. Their PINs and lock status are kept.'
                  : 'Disable login for the selected accounts and move them to the Inactive list. Their records are kept.'}
            </p>
            <ul className="max-h-44 list-disc overflow-auto pl-5 text-sm">
              {confirmation.accounts.map((account) => <li key={account.id}>{account.name} · {account.rollNumber ?? account.phone}</li>)}
            </ul>
            {busy && (action === 'REACTIVATE' || action === 'PURGE') && confirmation.accounts.length > 1 && (
              <p role="status" className="text-sm text-slate-600">Processed {processed} of {confirmation.accounts.length} accounts.</p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => { setConfirmation(null); setError(''); }}>Back</Button>
              <Button variant={action === 'REACTIVATE' || action === 'MOVE_SEMESTER' ? 'primary' : 'danger'} loading={busy} onClick={() => void applyAction()}>
                {label} {confirmation.accounts.length === 1 ? 'Account' : `${confirmation.accounts.length} Accounts`}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex gap-2">
              {[false, true].map((value) => (
                <Button key={String(value)} variant={inactive === value ? 'primary' : 'outline'} aria-pressed={inactive === value}
                  disabled={busy} onClick={() => { setInactive(value); setPage(1); setSelected([]); setError(''); }}>
                  {value ? 'Inactive' : 'Active'}
                </Button>
              ))}
            </div>
            <Input label={`Search ${plural}`} type="search" value={q}
              onChange={(event) => { setQ(event.target.value); setPage(1); setSelected([]); }} />
            {Boolean(query.data?.pendingFiles) && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>{query.data?.pendingFiles} files awaiting deletion.</span>
                <Button size="sm" variant="outline" loading={busy} onClick={() => void retryFiles()}>Retry File Cleanup</Button>
              </div>
            )}
            {accounts.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={chosen.length === accounts.length} disabled={busy}
                    onChange={(event) => setSelected(event.target.checked ? accounts.map((account) => account.id) : [])} />
                  Select this page
                </label>
                {inactive ? (
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={!chosen.length || busy}
                      onClick={() => confirm('REACTIVATE', chosen)}>Reactivate Selected ({chosen.length})</Button>
                    <Button size="sm" variant="danger" disabled={!chosen.length || busy}
                      aria-label={`Delete selected accounts (${chosen.length})`} title="Delete selected accounts"
                      className="max-sm:gap-0 max-sm:px-3" leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => confirm('PURGE', chosen)}><span className="hidden sm:inline">Delete Selected ({chosen.length})</span></Button>
                  </div>
                ) : (
                  <Button size="sm" variant="danger" disabled={!chosen.length || busy}
                    aria-label={`Deactivate selected accounts (${chosen.length})`} title="Deactivate selected accounts"
                    className="max-sm:gap-0 max-sm:px-3" leftIcon={<UserMinus className="h-4 w-4" aria-hidden="true" />}
                    onClick={() => confirm('DEACTIVATE', chosen)}><span className="hidden sm:inline">Deactivate Selected ({chosen.length})</span></Button>
                )}
              </div>
            )}
            {userType === 'STUDENT' && !inactive && accounts.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40 flex-1">
                  <Select label="Destination semester" value={destinationSemester ?? ''}
                    disabled={busy || !semesters.data}
                    onChange={(event) => setDestinationSemester(event.target.value ? Number(event.target.value) : null)}>
                    <option value="">Choose a semester</option>
                    {semesters.data?.activeSemesters.map((semester) => (
                      <option key={semester} value={semester}>Semester {semester}</option>
                    ))}
                  </Select>
                </div>
                <Button size="sm" variant="outline"
                  disabled={!chosen.length || destinationSemester === null || busy}
                  onClick={() => confirm('MOVE_SEMESTER', chosen)}>
                  Move Selected{chosen.length ? ` (${chosen.length})` : ''}
                </Button>
              </div>
            )}
            {userType === 'TEACHER' && !inactive && accounts.length > 0 && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-40 flex-1">
                  <Select label="Role for selected teachers" value={roleSelection}
                    disabled={busy || roles.isPending}
                    onChange={(event) => setRoleSelection(event.target.value)}>
                    <option value="">Choose a role</option>
                    <option value="clear">No role assigned</option>
                    {roles.data?.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                  </Select>
                </div>
                <Button size="sm" variant="outline" disabled={!chosen.length || !roleSelection || busy}
                  loading={assigningRole} onClick={() => void assignRole()}>
                  Apply Role{chosen.length ? ` (${chosen.length})` : ''}
                </Button>
                {roles.isError && <Button size="sm" variant="outline" onClick={() => void roles.refetch()}>Retry Roles</Button>}
              </div>
            )}
            {query.isPending && <p role="status" className="text-sm text-slate-600">Loading accounts…</p>}
            {query.isError && <p role="alert" className="text-sm text-rose-700">{query.error.message}</p>}
            {query.isSuccess && !accounts.length && <p className="text-sm text-slate-600">No {inactive ? 'inactive' : 'active'} {plural} found.</p>}
            <ul className="divide-y divide-slate-200">
              {accounts.map((account) => (
                <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={selected.includes(account.id)} disabled={busy}
                      onChange={(event) => setSelected((previous) => event.target.checked
                        ? [...previous, account.id] : previous.filter((id) => id !== account.id))} />
                    <span><span className="font-medium">{account.name}</span><br />
                      <span className="text-xs text-slate-600">
                        {account.rollNumber && `${account.rollNumber} · Semester ${account.semester} · `}{account.phone}
                        {userType === 'TEACHER' && ` · ${account.roleLabelName ?? 'No role assigned'}`}
                      </span>
                    </span>
                  </label>
                  {inactive && <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => confirm('REACTIVATE', [account])}>Reactivate</Button>
                    <Button size="sm" variant="danger" disabled={busy} aria-label={`Permanently delete ${account.name}`} title="Permanently delete"
                      className="max-sm:gap-0 max-sm:px-3" leftIcon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
                      onClick={() => confirm('PURGE', [account])}><span className="hidden sm:inline">Permanently Delete</span></Button>
                  </div>}
                </li>
              ))}
            </ul>
            {query.data && <Pagination page={query.data.page} totalPages={query.data.totalPages} total={query.data.total}
              onPageChange={(next) => { setPage(next); setSelected([]); }} />}
          </>
        )}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      </div>
    </Modal>
  );
}
