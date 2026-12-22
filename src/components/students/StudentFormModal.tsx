import React, { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BIRTHDAY_FORMAT_ERROR, isValidBirthday } from '../../../shared/birthday';
import { isBillingMonth } from '../../../shared/studentHostelStatus';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import type { StudentRecord } from '../../types';
import { formatMonthYYYYMM, getISTDateKey } from '../../utils/date';
import { isValidIndianPhone, normalizeIndianPhone } from '../../utils/phone';
import { Button } from '../ui/Button';
import { Input, Select } from '../ui/Input';
import { MonthYearInput } from '../ui/MonthYearInput';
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
  const { session } = useAuth();
  const canEditContact = isEdit && session?.userType === 'ADMIN';
  const canEditHostel = session?.userType === 'ADMIN';
  const currentMonth = getISTDateKey(new Date().toISOString()).slice(0, 7);
  const addressId = useId();
  const modules = useModuleSettings();
  const activeSemesters = modules.data?.activeSemesters ?? [1, 2, 3, 4, 5, 6, 7, 8];
  const selectableSemesters = student && !activeSemesters.includes(student.semester ?? 1)
    ? [...activeSemesters, student.semester ?? 1].sort((a, b) => a - b)
    : activeSemesters;

  const [rollNumber, setRollNumber] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [name, setName] = useState('');
  const [birthday, setBirthday] = useState('');
  const [phone, setPhone] = useState('');
  const [parentPhone, setParentPhone] = useState('');
  const [email, setEmail] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [address, setAddress] = useState('');
  const [dayScholar, setDayScholar] = useState(false);
  const [hostelMonth, setHostelMonth] = useState(currentMonth);
  const hostelChanged = canEditHostel && dayScholar !== (student?.dayScholar ?? false);
  const [year, setYear] = useState(defaultYear);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setRollNumber(student?.rollNumber ?? '');
      setRegistrationNumber(student?.registrationNumber ?? '');
      setName(student?.name ?? '');
      setBirthday(student?.birthday ?? '');
      setPhone(student?.phone ?? '');
      setParentPhone(student?.parentPhone ?? '');
      setEmail(student?.email ?? '');
      setEmergencyContact(student?.emergencyContact ?? '');
      setAddress(student?.address ?? '');
      setDayScholar(student?.dayScholar ?? false);
      setHostelMonth(currentMonth);
      const preferredSemester = student?.semester ?? defaultYear;
      setYear(student || activeSemesters.includes(preferredSemester) ? preferredSemester : activeSemesters[0] ?? 1);
      setError('');
      setConfirmOpen(false);
    }
  }, [open, student, defaultYear, currentMonth, modules.data?.activeSemesters]);

  const validate = () => {
    if (!rollNumber.trim()) return 'Roll number is required.';
    if (!name.trim()) return 'Student name is required.';
    if (name.trim().length > 100) return 'Student name must be 100 characters or fewer.';
    if (canEditHostel && birthday && !isValidBirthday(birthday)) return BIRTHDAY_FORMAT_ERROR;
    if (!isValidIndianPhone(phone)) return 'Student phone must be a valid 10-digit Indian mobile number.';
    if (parentPhone.trim() && !isValidIndianPhone(parentPhone)) {
      return 'Parent phone must be a valid 10-digit Indian mobile number.';
    }
    if (canEditContact && emergencyContact.trim() && !isValidIndianPhone(emergencyContact)) {
      return 'Emergency contact must be a valid 10-digit Indian mobile number.';
    }
    if (hostelChanged && !isBillingMonth(hostelMonth)) return 'Choose the effective month for the hostel status.';
    return '';
  };

  const performSave = async () => {
    setSubmitting(true);
    setError('');
    try {
      const hostelStatus = hostelChanged ? { dayScholar, effectiveMonth: hostelMonth } : undefined;
      if (isEdit && student) {
        await api.updateStudent(student.id, {
          rollNumber: rollNumber.trim(),
          registrationNumber: registrationNumber.trim() || null,
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          parentPhone: parentPhone.trim() ? normalizeIndianPhone(parentPhone) : null,
          semester: year,
          hostelStatus,
          birthday: canEditContact && birthday !== (student.birthday ?? '') ? birthday || null : undefined,
          ...(canEditContact && {
            email: email.trim() !== (student.email ?? '') ? email.trim() || null : undefined,
            emergencyContact: emergencyContact.trim() !== (student.emergencyContact ?? '') ? emergencyContact.trim() || null : undefined,
            address: address.trim() !== (student.address ?? '') ? address.trim() || null : undefined,
          }),
        });
        showToast(hostelStatus ? `Student updated · ${dayScholar ? 'Day Scholar' : 'Hostel Student'} from ${formatMonthYYYYMM(hostelMonth)}.` : 'Student details updated.');
        void queryClient.invalidateQueries({ queryKey: queryKeys.student(student.id) });
      } else {
        await api.createStudent({
          rollNumber: rollNumber.trim(),
          registrationNumber: registrationNumber.trim() || undefined,
          name: name.trim(),
          phone: normalizeIndianPhone(phone),
          parentPhone: parentPhone.trim() ? normalizeIndianPhone(parentPhone) : undefined,
          semester: year,
          hostelStatus,
          birthday: birthday || null,
        });
        showToast('Student added in Pending PIN state.');
      }
      void queryClient.invalidateQueries({ queryKey: ['students'] });
      if (hostelChanged) {
        void queryClient.invalidateQueries({ queryKey: ['roster-accounts', 'STUDENT'] });
        void queryClient.invalidateQueries({ queryKey: ['fees', 'passbook-roster'] });
        void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      }
      void queryClient.invalidateQueries({ queryKey: ['marks'] });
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
        subtitle="BSc Nursing"
      >
        <form onSubmit={handleSubmit} className="space-y-4">
            <Select
              label="Program & Semester"
              value={year}
              disabled={isEdit && session?.userType !== 'ADMIN'}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {selectableSemesters.map((semester) => (
                <option key={semester} value={semester}>BSc Nursing – Semester {semester}</option>
              ))}
            </Select>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Roll Number"
              required
              value={rollNumber}
              onChange={(e) => setRollNumber(e.target.value)}
              placeholder="e.g. BN26-031"
            />
            <Input
              label="Reg No."
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="Optional"
            />
          </div>

          <Input
            label="Student Full Name"
            required
            value={name}
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Kavya Subramanian"
          />

          {canEditHostel && <Input label="Birthday (optional)" placeholder="DD-MM or DD-MM-YYYY" value={birthday} maxLength={10}
            onChange={(e) => setBirthday(e.target.value)} />}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label="Student Phone"
              required
              type="tel"
              inputMode="numeric"
              value={phone}
              maxLength={10}
              onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="10-digit mobile"
              hint="Must be unique across all users"
            />
            <Input
              label="Parent Phone"
              type="tel"
              inputMode="numeric"
              value={parentPhone}
              maxLength={10}
              onChange={(e) => setParentPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder="Optional 10-digit mobile"
            />
          </div>

          {canEditContact && (
            <fieldset className="space-y-3 border-t border-slate-200 pt-3">
              <legend className="pr-2 text-sm font-semibold text-slate-900">Contact &amp; Address Details</legend>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input label="Email ID" type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} />
                <Input label="Emergency Contact Number" type="tel" inputMode="numeric" value={emergencyContact}
                  maxLength={10} pattern="[0-9]{10}" placeholder="Optional 10-digit mobile"
                  onChange={(e) => setEmergencyContact(e.target.value.replace(/\D/g, '').slice(0, 10))} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor={addressId} className="block text-sm font-medium text-slate-700">Residential Address</label>
                <textarea id={addressId} rows={2} maxLength={300} value={address} onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100" />
              </div>
            </fieldset>
          )}
          {canEditHostel && <div className="space-y-2 rounded-xl border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <input type="checkbox" checked={dayScholar} onChange={(event) => setDayScholar(event.target.checked)} />
              Day Scholar
            </label>
            {hostelChanged && <>
              <MonthYearInput label="Effective from" required value={hostelMonth} onChange={setHostelMonth} />
              {isEdit && <p className="text-xs text-slate-600">Previously posted charges stay in the passbook.</p>}
            </>}
          </div>}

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
