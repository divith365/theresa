export interface TeacherEmploymentPatch {
  designation?: string | null;
  joiningDate?: string | null;
}

export const TEACHER_DESIGNATION_MAX_LENGTH = 100;

export function normalizeTeacherJoiningDate(value: string): string {
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  return match ? `${match[3]}-${match[2]}-${match[1]}` : value;
}

export function parseTeacherEmployment({ designation, joiningDate }: TeacherEmploymentPatch) {
  if (designation != null && typeof designation !== 'string') {
    return { error: 'Enter a valid designation.' };
  }
  const title = designation?.trim();
  if (title && title.length > TEACHER_DESIGNATION_MAX_LENGTH) {
    return { error: `Designation must be ${TEACHER_DESIGNATION_MAX_LENGTH} characters or fewer.` };
  }

  if (joiningDate != null && joiningDate !== '') {
    if (typeof joiningDate === 'string') joiningDate = normalizeTeacherJoiningDate(joiningDate);
    if (typeof joiningDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(joiningDate) || joiningDate.startsWith('0000')) {
      return { error: 'Enter a valid date of joining in DD-MM-YYYY format.' };
    }
    const date = new Date(`${joiningDate}T00:00:00Z`);
    if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== joiningDate) {
      return { error: 'Enter a valid date of joining in DD-MM-YYYY format.' };
    }
  }

  return {
    designation: designation === undefined ? undefined : title || null,
    joiningDate: joiningDate === undefined ? undefined : joiningDate || null,
  };
}
