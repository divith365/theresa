export type SemesterTemplateKind = 'Curriculum' | 'Student Upload' | 'Marks Upload';

export const SUBJECT_MAXIMUM_ROW = 'Subject Maximum Marks';

export function semesterTemplateTitle(semester: number, kind: SemesterTemplateKind, assessment?: string) {
  return ['BSc Nursing', `Semester ${semester}`, kind, assessment].filter(Boolean).join(' | ');
}

export function allSemestersCurriculumTitle() {
  return 'BSc Nursing | All Semesters | Curriculum';
}

export function semesterTemplateLayout(matrix: unknown[][]) {
  const titlePattern = /^BSc Nursing \| (Semester ([1-8])|All Semesters) \| (Curriculum|Student Upload|Marks Upload)(?: \| (.+))?$/i;
  let titleRow = 0;
  let match = titlePattern.exec(String(matrix[0]?.[0] ?? '').trim());
  if (!match) {
    titleRow = 1;
    match = titlePattern.exec(String(matrix[1]?.[0] ?? '').trim());
  }
  if (!match || matrix[titleRow].slice(1).some((cell) => String(cell ?? '').trim())) {
    return { headerIndex: 0, firstDataIndex: 1 };
  }

  const semesterLabel = match[1];
  const semester = match[2] ? Number(match[2]) : undefined;
  const kind = match[3];
  const assessment = match[4];
  const isAllSemesters = semesterLabel.toLowerCase() === 'all semesters';
  if ((isAllSemesters || titleRow === 1) && kind.toLowerCase() !== 'curriculum') return { headerIndex: 0, firstDataIndex: 1 };

  const curriculumCover = titleRow === 1;
  const headerIndex = curriculumCover ? 3 : 1;
  const hasMaximumRow = kind.toLowerCase() === 'marks upload' &&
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

export type MarksUploadSelection = { semester: number; assessment: string };

export function marksUploadTemplateError(
  matrix: unknown[][],
  layout: ReturnType<typeof semesterTemplateLayout>,
  selection: MarksUploadSelection
): string | null {
  const [rollNumber, name] = (matrix[layout.headerIndex] ?? []).map((cell) =>
    String(cell ?? '').trim().toLowerCase().replace(/\*$/, '').trim()
  );
  if (layout.templateKind !== 'marks upload' || layout.firstDataIndex !== 3 ||
      !layout.templateAssessment || rollNumber !== 'roll number' || name !== 'name') {
    return 'Upload the Marks Upload template from the portal. Marks exports and other spreadsheets cannot be uploaded.';
  }
  if (layout.templateSemester !== selection.semester) {
    return `This template is for Semester ${layout.templateSemester}. Select that semester before uploading.`;
  }
  if (layout.templateAssessment.toLowerCase() !== selection.assessment.trim().toLowerCase()) {
    return `This template is for ${layout.templateAssessment}. Download the template for ${selection.assessment} or select the matching exam.`;
  }
  return null;
}
