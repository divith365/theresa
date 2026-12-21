import { useState } from 'react';
import { Download } from 'lucide-react';
import { api } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import { getISTDateKey } from '../../utils/date';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { Modal } from '../ui/Modal';
import { ErrorBanner } from '../ui/States';

export function PaymentRecordDownload({ studentId, disabled }: { studentId: string; disabled: boolean }) {
  const { showToast } = useToast();
  const today = getISTDateKey(new Date().toISOString());
  const [open, setOpen] = useState(false);
  const [dateMode, setDateMode] = useState('all');
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const busy = Boolean(progress);
  const invalidRange = dateMode === 'range' && (!from || !to || from > to || to > today);

  async function download() {
    if (busy || invalidRange) return;
    setError('');
    setProgress('Loading payment history…');
    try {
      const record = await api.getStudentPaymentRecord(studentId, dateMode === 'range' ? { from, to } : undefined);
      if (!record.items.length) {
        setError(dateMode === 'range' ? 'No payment submissions in this date range.' : 'This student has no payment submissions.');
        return;
      }
      const { createFeePaymentRecordZip, saveFeePaymentRecordZip } = await import('../../utils/feePaymentRecordZip');
      setProgress(`Preparing 0 of ${record.items.length} payments…`);
      const { archive, missingProofs } = await createFeePaymentRecordZip(record, api.getPaymentRecordProof,
        (done, total) => setProgress(`Preparing ${done} of ${total} payments…`));
      saveFeePaymentRecordZip(archive, record.student.registrationNumber, record.student.rollNumber);
      setOpen(false);
      showToast(missingProofs ? `ZIP downloaded. ${missingProofs} missing proof file${missingProofs === 1 ? '' : 's'} marked in the index.`
        : 'Payment record ZIP downloaded.', missingProofs ? 'info' : 'success');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not prepare the payment record.');
    } finally {
      setProgress('');
    }
  }

  return (
    <>
      <Button type="button" size="sm" variant="outline" disabled={disabled} aria-label="Payment Record ZIP"
        title="Download Payment Record ZIP" leftIcon={<Download className="size-4" aria-hidden="true" />}
        onClick={() => { setError(''); setOpen(true); }}>
        <span className="sm:hidden">Payment ZIP</span><span className="hidden sm:inline">Payment Record ZIP</span>
      </Button>
      <Modal open={open} onClose={() => { if (!busy) setOpen(false); }} title="Payment Record ZIP" maxWidthClass="max-w-sm">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void download(); }}>
          <p className="text-sm text-slate-600">Includes a payment index, official receipts, and original proofs for approved, pending, and declined submissions.</p>
          <Select label="Payment dates" value={dateMode} disabled={busy} onChange={(event) => setDateMode(event.target.value)}>
            <option value="all">All dates</option>
            <option value="range">Date range</option>
          </Select>
          {dateMode === 'range' && <div className="grid grid-cols-2 gap-2">
            <Input label="From" type="date" value={from} max={to || today} required disabled={busy}
              onChange={(event) => setFrom(event.target.value)} />
            <Input label="To" type="date" value={to} min={from || undefined} max={today} required disabled={busy}
              onChange={(event) => setTo(event.target.value)} />
          </div>}
          {progress && <p role="status" className="text-sm text-slate-600">{progress}</p>}
          {error && <ErrorBanner message={error} />}
          <Button type="submit" fullWidth loading={busy} disabled={invalidRange}>Download ZIP</Button>
        </form>
      </Modal>
    </>
  );
}
