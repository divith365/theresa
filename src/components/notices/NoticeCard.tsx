import { Link } from 'react-router-dom';
import { Eye, FileText, Image as ImageIcon, Link2, Pin, Trash2 } from 'lucide-react';
import type { NoticeRecord } from '../../types';
import { formatISTShort } from '../../utils/date';
import { formatAudienceLabel } from '../../utils/notices';
import { Badge } from '../ui/Badge';

interface NoticeCardProps {
  notice: NoticeRecord;
  compact?: boolean;
  onOpenReads?: (notice: NoticeRecord) => void;
  onDelete?: (notice: NoticeRecord) => void;
  selectable?: boolean;
  selected?: boolean;
  onToggleSelect?: (notice: NoticeRecord) => void;
}

export function NoticeCard({
  notice,
  compact = false,
  onOpenReads,
  onDelete,
  selectable = false,
  selected = false,
  onToggleSelect,
}: NoticeCardProps) {
  const firstLine = notice.message.split(/\r?\n/)[0]?.trim() ?? '';
  const showReadsAction = Boolean(notice.canSeeReads && onOpenReads);
  const showDeleteAction = Boolean(notice.canDelete && onDelete);

  return (
    <div
      className={`group relative rounded-2xl border bg-white transition-colors ${
        selected
          ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-500'
          : !notice.isRead
            ? 'border-teal-300 bg-teal-50/20 shadow-xs'
            : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <Link
        to={`/notices/${notice.id}`}
        onClick={(e) => {
          if (selectable && onToggleSelect) {
            e.preventDefault();
            onToggleSelect(notice);
          }
        }}
        className={`block ${compact ? 'p-3.5' : 'p-4'} focus:outline-none`}
      >
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-start gap-2">
            {selectable && (
              <input
                type="checkbox"
                checked={selected}
                onChange={() => onToggleSelect?.(notice)}
                onClick={(e) => e.stopPropagation()}
                aria-label={`Select notice ${notice.title}`}
                className="mt-1 h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
              />
            )}
            {!selectable && !notice.isRead && (
              <span
                className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-teal-600 ring-2 ring-teal-100"
                aria-label="Unread notice"
                title="Unread"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                {notice.isPinned && (
                  <span
                    className="inline-flex items-center gap-0.5 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800"
                    title="Pinned notice"
                  >
                    <Pin className="h-3 w-3" />
                    Pinned
                  </span>
                )}
                {notice.isUrgent && (
                  <span className="inline-flex items-center rounded-full bg-rose-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                    Urgent
                  </span>
                )}
                {notice.isExpired && (
                  <Badge tone="slate" className="text-[10px] py-0 px-2">
                    Expired
                  </Badge>
                )}
              </div>

              <h3
                className={`mt-1 text-sm leading-snug text-slate-900 group-hover:text-teal-800 ${
                  !notice.isRead ? 'font-bold' : 'font-semibold'
                }`}
              >
                {notice.title}
              </h3>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 text-slate-400">
            {notice.attachmentType === 'IMAGE' && (
              <span title="Image attachment" className="rounded-lg bg-slate-100 p-1.5 text-slate-600">
                <ImageIcon className="h-3.5 w-3.5" />
              </span>
            )}
            {notice.attachmentType === 'PDF' && (
              <span title="PDF attachment" className="rounded-lg bg-slate-100 p-1.5 text-slate-600">
                <FileText className="h-3.5 w-3.5" />
              </span>
            )}
            {notice.link && (
              <span title="External link" className="rounded-lg bg-slate-100 p-1.5 text-slate-600">
                <Link2 className="h-3.5 w-3.5" />
              </span>
            )}
          </div>
        </div>

        {firstLine && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-slate-600">
            {firstLine}
          </p>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-slate-700">{notice.creatorName}</span>
            <span>·</span>
            <span>{formatISTShort(notice.createdAt)}</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 font-medium text-slate-600">
              {formatAudienceLabel(notice.audienceType, notice.audienceYear)}
            </span>
          </div>
        </div>
      </Link>

      {(showReadsAction || showDeleteAction) && (
        <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-4 py-2">
          {showReadsAction && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenReads?.(notice);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-teal-700 hover:bg-teal-50"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>
                {notice.readCount ?? 0} {(notice.readCount ?? 0) === 1 ? 'read' : 'reads'} · View list
              </span>
            </button>
          )}
          {showDeleteAction && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDelete?.(notice);
              }}
              aria-label={`Delete notice ${notice.title}`}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
