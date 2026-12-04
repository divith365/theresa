export type SemesterTemplateKind = 'Curriculum' | 'Student Upload' | 'Marks Upload';

export const SUBJECT_MAXIMUM_ROW = 'Subject Maximum Marks';

export function semesterTemplateTitle(semester: number, kind: SemesterTemplateKind, assessment?: string) {
  return ['BSc Nursing', `Semester ${semester}`, kind, assessment].filter(Boolean).join(' | ');
}

export function semesterTemplateLayout(matrix: unknown[][]) {
  const title = String(matrix[0]?.[0] ?? '').trim();
  const match = /^BSc Nursing \| Semester ([1-8]) \| (Curriculum|Student Upload|Marks Upload)(?: \| .+)?$/i.exec(title);
  if (!match || matrix[0].slice(1).some((cell) => String(cell ?? '').trim())) {
    return { headerIndex: 0, firstDataIndex: 1 };
  }

  const hasMaximumRow = match[2].toLowerCase() === 'marks upload' &&
    String(matrix[2]?.[0] ?? '').trim().toLowerCase() === SUBJECT_MAXIMUM_ROW.toLowerCase();
  return { headerIndex: 1, firstDataIndex: hasMaximumRow ? 3 : 2, templateSemester: Number(match[1]) };
}
