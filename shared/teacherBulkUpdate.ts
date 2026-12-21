export const TEACHER_UPDATE_COLUMNS = ['New Name', 'New Phone', 'New Qualification', 'Teacher ID'] as const;

export const TEACHER_BULK_FIELDS = [
  { key: 'name', column: 'Name' },
  { key: 'phone', column: 'Phone' },
  { key: 'qualification', column: 'Qualification' },
] as const;

export interface TeacherUpdateValues {
  name: string;
  phone: string;
  qualification: string | null;
}
