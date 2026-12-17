export type TeacherSortField = 'name' | 'status';
export type TeacherSort = `${TeacherSortField}_${'asc' | 'desc'}`;

export type StudentSortField = 'roll' | 'name' | 'registration' | 'status';
export type StudentSort = `${StudentSortField}_${'asc' | 'desc'}`;

interface StudentSortRecord {
  id: string;
  rollNumber: string;
  registrationNumber: string | null;
  name: string;
  status: string;
}

const numberOrder = new Intl.Collator(undefined, { numeric: true });
const registrationOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const nameOrder = new Intl.Collator();

export function sortStudents(students: StudentSortRecord[], sort: string): void {
  students.sort((a, b) => {
    switch (sort) {
      case 'roll_desc':
        return numberOrder.compare(b.rollNumber, a.rollNumber);
      case 'name_asc':
        return nameOrder.compare(a.name, b.name);
      case 'name_desc':
        return nameOrder.compare(b.name, a.name);
      case 'registration_asc':
      case 'registration_desc': {
        const first = a.registrationNumber?.trim() || '';
        const second = b.registrationNumber?.trim() || '';
        if (!first || !second) {
          return Number(!first) - Number(!second) || compareByRoll(a, b);
        }
        const order = sort === 'registration_asc'
          ? registrationOrder.compare(first, second)
          : registrationOrder.compare(second, first);
        return order || compareByRoll(a, b);
      }
      case 'status_asc':
        return nameOrder.compare(a.status, b.status) || compareByRoll(a, b);
      case 'status_desc':
        return nameOrder.compare(b.status, a.status) || compareByRoll(a, b);
      default:
        return numberOrder.compare(a.rollNumber, b.rollNumber);
    }
  });
}

function compareByRoll(a: StudentSortRecord, b: StudentSortRecord): number {
  return numberOrder.compare(a.rollNumber, b.rollNumber) || nameOrder.compare(a.id, b.id);
}
