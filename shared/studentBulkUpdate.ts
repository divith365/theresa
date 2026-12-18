export const STUDENT_UPDATE_COLUMNS = ['New Roll Number', 'New Student Phone', 'New Parent Phone', 'Student ID'] as const;

export interface StudentUpdateValues {
  roll: string;
  phone: string;
  parent: string | null;
}

export interface RosterUpdateRow<Values = StudentUpdateValues> {
  rowNumber: number;
  name: string;
  before: Values;
  after: Values;
}

export interface RosterUpdatePreview<Values = StudentUpdateValues> {
  previewId: string | null;
  changes: RosterUpdateRow<Values>[];
  errors: { rowNumber: number; message: string }[];
}

export type StudentUpdateRow = RosterUpdateRow;
export type StudentUpdatePreview = RosterUpdatePreview;
