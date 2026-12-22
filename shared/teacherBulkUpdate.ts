import { BIRTHDAY_FORMAT_ERROR, normalizeBirthday } from './birthday';
import { parseTeacherEmployment } from './teacherEmployment';

export const LEGACY_TEACHER_UPDATE_COLUMNS = ['New Name', 'New Phone', 'New Qualification', 'Teacher ID'] as const;

export const TEACHER_BULK_FIELDS = [
  { key: 'name', column: 'Name' },
  { key: 'phone', column: 'Phone' },
  { key: 'qualification', column: 'Qualification' },
  { key: 'designation', column: 'Designation' },
  { key: 'joiningDate', column: 'Date of Joining' },
  { key: 'birthday', column: 'DOB' },
  { key: 'email', column: 'Email' },
  { key: 'emergencyContact', column: 'Emergency Contact' },
  { key: 'roleLabelName', column: 'Role Label' },
] as const;

export const TEACHER_ORIGINAL_COLUMNS = TEACHER_BULK_FIELDS.map(({ column }) => `Original ${column}`);

export interface TeacherUpdateValues {
  name: string;
  phone: string;
  qualification: string | null;
  designation: string | null;
  joiningDate: string | null;
  birthday: string | null;
  email: string | null;
  emergencyContact: string | null;
  roleLabelName: string | null;
}


export const TEACHER_BULK_DATE_COLUMNS = {
  'date of joining': 'yyyy-mm-dd', 'original date of joining': 'yyyy-mm-dd', dob: 'dd-mm-yyyy', 'original dob': 'dd-mm-yyyy',
};

export function parseTeacherBulkDetails(input: Partial<TeacherUpdateValues>) {
  const employment = parseTeacherEmployment(input);
  if (employment.error) return { error: employment.error };
  if (input.qualification && input.qualification.length > 160) return { error: 'Qualification must be 160 characters or fewer.' };
  const birthday = normalizeBirthday(input.birthday);
  if (input.birthday && !birthday) return { error: BIRTHDAY_FORMAT_ERROR };
  if (input.email && (input.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.email))) return { error: 'Enter a valid email address.' };
  const emergencyContact = input.emergencyContact?.replace(/\D/g, '');
  if (input.emergencyContact && !/^[6-9]\d{9}$/.test(emergencyContact ?? '')) return { error: 'Enter a valid 10-digit emergency contact number.' };
  return { details: {
    qualification: input.qualification || null,
    designation: employment.designation ?? null,
    joiningDate: employment.joiningDate ?? null,
    birthday,
    email: input.email || null,
    emergencyContact: emergencyContact || null,
    roleLabelName: input.roleLabelName || null,
  } };
}

export function teacherBulkAddDetails(values: Record<string, string>) {
  return parseTeacherBulkDetails({ qualification: values.qualification, designation: values.designation,
    joiningDate: values['date of joining'], birthday: values.dob, email: values.email,
    emergencyContact: values['emergency contact'], roleLabelName: values['role label'] });
}
