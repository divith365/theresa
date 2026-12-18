export const TEACHER_UPDATE_COLUMNS = ['New Name', 'New Phone', 'New Qualification', 'Teacher ID'] as const;

export interface TeacherUpdateValues {
  name: string;
  phone: string;
  qualification: string | null;
}
