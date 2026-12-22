import { ProfilePhotoUpload } from '../../components/common/ProfilePhotoUpload';
import { ProfilePhoto } from '../../components/common/ProfilePhoto';
import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, KeyRound, LogOut, Mail, Phone, Save, Trash2 } from 'lucide-react';
import { BIRTHDAY_FORMAT_ERROR, isValidBirthday } from '../../../shared/birthday';
import { parseTeacherEmployment, TEACHER_DESIGNATION_MAX_LENGTH } from '../../../shared/teacherEmployment';
import { api, ApiError } from '../../api/client';
import { queryKeys } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ChangePinModal } from '../../components/common/ChangePinModal';
import { AppShell } from '../../components/layout/AppShell';
import { PushSettingsCard } from '../../components/notices/PushSettingsCard';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { processProfilePhoto } from '../../utils/image';
import { formatPhoneDisplay } from '../../utils/phone';
import { formatDateDMY } from '../../utils/date';

export function ProfilePage() {
  const { session, logout } = useAuth();
  const queryClient = useQueryClient();
  const { showToast } = useToast();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [changePinOpen, setChangePinOpen] = useState(false);

  // Teacher editable state
  const [qualification, setQualification] = useState('');
  const [designation, setDesignation] = useState('');
  const [joiningDate, setJoiningDate] = useState('');
  const [birthday, setBirthday] = useState('');
  const [email, setEmail] = useState('');
  const [emergencyContact, setEmergencyContact] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [savingTeacher, setSavingTeacher] = useState(false);
  const [photoError, setPhotoError] = useState('');

  // Student editable contact state
  const [stuEmail, setStuEmail] = useState('');
  const [stuEmergencyContact, setStuEmergencyContact] = useState('');
  const [stuAddress, setStuAddress] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  const teacherQuery = useQuery({
    queryKey: queryKeys.myTeacherProfile,
    queryFn: () => api.getMyTeacherProfile(),
    enabled: session?.userType === 'TEACHER',
  });

  const studentQuery = useQuery({
    queryKey: queryKeys.myStudentProfile,
    queryFn: () => api.getMyStudentProfile(),
    enabled: session?.userType === 'STUDENT',
  });

  useEffect(() => {
    if (teacherQuery.data) {
      setQualification(teacherQuery.data.qualification ?? '');
      setDesignation(teacherQuery.data.designation ?? '');
      setJoiningDate(teacherQuery.data.joiningDate ? formatDateDMY(teacherQuery.data.joiningDate) : '');
      setBirthday(teacherQuery.data.birthday ?? '');
      setEmail(teacherQuery.data.email ?? '');
      setEmergencyContact(teacherQuery.data.emergencyContact ?? '');
      setPhotoUrl(teacherQuery.data.photoUrl ?? null);
    }
  }, [teacherQuery.data]);

  useEffect(() => {
    if (studentQuery.data) {
      setStuEmail(studentQuery.data.email ?? '');
      setStuEmergencyContact(studentQuery.data.emergencyContact ?? '');
      setStuAddress(studentQuery.data.address ?? '');
    }
  }, [studentQuery.data]);

  const handlePhotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoError('');
    try {
      const resized = await processProfilePhoto(file);
      setPhotoUrl(resized);
      showToast('Photo resized to 512px. Tap Save Profile to apply.', 'info');
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Failed to process photo.');
    }
  };

  const handleSaveTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    const current = teacherQuery.data;
    if (!current || savingTeacher) return;
    const nextBirthday = birthday.trim() || null;
    const nextDesignation = designation.trim() || null;
    const dateInput = joiningDate.trim() || null;
    const employment = parseTeacherEmployment({ designation: nextDesignation, joiningDate: dateInput });
    if ((dateInput && !/^\d{2}-\d{2}-\d{4}$/.test(dateInput)) || employment.error) {
      showToast(employment.error ?? 'Enter Date of Joining in DD-MM-YYYY format.', 'error');
      return;
    }
    if (nextBirthday && !isValidBirthday(nextBirthday)) {
      showToast(BIRTHDAY_FORMAT_ERROR, 'error');
      return;
    }
    setSavingTeacher(true);
    try {
      const updated = await api.updateMyTeacherProfile({
        qualification: qualification.trim() === (current.qualification ?? '') ? undefined : qualification.trim(),
        designation: nextDesignation === current.designation ? undefined : nextDesignation,
        joiningDate: employment.joiningDate === current.joiningDate ? undefined : employment.joiningDate,
        birthday: nextBirthday === (current.birthday ?? null) ? undefined : nextBirthday,
        email: email === (current.email ?? '') ? undefined : email,
        photoUrl: photoUrl === current.photoUrl ? undefined : photoUrl,
        emergencyContact: emergencyContact === (current.emergencyContact ?? '') ? undefined : emergencyContact,
      });
      queryClient.setQueryData(queryKeys.myTeacherProfile, updated);
      void queryClient.invalidateQueries({ queryKey: ['teachers'] });
      showToast('Profile updated.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update profile.', 'error');
    } finally {
      setSavingTeacher(false);
    }
  };

  const handleSaveStudentContact = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingStudent(true);
    try {
      await api.updateMyStudentProfile({
        email: stuEmail,
        emergencyContact: stuEmergencyContact,
        address: stuAddress,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentProfile });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentMarks });
      showToast('Contact details updated.');
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update contact details.', 'error');
    } finally {
      setSavingStudent(false);
    }
  };

  return (
    <AppShell title="My Profile" subtitle="Account settings & PIN security">
      <div className="space-y-4">
        {/* ADMIN PROFILE */}
        {session?.userType === 'ADMIN' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-slate-900">{session.name}</h2>
                <p className="text-sm text-slate-500 tabular-nums">{formatPhoneDisplay(session.phone)}</p>
              </div>
              <Badge tone="teal">ADMIN</Badge>
            </div>
            <p className="text-xs text-slate-500">
              Single College Admin account for St. Theresa&apos;s College of Nursing POC.
            </p>
          </div>
        )}

        {/* TEACHER PROFILE */}
        {session?.userType === 'TEACHER' && (
          <>
            {teacherQuery.isLoading ? (
              <LoadingSkeleton rows={2} />
            ) : teacherQuery.isError ? (
              <ErrorBanner
                message={
                  teacherQuery.error instanceof ApiError
                    ? teacherQuery.error.message
                    : 'Failed to load profile.'
                }
                onRetry={() => void teacherQuery.refetch()}
              />
            ) : teacherQuery.data ? (
              <form
                onSubmit={(e) => void handleSaveTeacher(e)}
                className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
              >
                <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
                  <div className="relative flex items-center gap-4">
                    {photoUrl ? (
                      <ProfilePhoto
                        src={photoUrl}
                        alt={teacherQuery.data.name}
                        className="h-20 w-20 shrink-0 rounded-2xl border border-slate-200 object-cover"
                      />
                    ) : (
                      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-teal-100 text-xl font-bold text-teal-800">
                        {teacherQuery.data.name
                          .split(/\s+/)
                          .slice(0, 2)
                          .map((w) => w[0]?.toUpperCase())
                          .join('')}
                      </div>
                    )}
                    <div className="min-w-0 space-y-1.5">
                      <p className="break-words font-semibold text-slate-900">{teacherQuery.data.name}</p>
                      <p className="break-words text-sm font-medium text-teal-800">
                        {teacherQuery.data.designation || teacherQuery.data.roleLabelName || 'Faculty'}
                      </p>
                      <input
                        ref={fileRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => void handlePhotoChange(e)}
                        className="hidden"
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          leftIcon={<Camera className="h-4 w-4" />}
                          onClick={() => fileRef.current?.click()}
                        >
                          Upload Photo
                        </Button>
                        {photoUrl && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            leftIcon={<Trash2 className="h-4 w-4" />}
                            onClick={() => setPhotoUrl(null)}
                          >
                            Remove
                          </Button>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400">
                        JPG, PNG, or WebP · Max 5 MB
                      </p>
                      {photoError && <p className="text-xs font-medium text-rose-600">{photoError}</p>}
                    </div>
                  </div>
                </div>

                <Input label="Designation" value={designation} maxLength={TEACHER_DESIGNATION_MAX_LENGTH}
                  placeholder="e.g. Assistant Professor" onChange={(e) => setDesignation(e.target.value)} />
                <Input
                  label="Qualification"
                  maxLength={160}
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  placeholder="e.g. M.Sc. Nursing (Medical-Surgical)"
                />
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <Input label="Birthday (DOB)" value={birthday} hint="DD-MM or DD-MM-YYYY" maxLength={10}
                    onChange={(e) => setBirthday(e.target.value)} />
                  <Input label="Date of Joining" value={joiningDate} placeholder="DD-MM-YYYY" maxLength={10}
                    onChange={(e) => setJoiningDate(e.target.value)} />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <Input
                    label="Phone (Read-only)"
                    type="tel"
                    value={formatPhoneDisplay(teacherQuery.data.phone)}
                    readOnly
                    className="bg-slate-50 tabular-nums"
                  />
                  <Input
                    label="Emergency Contact"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={emergencyContact}
                    onChange={(e) => setEmergencyContact(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="10-digit number"
                  />
                </div>

                <Input
                  label="Email Address"
                  type="email"
                  leftAddon={<Mail className="h-4 w-4" />}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@theresanursing.edu.in"
                />

                <div className="flex justify-end">
                  <Button type="submit" loading={savingTeacher} leftIcon={<Save className="h-4 w-4" />}>
                    Save Profile
                  </Button>
                </div>
              </form>
            ) : null}
          </>
        )}

        {/* STUDENT PROFILE */}
        {session?.userType === 'STUDENT' && (
          <>
            {studentQuery.isLoading ? (
              <LoadingSkeleton rows={2} />
            ) : studentQuery.isError ? (
              <ErrorBanner
                message={
                  studentQuery.error instanceof ApiError
                    ? studentQuery.error.message
                    : 'Failed to load student profile.'
                }
                onRetry={() => void studentQuery.refetch()}
              />
            ) : studentQuery.data ? (
              <>
                <div className="rounded-2xl border border-teal-100 bg-gradient-to-br from-teal-50 via-white to-sky-50 p-3 shadow-sm sm:p-5">
                  <div className="flex items-start gap-3 sm:gap-4">
                  <ProfilePhotoUpload kind="student" id={studentQuery.data.id} name={studentQuery.data.name}
                    photoUrl={studentQuery.data.photoUrl}
                    compact
                    onSaved={() => {
                      void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentProfile });
                      void queryClient.invalidateQueries({ queryKey: queryKeys.myStudentMarks });
                    }} />
                  <div className="min-w-0 flex-1">
                    <h2 className="break-words text-base font-bold text-slate-900 sm:text-lg">{studentQuery.data.name}</h2>
                    <p className="text-xs font-semibold text-teal-700 tabular-nums sm:text-sm">Roll No. {studentQuery.data.rollNumber}</p>

                    <dl className="mt-2 grid grid-cols-2 gap-x-2 gap-y-2 border-t border-teal-100 pt-2 text-xs sm:gap-3 sm:text-sm">
                    <div>
                      <dt className="text-[11px] font-medium leading-tight text-teal-800 sm:text-xs">Student Phone</dt>
                      <dd className="mt-0.5">
                        <a href={`tel:${studentQuery.data.phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-teal-800 tabular-nums hover:text-teal-950">
                        <Phone className="size-3 shrink-0 text-teal-600 sm:size-3.5" aria-hidden="true" />
                        {formatPhoneDisplay(studentQuery.data.phone)}
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium leading-tight text-sky-800 sm:text-xs">Parent Phone</dt>
                      <dd className="mt-0.5 font-medium text-slate-800 tabular-nums">
                        {studentQuery.data.parentPhone
                          ? <a href={`tel:${studentQuery.data.parentPhone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 whitespace-nowrap font-semibold text-sky-800 hover:text-sky-950"><Phone className="size-3 shrink-0 text-sky-600 sm:size-3.5" aria-hidden="true" />{formatPhoneDisplay(studentQuery.data.parentPhone)}</a>
                          : 'Not provided'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium leading-tight text-indigo-700 sm:text-xs">Reg No.</dt>
                      <dd className="mt-0.5 break-words font-medium text-slate-800 tabular-nums">
                        {studentQuery.data.registrationNumber || 'Not provided'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] font-medium leading-tight text-indigo-700 sm:text-xs">Program</dt>
                      <dd className="mt-0.5 font-medium text-slate-800">
                        {studentQuery.data.program}{studentQuery.data.semester ? ` · Sem ${studentQuery.data.semester}` : ''}
                      </dd>
                    </div>
                  </dl>
                  </div>
                  </div>
                  <p className="text-xs text-slate-400">
                    Academic details are read-only. Contact your college admin or class coordinator to update roll/phone records.
                  </p>
                </div>

                <details className="group rounded-2xl border border-slate-200 bg-white">
                  <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold text-slate-900 hover:bg-slate-50 [&::-webkit-details-marker]:hidden">
                    <span>Contact &amp; Address Details</span>
                    <span aria-hidden="true" className="text-slate-500 transition-transform group-open:rotate-180">⌄</span>
                  </summary>
                  <form onSubmit={(e) => void handleSaveStudentContact(e)} className="space-y-4 border-t border-slate-100 p-4 sm:p-5">
                    <p className="text-xs text-slate-500">
                      Keep your email ID, emergency contact, and residential address up to date.
                    </p>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Input
                      label="Email ID"
                      type="email"
                      leftAddon={<Mail className="h-4 w-4" />}
                      value={stuEmail}
                      onChange={(e) => setStuEmail(e.target.value)}
                      placeholder="student@example.com"
                    />
                    <Input
                      label="Emergency Contact Number"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      pattern="[0-9]{10}"
                      leftAddon={<Phone className="h-4 w-4" />}
                      value={stuEmergencyContact}
                      onChange={(e) => setStuEmergencyContact(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="10-digit mobile"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="stu-address" className="block text-sm font-medium text-slate-700">
                      Residential Address
                    </label>
                    <textarea
                      id="stu-address"
                      rows={3}
                      maxLength={300}
                      value={stuAddress}
                      onChange={(e) => setStuAddress(e.target.value)}
                      placeholder="Door no, Street, Locality, City, PIN code"
                      className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                    />
                  </div>

                  <div className="flex justify-end">
                    <Button type="submit" loading={savingStudent} leftIcon={<Save className="h-4 w-4" />}>
                      Save Contact Details
                    </Button>
                  </div>
                  </form>
                </details>
              </>
            ) : null}
          </>
        )}

        {/* Push Notifications */}
        <PushSettingsCard />

        {/* Security & Sign Out Actions */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Security &amp; Session</h3>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <Button
              variant="outline"
              leftIcon={<KeyRound className="h-4 w-4" />}
              onClick={() => setChangePinOpen(true)}
            >
              Change PIN
            </Button>
            <Button
              variant="danger"
              leftIcon={<LogOut className="h-4 w-4" />}
              onClick={() => void logout()}
            >
              Sign Out
            </Button>
          </div>
        </div>
      </div>

      <ChangePinModal open={changePinOpen} onClose={() => setChangePinOpen(false)} />
    </AppShell>
  );
}
