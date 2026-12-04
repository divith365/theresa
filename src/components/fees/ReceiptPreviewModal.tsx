import { Download, ExternalLink, FileText } from 'lucide-react';
import type { FeeType, NoticeAttachmentType } from '../../types';
import { Modal } from '../ui/Modal';

export interface PreviewableReceipt {
  receiptUrl: string;
  receiptType: NoticeAttachmentType;
  receiptName: string;
  downloadName?: string;
  subtitle?: string;
}

interface ReceiptPreviewModalProps {
  receipt: PreviewableReceipt | null;
  onClose: () => void;
}

export function getReceiptDownloadUrl(url: string): string {
  if (url.startsWith('data:')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}download=1`;
}

export function buildReceiptDownloadName(info: {
  rollNumber: string;
  studentName: string;
  studentSemester: number;
  feeType: FeeType;
  hostelMonth?: string | null;
  receivedDate?: string | null;
  paymentDate?: string | null;
  createdAt: string;
  receiptName: string;
  receiptType: NoticeAttachmentType;
}): string {
  const extMatch = info.receiptName.match(/(\.[a-zA-Z0-9]+)$/);
  const ext = extMatch ? extMatch[1].toLowerCase() : info.receiptType === 'PDF' ? '.pdf' : '.webp';
  const cleanId = info.rollNumber.replace(/[^\w\-]+/g, '_');
  const cleanName = info.studentName.replace(/[^\w\-]+/g, '_');
  const cleanClass = `BSc-Sem${info.studentSemester}`;
  const feeTag =
    info.feeType === 'HOSTEL' && info.hostelMonth ? `HOSTEL-${info.hostelMonth}` : info.feeType;
  const dateTag = info.receivedDate || info.paymentDate || info.createdAt.slice(0, 10);
  return `${cleanId}-${cleanName}-${cleanClass}-${feeTag}-${dateTag}${ext}`;
}

export function ReceiptPreviewModal({ receipt, onClose }: ReceiptPreviewModalProps) {
  return (
    <Modal
      open={receipt !== null}
      onClose={onClose}
      title={receipt?.receiptName || 'Fee Receipt'}
      subtitle={receipt?.subtitle}
      maxWidthClass="max-w-2xl"
    >
      {receipt && (
        <div className="space-y-4">
          {receipt.receiptType === 'IMAGE' ? (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-slate-50 p-2">
              <img
                src={receipt.receiptUrl}
                alt={receipt.receiptName}
                className="mx-auto max-h-[65vh] w-full rounded-lg object-contain bg-white"
              />
            </div>
          ) : (
            <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-700">
                <FileText className="h-6 w-6" />
              </div>
              <div>
                <p className="text-sm font-semibold text-slate-900">{receipt.receiptName}</p>
                <p className="text-xs text-slate-500">PDF Fee Receipt Document</p>
              </div>
              <a
                href={receipt.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <ExternalLink className="h-4 w-4" />
                Open PDF
              </a>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            {!receipt.receiptUrl.startsWith('data:') && (
              <a
                href={receipt.receiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Open Full Size
              </a>
            )}
            <a
              href={getReceiptDownloadUrl(receipt.receiptUrl)}
              download={receipt.downloadName || receipt.receiptName}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Download className="h-3.5 w-3.5" />
              Download Receipt
            </a>
          </div>
        </div>
      )}
    </Modal>
  );
}
