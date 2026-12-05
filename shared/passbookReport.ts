import { FEE_ACCOUNTS, type FeeAccount, type StudentPassbook } from './feePassbook';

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
