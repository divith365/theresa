export type SemesterTemplateKind = 'Curriculum' | 'Student Upload' | 'Marks Upload';

export const SUBJECT_MAXIMUM_ROW = 'Subject Maximum Marks';

export function semesterTemplateTitle(semester: number, kind: SemesterTemplateKind, assessment?: string) {
  return ['BSc Nursing', `Semester ${semester}`, kind, assessment].filter(Boolean).join(' | ');
}

export function semesterTemplateLayout(matrix: unknown[][]) {
  const title = String(matrix[0]?.[0] ?? '').trim();
  const match = /^BSc Nursing \| Semester ([1-8]) \| (Curriculum|Student Upload|Marks Upload)(?: \| (.+))?$/i.exec(title);
  if (!match || matrix[0].slice(1).some((cell) => String(cell ?? '').trim())) {
    return { headerIndex: 0, firstDataIndex: 1 };
  }

  const hasMaximumRow = match[2].toLowerCase() === 'marks upload' &&
    String(matrix[2]?.[0] ?? '').trim().toLowerCase() === SUBJECT_MAXIMUM_ROW.toLowerCase();
  return {
    headerIndex: 1,
    firstDataIndex: hasMaximumRow ? 3 : 2,
    templateSemester: Number(match[1]),
    templateKind: match[2].toLowerCase(),
    templateAssessment: match[3]?.trim(),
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
