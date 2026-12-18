import { useState, type FormEvent } from 'react';
import { Upload } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { FEE_ACCOUNTS, FEE_ACCOUNT_LABELS, type FeeAccount } from '../../../shared/feePassbook';
import { parseFeeAmount } from '../../../shared/feeAmounts';
import { amountInIndianWords } from '../../../shared/indianCurrencyWords';
import { FeePassbook } from '../../components/fees/FeePassbook';
import { FeeRefreshButton } from '../../components/fees/FeeRefreshButton';
import { AppShell } from '../../components/layout/AppShell';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { Modal, ConfirmDialog } from '../../components/ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY, formatINR, getISTDateKey } from '../../utils/date';
import { compressReceiptImageToWebp } from '../../utils/image';
import { downloadOfficialReceiptWithProof } from '../../utils/officialFeeReceipt';
import type { StudentFeeReceipt } from '../../types';

export function StudentFeePage() {
  const client = useQueryClient();
  const { showToast } = useToast();
  const fees = useQuery({
    queryKey: queryKeys.myFees,
    queryFn: api.getMyFees,
    refetchInterval: 30 * 1000,
    refetchOnWindowFocus: 'always',
  });
  const [uploadId, setUploadId] = useState('');
  const [account, setAccount] = useState<FeeAccount>('COLLEGE');
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState('');
  const [note, setNote] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploadStage, setUploadStage] = useState<'PREPARING' | 'SENDING' | null>(null);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<StudentFeeReceipt | null>(null);

  function startUpload() {
    setAccount('COLLEGE');
    setAmount('');
    setNote('');
    setFile(null);
    setError('');
    setPaymentDate(getISTDateKey(new Date().toISOString()));
    setUploadId(crypto.randomUUID());
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const paidAmount = parseFeeAmount(amount);
    if (busy || !uploadId) return;
    if (!(paidAmount > 0) || !file || !note.trim()) {
      setError('Enter the amount paid and a payment note, then attach proof.');
      return;
    }
    setError('');
    setBusy(true);
    setUploadStage('PREPARING');
    try {
      const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
      if (!pdf && !/\.(jpe?g|png|webp)$/i.test(file.name) && !/^image\/(jpeg|jpg|png|webp)$/.test(file.type)) {
        throw new Error('Choose a JPG, PNG, WebP, or PDF file.');
      }
      if (file.size > (pdf ? 5 : 15) * 1024 * 1024) throw new Error(pdf ? 'PDF files must be 5 MB or smaller.' : 'Photos must be 15 MB or smaller.');
      const prepared = pdf ? file : await compressReceiptImageToWebp(file);
      setUploadStage('SENDING');
      await api.uploadFeeReceipt({ account, paidAmount, paymentDate, studentComment: note.trim(), file: prepared, submissionId: uploadId });
      setUploadId('');
      showToast('Payment proof submitted for approval.');
      void client.invalidateQueries({ queryKey: ['fees'] });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not submit the payment proof.');
    } finally {
      setBusy(false);
      setUploadStage(null);
    }
  }

  async function removeSubmission() {
    if (!deleteTarget || busy) return;
    setBusy(true);
    try {
      await api.deleteMyFeeReceipt(deleteTarget.id);
      setDeleteTarget(null);
      showToast('Submission removed.');
      await client.invalidateQueries({ queryKey: ['fees'] });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not remove the submission.', 'error');
    } finally {
      setBusy(false);
    }
  }

  const data = fees.data;
  const submissions = data?.items.filter((receipt) =>
    receipt.status !== 'RECEIVED' || (receipt.feeType === 'HOSTEL' && !receipt.account && !receipt.hostelAllocations?.length)
  ) ?? [];
  return (
    <AppShell title="Fee Passbook" showBack backTo="/"
      headerRight={<div className="flex items-center gap-2">
        <FeeRefreshButton label="Refresh passbook" fetching={fees.isFetching} onRefresh={() => void fees.refetch()}
          className="hidden md:grid" />
        <Button size="sm" leftIcon={<Upload className="h-4 w-4" />} onClick={startUpload}>
          <span className="sm:hidden">Upload Proof</span><span className="hidden sm:inline">Upload Payment Proof</span>
        </Button>
      </div>}>
      <div className="space-y-5">
        {fees.isPending && <LoadingSkeleton />}
        {fees.isError && <ErrorBanner message="Could not load your fee passbook." onRetry={() => void fees.refetch()} />}
        {data && <FeePassbook entries={data.entries ?? []} student={data.student} />}
        {submissions.length > 0 && (
          <section className="space-y-2">
            <h2 className="font-semibold text-slate-900">Payment submissions</h2>
            <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
              {submissions.map((receipt) => (
                <li key={receipt.id} className="flex flex-wrap justify-between gap-2 p-3 text-sm">
                  <div>
                    <p className="font-medium">{receipt.account ? FEE_ACCOUNT_LABELS[receipt.account] : 'Historical hostel payment'} · {formatINR(receipt.paidAmount ?? receipt.receivedAmount)}</p>
                    <p className="text-xs text-slate-600">{formatDateDMY(receipt.paymentDate ?? getISTDateKey(receipt.createdAt))} · {
                      receipt.status === 'PENDING' ? 'Awaiting approval' : receipt.status === 'REJECTED' ? 'Declined' : 'Approved · awaiting account assignment'
                    }</p>
                    {receipt.studentComment && <p className="mt-1 text-xs text-slate-700">Your note: {receipt.studentComment}</p>}
                    {receipt.adminComment && <p className="mt-1 text-xs text-slate-700">Admin note: {receipt.adminComment}</p>}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a href={receipt.receiptUrl} target="_blank" rel="noreferrer" className="font-medium text-teal-700 underline">View proof</a>
                    {receipt.status === 'RECEIVED' && receipt.officialReceiptNumber && <Button size="sm" variant="outline"
                      onClick={() => void downloadOfficialReceiptWithProof(receipt.id)
                        .catch((cause) => showToast(cause instanceof Error ? cause.message : 'Could not download receipt and proof.', 'error'))}>
                      Receipt + Uploaded Proof PDF
                    </Button>}
                    {receipt.canRemoveSubmission && <Button size="sm" variant="outline" onClick={() => setDeleteTarget(receipt)}>Remove</Button>}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <Modal open={Boolean(uploadId)} onClose={() => { if (!busy) setUploadId(''); }} title="Upload Payment Proof">
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <Select label="Fee account" value={account} disabled={busy} onChange={(event) => setAccount(event.target.value as FeeAccount)}>
            {FEE_ACCOUNTS.map((value) => <option key={value} value={value}>{FEE_ACCOUNT_LABELS[value]}</option>)}
          </Select>
          <Input label="Amount Paid (₹)" type="number" min="0.01" step="0.01" required disabled={busy} value={amount}
            hint={amountInIndianWords(amount) || undefined}
            onChange={(event) => setAmount(event.target.value)} />
          <Input label="Payment date" type="date" disabled={busy} value={paymentDate} onChange={(event) => setPaymentDate(event.target.value)} />
          <Input label="Payment note" placeholder="For example, payment reference or a short description" required maxLength={400}
            disabled={busy} value={note} onChange={(event) => setNote(event.target.value)} />
          <Input label="Payment proof" type="file" accept="image/jpeg,image/png,image/webp,application/pdf" required disabled={busy}
            className="file:mr-3 file:cursor-pointer file:rounded-lg file:border-0 file:bg-teal-50 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-teal-800 hover:file:bg-teal-100"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          {file && <p className="-mt-2 text-xs text-slate-500">{file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB</p>}
          {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
          <Button type="submit" loading={busy}>{uploadStage === 'PREPARING' ? 'Preparing proof…' : uploadStage === 'SENDING' ? 'Submitting proof…' : 'Submit for Approval'}</Button>
        </form>
      </Modal>
      <ConfirmDialog open={Boolean(deleteTarget)} title="Remove payment submission?" description="The attached proof will be removed."
        confirmLabel="Remove" loading={busy} onClose={() => { if (!busy) setDeleteTarget(null); }} onConfirm={() => void removeSubmission()} />
    </AppShell>
  );
}
