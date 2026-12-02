import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Bell, ChevronRight, Plus } from 'lucide-react';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { NoticeCard } from './NoticeCard';
import { NoticeFormModal } from './NoticeFormModal';
import { LoadingSkeleton } from '../ui/States';

export function LatestNoticesWidget() {
  const { session } = useAuth();
  const [composeOpen, setComposeOpen] = useState(false);

  const canPost = session?.userType === 'ADMIN' || session?.userType === 'TEACHER';

  const noticesQuery = useQuery({
    queryKey: queryKeys.notices({ home: true, page: 1, pageSize: 3 }),
    queryFn: () => api.getNotices({ page: 1, pageSize: 3 }),
  });

  const items = noticesQuery.data?.items ?? [];

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-teal-700" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Latest Notices
          </h2>
        </div>
        <div className="flex items-center gap-3">
          {canPost && (
            <button
              type="button"
              onClick={() => setComposeOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-teal-50 px-2.5 py-1 text-xs font-semibold text-teal-800 hover:bg-teal-100"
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
            <NoticeCard key={notice.id} notice={notice} compact />
          ))}
        </div>
      )}

      {canPost && (
        <NoticeFormModal open={composeOpen} onClose={() => setComposeOpen(false)} />
      )}
    </section>
  );
}
