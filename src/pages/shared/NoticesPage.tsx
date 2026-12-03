import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BellOff, CheckSquare, Plus, RefreshCw, Settings, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { isNotificationsEnabledForRole, queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { NoticeCard } from '../../components/notices/NoticeCard';
import { NoticeFormModal } from '../../components/notices/NoticeFormModal';
import { NoticeReadsModal } from '../../components/notices/NoticeReadsModal';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton, Pagination } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { NoticeRecord } from '../../types';

export function NoticesPage() {
  const { session } = useAuth();
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const isAdmin = session?.userType === 'ADMIN';
  const canPost = isAdmin || session?.userType === 'TEACHER';

  const modulesQuery = useModuleSettings();
  const notificationsEnabled = isNotificationsEnabledForRole(
    modulesQuery.data,
    session?.userType
  );

  const [filter, setFilter] = useState<'all' | 'mine' | 'expired'>('all');
  const [page, setPage] = useState(1);
  const [composeOpen, setComposeOpen] = useState(false);
  const [readsTarget, setReadsTarget] = useState<NoticeRecord | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<NoticeRecord | null>(null);
  const [bulkScope, setBulkScope] = useState<'expired' | 'all' | 'ids' | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);

  // Pull-to-refresh touch state
  const touchStartY = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  const noticesQuery = useQuery({
    queryKey: queryKeys.notices({ filter, page, pageSize: 20 }),
    queryFn: () => api.getNotices({ filter, page, pageSize: 20 }),
    enabled: notificationsEnabled,
  });

  const handleRefresh = async () => {
    if (!notificationsEnabled) return;
    await Promise.all([
      noticesQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount }),
    ]);
  };

  const switchFilter = (next: 'all' | 'mine' | 'expired') => {
    setFilter(next);
    setPage(1);
    setSelectMode(false);
    setSelectedIds([]);
  };

  const toggleSelectNotice = (notice: NoticeRecord) => {
    setSelectedIds((prev) =>
      prev.includes(notice.id) ? prev.filter((id) => id !== notice.id) : [...prev, notice.id]
    );
  };

  const handleDeleteSingle = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await api.deleteNotice(deleteTarget.id);
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Notice deleted.');
      setDeleteTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete notice.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleBulkDelete = async () => {
    if (!bulkScope) return;
    setDeleting(true);
    try {
      const res = await api.bulkDeleteNotices(
        bulkScope,
        bulkScope === 'ids' ? selectedIds : undefined
      );
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      if (res.deletedCount === 0) {
        showToast(
          bulkScope === 'expired' ? 'No expired notices to delete.' : 'No notices to delete.',
          'info'
        );
      } else {
        showToast(
          `Deleted ${res.deletedCount} ${bulkScope === 'expired' ? 'expired ' : ''}notice${res.deletedCount === 1 ? '' : 's'}.`
        );
      }
      setPage(1);
      setSelectMode(false);
      setSelectedIds([]);
      setBulkScope(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete notices.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const onTouchStart = (e: React.TouchEvent) => {
    if (window.scrollY <= 2) {
      touchStartY.current = e.touches[0]?.clientY ?? null;
    } else {
      touchStartY.current = null;
    }
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (touchStartY.current === null) return;
    const currentY = e.touches[0]?.clientY ?? 0;
    const delta = currentY - touchStartY.current;
    if (delta > 0 && window.scrollY <= 2) {
      setPullDistance(Math.min(72, delta * 0.5));
    } else {
      setPullDistance(0);
    }
  };

  const onTouchEnd = () => {
    if (pullDistance >= 48) {
      void handleRefresh();
    }
    touchStartY.current = null;
    setPullDistance(0);
  };

  const data = noticesQuery.data;
  const pageIds = data?.items.map((n) => n.id) ?? [];
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  if (!modulesQuery.isLoading && !notificationsEnabled) {
    return (
      <AppShell title="Notices" subtitle="College announcements & circulars">
        <EmptyState
          icon={<BellOff className="h-6 w-6" />}
          title="Notifications & Notices Disabled"
          description="The notifications and notice board module has been turned off by the college admin."
          action={
            isAdmin ? (
              <Button
                variant="primary"
                leftIcon={<Settings className="h-4 w-4" />}
                onClick={() => navigate('/admin/settings')}
              >
                Open Portal Settings
              </Button>
            ) : undefined
          }
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Notices"
      subtitle="College announcements & circulars"
      headerRight={
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void handleRefresh()}
          leftIcon={
            <RefreshCw className={`h-4 w-4 ${noticesQuery.isFetching ? 'animate-spin' : ''}`} />
          }
          aria-label="Refresh notices"
        >
          <span className="hidden sm:inline">Refresh</span>
        </Button>
      }
    >
      <div
        className="space-y-4"
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
      >
        {/* Pull-to-refresh indicator */}
        {pullDistance > 10 && (
          <div
            className="flex items-center justify-center gap-2 text-xs font-semibold text-teal-700 transition-all"
            style={{ height: `${Math.round(pullDistance)}px` }}
          >
            <RefreshCw className={`h-4 w-4 ${pullDistance >= 48 ? 'animate-spin' : ''}`} />
            <span>{pullDistance >= 48 ? 'Release to refresh' : 'Pull to refresh'}</span>
          </div>
        )}

        {/* Filter bar & Admin cleanup controls */}
        {canPost && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => switchFilter('all')}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  filter === 'all' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                All Notices
              </button>
              <button
                type="button"
                onClick={() => switchFilter('mine')}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  filter === 'mine' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                My Notices
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => switchFilter('expired')}
                  className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                    filter === 'expired'
                      ? 'bg-teal-700 text-white'
                      : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  Expired
                </button>
              )}
            </div>

            {isAdmin && (
              <div className="flex flex-wrap items-center gap-1.5">
                {data && data.items.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode((v) => !v);
                      setSelectedIds([]);
                    }}
                    className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      selectMode
                        ? 'border-teal-700 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    {selectMode ? 'Cancel Select' : 'Select'}
                  </button>
                )}

                {selectMode ? (
                  <>
                    {pageIds.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedIds(allPageSelected ? [] : pageIds)
                        }
                        className="inline-flex min-h-[36px] items-center rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        {allPageSelected ? 'Unselect All' : 'Select All'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={selectedIds.length === 0}
                      onClick={() => setBulkScope('ids')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete Selected ({selectedIds.length})
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setBulkScope('expired')}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Trash2 className="h-3.5 w-3.5 text-slate-500" />
                      Clear Expired
                    </button>
                    {data && data.total > 0 && filter !== 'expired' && (
                      <button
                        type="button"
                        onClick={() => setBulkScope('all')}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Delete All
                      </button>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {noticesQuery.isLoading ? (
          <LoadingSkeleton rows={4} />
        ) : noticesQuery.isError ? (
          <ErrorBanner
            message={
              noticesQuery.error instanceof ApiError
                ? noticesQuery.error.message
                : 'Failed to load notices.'
            }
            onRetry={() => void noticesQuery.refetch()}
          />
        ) : !data || data.items.length === 0 ? (
          <EmptyState
            icon={<Bell className="h-6 w-6" />}
            title={
              filter === 'expired'
                ? 'No expired notices'
                : filter === 'mine'
                  ? 'No notices posted by you yet'
                  : 'No active notices right now'
            }
            description={
              filter === 'expired'
                ? 'Expired notices will appear here automatically once past their expiry date.'
                : canPost
                  ? 'Tap the + button below to post a notice for students or faculty.'
                  : 'New college notices and announcements will appear here.'
            }
          />
        ) : (
          <div className="space-y-3">
            {data.items.map((notice) => (
              <NoticeCard
                key={notice.id}
                notice={notice}
                selectable={selectMode}
                selected={selectedIds.includes(notice.id)}
                onToggleSelect={toggleSelectNotice}
                onOpenReads={selectMode ? undefined : (n) => setReadsTarget(n)}
                onDelete={
                  !selectMode && notice.canDelete ? (n) => setDeleteTarget(n) : undefined
                }
              />
            ))}

            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              onPageChange={(next) => {
                setPage(next);
                setSelectedIds([]);
              }}
            />
          </div>
        )}
      </div>

      {/* Floating + button for Admin & Teacher */}
      {canPost && (
        <button
          type="button"
          onClick={() => setComposeOpen(true)}
          aria-label="Post new notice"
          className="fixed bottom-20 right-4 z-30 flex h-14 w-14 items-center justify-center rounded-full bg-teal-700 text-white shadow-lg transition-transform hover:bg-teal-800 active:scale-95 md:bottom-8 md:right-8"
        >
          <Plus className="h-6 w-6" />
        </button>
      )}

      {canPost && (
        <NoticeFormModal open={composeOpen} onClose={() => setComposeOpen(false)} />
      )}

      <NoticeReadsModal
        noticeId={readsTarget?.id ?? null}
        noticeTitle={readsTarget?.title}
        onClose={() => setReadsTarget(null)}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDeleteSingle()}
        title="Delete Notice"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.title}"? It will no longer be visible to students or teachers.`
            : ''
        }
        confirmLabel="Delete Notice"
        loading={deleting}
      />

      <ConfirmDialog
        open={bulkScope !== null}
        onClose={() => setBulkScope(null)}
        onConfirm={() => void handleBulkDelete()}
        title={
          bulkScope === 'expired'
            ? 'Clear Expired Notices'
            : bulkScope === 'ids'
              ? `Delete ${selectedIds.length} Selected Notice${selectedIds.length === 1 ? '' : 's'}`
              : 'Delete All Notices'
        }
        description={
          bulkScope === 'expired'
            ? 'Delete all expired notices permanently from the notice board?'
            : bulkScope === 'ids'
              ? `Permanently delete the ${selectedIds.length} selected notice${selectedIds.length === 1 ? '' : 's'}?`
              : 'Delete all active and expired notices? Students and teachers will no longer see any existing notices.'
        }
        confirmLabel={
          bulkScope === 'expired'
            ? 'Clear Expired'
            : bulkScope === 'ids'
              ? 'Delete Selected'
              : 'Delete All'
        }
        loading={deleting}
      />
    </AppShell>
  );
}
