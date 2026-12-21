export type MarksVersionKind = 'BASELINE' | 'UPLOAD' | 'UNDO' | 'RESTORE' | 'CHECKPOINT';

export interface MarksVersion {
  id: string;
  version: number;
  kind: MarksVersionKind;
  createdAt: string;
  createdBy: string;
}

export interface MarksVersionPreview {
  revision: number;
  changes: {
    studentName: string;
    rollNumber: string;
    subjectName: string;
    oldValue: number | null;
    oldAbsent: number;
    newValue: number | null;
    newAbsent: number;
    exceedsMaximum: number;
  }[];
}
