import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit2, Plus, Tags, Trash2 } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { RoleLabel } from '../../types';
import { formatISTShort } from '../../utils/date';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { ConfirmDialog, Modal } from '../ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../ui/States';

export function TeacherRolesCard() {
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [newName, setNewName] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RoleLabel | null>(null);
  const [editName, setEditName] = useState('');
  const [deleting, setDeleting] = useState<RoleLabel | null>(null);
  const [busy, setBusy] = useState(false);

  const rolesQuery = useQuery({
    queryKey: queryKeys.roles,
    queryFn: () => api.getRoles(),
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    setAdding(true);
    try {
      await api.createRole(trimmed);
      setNewName('');
      void queryClient.invalidateQueries({ queryKey: queryKeys.roles });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Role label added.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to create role.', 'error');
    } finally {
      setAdding(false);
    }
  };

  const handleRename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editName.trim()) return;
    setBusy(true);
    try {
      await api.renameRole(editing.id, editName.trim());
      void queryClient.invalidateQueries({ queryKey: queryKeys.roles });
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      setEditing(null);
      showToast('Role label renamed.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to rename role.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await api.deleteRole(deleting.id);
      void queryClient.invalidateQueries({ queryKey: queryKeys.roles });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      setDeleting(null);
      showToast('Role label deleted.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Cannot delete role.', 'error');
      setDeleting(null);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-4">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
          <Tags className="h-5 w-5" />
        </div>
        <div>
          <p className="text-sm font-bold text-slate-900">Teacher Role Labels</p>
          <p className="mt-0.5 text-xs text-slate-500">
            Descriptive faculty labels (e.g., Class Coordinator, Lab In-charge). All teachers share
            standard faculty permissions.
          </p>
        </div>
      </div>

      <form
        onSubmit={(e) => void handleCreate(e)}
        className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:flex-row sm:items-end"
      >
        <div className="flex-1">
          <Input
            label="Add New Role Label"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="e.g. Clinical Coordinator"
          />
        </div>
        <Button type="submit" size="sm" loading={adding} leftIcon={<Plus className="h-4 w-4" />}>
          Add Role
        </Button>
      </form>

      {rolesQuery.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : rolesQuery.isError ? (
        <ErrorBanner
          message={rolesQuery.error instanceof ApiError ? rolesQuery.error.message : 'Failed to load roles.'}
          onRetry={() => void rolesQuery.refetch()}
        />
      ) : !rolesQuery.data || rolesQuery.data.length === 0 ? (
        <EmptyState
          icon={<Tags className="h-6 w-6" />}
          title="No role labels yet"
          description="Create descriptive role labels like Class Coordinator or Lab In-charge."
        />
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-200">
          {rolesQuery.data.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">{r.name}</p>
                <p className="text-xs text-slate-400">Created {formatISTShort(r.createdAt)}</p>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  leftIcon={<Edit2 className="h-3.5 w-3.5" />}
                  onClick={() => {
                    setEditing(r);
                    setEditName(r.name);
                  }}
                >
                  Rename
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                  leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={() => setDeleting(r)}
                >
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={editing !== null}
        onClose={() => setEditing(null)}
        title="Rename Role Label"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleRename(e)} className="space-y-4">
          <Input
            label="Role Name"
            required
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            autoFocus
          />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" loading={busy}>
              Save Name
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        onConfirm={() => void handleDelete()}
        title="Delete Role Label?"
        description={`Delete "${deleting?.name}"? Deletion is blocked if any active teacher is currently assigned this role.`}
        confirmLabel="Delete Role"
        loading={busy}
      />
    </div>
  );
}
