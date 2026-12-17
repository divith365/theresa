import { FEE_ACCOUNTS, type FeeAccount, type PassbookOutstandingRow, type StudentPassbook } from './feePassbook';

export interface AccountTotals {
  debits: number;
  credits: number;
  due: number;
  advance: number;
  net: number;
}

function emptyTotals(): Record<FeeAccount, AccountTotals> {
  return {
    COLLEGE: { debits: 0, credits: 0, due: 0, advance: 0, net: 0 },
    ACCOMMODATION: { debits: 0, credits: 0, due: 0, advance: 0, net: 0 },
    FOOD: { debits: 0, credits: 0, due: 0, advance: 0, net: 0 },
  };
}

export function summarizePassbooks(passbooks: StudentPassbook[]) {
  const totals = emptyTotals();
  const semesters = new Map<number, { count: number; totals: ReturnType<typeof emptyTotals> }>();
  const students = passbooks.map(({ student, entries }) => {
    const accounts = emptyTotals();
    for (const entry of entries) {
      if (entry.historical) continue;
      const item = accounts[entry.account];
      if (entry.amountPaise > 0) item.debits += entry.amountPaise;
      else item.credits -= entry.amountPaise;
    }
    const semester = semesters.get(student.semester) ?? { count: 0, totals: emptyTotals() };
    semester.count++;
    semesters.set(student.semester, semester);
    for (const account of FEE_ACCOUNTS) {
      const item = accounts[account];
      item.net = item.debits - item.credits;
      item.due = Math.max(0, item.net);
      item.advance = Math.max(0, -item.net);
      for (const target of [totals[account], semester.totals[account]]) {
        target.debits += item.debits;
        target.credits += item.credits;
        target.due += item.due;
        target.advance += item.advance;
        target.net += item.net;
      }
    }
    return { student, accounts };
  });
  return { totals, students, semesters: [...semesters.entries()].sort(([a], [b]) => a - b) };
}

type ReportStudents = ReturnType<typeof summarizePassbooks>['students'];

export function outstandingPassbookRows(students: ReportStudents, account: FeeAccount | 'ALL'): PassbookOutstandingRow[] {
  const accounts = account === 'ALL' ? FEE_ACCOUNTS : [account];
  return students.flatMap(({ student, accounts: totals }) =>
    accounts.filter((selected) => totals[selected].due > 0)
      .map((selected) => ({ student, account: selected, duePaise: totals[selected].due })));
}

export function noDuePassbookStudents(students: ReportStudents, account: FeeAccount | 'ALL'): ReportStudents {
  const accounts = account === 'ALL' ? FEE_ACCOUNTS : [account];
  return students.filter(({ accounts: totals }) => accounts.every((selected) => totals[selected].due === 0));
}
