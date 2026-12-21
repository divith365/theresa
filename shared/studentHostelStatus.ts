export interface StudentHostelStatusChange {
  dayScholar: boolean;
  effectiveMonth: string;
}

export type StudentHostelFilter = 'ALL' | 'DAY_SCHOLAR' | 'HOSTEL';

export function isBillingMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
}
