import { SPREADSHEET_BANNER_ROWS, SPREADSHEET_BRAND, SPREADSHEET_COLLEGE_NAME } from './spreadsheetBranding';

export type SemesterTemplateKind = 'Curriculum' | 'Student Upload' | 'Marks Upload' | 'Marks Update';
export type MarksImportMode = 'add' | 'update';
export const MARKS_STUDENT_ID = '__marks_student_id';
export const marksOriginalColumn = (subjectId: string) => '__marks_original_' + subjectId.toLowerCase();

export function marksUpdateHeadersMatch(headers: string[], subjects: { id: string; name: string }[]) {
  const expected = ['roll number', 'name', MARKS_STUDENT_ID,
    ...subjects.flatMap(({ id, name }) => [name.toLowerCase(), marksOriginalColumn(id)])];
  return headers.length === expected.length && new Set(headers).size === expected.length &&
    expected.every((header) => headers.includes(header));
}

export function marksWorkbookValue(value: number | null, absent: boolean) {
  return absent ? 'AB' : value ?? '';
}

export function marksImportDecision(mode: MarksImportMode, original: string, current: string, proposed: string) {
  if (proposed === current || (mode === 'update' && proposed === original)) return 'unchanged';
  if (mode === 'add' && current !== '') return 'Use Bulk Update to change this saved score.';
  if (mode === 'update' && original !== current) return 'This score changed since export. Export a fresh workbook.';
  if (mode === 'update' && current === '') return 'Use Add in Bulk to enter this missing score.';
  return 'change';
}

export const SUBJECT_MAXIMUM_ROW = 'Subject Maximum Marks';

export function semesterTemplateTitle(semester: number, kind: SemesterTemplateKind, assessment?: string) {
  return ['BSc Nursing', `Semester ${semester}`, kind, assessment].filter(Boolean).join(' | ');
}

export function allSemestersCurriculumTitle() {
  return 'BSc Nursing | All Semesters | Curriculum';
}

export function semesterTemplateLayout(matrix: unknown[][]) {
  const titlePattern = /^BSc Nursing \| (Semester ([1-8])|All Semesters) \| (Curriculum|Student Upload|Marks Upload|Marks Update)(?: \| (.+))?$/i;
  const offset = String(matrix[0]?.[0] ?? '').trim() === SPREADSHEET_COLLEGE_NAME &&
    String(matrix[1]?.[0] ?? '').trim() === SPREADSHEET_BRAND ? SPREADSHEET_BANNER_ROWS : 0;
  const plainLayout = {
    headerIndex: offset,
    firstDataIndex: offset + 1,
    templateSemester: undefined,
    templateAllSemesters: undefined,
    templateKind: undefined,
    templateAssessment: undefined,
  };
  let titleRow = offset;
  let match = titlePattern.exec(String(matrix[titleRow]?.[0] ?? '').trim());
  if (!match && offset === 0) {
    titleRow = 1;
    match = titlePattern.exec(String(matrix[1]?.[0] ?? '').trim());
  }
  if (!match || matrix[titleRow].slice(1).some((cell) => String(cell ?? '').trim())) {
    return plainLayout;
  }

  const semesterLabel = match[1];
  const semester = match[2] ? Number(match[2]) : undefined;
  const kind = match[3];
  const assessment = match[4];
  const isAllSemesters = semesterLabel.toLowerCase() === 'all semesters';
  if ((isAllSemesters || titleRow === 1) && kind.toLowerCase() !== 'curriculum') return plainLayout;

  const curriculumCover = titleRow === 1;
  const headerIndex = curriculumCover ? 3 : titleRow + 1;
  const hasMaximumRow = /^marks (upload|update)$/i.test(kind) &&
    String(matrix[headerIndex + 1]?.[0] ?? '').trim().toLowerCase() === SUBJECT_MAXIMUM_ROW.toLowerCase();
  return {
    headerIndex,
    firstDataIndex: headerIndex + (hasMaximumRow ? 2 : 1),
    templateSemester: semester,
    templateAllSemesters: isAllSemesters,
    templateKind: kind.toLowerCase(),
    templateAssessment: assessment?.trim(),
  };
}

export type MarksUploadSelection = { semester: number; assessment: string; mode?: MarksImportMode };

export function marksUploadTemplateError(
  matrix: unknown[][],
  layout: ReturnType<typeof semesterTemplateLayout>,
  selection: MarksUploadSelection
): string | null {
  const [rollNumber, name] = (matrix[layout.headerIndex] ?? []).map((cell) =>
    String(cell ?? '').trim().toLowerCase().replace(/\*$/, '').trim()
  );
  const update = selection.mode === 'update';
  if (layout.templateKind !== (update ? 'marks update' : 'marks upload') || layout.firstDataIndex !== layout.headerIndex + 2 ||
      !layout.templateAssessment || rollNumber !== 'roll number' || name !== 'name') {
    return update
      ? 'Use Export on the Marks page to download an editable workbook for Bulk Update.'
      : 'Use the blank Marks Upload template for Add in Bulk. To edit a marks export, use Bulk Update.';
  }
  if (layout.templateSemester !== selection.semester) {
    return `This template is for Semester ${layout.templateSemester}. Select that semester before uploading.`;
  }
  if (layout.templateAssessment.toLowerCase() !== selection.assessment.trim().toLowerCase()) {
    return `This template is for ${layout.templateAssessment}. Download the template for ${selection.assessment} or select the matching exam.`;
  }
  return null;
}
