import { useEffect, useState } from 'react';
import type { TeacherSort, TeacherSortField } from '../../../shared/rosterSort';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Download, Pencil, Plus, Search, Upload, UserCog, Users } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { UploadWizardModal } from '../../components/common/UploadWizardModal';
import { RosterAccountManager } from '../../components/common/RosterAccountManager';
import { RosterBulkUpdateModal } from '../../components/common/RosterBulkUpdateModal';
import { RosterSortButton, rosterSortDirection } from '../../components/common/RosterSortButton';
import { AppShell } from '../../components/layout/AppShell';
import { TeacherFormModal } from '../../components/teachers/TeacherFormModal';
import { Badge, StatusBadge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton, Pagination } from '../../components/ui/States';
import { exportTeachersToExcel } from '../../utils/excel';
import type { TeacherProfile } from '../../types';
import { formatPhoneDisplay } from '../../utils/phone';

export function TeachersPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const [search, setSearch] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [sort, setSort] = useState<TeacherSort>('name_asc');
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherProfile | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [updateOpen, setUpdateOpen] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQ(search.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const query = useQuery({
    queryKey: queryKeys.teachers({ q: debouncedQ, sort, page }),
    queryFn: () => api.getTeachers({ q: debouncedQ, sort, page, pageSize: 25 }),
  });

  const data = query.data;
  const toggleSort = (field: TeacherSortField) => {
    setSort((current) => `${field}_${current === `${field}_asc` ? 'desc' : 'asc'}`);
    setPage(1);
  };
  const canExport = !query.isError && (data?.total ?? 0) > 0 && search.trim() === debouncedQ;

  const handleExport = async () => {
    if (!canExport || exporting) return;
    setExporting(true);
    try {
      const first = await api.getTeachers({ q: debouncedQ, sort, page: 1, pageSize: 100 });
      const all = [...first.items];
      if (!all.length) {
        showToast('No teacher records match the current filters.', 'info');
        void query.refetch();
        return;
      }
      for (let p = 2; p <= first.totalPages; p++) {
        const next = await api.getTeachers({ q: debouncedQ, sort, page: p, pageSize: 100 });
        all.push(...next.items);
      }
      await exportTeachersToExcel(all);
      showToast(`Exported ${all.length} teacher record${all.length === 1 ? '' : 's'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <AppShell
      title="Teachers"
      subtitle="Faculty & staff accounts"
      headerRight={
        <div className="flex items-center gap-1.5">
          <Button type="button" size="sm" variant="outline"
            className="max-md:!w-10 max-md:!gap-0 max-md:!px-0"
            leftIcon={<UserCog aria-hidden="true" className="h-4 w-4" />}
            aria-label="Manage teacher accounts" title="Manage Accounts" onClick={() => setManageOpen(true)}>
            <span className="hidden md:inline">Manage Accounts</span>
          </Button>
          <Button type="button" size="sm" className="!w-10 !px-0"
            aria-label="Add teacher" title="Add Teacher" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden="true" className="h-5 w-5" />
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-1.5" aria-label="Teacher Excel actions">
          <Button size="sm" variant="outline" loading={exporting} disabled={!canExport}
            title="Export the current filtered list to Excel"
            leftIcon={<Download aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => void handleExport()}>
            Export
          </Button>
          <Button size="sm" variant="outline" title="Upload the template to create new teacher accounts in bulk"
            leftIcon={<Upload aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => setUploadOpen(true)}>
            Add in Bulk
          </Button>
          <Button size="sm" variant="outline" title="Edit a teacher export to update existing records"
            leftIcon={<Pencil aria-hidden="true" className="h-3.5 w-3.5" />} onClick={() => setUpdateOpen(true)}>
            Bulk Update
          </Button>
        </div>
        {/* Search & Sort Bar */}
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-3 h-4.5 w-4.5 text-slate-400" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by teacher name, phone, or role..."
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white pl-10 pr-4 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>
          <div className="flex items-center gap-1 text-xs text-slate-600">
            <div className="mr-auto flex items-center gap-1 md:hidden">
              <RosterSortButton field="name" label="Name" sort={sort} onSort={toggleSort} compact />
              <RosterSortButton field="status" label="Status" sort={sort} onSort={toggleSort} compact />
            </div>
            {data && !query.isError && search.trim() === debouncedQ && (
              <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium tabular-nums text-slate-700">
                {data.total} {debouncedQ ? (data.total === 1 ? 'match' : 'matches') : (data.total === 1 ? 'teacher' : 'teachers')}
              </span>
            )}
          </div>
        </div>

        {query.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : query.isError ? (
          <ErrorBanner
            message={query.error instanceof ApiError ? query.error.message : 'Failed to load teachers.'}
            onRetry={() => void query.refetch()}
          />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={debouncedQ ? 'No matching teachers' : 'No teachers yet'}
            description={
              debouncedQ
                ? `No teachers match "${debouncedQ}".`
                : 'Add a teacher manually or upload an Excel sheet.'
            }
            action={
              !debouncedQ ? (
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => setUploadOpen(true)}>
                    Bulk Upload
                  </Button>
                  <Button onClick={() => setAddOpen(true)}>Add Teacher</Button>
                </div>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-2.5 md:hidden">
              {data.items.map((t) => (
                <div key={t.id} className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white pr-3">
                  <button
                    type="button"
                    onClick={() => navigate(`/admin/teachers/${t.id}`)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-3 rounded-2xl p-4 text-left active:bg-slate-50"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <TeacherAvatar name={t.name} photoUrl={t.photoUrl} />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-slate-900">{t.name}</p>
                        <p className="text-xs text-slate-500 tabular-nums">{formatPhoneDisplay(t.phone)}</p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={t.status} />
                          {t.roleLabelName && <Badge tone="teal">{t.roleLabelName}</Badge>}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-slate-400" />
                  </button>
                  <Button variant="outline" size="sm" aria-label={`Edit ${t.name}`} onClick={() => setEditingTeacher(t)}>
                    <Pencil className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'name')} className="px-4 py-3">
                      <RosterSortButton field="name" label="Name" sort={sort} onSort={toggleSort} />
                    </th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3">Role Label</th>
                    <th scope="col" aria-sort={rosterSortDirection(sort, 'status')} className="px-4 py-3">
                      <RosterSortButton field="status" label="Status" sort={sort} onSort={toggleSort} />
                    </th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((t) => (
                    <tr
                      key={t.id}
                      onClick={() => navigate(`/admin/teachers/${t.id}`)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <TeacherAvatar name={t.name} photoUrl={t.photoUrl} />
                          <div>
                            <p className="font-semibold text-slate-900">{t.name}</p>
                            {t.qualification && (
                              <p className="text-xs text-slate-500">{t.qualification}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-700">
                        {formatPhoneDisplay(t.phone)}
                      </td>
                      <td className="px-4 py-3">
                        {t.roleLabelName ? (
                          <Badge tone="teal">{t.roleLabelName}</Badge>
                        ) : (
                          <span className="text-xs text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={t.status} />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Button variant="outline" size="sm" aria-label={`Edit ${t.name}`} onClick={(event) => {
                          event.stopPropagation();
                          setEditingTeacher(t);
                        }}>
                          Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>

      <TeacherFormModal open={addOpen || editingTeacher !== null} teacher={editingTeacher} onClose={() => {
        setAddOpen(false);
        setEditingTeacher(null);
      }} />
      {manageOpen && <RosterAccountManager userType="TEACHER" onClose={() => setManageOpen(false)} />}
      <UploadWizardModal open={uploadOpen} onClose={() => setUploadOpen(false)} type="TEACHERS" />
      {updateOpen && <RosterBulkUpdateModal kind="teacher"
        onClose={() => setUpdateOpen(false)} onExport={handleExport} exporting={exporting} canExport={canExport} />}
    </AppShell>
  );
}

function TeacherAvatar({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  if (photoUrl) {
    return (
      <img
        src={photoUrl}
        alt={name}
        className="profile-photo-preview h-10 w-10 shrink-0 rounded-full border border-slate-200 object-cover"
      />
    );
  }
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-100 text-xs font-bold text-teal-800">
      {initials || 'TR'}
    </div>
  );
}
