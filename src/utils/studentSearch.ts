import type { PassbookStudent } from '../../shared/feePassbook';

export function matchesStudentSearch(student: PassbookStudent, query: string): boolean {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return true;
  const fields = [student.name, student.rollNumber, student.registrationNumber ?? '', student.phone ?? '', `semester ${student.semester}`];
  if (fields.some((field) => field.toLowerCase().includes(normalized)) || fields.join(' ').toLowerCase().includes(normalized)) return true;

  const digits = normalized.replace(/\D/g, '');
  if (digits.length < 3 || !student.phone) return false;
  const phoneDigits = student.phone.replace(/\D/g, '');
  const localDigits = phoneDigits.replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  const queryDigits = digits.replace(/^91(?=\d{10}$)/, '').replace(/^0(?=\d{10}$)/, '');
  return localDigits.includes(queryDigits);
}
