import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { BIRTHDAY_FORMAT_ERROR, isValidBirthday } from '../../../shared/birthday';
import { normalizeTeacherJoiningDate, parseTeacherEmployment, TEACHER_DESIGNATION_MAX_LENGTH } from '../../../shared/teacherEmployment';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { TeacherProfile } from '../../types';
import { isValidIndianPhone, normalizeIndianPhone } from '../../utils/phone';
import { formatDateDMY } from '../../utils/date';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { ConfirmDialog, Modal } from '../ui/Modal';

interface TeacherFormModalProps {
  open: boolean;
  onClose: () => void;
  teacher?: TeacherProfile | null;
}

export function TeacherFormModal({ open, onClose, teacher }: TeacherFormModalProps) {
  const isEdit = Boolean(teacher);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [qualification, setQualification] = useState('');
  const [designation, setDesignation] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [birthday, setBirthday] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [roleLabelId, setRoleLabelId] = useState<string>('');
  const [addingRole, setAddingRole] = useState(false);
  const [newRoleName, setNewRoleName] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const rolesEnabled = useModuleSettings(open).data?.teacherRoleLabelsEnabled === true;

  const { data: roles = [] } = useQuery({
    queryKey: queryKeys.roles,
    queryFn: () => api.getRoles(),
    enabled: open && rolesEnabled,
    staleTime: 5 * 60 * 1000,
  });

  useEffect(() => {
    if (open) {
      setName(teacher?.name ?? '');
      setPhone(teacher?.phone ?? '');
      setEmail(teacher?.email ?? '');
      setQualification(teacher?.qualification ?? '');
      setDesignation(teacher?.designation ?? '');
      setJoiningDate(teacher?.joiningDate ? formatDateDMY(teacher.joiningDate) : '');
      setBirthday(teacher?.birthday ?? '');
      setEmergencyContact(teacher?.emergencyContact ?? '');
      setRoleLabelId(teacher?.roleLabelId ?? '');
      setAddingRole(false);
      setNewRoleName('');
      setError('');
      setConfirmOpen(false);
    }
  }, [open, teacher]);

  const handleAddInlineRole = async () => {
    const trimmed = newRoleName.trim();
    if (!trimmed) return;
    try {
      const created = await api.createRole(trimmed);
      void queryClient.invalidateQueries({ queryKey: queryKeys.roles });
      setRoleLabelId(created.id);
      setNewRoleName('');
      setAddingRole(false);
      showToast(`Role "${created.name}" created.`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not create role.');
    }
  };

  const performSave = async () => {
    setSubmitting(true);
    setError('');
    try {
      const nextDesignation = designation.trim() || null;
      const nextJoiningDate = normalizeTeacherJoiningDate(joiningDate.trim()) || null;
      if (isEdit && teacher) {
        const nextQualification = qualification.trim();
        const nextEmergencyContact = normalizeIndianPhone(emergencyContact) || null;
        await api.updateTeacher(teacher.id, {
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          roleLabelId: rolesEnabled ? roleLabelId || null : undefined,
          email: email.trim() !== (teacher.email ?? '').trim() ? email.trim() || null : undefined,
          qualification: nextQualification !== (teacher.qualification ?? '').trim() ? nextQualification : undefined,
          designation: nextDesignation !== (teacher.designation ?? null) ? nextDesignation : undefined,
          joiningDate: nextJoiningDate !== (teacher.joiningDate ?? null) ? nextJoiningDate : undefined,
          birthday: birthday !== (teacher.birthday ?? '') ? birthday || null : undefined,
          emergencyContact: nextEmergencyContact !== (teacher.emergencyContact ?? null) ? nextEmergencyContact : undefined,
        });
        showToast('Teacher details updated.');
        void queryClient.invalidateQueries({ queryKey: queryKeys.teacher(teacher.id) });
      } else {
        await api.createTeacher({
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          roleLabelId: rolesEnabled ? roleLabelId || null : undefined,
          email: email.trim() || null,
          qualification: qualification.trim(),
          designation: nextDesignation,
          joiningDate: nextJoiningDate,
          birthday: birthday || null,
          emergencyContact: emergencyContact.trim() ? normalizeIndianPhone(emergencyContact) : null,
        });
        showToast('Teacher created in Pending PIN state.');
      }
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      setConfirmOpen(false);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save teacher.');
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!name.trim()) {
      setError('Teacher name is required.');
      return;
    }
    if (name.trim().length > 100) {
      setError('Teacher name must be 100 characters or fewer.');
      return;
    }
    if (!isValidIndianPhone(phone)) {
      setError('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    if (qualification.trim() !== (teacher?.qualification ?? '').trim() && qualification.trim().length > 160) {
      setError('Qualification must be 160 characters or fewer.');
      return;
    }
    if (emergencyContact.trim() && !isValidIndianPhone(emergencyContact)) {
      setError('Enter a valid 10-digit Indian emergency contact number.');
      return;
    }
    const employment = parseTeacherEmployment({ joiningDate: joiningDate.trim() });
    if (joiningDate.trim() && (!/^\d{2}-\d{2}-\d{4}$/.test(joiningDate.trim()) || employment.error)) {
      setError('Enter a valid date of joining in DD-MM-YYYY format.');
      return;
    }
    if (birthday && !isValidBirthday(birthday)) {
      setError(BIRTHDAY_FORMAT_ERROR);
      return;
    }
    if (isEdit) {
      setConfirmOpen(true);
    } else {
      void performSave();
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={isEdit ? 'Edit Teacher' : 'Add Teacher'}
        subtitle="Teachers log in using their registered mobile number"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          <Input
            label="Teacher Name"
            required
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Mrs. Priya Dharshini"
          />

          <Input
            label="Mobile Phone"
            required
            type="tel"
            inputMode="numeric"
            value={phone}
            maxLength={10}
            onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
            placeholder="10-digit mobile"
            hint="Unique across Admin, Teacher, and Student accounts"
          />

          <Input
            label="Emergency Contact (optional)"
            type="tel"
            inputMode="numeric"
            value={emergencyContact}
            maxLength={10}
            onChange={(e) => setEmergencyContact(e.target.value.replace(/\D/g, '').slice(0, 10))}
            placeholder="10-digit mobile number"
          />

          <Input
            label="Email (optional)"
            type="email"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />

          <Input
            label="Qualification (optional)"
            value={qualification}
            onChange={(e) => setQualification(e.target.value)}
            placeholder="e.g. M.Sc. Nursing"
            maxLength={160}
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Designation (optional)"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="e.g. Assistant Professor"
              maxLength={TEACHER_DESIGNATION_MAX_LENGTH}
            />
            <Input
              label="Date of Joining (optional)"
              placeholder="DD-MM-YYYY"
              maxLength={10}
              value={joiningDate}
              onChange={(e) => setJoiningDate(e.target.value)}
            />
          </div>

          <Input label="Birthday (optional)" placeholder="DD-MM or DD-MM-YYYY" value={birthday} maxLength={10}
            onChange={(e) => setBirthday(e.target.value)} />

          {rolesEnabled && <div className="space-y-2">
            <div className="flex items-end gap-2">
              <div className="flex-1">
                <Select
                  label="Teacher Role (optional)"
                  value={roleLabelId}
                  onChange={(e) => setRoleLabelId(e.target.value)}
                >
                  <option value="">No role assigned</option>
                  {roles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </Select>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAddingRole((v) => !v)}
                leftIcon={<Plus className="h-4 w-4" />}
              >
                New Role
              </Button>
            </div>

            {addingRole && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2.5">
                <input
                  type="text"
                  value={newRoleName}
                  onChange={(e) => setNewRoleName(e.target.value)}
                  placeholder="e.g. Clinical Instructor"
                  className="min-h-[38px] flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm focus:border-teal-600 focus:outline-none"
                />
                <Button type="button" size="sm" onClick={() => void handleAddInlineRole()}>
                  Add
                </Button>
              </div>
            )}
          </div>}

          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              {isEdit ? 'Save Changes' : 'Add Teacher'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void performSave()}
        title="Confirm Teacher Update"
        description={`Save changes for ${name || 'this teacher'}?`}
        confirmLabel="Save Changes"
        variant="primary"
        loading={submitting}
      />
    </>
  );
}
