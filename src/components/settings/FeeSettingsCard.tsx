import { useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/client';
import { parseReceiptNumber, MAX_RECEIPT_NUMBER } from '../../../shared/hostelFees';
import { useToast } from '../../context/ToastContext';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ErrorBanner } from '../ui/States';

export function FeeSettingsCard() {
  const client = useQueryClient();
  const { showToast } = useToast();
  const query = useQuery({ queryKey: ['fees', 'receipt-number'], queryFn: api.getReceiptNumberSettings });
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const start = draft ?? String(query.data?.start ?? 1);

  async function save(event: FormEvent) {
    event.preventDefault();
    const value = parseReceiptNumber(start);
    if (!Number.isFinite(value)) return;
    setSaving(true);
    try {
      await api.updateReceiptNumberStart(value);
      await client.invalidateQueries({ queryKey: ['fees', 'receipt-number'] });
      setDraft(null);
      showToast('Receipt numbering saved.');
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : 'Could not save receipt numbering.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(event) => void save(event)} className="space-y-3">
      {query.isError && <ErrorBanner message="Could not load receipt numbering." onRetry={() => void query.refetch()} />}
      <Input label="Starting Official Receipt Number" type="number" min="1" max={MAX_RECEIPT_NUMBER} step="1" required
        value={start} disabled={!query.isSuccess || saving} onChange={(event) => setDraft(event.target.value)} />
      <Button type="submit" size="sm" disabled={!query.isSuccess || draft === null} loading={saving}>Save Receipt Numbering</Button>
    </form>
  );
}
