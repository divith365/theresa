export interface StudentHostelStatusChange {
  dayScholar: boolean;
  effectiveMonth: string;
}

export type StudentHostelFilter = 'ALL' | 'DAY_SCHOLAR' | 'HOSTEL';

export const BILLING_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isBillingMonth(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(value) && !value.startsWith('0000');
}

export function formatBillingMonth(value: string): string {
  if (!isBillingMonth(value)) return value;
  const [year, month] = value.split('-');
  return `${BILLING_MONTHS[Number(month) - 1]}-${year}`;
}

export function normalizeBillingPeriod(value: string): string {
  const trimmed = value.trim();
  const match = /^([a-z]{3})-(\d{4})$/i.exec(trimmed);
  if (!match) return trimmed;
  const index = BILLING_MONTHS.findIndex((month) => month.toLowerCase() === match[1].toLowerCase());
  return index < 0 ? trimmed : `${match[2]}-${String(index + 1).padStart(2, '0')}`;
}
