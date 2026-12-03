import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, FileText, Image as ImageIcon, Paperclip, Pin, Send, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { NoticeAudienceType, NoticeRecord } from '../../types';
import { compressNoticeImageToWebp } from '../../utils/image';
import { formatAudienceLabel, getDefaultExpiryDateIST, toDateInputIST } from '../../utils/notices';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { Modal } from '../ui/Modal';

interface NoticeFormModalProps {
  open: boolean;
  onClose: () => void;
  existing?: NoticeRecord | null;
  onSaved?: (notice: NoticeRecord) => void;
}

type AudienceOptionKey =
  | 'EVERYONE'
  | 'ALL_STUDENTS'
  | 'ALL_TEACHERS'
  | 'YEAR_1'
  | 'YEAR_2'
  | 'YEAR_3'
  | 'YEAR_4';

function parseAudienceKey(key: AudienceOptionKey): {
  audienceType: NoticeAudienceType;
  audienceYear: number | null;
} {
  if (key === 'EVERYONE') return { audienceType: 'EVERYONE', audienceYear: null };
  if (key === 'ALL_STUDENTS') return { audienceType: 'ALL_STUDENTS', audienceYear: null };
  if (key === 'ALL_TEACHERS') return { audienceType: 'ALL_TEACHERS', audienceYear: null };
  const year = Number(key.split('_')[1]);
  return { audienceType: 'YEAR', audienceYear: year };
}

