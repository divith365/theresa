export const LEGACY_TEACHER_UPDATE_COLUMNS = ['New Name', 'New Phone', 'New Qualification', 'Teacher ID'] as const;

export const TEACHER_BULK_FIELDS = [
  { key: 'name', column: 'Name' },
  { key: 'phone', column: 'Phone' },
  { key: 'qualification', column: 'Qualification' },
  { key: 'designation', column: 'Designation' },
  { key: 'joiningDate', column: 'Date of Joining' },
] as const;

export const TEACHER_ORIGINAL_COLUMNS = TEACHER_BULK_FIELDS.map(({ column }) => `Original ${column}`);

export interface TeacherUpdateValues {
  name: string;
  phone: string;
  qualification: string | null;
  designation: string | null;
  joiningDate: string | null;
}
