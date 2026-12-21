import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  Eye,
  FileSpreadsheet,
  GraduationCap,
  History,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import type { StudentActivityCategory, UploadLog } from '../../types';
import { AppShell } from '../../components/layout/AppShell';
import { RosterBulkAuditEntry } from '../../components/common/RosterBulkAuditEntry';
import { MarksUploadAudit } from '../../components/common/MarksUploadAudit';
import { FeePostingAuditEntry } from '../../components/fees/FeePostingAuditEntry';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatIST, formatMarksValue } from '../../utils/date';
import { downloadErrorReport } from '../../utils/excel';

type LogTab = 'uploads' | 'marks' | 'logins' | 'actions' | 'studentActivity';
type ClearScope = LogTab | 'all';

const TAB_LABELS: Record<LogTab, string> = {
  uploads: 'Upload Logs',
  marks: 'Marks Edit Logs',
  logins: 'Login Logs',
  actions: 'Admin Action Logs',
  studentActivity: 'Student Activity Logs',
};

const VALID_TABS = new Set<LogTab>(['uploads', 'marks', 'logins', 'actions', 'studentActivity']);

const CATEGORY_TONE: Record<StudentActivityCategory, 'teal' | 'sky' | 'amber' | 'slate' | 'emerald' | 'rose'> = {
  FEE: 'teal',
  MARKS: 'sky',
  NOTICE: 'amber',
  PROFILE: 'slate',
  AUTH: 'emerald',
  ACCOUNT: 'slate',
};

