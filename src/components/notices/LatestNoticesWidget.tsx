import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, ChevronRight, Plus, X } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { NoticeRecord } from '../../types';
import { ConfirmDialog } from '../ui/Modal';
import { NoticeCard } from './NoticeCard';
import { NoticeFormModal } from './NoticeFormModal';
import { LoadingSkeleton } from '../ui/States';

interface NoticeBellButtonProps {
  open: boolean;
  onToggle: () => void;
}

export function NoticeBellButton({ open, onToggle }: NoticeBellButtonProps) {
  const unreadQuery = useQuery({
    queryKey: queryKeys.unreadNoticeCount,
    queryFn: () => api.getUnreadNoticeCount(),
    staleTime: 30_000,
  });
  const unreadCount = unreadQuery.data?.unreadCount ?? 0;

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      aria-label={open ? 'Hide latest notices' : 'Show latest notices'}
      title={open ? 'Hide notices' : 'Show notices'}
      className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition-colors ${
        open
          ? 'border-teal-600 bg-teal-50 text-teal-800'
          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
      }`}
    >
      <Bell className="h-5 w-5" />
      {unreadCount > 0 && (
        <span className="absolute -right-1.5 -top-1.5 inline-flex min-w-[18px] items-center justify-center rounded-full bg-rose-600 px-1 text-[10px] font-bold leading-[18px] text-white tabular-nums ring-2 ring-white">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  );
}

export function LatestNoticesWidget({ onClose }: { onClose?: () => void }) {
  const { session } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const [composeOpen, setComposeOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<NoticeRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const canPost = session?.userType === 'ADMIN' || session?.userType === 'TEACHER';

  const noticesQuery = useQuery({
    queryKey: queryKeys.notices({ home: true, page: 1, pageSize: 3 }),
    queryFn: () => api.getNotices({ page: 1, pageSize: 3 }),
  });

  const items = noticesQuery.data?.items ?? [];

  const handleDelete = async () => {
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

  return (
    <section className="space-y-2.5 rounded-2xl border border-teal-200/80 bg-teal-50/30 p-3 sm:p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-teal-700" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
            Latest Notices
          </h2>
        </div>
        <div className="flex items-center gap-2">
          {canPost && (
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-100/80 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-200/70"
            >
              <Plus className="h-3.5 w-3.5" />
              Post
            </button>
          )}
          <Link
            to="/notices"
            className="inline-flex items-center gap-0.5 text-xs font-semibold text-teal-700 hover:underline"
          >
            View all
            <ChevronRight className="h-3.5 w-3.5" />
          </Link>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close notices panel"
              className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/60 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {noticesQuery.isLoading ? (
        <LoadingSkeleton rows={2} />
      ) : items.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white px-4 py-5 text-center text-xs text-slate-500">
          No active notices right now.
        </div>
      ) : (
        <div className="space-y-2.5">
          {items.map((notice) => (
            <NoticeCard
              key={notice.id}
              notice={notice}
              compact
              onDelete={notice.canDelete ? (n) => setDeleteTarget(n) : undefined}
            />
          ))}
        </div>
      )}

      {canPost && (
        <NoticeFormModal open={composeOpen} onClose={() => setComposeOpen(false)} />
      )}

      <ConfirmDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void handleDelete()}
        title="Delete Notice"
        description={
          deleteTarget
            ? `Delete "${deleteTarget.title}"? It will no longer be visible to students or teachers.`
            : ''
        }
        confirmLabel="Delete Notice"
        loading={deleting}
      />
    </section>
  );
}
