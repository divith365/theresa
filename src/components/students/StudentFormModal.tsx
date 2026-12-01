import React, { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import type { StudentRecord } from '../../types';
import { isValidIndianPhone, normalizeIndianPhone } from '../../utils/phone';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { ConfirmDialog, Modal } from '../ui/Modal';

interface StudentFormModalProps {
  open: boolean;
  onClose: () => void;
  student?: StudentRecord | null;
  defaultYear?: number;
}

export function StudentFormModal({
  open,
  onClose,
  student,
  defaultYear = 1,
}: StudentFormModalProps) {
  const isEdit = Boolean(student);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [rollNumber, setRollNumber] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [year, setYear] = useState(defaultYear);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setRollNumber(student?.rollNumber ?? '');
      setRegistrationNumber(student?.registrationNumber ?? '');
      setName(student?.name ?? '');
      setPhone(student?.phone ?? '');
      setParentPhone(student?.parentPhone ?? '');
      setYear(student?.year ?? defaultYear);
      setError('');
      setConfirmOpen(false);
    }
  }, [open, student, defaultYear]);

  const validate = () => {
    if (!rollNumber.trim()) return 'Roll number is required.';
    if (!name.trim()) return 'Student name is required.';
    if (!isValidIndianPhone(phone)) return 'Student phone must be a valid 10-digit Indian mobile number.';
    if (parentPhone.trim() && !isValidIndianPhone(parentPhone)) {
      return 'Parent phone must be a valid 10-digit Indian mobile number.';
    }
    return '';
  };

  const performSave = async () => {
    setSubmitting(true);
    setError('');
    try {
      if (isEdit && student) {
        await api.updateStudent(student.id, {
          rollNumber: rollNumber.trim(),
          registrationNumber: registrationNumber.trim() || null,
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          parentPhone: parentPhone.trim() ? normalizeIndianPhone(parentPhone) : null,
        });
        showToast('Student details updated.');
        void queryClient.invalidateQueries({ queryKey: queryKeys.student(student.id) });
      } else {
        await api.createStudent({
          rollNumber: rollNumber.trim(),
          registrationNumber: registrationNumber.trim() || undefined,
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          parentPhone: parentPhone.trim() ? normalizeIndianPhone(parentPhone) : undefined,
          year,
        });
        showToast('Student added in Pending PIN state.');
      }
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminStats });
      setConfirmOpen(false);
      onClose();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to save student.');
      setConfirmOpen(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validate();
    if (validationErr) {
      setError(validationErr);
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
        title={isEdit ? 'Edit Student' : 'Add Student'}
        subtitle="BSc Nursing · 1st Year"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {!isEdit && (
            <Select
              label="Program & Year"
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              <option value={1}>BSc Nursing – 1st Year</option>
              <option value={2} disabled>BSc Nursing – 2nd Year (Out of POC scope)</option>
              <option value={3} disabled>BSc Nursing – 3rd Year (Out of POC scope)</option>
              <option value={4} disabled>BSc Nursing – 4th Year (Out of POC scope)</option>
            </Select>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Roll Number"
              required
              value={rollNumber}
              onChange={(e) => setRollNumber(e.target.value)}
              placeholder="e.g. BN26-031"
            />
            <Input
              label="Registration Number"
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="Optional"
            />
          </div>

          <Input
            label="Student Full Name"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Kavya Subramanian"
          />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Student Phone"
              required
              type="tel"
              inputMode="numeric"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile"
              hint="Must be unique across all users"
            />
            <Input
              label="Parent Phone"
              type="tel"
              inputMode="numeric"
              value={parentPhone}
              onChange={(e) => setParentPhone(e.target.value)}
              placeholder="Optional 10-digit mobile"
            />
          </div>

          {error && (
            <p className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{error}</p>
          )}

          <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              {isEdit ? 'Save Changes' : 'Add Student'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => void performSave()}
        title="Confirm Student Update"
        description={`Save changes to ${name || 'this student'}? If the phone number was changed, the student will log in with the new number.`}
        confirmLabel="Save Changes"
        variant="primary"
        loading={submitting}
      />
    </>
  );
}
