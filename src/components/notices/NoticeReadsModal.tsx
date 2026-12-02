import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, Clock } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { formatISTShort } from '../../utils/date';
import { formatYearOrdinal } from '../../utils/notices';
import { Badge } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../ui/States';

interface NoticeReadsModalProps {
  noticeId: string | null;
  noticeTitle?: string;
  onClose: () => void;
}

export function NoticeReadsModal({ noticeId, noticeTitle, onClose }: NoticeReadsModalProps) {
  const [tab, setTab] = useState<'unread' | 'read'>('unread');

  const query = useQuery({
    queryKey: queryKeys.noticeReads(noticeId ?? ''),
    queryFn: () => api.getNoticeReads(noticeId!),
    enabled: Boolean(noticeId),
  });

  const data = query.data;

  return (
    <Modal
      open={Boolean(noticeId)}
      onClose={onClose}
      title="Notice Read Status"
      subtitle={noticeTitle}
      maxWidthClass="max-w-lg"
    >
      {query.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : query.isError ? (
        <ErrorBanner
          message={
            query.error instanceof ApiError ? query.error.message : 'Failed to load read receipts.'
          }
          onRetry={() => void query.refetch()}
        />
      ) : data ? (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-center">
            <div>
              <p className="text-[11px] font-medium text-slate-500">Target</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">{data.totalTarget}</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-emerald-700">Read</p>
              <p className="text-lg font-bold text-emerald-700 tabular-nums">{data.readCount}</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-amber-700">Not Read</p>
              <p className="text-lg font-bold text-amber-700 tabular-nums">{data.unreadCount}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1">
            <button
              type="button"
              onClick={() => setTab('unread')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'unread' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Clock className="h-3.5 w-3.5" />
              <span>Not Read ({data.unreadCount})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('read')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors ${
                tab === 'read' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Read ({data.readCount})</span>
            </button>
          </div>

          {tab === 'unread' ? (
            data.unreadBy.length === 0 ? (
              <EmptyState
                title="Everyone has read this notice!"
                description="All targeted users have opened this notice."
              />
            ) : (
              <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
                {data.unreadBy.map((u) => (
                  <li key={u.userId} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-slate-900">{u.name}</p>
                      <p className="text-xs text-slate-500">
                        {u.userType === 'STUDENT'
                          ? `${u.rollNumber ?? ''} · ${formatYearOrdinal(u.year)}`
                          : 'Teacher'}
                      </p>
                    </div>
                    <Badge tone="amber">Pending</Badge>
                  </li>
                ))}
              </ul>
            )
          ) : data.readBy.length === 0 ? (
            <EmptyState
              title="No reads yet"
              description="No one in the target audience has opened this notice yet."
            />
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200">
              {data.readBy.map((u) => (
                <li key={u.userId} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">{u.name}</p>
                    <p className="text-xs text-slate-500">
                      {u.userType === 'STUDENT'
                        ? `${u.rollNumber ?? ''} · ${formatYearOrdinal(u.year)}`
                        : 'Teacher'}
                    </p>
                  </div>
                  <span className="shrink-0 text-[11px] font-medium text-emerald-700">
                    {formatISTShort(u.readAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
