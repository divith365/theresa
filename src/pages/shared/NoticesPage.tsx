import React, { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Plus, RefreshCw } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { NoticeCard } from '../../components/notices/NoticeCard';
import { NoticeFormModal } from '../../components/notices/NoticeFormModal';
import { NoticeReadsModal } from '../../components/notices/NoticeReadsModal';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton, Pagination } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import type { NoticeRecord } from '../../types';

export function NoticesPage() {
  const { session } = useAuth();
  const queryClient = useQueryClient();

  const canPost = session?.userType === 'ADMIN' || session?.userType === 'TEACHER';

  const [filter, setFilter] = useState<'all' | 'mine'>('all');
  const [page, setPage] = useState(1);
  const [composeOpen, setComposeOpen] = useState(false);
  const [readsTarget, setReadsTarget] = useState<NoticeRecord | null>(null);

  // Pull-to-refresh touch state
  const touchStartY = useRef<number | null>(null);
  const [pullDistance, setPullDistance] = useState(0);

  const noticesQuery = useQuery({
    queryKey: queryKeys.notices({ filter, page, pageSize: 20 }),
    queryFn: () => api.getNotices({ filter, page, pageSize: 20 }),
  });

  const handleRefresh = async () => {
    await Promise.all([
      noticesQuery.refetch(),
      queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount }),
    ]);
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

        {/* Filter bar for Admin / Teacher */}
        {canPost && (
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
              <button
                type="button"
                onClick={() => {
                  setFilter('all');
                  setPage(1);
                }}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  filter === 'all' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                All Notices
              </button>
              <button
                type="button"
                onClick={() => {
                  setFilter('mine');
                  setPage(1);
                }}
                className={`min-h-[36px] rounded-lg px-3.5 text-xs font-semibold transition-colors ${
                  filter === 'mine' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                My Notices
              </button>
            </div>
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
            title={filter === 'mine' ? 'No notices posted by you yet' : 'No notices right now'}
            description={
              canPost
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
                onOpenReads={(n) => setReadsTarget(n)}
              />
            ))}

            <Pagination
              page={data.page}
              totalPages={data.totalPages}
              total={data.total}
              onPageChange={(next) => setPage(next)}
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
    </AppShell>
  );
}
