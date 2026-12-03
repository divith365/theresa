import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BellOff,
  CalendarClock,
  Download,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Pin,
  Trash2,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { isNotificationsEnabledForRole, queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { NoticeFormModal } from '../../components/notices/NoticeFormModal';
import { NoticeReadsModal } from '../../components/notices/NoticeReadsModal';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { ConfirmDialog } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { formatIST } from '../../utils/date';
import { formatAudienceLabel, splitPlainTextWithLinks } from '../../utils/notices';

export function NoticeDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { session } = useAuth();
  const { showToast } = useToast();

  const modulesQuery = useModuleSettings();
  const notificationsEnabled = isNotificationsEnabledForRole(
    modulesQuery.data,
    session?.userType
  );

  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [readsOpen, setReadsOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const noticeQuery = useQuery({
    queryKey: queryKeys.notice(id ?? ''),
    queryFn: () => api.getNoticeById(id!),
    enabled: Boolean(id) && notificationsEnabled,
    retry: false,
  });

  // Refresh unread count & list caches once opened (server recorded read on GET)
  useEffect(() => {
    if (noticeQuery.isSuccess) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount });
      void queryClient.invalidateQueries({ queryKey: ['notices', 'list'] });
    }
  }, [noticeQuery.isSuccess, queryClient]);

  const notice = noticeQuery.data;

  const handleDelete = async () => {
    if (!notice) return;
    setDeleting(true);
    try {
      await api.deleteNotice(notice.id);
      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Notice deleted.');
      navigate('/notices', { replace: true });
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete notice.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  if (!modulesQuery.isLoading && !notificationsEnabled) {
    return (
      <AppShell title="Notice Details" showBack backTo="/">
        <EmptyState
          icon={<BellOff className="h-6 w-6" />}
          title="Notifications & Notices Disabled"
          description="This module has been disabled by the college admin."
        />
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Notice Details"
      subtitle={notice ? formatAudienceLabel(notice.audienceType, notice.audienceYear) : undefined}
      showBack
      backTo="/notices"
    >
      {noticeQuery.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : noticeQuery.isError ? (
        <div className="space-y-4">
          <ErrorBanner
            message={
              noticeQuery.error instanceof ApiError
                ? noticeQuery.error.message
                : 'Unable to load this notice.'
            }
            onRetry={() => void noticeQuery.refetch()}
          />
          <Button variant="outline" onClick={() => navigate('/notices')}>
            Back to Notices
          </Button>
        </div>
      ) : notice ? (
        <div className="space-y-4">
          <article className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6 space-y-4">
            {/* Badges */}
            <div className="flex flex-wrap items-center gap-1.5">
              {notice.isPinned && (
                <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800">
                  <Pin className="h-3.5 w-3.5" />
                  Pinned
                </span>
              )}
              {notice.isUrgent && (
                <span className="inline-flex items-center rounded-full bg-rose-600 px-2.5 py-0.5 text-xs font-bold uppercase tracking-wide text-white">
                  Urgent
                </span>
              )}
              <Badge tone="teal">
                {formatAudienceLabel(notice.audienceType, notice.audienceYear)}
              </Badge>
              {notice.isExpired && <Badge tone="rose">Expired</Badge>}
            </div>

            {/* Title & Meta */}
            <div className="space-y-1.5 border-b border-slate-100 pb-4">
              <h2 className="text-lg font-bold leading-snug text-slate-900 sm:text-xl">
                {notice.title}
              </h2>
              <p className="text-xs text-slate-500">
                Posted by <span className="font-semibold text-slate-700">{notice.creatorName}</span>
                {notice.creatorRole ? ` (${notice.creatorRole})` : ''} · {formatIST(notice.createdAt)}
              </p>
              {notice.expiresAt && (
                <p className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <CalendarClock className="h-3.5 w-3.5 text-slate-400" />
                  <span>
                    {notice.isExpired ? 'Expired on ' : 'Visible until '}
                    {formatIST(notice.expiresAt)}
                  </span>
                </p>
              )}
            </div>

            {/* Plain-text Message with safe URL auto-linking */}
            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">
              {splitPlainTextWithLinks(notice.message).map((seg, i) =>
                seg.type === 'link' ? (
                  <a
                    key={i}
                    href={seg.value}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-teal-700 underline break-all hover:text-teal-900"
                  >
                    {seg.value}
                  </a>
                ) : (
                  <span key={i}>{seg.value}</span>
                )
              )}
            </div>

            {/* Optional Link Button */}
            {notice.link && (
              <div className="pt-1">
                <a
                  href={notice.link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800"
                >
                  <ExternalLink className="h-4 w-4 shrink-0" />
                  <span>Open Attached Link</span>
                </a>
              </div>
            )}

            {/* Optional Attachment */}
            {notice.attachmentUrl && notice.attachmentType === 'IMAGE' && (
              <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
                <a href={notice.attachmentUrl} target="_blank" rel="noopener noreferrer">
                  <img
                    src={notice.attachmentUrl}
                    alt={notice.attachmentName || 'Notice attachment'}
                    className="mx-auto max-h-[420px] w-full rounded-lg object-contain bg-white"
                  />
                </a>
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="truncate text-xs text-slate-500">
                    {notice.attachmentName || 'Image attachment'}
                  </span>
                  <a
                    href={`${notice.attachmentUrl}${notice.attachmentUrl.includes('?') ? '&' : '?'}download=1`}
                    download={notice.attachmentName || 'notice-image'}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
              </div>
            )}

            {notice.attachmentUrl && notice.attachmentType === 'PDF' && (
              <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700">
                    <FileText className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {notice.attachmentName || 'Document.pdf'}
                    </p>
                    <p className="text-xs text-slate-500">PDF Attachment</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a
                    href={notice.attachmentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 sm:flex-none"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open PDF
                  </a>
                  <a
                    href={`${notice.attachmentUrl}${notice.attachmentUrl.includes('?') ? '&' : '?'}download=1`}
                    download={notice.attachmentName || 'notice.pdf'}
                    className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 sm:flex-none"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download
                  </a>
                </div>
              </div>
            )}
          </article>

          {/* Management Controls (Admin any; Teacher own) */}
          {(notice.canSeeReads || notice.canEdit || notice.canDelete) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
              {notice.canSeeReads && (
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Eye className="h-4 w-4" />}
                  onClick={() => setReadsOpen(true)}
                >
                  Read Status ({notice.readCount ?? 0})
                </Button>
              )}

              <div className="flex flex-wrap gap-2">
                {notice.canEdit && (
                  <Button
                    variant="outline"
                    size="sm"
                    leftIcon={<Edit3 className="h-4 w-4" />}
                    onClick={() => setEditOpen(true)}
                  >
                    Edit
                  </Button>
                )}
                {notice.canDelete && (
                  <Button
                    variant="danger"
                    size="sm"
                    leftIcon={<Trash2 className="h-4 w-4" />}
                    onClick={() => setDeleteOpen(true)}
                  >
                    Delete
                  </Button>
                )}
              </div>
            </div>
          )}
        </div>
      ) : null}

      {notice && (
        <>
          <NoticeFormModal
            open={editOpen}
            onClose={() => setEditOpen(false)}
            existing={notice}
            onSaved={() => void noticeQuery.refetch()}
          />
          <NoticeReadsModal
            noticeId={readsOpen ? notice.id : null}
            noticeTitle={notice.title}
            onClose={() => setReadsOpen(false)}
          />
          <ConfirmDialog
            open={deleteOpen}
            onClose={() => setDeleteOpen(false)}
            onConfirm={() => void handleDelete()}
            title="Delete Notice"
            description={`Are you sure you want to delete "${notice.title}"? It will no longer be visible to students or teachers.`}
            confirmLabel="Delete Notice"
            loading={deleting}
          />
        </>
      )}
    </AppShell>
  );
}
