import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { GREETING_MAX_LENGTH, greetingDateInIST, parseScheduledGreeting, type ScheduledGreeting, type ScheduledGreetingInput } from '../../../shared/scheduledGreetings';
import { api } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { formatDateDMY } from '../../utils/date';
import { WelcomeGreeting } from '../common/WelcomeGreeting';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { ErrorBanner, LoadingSkeleton } from '../ui/States';

const audienceLabel = { STUDENT: 'Students', TEACHER: 'Teachers', BOTH: 'Students and teachers' };

export function ScheduledGreetingsCard() {
  const client = useQueryClient();
  const { showToast } = useToast();
  const greetings = useQuery({ queryKey: [...queryKeys.scheduledGreetings, 'admin'], queryFn: api.getScheduledGreetings });
  const [editing, setEditing] = useState<ScheduledGreeting | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ScheduledGreeting | null>(null);
  const [removing, setRemoving] = useState(false);

  const refresh = () => void client.invalidateQueries({ queryKey: queryKeys.scheduledGreetings });

  async function remove() {
    if (!deleting || removing) return;
    setRemoving(true);
    try {
      await api.deleteScheduledGreeting(deleting.id);
      setDeleting(null);
      refresh();
      showToast('Greeting deleted.');
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Could not delete the greeting.', 'error');
    } finally {
      setRemoving(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex justify-end">
        <Button size="sm" leftIcon={<Plus className="size-4" aria-hidden="true" />} onClick={() => setEditing('new')}>
          Add Greeting
        </Button>
      </div>
      {greetings.isLoading ? <LoadingSkeleton rows={1} /> : greetings.isError ? (
        <ErrorBanner message="Could not load scheduled greetings." onRetry={() => void greetings.refetch()} />
      ) : greetings.data?.length ? (
        <ul className="divide-y divide-slate-100">
          {greetings.data.map((greeting) => (
            <li key={greeting.id} className="flex items-start justify-between gap-2 py-2.5">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-slate-900">{greeting.message}</p>
                <p className="text-xs text-slate-600">
                  {audienceLabel[greeting.audience]} · {formatDateDMY(greeting.startsOn)}
                  {greeting.endsOn !== greeting.startsOn && ` to ${formatDateDMY(greeting.endsOn)}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="outline" className="!px-2.5" aria-label="Edit greeting" title="Edit greeting" onClick={() => setEditing(greeting)}>
                  <Pencil className="size-4" aria-hidden="true" />
                </Button>
                <Button size="sm" variant="ghost" className="!px-2.5" aria-label="Delete greeting" title="Delete greeting" onClick={() => setDeleting(greeting)}>
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">No scheduled greetings.</p>}

      {editing && <GreetingForm greeting={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); refresh(); }} />}
      {deleting && <ConfirmDialog open onClose={() => { if (!removing) setDeleting(null); }} onConfirm={() => void remove()}
        title="Delete greeting?" description={`“${deleting.message}” will be removed from the dashboards.`} confirmLabel="Delete" loading={removing} />}
    </div>
  );
}

function GreetingForm({ greeting, onClose, onSaved }: { greeting?: ScheduledGreeting; onClose: () => void; onSaved: () => void }) {
  const { showToast } = useToast();
  const today = formatDateDMY(greetingDateInIST());
  const [draft, setDraft] = useState<ScheduledGreetingInput>({
    message: greeting?.message ?? '', audience: greeting?.audience ?? 'BOTH',
    startsOn: greeting ? formatDateDMY(greeting.startsOn) : today,
    endsOn: greeting ? formatDateDMY(greeting.endsOn) : today,
    animate: greeting?.animate ?? true,
  });
  const [preview, setPreview] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const result = parseScheduledGreeting(draft);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError('');
    setSaving(true);
    try {
      await api.saveScheduledGreeting(draft, greeting?.id);
      showToast('Greeting saved.');
      onSaved();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the greeting.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open onClose={() => { if (!saving) onClose(); }} title={greeting ? 'Edit Greeting' : 'Add Greeting'}>
      <form className="space-y-4" onSubmit={(event) => void save(event)}>
        <Input label="Message" required maxLength={GREETING_MAX_LENGTH} value={draft.message} disabled={saving}
          onChange={(event) => setDraft({ ...draft, message: event.target.value })} />
        <Select label="Show to" value={draft.audience} disabled={saving}
          onChange={(event) => setDraft({ ...draft, audience: event.target.value as ScheduledGreetingInput['audience'] })}>
          <option value="BOTH">Students and teachers</option>
          <option value="STUDENT">Students</option>
          <option value="TEACHER">Teachers</option>
        </Select>
        <div className="grid grid-cols-2 gap-2.5">
          <Input label="Show From" required placeholder="DD-MM-YYYY" maxLength={10} value={draft.startsOn} disabled={saving}
            onChange={(event) => setDraft({ ...draft, startsOn: event.target.value })} />
          <Input label="Show Until" required placeholder="DD-MM-YYYY" maxLength={10} value={draft.endsOn} disabled={saving}
            onChange={(event) => setDraft({ ...draft, endsOn: event.target.value })} />
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={draft.animate} disabled={saving}
            onChange={(event) => setDraft({ ...draft, animate: event.target.checked })} />
          Show balloons and confetti
        </label>
        {preview !== null && draft.message.trim() && (
          <div className="relative overflow-hidden rounded-2xl bg-gradient-to-r from-teal-800 to-teal-600 p-5 text-white" aria-label="Dashboard greeting preview">
            <WelcomeGreeting key={preview} greetings={[{ id: 'preview', message: draft.message.trim(), animate: draft.animate }]} />
          </div>
        )}
        {error && <ErrorBanner message={error} />}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={saving || !draft.message.trim()}
            onClick={() => setPreview((current) => (current ?? 0) + 1)}>Preview</Button>
          <Button type="submit" loading={saving}>Save Greeting</Button>
        </div>
      </form>
    </Modal>
  );
}
