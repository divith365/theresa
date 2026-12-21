import { Zip, ZipPassThrough, strToU8 } from 'fflate';
import { FEE_ACCOUNT_LABELS } from '../../shared/feePassbook';
import { api, ApiError } from '../api/client';
import { getISTDateKey } from './date';
import { createPaymentIndexExcel } from './feePassbookExcel';
import { createOfficialFeeReceiptPdf } from './officialFeeReceipt';

const statusFolder = { RECEIVED: 'Approved', PENDING: 'Pending', REJECTED: 'Declined' };
const proofExtensions: Record<string, string> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
};

export async function createFeePaymentRecordZip(
  record: Awaited<ReturnType<typeof api.getStudentPaymentRecord>>,
  fetchProof: (id: string) => Promise<Blob>,
  onProgress: (completed: number, total: number) => void,
) {
  const { student, items, entries } = record;
  const parts: BlobPart[] = [];
  let archiveError: Error | null = null;
  const zip = new Zip((error, chunk) => {
    if (error) { archiveError = error; return; }
    parts.push(chunk.buffer instanceof ArrayBuffer
      ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : new Uint8Array(chunk));
  });
  const addFile = (path: string, data: Uint8Array) => {
    const file = new ZipPassThrough(path);
    zip.add(file);
    file.push(data, true);
  };
  const rows: (string | number | null)[][] = [];
  let missingProofs = 0;
  for (const [index, item] of items.entries()) {
    const folder = statusFolder[item.status];
    const basename = String(index + 1).padStart(3, '0');
    let officialFile = '';
    let proofFile = '';
    if (item.status === 'RECEIVED' && item.officialReceiptNumber && item.receivedDate) {
      const pdf = await createOfficialFeeReceiptPdf({
        receipt: item, student: { name: student.name, rollNumber: student.rollNumber, semesterAtSubmission: item.semesterAtSubmission }, entries,
      });
      officialFile = `${folder}/${basename}-Receipt-${item.officialReceiptNumber}.pdf`;
      addFile(officialFile, new Uint8Array(pdf.output('arraybuffer')));
    }
    try {
      const proof = await fetchProof(item.id);
      const extension = proofExtensions[proof.type.split(';', 1)[0]]
        ?? /\.(pdf|jpe?g|png|webp)$/i.exec(item.receiptName)?.[1]?.toLowerCase()
        ?? (item.receiptType === 'PDF' ? 'pdf' : 'webp');
      if (!proof.size) throw new Error('An uploaded proof is empty.');
      proofFile = `${folder}/${basename}-Original-Proof.${extension}`;
      addFile(proofFile, new Uint8Array(await proof.arrayBuffer()));
    } catch (error) {
      if (!(error instanceof ApiError) || (error.status !== 404 && error.status !== 410)) throw error;
      missingProofs += 1;
    }
    const account = item.hostelAllocations?.length
      ? [...new Set(item.hostelAllocations.map(({ component }) => FEE_ACCOUNT_LABELS[component]))].join(' + ')
      : item.account ? FEE_ACCOUNT_LABELS[item.account] : 'Hostel fee';
    rows.push([
      item.recordDate, getISTDateKey(item.createdAt), folder, account, item.paidAmount,
      item.status === 'RECEIVED' ? item.receivedAmount : null, item.receivedDate,
      item.reviewedAt ? getISTDateKey(item.reviewedAt) : null, item.semesterAtSubmission, item.officialReceiptNumber ?? null,
      item.studentComment, item.adminComment, officialFile || (item.status === 'RECEIVED' ? 'Unavailable' : ''), proofFile || 'Missing from storage',
    ]);
    onProgress(index + 1, items.length);
  }
  addFile('Payment-Index.xlsx', await createPaymentIndexExcel(student, rows));
  addFile('Read-Me.txt', strToU8([
    'Student Payment Record', student.name, `Reg No. ${student.registrationNumber ?? '—'} · Roll No. ${student.rollNumber}`,
    'See Payment-Index.xlsx for dates, status, submitted and approved amounts, and notes.',
    'Original proofs are student submissions. Official receipts are listed separately for approved payments.',
    'For current balances and all passbook transactions, use the Passbook PDF or Excel export.',
  ].join('\n')));
  zip.end();
  if (archiveError) throw archiveError;
  return { archive: new Blob(parts, { type: 'application/zip' }), missingProofs };
}

export function saveFeePaymentRecordZip(archive: Blob, registrationNumber: string | null, rollNumber: string) {
  const identifier = (registrationNumber || rollNumber).replace(/[^a-z0-9_-]+/gi, '-').slice(0, 64) || 'Student';
  const url = URL.createObjectURL(archive);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Payment-Record-${identifier}-${getISTDateKey(new Date().toISOString())}.zip`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
