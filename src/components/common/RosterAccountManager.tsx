import { ArrowRightLeft, Ellipsis, Info, Search, Trash2, UserCog, UserMinus, UserPlus } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { RosterAccount, RosterAccountAction, RosterSecurityAction, RosterUserType } from '../../types';
import { refreshRosterSecurity, rosterSecurity } from '../../utils/rosterSecurity';
import { Button } from '../ui/Button';
import { Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { Pagination } from '../ui/States';

export function RosterAccountManager({ userType, onClose }: { userType: RosterUserType; onClose: () => void }) {
  const selectionHintId = useId();
  const [inactive, setInactive] = useState(false);
  const [q, setQ] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [semesterFilter, setSemesterFilter] = useState<number | undefined>();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [confirmation, setConfirmation] = useState<{ action: RosterAccountAction | 'MOVE_SEMESTER' | 'ASSIGN_ROLE' | RosterSecurityAction; accounts: RosterAccount[]; matchingCount: number } | null>(null);
  const [destinationSemester, setDestinationSemester] = useState<number | null>(null);
  const [roleSelection, setRoleSelection] = useState('');
  const [securityOpen, setSecurityOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [processed, setProcessed] = useState(0);
  const [error, setError] = useState('');
  const { showToast } = useToast();
  const client = useQueryClient();
  useEffect(() => {
    const next = q.trim();
    if (next === searchTerm) return;
    const timer = window.setTimeout(() => {
      setSearchTerm(next);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [q, searchTerm]);
  const searchSettled = q.trim() === searchTerm;
  const modules = useModuleSettings(userType === 'STUDENT' || !inactive);
  const semesterFilterAvailable = semesterFilter === undefined || modules.data?.activeSemesters.includes(semesterFilter);
  const selectedSemester = semesterFilterAvailable ? semesterFilter : undefined;
  useEffect(() => {
    if (semesterFilterAvailable) return;
    setSemesterFilter(undefined);
    setPage(1);
    setSelected([]);
  }, [semesterFilterAvailable]);
  const query = useQuery({
    queryKey: ['roster-accounts', userType, inactive, searchTerm, selectedSemester, page],
    queryFn: () => api.getRosterAccounts(userType, inactive, searchTerm, page, selectedSemester),
  });
  const securityActions: RosterSecurityAction[] = modules.data?.accountLockControlsEnabled
    ? ['LOCK', 'UNLOCK', 'RESET_PIN'] : ['UNLOCK', 'RESET_PIN'];
  const roles = useQuery({ queryKey: queryKeys.roles, queryFn: api.getRoles,
    enabled: userType === 'TEACHER' && !inactive, staleTime: 5 * 60 * 1000 });
  const accounts = query.data?.items ?? [];
  const chosen = accounts.filter((account) => selected.includes(account.id));
  const matchingCount = query.data?.total ?? 0;
  const disableSelection = busy || !searchSettled;
  const disableActions = disableSelection || !chosen.length;
  const plural = userType === 'STUDENT' ? 'students' : 'teachers';

  function confirm(action: RosterAccountAction | 'MOVE_SEMESTER' | 'ASSIGN_ROLE' | RosterSecurityAction, accountsToChange: RosterAccount[]) {
    setError('');
    setDestinationSemester(null);
    setSecurityOpen(false);
    setRoleSelection('');
    setConfirmation({ action, accounts: accountsToChange, matchingCount });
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
    if (action === 'ASSIGN_ROLE') {
      try {
        const result = await api.assignRosterTeacherRole(
          targets.map((account) => account.id),
          roleSelection === 'clear' ? null : roleSelection
        );
        void client.invalidateQueries({ queryKey: ['roster-accounts', 'TEACHER'] });
        void client.invalidateQueries({ queryKey: ['teachers'] });
        void client.invalidateQueries({ queryKey: ['teacher'] });
        void client.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
        showToast(result.changed
          ? `Role updated for ${result.changed} of ${targets.length} selected teachers.`
          : 'None of the selected teachers needed a role update.');
        setConfirmation(null);
        setSelected([]);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Could not update teacher roles.');
      } finally {
        setBusy(false);
      }
      return;
    }
    if (action === 'LOCK' || action === 'UNLOCK' || action === 'RESET_PIN') {
      try {
        const { changed } = await api.updateRosterSecurity(targets.map((account) => account.id), action);
        refreshRosterSecurity(client);
        showToast(changed
          ? `${changed} of ${targets.length} accounts ${rosterSecurity[action].result}.`
          : 'No selected accounts needed this change.');
        setConfirmation(null);
        setSelected([]);
      } catch (cause) {
        showToast(cause instanceof Error ? cause.message : 'Could not update the selected accounts.', 'error');
      } finally {
        setBusy(false);
      }
      return;
    }
    const batches = action === 'REACTIVATE' ? targets.map((account) => [account]) : [targets];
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
      setConfirmation(failed.length ? { ...confirmation, accounts: failed } : null);
      setSelected(failed.map((account) => account.id));
      if (failed.length) {
        setError(failed.length === 1 ? `${failed[0].name}: ${firstError}` : `${failed.length} accounts could not be updated. First error: ${firstError}`);
      }
    } finally {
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
  const securityAction = action === 'LOCK' || action === 'UNLOCK' || action === 'RESET_PIN' ? rosterSecurity[action] : null;
  const label = securityAction ? securityAction.label : action === 'ASSIGN_ROLE' ? 'Assign Role' : action === 'MOVE_SEMESTER' ? 'Move' : action === 'PURGE' ? 'Permanently Delete' : action === 'REACTIVATE' ? 'Reactivate' : 'Deactivate';
  const relatedRecords = userType === 'STUDENT' ? 'marks, fee records, and uploaded receipts' : 'attendance, leave, and teacher profile data';

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} title={action === 'MOVE_SEMESTER' ? 'Move Students' : action === 'ASSIGN_ROLE' ? 'Assign Teacher Role' : confirmation ? `${label} accounts?` : `Manage ${plural}`} titleAccessory={!confirmation && <RosterHelp userType={userType} />} maxWidthClass="max-w-2xl">
      <div className="space-y-2.5">
        {confirmation ? (
          <>
            <p className="text-sm text-slate-700">
              {securityAction ? securityAction.description : action === 'MOVE_SEMESTER'
                ? 'Choose a destination semester. Past marks stay in their original semesters.'
                : action === 'ASSIGN_ROLE'
                  ? 'Choose one role for the selected teachers.'
                  : action === 'PURGE'
                ? `This permanently removes the selected accounts and their records, including ${relatedRecords}. This cannot be undone.`
                : action === 'REACTIVATE'
                  ? 'Move the selected accounts back to the active list. Their PINs and lock status are kept.'
                  : 'Disable login for the selected accounts and move them to the Inactive list. Their records are kept.'}
            </p>
            {action === 'MOVE_SEMESTER' && (
              <>
                <Select label="Destination semester" value={destinationSemester ?? ''} disabled={busy || !modules.data}
                  onChange={(event) => setDestinationSemester(event.target.value ? Number(event.target.value) : null)}>
                  <option value="">Choose a semester</option>
                  {modules.data?.activeSemesters.map((semester) => (
                    <option key={semester} value={semester}>Semester {semester}</option>
                  ))}
                </Select>
                {modules.isError && <Button size="sm" variant="outline" onClick={() => void modules.refetch()}>Retry Semesters</Button>}
              </>
            )}
            {action === 'ASSIGN_ROLE' && (
              <>
                <Select label="Teacher role" value={roleSelection} disabled={busy || roles.isPending}
                  onChange={(event) => setRoleSelection(event.target.value)}>
                  <option value="">Choose a role</option>
                  <option value="clear">No role assigned</option>
                  {roles.data?.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                </Select>
                {roles.isError && <Button size="sm" variant="outline" onClick={() => void roles.refetch()}>Retry Roles</Button>}
              </>
            )}
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
              This affects {confirmation.accounts.length} of {confirmation.matchingCount} matching accounts.
              Only the accounts listed below will be changed.
            </p>
            <ul className="max-h-44 list-disc overflow-auto pl-5 text-sm">
              {confirmation.accounts.map((account) => <li key={account.id}>{account.name} · {account.rollNumber ?? account.phone}</li>)}
            </ul>
            {busy && action === 'REACTIVATE' && confirmation.accounts.length > 1 && (
              <p role="status" className="text-sm text-slate-600">Processed {processed} of {confirmation.accounts.length} accounts.</p>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => { setConfirmation(null); setError(''); }}>Back</Button>
              <Button variant={action === 'PURGE' || action === 'DEACTIVATE' || action === 'LOCK' || action === 'RESET_PIN' ? 'danger' : 'primary'} loading={busy}
                disabled={(action === 'MOVE_SEMESTER' && destinationSemester === null) || (action === 'ASSIGN_ROLE' && !roleSelection)}
                onClick={() => void applyAction()}>
                {label} ({confirmation.accounts.length})
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1">
                {[false, true].map((value) => (
                  <Button key={String(value)} size="sm" variant={inactive === value ? 'primary' : 'outline'}
                    aria-pressed={inactive === value} disabled={busy}
                    onClick={() => { setInactive(value); setPage(1); setSelected([]); setError(''); }}>
                    {value ? 'Inactive' : 'Active'}
                  </Button>
                ))}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {inactive ? (
                  <>
                    <Button size="sm" variant="outline" disabled={disableActions}
                      aria-label={`Reactivate selected accounts (${chosen.length})`} title="Reactivate"
                      className="max-sm:gap-0 max-sm:px-2.5" leftIcon={<UserPlus aria-hidden="true" className="h-4 w-4" />}
                      onClick={() => confirm('REACTIVATE', chosen)}><span className="hidden sm:inline">Reactivate</span></Button>
                    <Button size="sm" variant="danger" disabled={disableActions}
                      aria-label={`Delete selected accounts (${chosen.length})`} title="Permanently delete"
                      className="max-sm:gap-0 max-sm:px-2.5" leftIcon={<Trash2 aria-hidden="true" className="h-4 w-4" />}
                      onClick={() => confirm('PURGE', chosen)}><span className="hidden sm:inline">Delete</span></Button>
                  </>
                ) : (
                  <>
                    <Button size="sm" variant="outline" disabled={disableActions}
                      aria-label={userType === 'STUDENT' ? 'Move selected students' : 'Assign roles to selected teachers'}
                      title={userType === 'STUDENT' ? 'Move semester' : 'Assign role'}
                      className="max-sm:gap-0 max-sm:px-2.5"
                      leftIcon={userType === 'STUDENT' ? <ArrowRightLeft aria-hidden="true" className="h-4 w-4" /> : <UserCog aria-hidden="true" className="h-4 w-4" />}
                      onClick={() => confirm(userType === 'STUDENT' ? 'MOVE_SEMESTER' : 'ASSIGN_ROLE', chosen)}>
                      <span className="hidden sm:inline">{userType === 'STUDENT' ? 'Move' : 'Role'}</span>
                    </Button>
                    <Button size="sm" variant="danger" disabled={disableActions}
                      aria-label={`Deactivate selected accounts (${chosen.length})`} title="Deactivate"
                      className="max-sm:gap-0 max-sm:px-2.5" leftIcon={<UserMinus aria-hidden="true" className="h-4 w-4" />}
                      onClick={() => confirm('DEACTIVATE', chosen)}><span className="hidden sm:inline">Deactivate</span></Button>
                    <div className="relative">
                      <Button size="sm" variant="outline" disabled={disableActions} aria-label="Account actions"
                        aria-expanded={securityOpen && !disableActions} title="Account actions" className="gap-0 px-2.5"
                        leftIcon={<Ellipsis className="h-4 w-4" aria-hidden="true" />}
                        onClick={() => setSecurityOpen((open) => !open)} />
                      {securityOpen && !disableActions && (
                        <div className="absolute right-0 top-full z-20 mt-1 w-40 rounded-xl border border-slate-200 bg-white p-1 shadow-lg">
                          {securityActions.map((item) => (
                            <button key={item} type="button" className="block min-h-9 w-full rounded-lg px-2 text-left text-sm hover:bg-slate-100"
                              onClick={() => confirm(item, chosen)}>{rosterSecurity[item].label} selected</button>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <label className="flex min-h-9 shrink-0 items-center gap-1.5 text-slate-600" title="Select accounts on this page only">
                <input type="checkbox" aria-label="Select this page only" aria-describedby={selectionHintId}
                  checked={accounts.length > 0 && chosen.length === accounts.length}
                  disabled={disableSelection || !accounts.length}
                  onChange={(event) => setSelected(event.target.checked ? accounts.map((account) => account.id) : [])} />
                <span className="text-xs leading-tight">
                  This page only
                  <span id={selectionHintId} aria-live="polite" className="block text-[10px] tabular-nums text-slate-500">
                    {query.data && searchSettled
                      ? chosen.length ? `${chosen.length} of ${matchingCount} selected` : `${accounts.length} of ${matchingCount} shown`
                      : 'No selection'}
                  </span>
                </span>
              </label>
              <div className="relative min-w-0 flex-1">
                <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input type="search" aria-label={`Search ${plural}`} value={q} disabled={busy}
                  placeholder={userType === 'STUDENT' ? 'Name / roll' : 'Name or phone'}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white pl-8 pr-2 text-sm"
                  onChange={(event) => { setQ(event.target.value); setSelected([]); setError(''); }} />
              </div>
              {userType === 'STUDENT' && (
                <select aria-label="Filter students by semester" value={selectedSemester ?? ''}
                  disabled={busy || !modules.data}
                  className="h-9 w-[4.5rem] shrink-0 rounded-lg border border-slate-300 bg-white px-1.5 text-xs font-medium text-slate-700 sm:w-24"
                  onChange={(event) => {
                    setSemesterFilter(event.target.value ? Number(event.target.value) : undefined);
                    setPage(1);
                    setSelected([]);
                    setError('');
                  }}>
                  <option value="">All Sem</option>
                  {modules.data?.activeSemesters.map((semester) => (
                    <option value={semester} key={semester}>Sem {semester}</option>
                  ))}
                </select>
              )}
            </div>
            {Boolean(query.data?.pendingFiles) && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span>{query.data?.pendingFiles} files awaiting deletion.</span>
                <Button size="sm" variant="outline" loading={busy} onClick={() => void retryFiles()}>Retry File Cleanup</Button>
              </div>
            )}
            {query.isPending && <p role="status" className="text-sm text-slate-600">Loading accounts…</p>}
            {query.isError && <p role="alert" className="text-sm text-rose-700">{query.error.message}</p>}
            {query.isSuccess && !accounts.length && <p className="text-sm text-slate-600">No {inactive ? 'inactive' : 'active'} {plural} found.</p>}
            <ul className="divide-y divide-slate-200">
              {accounts.map((account) => (
                <li key={account.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={selected.includes(account.id)} disabled={disableSelection}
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

function RosterHelp({ userType }: { userType: RosterUserType }) {
  const id = useId();
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const open = hovered || pinned;

  return (
    <div onPointerEnter={(event) => { if (event.pointerType === 'mouse') setHovered(true); }}
      onPointerLeave={() => setHovered(false)}>
      <button type="button" aria-label="Account management help" aria-expanded={open} aria-controls={id}
        className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-teal-800 focus-visible:outline-2 focus-visible:outline-teal-700"
        onClick={() => setPinned((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && open) {
            event.stopPropagation();
            setHovered(false);
            setPinned(false);
          }
        }}>
        <Info aria-hidden="true" className="h-4 w-4" />
      </button>
      {open && (
        <div id={id} className="absolute inset-x-4 top-12 z-30 max-h-[min(65vh,24rem)] max-w-sm overflow-auto rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
          <dl className="space-y-1.5 text-xs leading-relaxed text-slate-700">
            <div><dt className="inline font-semibold">Deactivate:</dt> <dd className="inline">Moves the account to Inactive, blocks sign-in, and keeps its records.</dd></div>
            <div><dt className="inline font-semibold">Inactive:</dt> <dd className="inline">Reactivate to restore access, or permanently delete the account and its records.</dd></div>
            <div><dt className="inline font-semibold">Lock:</dt> <dd className="inline">Blocks sign-in while the account stays on the Active list. Three wrong PIN attempts can also lock it.</dd></div>
            <div><dt className="inline font-semibold">Unlock:</dt> <dd className="inline">Restores sign-in with the existing PIN, if one is set.</dd></div>
            <div><dt className="inline font-semibold">Reset PIN:</dt> <dd className="inline">Clears the saved PIN so the person can choose a new six-digit PIN.</dd></div>
            {userType === 'STUDENT' ? (
              <div><dt className="inline font-semibold">Move Semester:</dt> <dd className="inline">Moves selected students to an enabled semester and keeps marks under their original semesters.</dd></div>
            ) : (
              <div><dt className="inline font-semibold">Assign Role:</dt> <dd className="inline">Assigns or clears a role for the selected teachers.</dd></div>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}
