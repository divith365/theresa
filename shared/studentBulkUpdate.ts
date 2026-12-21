export const STUDENT_LEGACY_UPDATE_COLUMNS = ['New Roll Number', 'New Student Phone', 'New Parent Phone', 'Student ID'] as const;

export interface StudentUpdateValues {
  name: string;
  roll: string;
  registration: string | null;
  phone: string;
  parent: string | null;
  email: string | null;
  emergencyContact: string | null;
  address: string | null;
}

export const STUDENT_BULK_FIELDS = [
  { key: 'name', column: 'Name' },
  { key: 'roll', column: 'Roll Number' },
  { key: 'registration', column: 'Registration Number' },
  { key: 'phone', column: 'Student Phone' },
  { key: 'parent', column: 'Parent Phone' },
  { key: 'email', column: 'Email ID' },
  { key: 'emergencyContact', column: 'Emergency Contact' },
  { key: 'address', column: 'Address' },
] as const satisfies ReadonlyArray<{ key: keyof StudentUpdateValues; column: string }>;

export const STUDENT_UPDATE_COLUMNS = ['Student ID', ...STUDENT_BULK_FIELDS.map(({ column }) => `Original ${column}`)];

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

export interface RosterBulkAuditRow<Field extends string> {
  id: string;
  name: string;
  fields: { field: Field; before: string | null; after: string | null }[];
}

export interface RosterBulkAuditRecord<Field extends string = string> {
  count: number;
  changes: RosterBulkAuditRow<Field>[];
  undoneAt: string | null;
}

export type StudentBulkAuditRow = RosterBulkAuditRow<keyof StudentUpdateValues>;
export type StudentBulkAuditRecord = RosterBulkAuditRecord<keyof StudentUpdateValues>;