export function LogsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const { session } = useAuth();
  const rawTab = searchParams.get('tab') as LogTab | null;
  const initialTab: LogTab = rawTab && VALID_TABS.has(rawTab) ? rawTab : 'uploads';
  const [tab, setTab] = useState<LogTab>(initialTab);

  // Clear confirmation state
  const [clearScope, setClearScope] = useState<ClearScope | null>(null);
  const [clearing, setClearing] = useState(false);

  // Filters
  const [uploadType, setUploadType] = useState('ALL');
  const [uploadUser, setUploadUser] = useState('');
  const [uploadDate, setUploadDate] = useState('');
  const [selectedUpload, setSelectedUpload] = useState<UploadLog | null>(null);

  const [marksSearch, setMarksSearch] = useState('');
  const [marksSource, setMarksSource] = useState('ALL');

  const [loginResult, setLoginResult] = useState('ALL');
  const [loginPhone, setLoginPhone] = useState('');
  const [loginDate, setLoginDate] = useState('');

  const [studentCategory, setStudentCategory] = useState('ALL');
  const { data: moduleSettings } = useModuleSettings();
  const feesVisible = moduleSettings?.feeManagementEnabled === true;
  const marksVisible = moduleSettings?.marksEnabled === true;
  const categoryHidden = (!feesVisible && studentCategory === 'FEE') || (!marksVisible && studentCategory === 'MARKS');
  const activeStudentCategory = categoryHidden ? 'ALL' : studentCategory;
  const [studentActorRole, setStudentActorRole] = useState('ALL');
  const [studentSearch, setStudentSearch] = useState('');
  const [studentDate, setStudentDate] = useState('');
  const [selectedStudentId, setSelectedStudentId] = useState(
    () => searchParams.get('studentId') || ''
  );

  const switchTab = (next: LogTab) => {
    setTab(next);
    if (next === 'studentActivity' && selectedStudentId) {
      setSearchParams({ tab: next, studentId: selectedStudentId }, { replace: true });
    } else {
      setSearchParams({ tab: next }, { replace: true });
    }
  };

  const handleStudentFilterChange = (nextId: string) => {
    setSelectedStudentId(nextId);
    if (nextId) {
      setSearchParams({ tab: 'studentActivity', studentId: nextId }, { replace: true });
    } else {
      setSearchParams({ tab: 'studentActivity' }, { replace: true });
    }
  };

  const uploadsQuery = useQuery({
    queryKey: queryKeys.uploadLogs({ type: uploadType, user: uploadUser, date: uploadDate }),
    queryFn: () => api.getUploadLogs({ type: uploadType, user: uploadUser, date: uploadDate }),
    enabled: tab === 'uploads',
  });

  const marksLogsQuery = useQuery({
    queryKey: queryKeys.marksChangeLogs({ q: marksSearch, source: marksSource }),
    queryFn: () => api.getMarksChangeLogs({ q: marksSearch, source: marksSource }),
    enabled: tab === 'marks' && marksVisible,
  });

  const loginLogsQuery = useQuery({
    queryKey: queryKeys.loginLogs({ result: loginResult, phone: loginPhone, date: loginDate }),
    queryFn: () => api.getLoginLogs({ result: loginResult, phone: loginPhone, date: loginDate }),
    enabled: tab === 'logins',
  });

  const adminActionsQuery = useQuery({
    queryKey: queryKeys.adminActionLogs,
    queryFn: () => api.getAdminActionLogs(),
    enabled: tab === 'actions',
  });

  const studentsListQuery = useQuery({
    queryKey: queryKeys.students({ year: 1, sort: 'roll_asc', pageSize: 100 }),
    queryFn: () => api.getStudents({ year: 1, sort: 'roll_asc', page: 1, pageSize: 100 }),
    enabled: tab === 'studentActivity',
    staleTime: 60 * 1000,
  });

  const studentActivityQuery = useQuery({
    queryKey: queryKeys.studentActivityLogs({
      category: activeStudentCategory,
      actorRole: studentActorRole,
      studentId: selectedStudentId,
      q: studentSearch,
      date: studentDate,
    }),
    queryFn: () =>
      api.getStudentActivityLogs({
        category: activeStudentCategory,
        actorRole: studentActorRole,
        studentId: selectedStudentId || undefined,
        q: studentSearch,
        date: studentDate,
      }),
    enabled: tab === 'studentActivity',
  });

  const visibleStudentActivity = (studentActivityQuery.data ?? []).filter((item) =>
    (marksVisible || item.category !== 'MARKS') && (feesVisible || item.category !== 'FEE')
  );
  const activeListLength =
    tab === 'uploads'
      ? (uploadsQuery.data?.length ?? 0)
      : tab === 'marks'
        ? (marksLogsQuery.data?.length ?? 0)
        : tab === 'logins'
          ? (loginLogsQuery.data?.length ?? 0)
          : tab === 'actions'
            ? (adminActionsQuery.data?.length ?? 0)
            : visibleStudentActivity.length;

  const handleConfirmClear = async () => {
    if (!clearScope) return;
    setClearing(true);
    try {
      const res = await api.clearLogs(clearScope);
      void queryClient.invalidateQueries({ queryKey: ['logs'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      if (res.deletedCount === 0) {
        showToast('No logs to clear.', 'info');
      } else {
        showToast(
          clearScope === 'all'
            ? `Cleared ${res.deletedCount} audit & system log entries.`
            : `Cleared ${res.deletedCount} ${TAB_LABELS[clearScope].toLowerCase()} entries.`
        );
      }
      setClearScope(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to clear logs.', 'error');
    } finally {
      setClearing(false);
    }
  };

  const tabs: Array<{ id: LogTab; label: string; icon: typeof FileSpreadsheet }> = [
    { id: 'uploads', label: 'Uploads', icon: FileSpreadsheet },
    { id: 'marks', label: 'Marks Edits', icon: History },
    { id: 'logins', label: 'Logins', icon: ShieldAlert },
    { id: 'actions', label: 'Admin Actions', icon: ShieldCheck },
    { id: 'studentActivity', label: 'Student Activity', icon: GraduationCap },
  ];

  return (
    <AppShell
      title="Audit & System Logs"
      subtitle="All timestamps displayed in IST"
      showBack
      backTo="/admin"
      headerRight={
        <Button
          size="sm"
          variant="danger"
          leftIcon={<Trash2 className="h-4 w-4" />}
          onClick={() => setClearScope('all')}
        >
          Clear Available Logs
        </Button>
      }
    >
      <div className="space-y-4">
        {/* Scrollable Tab Bar + Clear Active Tab */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-1 gap-1.5 overflow-x-auto rounded-2xl border border-slate-200 bg-white p-1.5">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => switchTab(t.id)}
                  className={`flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                    active ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="h-4 w-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

        {(session?.isSuperAdmin || (tab !== 'logins' && tab !== 'actions')) && (tab !== 'marks' || marksVisible) && <Button
            size="sm"
            variant="outline"
            disabled={activeListLength === 0}
            aria-label={`Clear ${TAB_LABELS[tab]}`} title={`Clear ${TAB_LABELS[tab]}`}
            className="max-sm:gap-0 max-sm:px-2.5"
            leftIcon={<Trash2 className="h-3.5 w-3.5 text-rose-600" />}
            onClick={() => setClearScope(tab)}
          >
            <span className="hidden sm:inline">Clear {TAB_LABELS[tab]}</span>
        </Button>}
        </div>

        {/* UPLOAD LOGS */}
        {tab === 'uploads' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={uploadType}
                onChange={(e) => setUploadType(e.target.value)}
                aria-label="Filter upload type"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ALL">All Upload Types</option>
                <option value="STUDENTS">Students</option>
                <option value="TEACHERS">Teachers</option>
                <option value="MARKS">Marks</option>
              </select>
              <input
                type="search"
                value={uploadUser}
                onChange={(e) => setUploadUser(e.target.value)}
                placeholder="Filter by uploader name..."
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <input
                type="date"
                value={uploadDate}
                onChange={(e) => setUploadDate(e.target.value)}
                aria-label="Filter upload date"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            {uploadsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : uploadsQuery.isError ? (
              <ErrorBanner
                message={uploadsQuery.error instanceof ApiError ? uploadsQuery.error.message : 'Failed to load logs.'}
                onRetry={() => void uploadsQuery.refetch()}
              />
            ) : !uploadsQuery.data?.length ? (
              <EmptyState title="No upload logs" description="No bulk uploads match the selected filters." />
            ) : (
              <div className="space-y-2.5">
                {uploadsQuery.data.map((u) => (
                  <div
                    key={u.id}
                    className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone="teal">{u.uploadType}</Badge>
                          {u.uploadType === 'MARKS' && u.year && <Badge tone="slate">Semester {u.year}</Badge>}
                          {u.examName && <Badge tone="slate">{u.examName}</Badge>}
                          <span className="truncate text-sm font-bold text-slate-900">{u.fileName}</span>
                        </div>
                        <p className="text-xs text-slate-500">
                          By {u.uploadedByName} · {formatIST(u.uploadedAt)}
                        </p>
                        <div className="flex flex-wrap gap-2 text-xs font-medium tabular-nums">
                          <span className="text-emerald-700">Added: {u.rowsAdded}</span>
                          <span className="text-teal-700">Updated: {u.rowsUpdated}</span>
                          <span className={u.rowsFailed > 0 ? 'text-rose-700' : 'text-slate-500'}>
                            Failed: {u.rowsFailed}
                          </span>
                        </div>
                      </div>

                      {u.resultSummary.length > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          leftIcon={<Eye className="h-4 w-4" />}
                          onClick={() => setSelectedUpload(u)}
                        >
                          View {u.resultSummary.length} Error{u.resultSummary.length === 1 ? '' : 's'}
                        </Button>
                      )}
                    </div>
                    {marksVisible && u.marksUndoCount ? <MarksUploadAudit upload={u} /> : null}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* MARKS CHANGE LOG */}
        {tab === 'marks' && moduleSettings?.marksEnabled === false && (
          <EmptyState title="Marks & Results is disabled" description="Enable the module in Portal Settings to view marks edits." />
        )}
        {tab === 'marks' && marksVisible && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <input
                type="search"
                value={marksSearch}
                onChange={(e) => setMarksSearch(e.target.value)}
                placeholder="Search student, roll no, subject, or editor..."
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <select
                value={marksSource}
                onChange={(e) => setMarksSource(e.target.value)}
                aria-label="Filter marks edit source"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ALL">All Sources</option>
                <option value="MANUAL">Manual Grid Edit</option>
                <option value="UPLOAD">Excel Upload</option>
                <option value="UNDO">Upload Undo</option>
                <option value="RESTORE">Version Restore</option>
              </select>
            </div>

            {marksLogsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : marksLogsQuery.isError ? (
              <ErrorBanner
                message={
                  marksLogsQuery.error instanceof ApiError ? marksLogsQuery.error.message : 'Failed to load logs.'
                }
                onRetry={() => void marksLogsQuery.refetch()}
              />
            ) : !marksLogsQuery.data?.length ? (
              <EmptyState title="No marks changes logged" description="Edits to student marks appear here." />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {marksLogsQuery.data.map((m) => (
                  <div key={m.id} className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-slate-900">
                        {m.rollNumber} · {m.studentName}
                      </p>
                      <p className="text-xs text-slate-600">
                        {m.subjectName} · {m.examName}
                      </p>
                      <p className="text-xs text-slate-400">
                        Edited by {m.changedByName} · {formatIST(m.changedAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2.5 self-start sm:self-center">
                      <Badge tone={m.source === 'UPLOAD' ? 'sky' : 'slate'}>{m.source}</Badge>
                      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold tabular-nums">
                        <span className="text-slate-400">
                          {formatMarksValue(m.oldValue, m.oldAbsent)}
                        </span>
                        <span className="mx-1.5 text-slate-400">→</span>
                        <span className="text-teal-800">
                          {formatMarksValue(m.newValue, m.newAbsent)}
                        </span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* LOGIN LOGS */}
        {tab === 'logins' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <select
                value={loginResult}
                onChange={(e) => setLoginResult(e.target.value)}
                aria-label="Filter login result"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ALL">All Results</option>
                <option value="SUCCESS">Success</option>
                <option value="FAIL_WRONG_PIN">Wrong PIN</option>
                <option value="FAIL_LOCKED">Locked</option>
                <option value="FAIL_UNKNOWN_PHONE">Unknown Phone</option>
                <option value="PIN_SET">PIN Set</option>
                <option value="PIN_CHANGED">PIN Changed</option>
              </select>
              <input
                type="search"
                inputMode="numeric"
                value={loginPhone}
                onChange={(e) => setLoginPhone(e.target.value)}
                placeholder="Filter by phone..."
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <input
                type="date"
                value={loginDate}
                onChange={(e) => setLoginDate(e.target.value)}
                aria-label="Filter login date"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            {loginLogsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : !loginLogsQuery.data?.length ? (
              <EmptyState title="No login events" description="No login records match your filters." />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {loginLogsQuery.data.map((l) => {
                  const tone =
                    l.result === 'SUCCESS' || l.result === 'PIN_SET' || l.result === 'PIN_CHANGED'
                      ? 'emerald'
                      : l.result === 'FAIL_LOCKED'
                        ? 'rose'
                        : 'amber';
                  return (
                    <div key={l.id} className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 tabular-nums">
                            {l.phoneAttempted}
                          </span>
                          {l.userName && (
                            <span className="text-xs font-medium text-slate-600">
                              ({l.userName} · {l.userType})
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-400">
                          {formatIST(l.createdAt)} · IP {l.ip}
                        </p>
                      </div>
                      <Badge tone={tone}>{l.result}</Badge>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ADMIN ACTION LOGS */}
        {tab === 'actions' && (
          <div className="space-y-3">
            {adminActionsQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : !adminActionsQuery.data?.length ? (
              <EmptyState title="No admin actions logged" description="PIN resets, unlocks, role changes, and notice actions appear here." />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {adminActionsQuery.data.map((a) => a.action === 'FEE_PASSBOOK_POSTED'
                  ? (feesVisible && <FeePostingAuditEntry key={a.id} log={a} />)
                  : (a.action === 'STUDENTS_BULK_UPDATED' || a.action === 'TEACHERS_BULK_UPDATED') && a.details.auditVersion === 1
                  ? <RosterBulkAuditEntry key={a.id} log={a} />
                  : (
                  <div key={a.id} className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-slate-900">
                        {a.action.replace(/_/g, ' ')}
                        {a.targetName ? ` · ${a.targetName}` : ''}
                      </p>
                      <p className="text-xs text-slate-500">
                        By {a.adminName} · {formatIST(a.createdAt)}
                      </p>
                      {a.action === 'BACKUP_ZIP_DOWNLOAD_STARTED' && (
                        <p className="text-xs text-slate-600">
                          Database snapshot · Backup manifest
                          {typeof a.details.attachmentCount === 'number' && ` · ${a.details.attachmentCount} R2 attachments`}
                        </p>
                      )}
                    </div>
                    <Badge tone="slate">{a.action}</Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STUDENT ACTIVITY LOGS */}
        {tab === 'studentActivity' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
              <select
                value={selectedStudentId}
                onChange={(e) => handleStudentFilterChange(e.target.value)}
                aria-label="Filter by student"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="">All Students</option>
                {(studentsListQuery.data?.items ?? []).map((stu) => (
                  <option key={stu.id} value={stu.id}>
                    {stu.rollNumber} · {stu.name}
                  </option>
                ))}
              </select>
              <input
                type="search"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search roll no, actor, or details..."
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
              <select
                value={activeStudentCategory}
                onChange={(e) => setStudentCategory(e.target.value)}
                aria-label="Filter student activity category"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ALL">All Categories</option>
                {feesVisible && <option value="FEE">Fee Receipts & Targets</option>}
                {marksVisible && <option value="MARKS">Marks Updates</option>}
                <option value="NOTICE">Notices</option>
                <option value="PROFILE">Profile Updates</option>
                <option value="AUTH">Logins & PIN</option>
                <option value="ACCOUNT">Account Management</option>
              </select>
              <select
                value={studentActorRole}
                onChange={(e) => setStudentActorRole(e.target.value)}
                aria-label="Filter activity actor role"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              >
                <option value="ALL">All Actors</option>
                <option value="STUDENT">Student</option>
                <option value="TEACHER">Teacher</option>
                <option value="ADMIN">Admin</option>
              </select>
              <input
                type="date"
                value={studentDate}
                onChange={(e) => setStudentDate(e.target.value)}
                aria-label="Filter student activity date"
                className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 text-sm"
              />
            </div>

            {(selectedStudentId ||
              studentCategory !== 'ALL' ||
              studentActorRole !== 'ALL' ||
              studentSearch ||
              studentDate) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setStudentCategory('ALL');
                    setStudentActorRole('ALL');
                    setStudentSearch('');
                    setStudentDate('');
                    handleStudentFilterChange('');
                  }}
                  className="text-xs font-semibold text-teal-700 hover:underline"
                >
                  Clear Filters
                </button>
              </div>
            )}

            {studentActivityQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : studentActivityQuery.isError ? (
              <ErrorBanner
                message={
                  studentActivityQuery.error instanceof ApiError
                    ? studentActivityQuery.error.message
                    : 'Failed to load student activity logs.'
                }
                onRetry={() => void studentActivityQuery.refetch()}
              />
            ) : !visibleStudentActivity.length ? (
              <EmptyState
                title="No student activity logged"
                description="Student logins, marks updates, profile changes, and other student activity appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {visibleStudentActivity.map((item) => {
                  const categoryTone =
                    item.action === 'ACCOUNT_LOCKED' || item.action === 'LOGIN_FAILED' || item.action === 'FEE_RECEIPT_REJECTED'
                      ? 'rose'
                      : CATEGORY_TONE[item.category];
                  return (
                    <div
                      key={item.id}
                      className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900">
                            {item.rollNumber} · {item.studentName}
                          </span>
                          <span className="text-xs font-medium text-slate-500">
                            Year {item.studentYear}
                          </span>
                        </div>
                        <p className="text-sm text-slate-700">{item.summary}</p>
                        <p className="text-xs text-slate-400">
                          By {item.actorName} ({item.actorRole}) · {formatIST(item.createdAt)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center gap-1.5 self-start sm:self-center">
                        <Badge tone={categoryTone}>{item.category}</Badge>
                        <Badge tone="slate">{item.action.replace(/_/g, ' ')}</Badge>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Upload Error Detail Modal */}
      <Modal
        open={selectedUpload !== null}
        onClose={() => setSelectedUpload(null)}
        title="Upload Row Errors"
        subtitle={selectedUpload ? `${selectedUpload.fileName} · ${formatIST(selectedUpload.uploadedAt)}` : ''}
      >
        {selectedUpload && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button
                size="sm"
                variant="outline"
                leftIcon={<Download className="h-4 w-4" />}
                onClick={() =>
                  downloadErrorReport(selectedUpload.resultSummary, selectedUpload.uploadType.toLowerCase())
                }
              >
                Download .xlsx Error Report
              </Button>
            </div>
            <ul className="max-h-80 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {selectedUpload.resultSummary.map((err, i) => (
                <li key={i} className="px-3.5 py-2.5 text-xs">
                  <span className="font-bold text-slate-900">Row {err.rowNumber}</span>{' '}
                  <span className="text-slate-500">
                    ({err.field}
                    {err.identifier ? ` · ${err.identifier}` : ''})
                  </span>
                  <p className="mt-0.5 text-rose-700">{err.reason}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={clearScope !== null}
        onClose={() => setClearScope(null)}
        onConfirm={() => void handleConfirmClear()}
        title={clearScope === 'all' ? 'Clear Available Logs?' : `Clear ${clearScope ? TAB_LABELS[clearScope] : 'Logs'}?`}
        description={
          clearScope === 'all'
            ? 'Permanently delete upload logs, marks edit logs, and student activity logs? This also removes the ability to undo marks uploads.'
            : clearScope === 'actions'
              ? 'Permanently delete admin action logs? Only the most recent log clear record will be kept.'
              : clearScope === 'logins'
                ? 'Permanently delete login history? Account locks and failed PIN attempt counts stay in place.'
                : clearScope === 'uploads' || clearScope === 'marks'
                  ? `Permanently delete ${TAB_LABELS[clearScope].toLowerCase()}? This also removes the ability to undo marks uploads.`
                  : clearScope
                    ? `Permanently delete all ${TAB_LABELS[clearScope].toLowerCase()}?`
                    : ''
        }
        confirmLabel={clearScope === 'all' ? 'Clear All Logs' : 'Clear Logs'}
        loading={clearing}
        variant="danger"
      />
    </AppShell>
  );
}