function toAudienceKey(type: NoticeAudienceType, year: number | null): AudienceOptionKey {
  if (type === 'YEAR' && year && year >= 1 && year <= 4) {
    return `YEAR_${year}` as AudienceOptionKey;
  }
  if (type === 'EVERYONE' || type === 'ALL_STUDENTS' || type === 'ALL_TEACHERS') {
    return type;
  }
  return 'ALL_STUDENTS';
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

export function NoticeFormModal({ open, onClose, existing, onSaved }: NoticeFormModalProps) {
  const { session } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const isAdmin = session?.userType === 'ADMIN';
  const isEdit = Boolean(existing);

  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const [audienceKey, setAudienceKey] = useState<AudienceOptionKey>(
    isAdmin ? 'EVERYONE' : 'ALL_STUDENTS'
  );
  const [isUrgent, setIsUrgent] = useState(false);
  const [isPinned, setIsPinned] = useState(false);
  const [expiresDate, setExpiresDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [removeExistingAttachment, setRemoveExistingAttachment] = useState(false);
  const [notifyAgain, setNotifyAgain] = useState(false);

  const [confirmStep, setConfirmStep] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setConfirmStep(false);
    setFile(null);
    setRemoveExistingAttachment(false);
    setNotifyAgain(false);

    if (existing) {
      setTitle(existing.title);
      setMessage(existing.message);
      setLink(existing.link ?? '');
      setAudienceKey(toAudienceKey(existing.audienceType, existing.audienceYear));
      setIsUrgent(existing.isUrgent);
      setIsPinned(existing.isPinned);
      setExpiresDate(toDateInputIST(existing.expiresAt));
    } else {
      setTitle('');
      setMessage('');
      setLink('');
      setAudienceKey(isAdmin ? 'EVERYONE' : 'ALL_STUDENTS');
      setIsUrgent(false);
      setIsPinned(false);
      setExpiresDate(getDefaultExpiryDateIST(14));
    }
  }, [open, existing, isAdmin]);

  const { audienceType, audienceYear } = parseAudienceKey(audienceKey);

  const audienceCountQuery = useQuery({
    queryKey: ['notices', 'audience-count', audienceType, audienceYear],
    queryFn: () => api.getNoticeAudienceCount(audienceType, audienceYear),
    enabled: open && Boolean(session && (session.userType === 'ADMIN' || session.userType === 'TEACHER')),
  });

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0];
    if (!picked) return;
    setError('');
    const mime = picked.type.toLowerCase();
    if (!ALLOWED_MIME.has(mime) && !/\.(jpe?g|png|webp|pdf)$/i.test(picked.name)) {
      setError('Only JPG, PNG, WebP, or PDF files are allowed.');
      return;
    }
    if (picked.size > MAX_FILE_BYTES) {
      setError('Attachment must be 5 MB or smaller.');
      return;
    }

    const isPdf = mime === 'application/pdf' || /\.pdf$/i.test(picked.name);
    if (isPdf) {
      setFile(picked);
      setRemoveExistingAttachment(false);
      return;
    }

    try {
      const compressed = await compressNoticeImageToWebp(picked);
      setFile(compressed);
      setRemoveExistingAttachment(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to process image.');
    }
  };

  const validateForm = (): string | null => {
    const t = title.trim();
    const m = message.trim();
    if (!t) return 'Title is required.';
    if (t.length > 80) return 'Title must be 80 characters or fewer.';
    if (!m) return 'Message is required.';
    if (m.length > 1000) return 'Message must be 1,000 characters or fewer.';
    if (link.trim()) {
      try {
        const u = new URL(link.trim());
        if (u.protocol !== 'http:' && u.protocol !== 'https:') {
          return 'Link must start with http:// or https://.';
        }
      } catch {
        return 'Please enter a valid URL starting with http:// or https://.';
      }
    }
    return null;
  };

  const buildSummaryText = (): string => {
    const count = audienceCountQuery.data?.count ?? 0;
    const label = formatAudienceLabel(audienceType, audienceYear);
    if (audienceType === 'EVERYONE') {
      return `This will notify about ${count} ${count === 1 ? 'user' : 'users'} (Everyone).`;
    }
    if (audienceType === 'ALL_TEACHERS') {
      return `This will notify about ${count} ${count === 1 ? 'teacher' : 'teachers'}.`;
    }
    if (audienceType === 'ALL_STUDENTS') {
      return `This will notify about ${count} ${count === 1 ? 'student' : 'students'} across all years.`;
    }
    return `This will notify about ${count} ${count === 1 ? 'student' : 'students'} in ${label}.`;
  };

  const handlePrimaryClick = (e: React.FormEvent) => {
    e.preventDefault();
    const err = validateForm();
    if (err) {
      setError(err);
      return;
    }
    setError('');
    if (!isEdit || notifyAgain) {
      setConfirmStep(true);
      return;
    }
    void submitNotice();
  };

  const submitNotice = async () => {
    setSubmitting(true);
    setError('');
    try {
      let saved: NoticeRecord;
      if (isEdit && existing) {
        saved = await api.updateNotice(existing.id, {
          title: title.trim(),
          message: message.trim(),
          link: link.trim() || null,
          audienceType,
          audienceYear,
          isUrgent,
          isPinned: isAdmin ? isPinned : undefined,
          expiresAt: expiresDate || null,
          file,
          removeAttachment: removeExistingAttachment,
          notifyAgain,
        });
        showToast(notifyAgain ? 'Notice updated and push queued.' : 'Notice updated.');
      } else {
        saved = await api.createNotice({
          title: title.trim(),
          message: message.trim(),
          link: link.trim() || null,
          audienceType,
          audienceYear,
          isUrgent,
          isPinned: isAdmin ? isPinned : false,
          expiresAt: expiresDate || null,
          file,
        });
        showToast('Notice posted and push notifications queued.');
      }

      void queryClient.invalidateQueries({ queryKey: ['notices'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      onSaved?.(saved);
      onClose();
    } catch (err) {
      setConfirmStep(false);
      setError(err instanceof ApiError ? err.message : 'Failed to save notice.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEdit ? 'Edit Notice' : 'Post New Notice'}
      subtitle={
        isEdit
          ? 'Update notice details'
          : 'Students and teachers receive an in-app card & push alert'
      }
      maxWidthClass="max-w-xl"
    >
      {confirmStep ? (
        <div className="space-y-4">
          <div className="rounded-2xl border border-teal-200 bg-teal-50 p-4 space-y-2">
            <div className="flex items-center gap-2 text-teal-900">
              <BellRing className="h-5 w-5 shrink-0" />
              <p className="text-sm font-bold">Ready to send notifications</p>
            </div>
            <p className="text-sm font-medium text-teal-800">{buildSummaryText()}</p>
            <div className="rounded-xl bg-white/80 p-3 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-slate-900">{title.trim()}</p>
              <p className="line-clamp-3 text-slate-600">{message.trim()}</p>
            </div>
          </div>

          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {error}
            </p>
          )}

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmStep(false)}
              disabled={submitting}
            >
              Back & Edit
            </Button>
            <Button
              type="button"
              loading={submitting}
              leftIcon={<Send className="h-4 w-4" />}
              onClick={() => void submitNotice()}
            >
              {isEdit ? 'Save & Notify' : 'Confirm & Post'}
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handlePrimaryClick} className="space-y-4">
          {error && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
              {error}
            </div>
          )}

          {/* Title */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="notice-title" className="text-sm font-medium text-slate-700">
                Title <span className="text-rose-600">*</span>
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">{title.length}/80</span>
            </div>
            <input
              id="notice-title"
              type="text"
              maxLength={80}
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Internal Assessment II Timetable"
              className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>

          {/* Message */}
          <div>
            <div className="mb-1 flex items-center justify-between">
              <label htmlFor="notice-message" className="text-sm font-medium text-slate-700">
                Message <span className="text-rose-600">*</span>
              </label>
              <span className="text-[11px] text-slate-400 tabular-nums">
                {message.length}/1000
              </span>
            </div>
            <textarea
              id="notice-message"
              rows={4}
              maxLength={1000}
              required
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Write plain text notice details. Any URLs will be clickable automatically."
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
          </div>

          {/* Audience & Expiry Date */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="notice-audience" className="mb-1 block text-sm font-medium text-slate-700">
                Audience <span className="text-rose-600">*</span>
              </label>
              <select
                id="notice-audience"
                value={audienceKey}
                onChange={(e) => setAudienceKey(e.target.value as AudienceOptionKey)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              >
                {isAdmin && <option value="EVERYONE">Everyone (Teachers &amp; Students)</option>}
                <option value="ALL_STUDENTS">All Students</option>
                {isAdmin && <option value="ALL_TEACHERS">All Teachers</option>}
                <option value="YEAR_1">1st Year Students</option>
                <option value="YEAR_2">2nd Year Students</option>
                <option value="YEAR_3">3rd Year Students</option>
                <option value="YEAR_4">4th Year Students</option>
              </select>
              {audienceCountQuery.data && (
                <p className="mt-1 text-[11px] text-teal-700 font-medium">
                  Reach: ~{audienceCountQuery.data.count}{' '}
                  {audienceCountQuery.data.count === 1 ? 'account' : 'accounts'}
                </p>
              )}
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between gap-2">
                <label htmlFor="notice-expiry" className="block text-sm font-medium text-slate-700">
                  Expiry Date (Optional)
                </label>
                {expiresDate && (
                  <button
                    type="button"
                    onClick={() => setExpiresDate('')}
                    className="text-xs font-semibold text-teal-700 hover:underline"
                  >
                    Clear (No expiry)
                  </button>
                )}
              </div>
              <input
                id="notice-expiry"
                type="date"
                value={expiresDate}
                onChange={(e) => setExpiresDate(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                {expiresDate
                  ? 'Auto-hides after 11:59 PM IST on this date (defaults to 14 days)'
                  : 'No expiry — stays visible until deleted'}
              </p>
            </div>
          </div>

          {/* Link */}
          <Input
            label="Link URL (Optional)"
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://..."
          />

          {/* Attachment */}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-slate-700">
              Attachment (Optional · JPG, PNG, WebP, or PDF · Max 5 MB)
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf"
              onChange={(e) => void handleFilePick(e)}
              className="hidden"
            />

            {file ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-xs text-teal-900">
                  {file.type === 'application/pdf' ? (
                    <FileText className="h-4 w-4 shrink-0" />
                  ) : (
                    <ImageIcon className="h-4 w-4 shrink-0" />
                  )}
                  <span className="truncate font-medium">{file.name}</span>
                  <span className="shrink-0 text-teal-700">
                    ({(file.size / (1024 * 1024)).toFixed(2)} MB)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setFile(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                  aria-label="Remove selected attachment"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ) : existing?.attachmentUrl && !removeExistingAttachment ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2 text-xs text-slate-700">
                  <Paperclip className="h-4 w-4 shrink-0" />
                  <span className="truncate font-medium">
                    {existing.attachmentName || 'Existing attachment'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="text-xs font-semibold text-teal-700 hover:underline"
                  >
                    Replace
                  </button>
                  <button
                    type="button"
                    onClick={() => setRemoveExistingAttachment(true)}
                    className="text-xs font-semibold text-rose-600 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                leftIcon={<Paperclip className="h-4 w-4" />}
                onClick={() => fileInputRef.current?.click()}
              >
                Choose Image or PDF
              </Button>
            )}
          </div>

          {/* Flags */}
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <label className="flex cursor-pointer items-center justify-between gap-3">
              <div>
                <span className="text-sm font-semibold text-rose-700">Mark as Urgent</span>
                <p className="text-[11px] text-slate-500">
                  Shows a red Urgent tag and sorts above normal notices
                </p>
              </div>
              <input
                type="checkbox"
                checked={isUrgent}
                onChange={(e) => setIsUrgent(e.target.checked)}
                className="h-5 w-5 rounded border-slate-300 text-rose-600 focus:ring-rose-500"
              />
            </label>

            {isAdmin && (
              <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-200 pt-2">
                <div className="flex items-start gap-1.5">
                  <Pin className="mt-0.5 h-4 w-4 text-amber-600 shrink-0" />
                  <div>
                    <span className="text-sm font-semibold text-slate-900">Pin to Top</span>
                    <p className="text-[11px] text-slate-500">
                      Admin only · Keeps notice pinned at the top of the list
                    </p>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                />
              </label>
            )}

            {isEdit && (
              <label className="flex cursor-pointer items-center justify-between gap-3 border-t border-slate-200 pt-2">
                <div>
                  <span className="text-sm font-semibold text-teal-800">Notify again</span>
                  <p className="text-[11px] text-slate-500">
                    Send a fresh push notification about this updated notice
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={notifyAgain}
                  onChange={(e) => setNotifyAgain(e.target.checked)}
                  className="h-5 w-5 rounded border-slate-300 text-teal-700 focus:ring-teal-500"
                />
              </label>
            )}
          </div>

          <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting} leftIcon={<Send className="h-4 w-4" />}>
              {isEdit ? (notifyAgain ? 'Review & Notify' : 'Save Changes') : 'Review & Post'}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
