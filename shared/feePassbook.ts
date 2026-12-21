export const FEE_ACCOUNTS = ['COLLEGE', 'ACCOMMODATION', 'FOOD'] as const;
export type FeeAccount = typeof FEE_ACCOUNTS[number];
export const FEE_ACCOUNT_LABELS: Record<FeeAccount, string> = {
  COLLEGE: 'College Fee',
  ACCOMMODATION: 'Hostel Accommodation',
  FOOD: 'Hostel Food',
};

export const FEE_ACCOUNT_COLOURS = {
  COLLEGE: { accent: '#1e40af', tint: '#eff6ff', border: '#93c5fd' },
  ACCOMMODATION: { accent: '#6b21a8', tint: '#faf5ff', border: '#d8b4fe' },
  FOOD: { accent: '#115e59', tint: '#f0fdfa', border: '#5eead4' },
} satisfies Record<FeeAccount, { accent: string; tint: string; border: string }>;

export const FEE_ENTRY_COLOURS = { debit: '#9f1239', credit: '#166534' } as const;

export type PassbookPostingKind = 'BILL' | 'CHARGE' | 'CREDIT' | 'REFUND' | 'TRANSFER';
export type PassbookEntryKind = 'BILL' | 'CHARGE' | 'CREDIT' | 'REFUND' | 'TRANSFER_OUT' | 'TRANSFER_IN' | 'PAYMENT';

export interface PassbookEntry {
  id: string;
  account: FeeAccount;
  kind: PassbookEntryKind;
  amountPaise: number;
  date: string;
  reason: string;
  period: string | null;
  receiptId: string | null;
  receiptNumber: number | null;
  studentNote?: string | null;
  adminNote?: string | null;
  historical?: boolean;
  relatedAccount?: FeeAccount | null;
}

export interface PassbookStudent {
  id: string;
  name: string;
  rollNumber: string;
  registrationNumber: string | null;
  phone?: string | null;
  semester: number;
  dayScholar?: boolean;
}

export interface StudentPassbook {
  student: PassbookStudent;
  entries: PassbookEntry[];
}

export interface PassbookOutstandingRow {
  student: PassbookStudent;
  account: FeeAccount;
  duePaise: number;
}

export type PassbookReportScope = number | 'ALL';

export const BILLING_MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function formatPassbookPeriod(account: FeeAccount, period: string | null | undefined) {
  if (account === 'COLLEGE' || !period) return period;
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(period);
  return match ? `${BILLING_MONTHS[Number(match[2]) - 1]} - ${match[1]}` : period;
}

export interface PassbookPosting {
  operationId: string;
  account: FeeAccount;
  kind: PassbookPostingKind;
  amount: string;
  reason: string;
  targetAccount?: FeeAccount;
  period?: string;
  billingMonth?: string;
  semester?: number;
  studentIds: string[];
}

export function passbookBalance(entries: PassbookEntry[], account: FeeAccount): number {
  return entries.reduce((sum, entry) => entry.account === account && !entry.historical ? sum + entry.amountPaise : sum, 0);
}

export const PASSBOOK_ENTRY_LABELS: Record<PassbookEntry['kind'], string> = {
  BILL: 'Fee charge', CHARGE: 'Other charge', CREDIT: 'Credit adjustment', REFUND: 'Refund paid',
  TRANSFER_OUT: 'Advance transfer out', TRANSFER_IN: 'Advance transfer in', PAYMENT: 'Payment',
};

export function passbookEntryLabel(entry: Pick<PassbookEntry, 'kind' | 'relatedAccount'>) {
  if (entry.kind === 'TRANSFER_OUT' && entry.relatedAccount) return `Transfer to ${FEE_ACCOUNT_LABELS[entry.relatedAccount]}`;
  if (entry.kind === 'TRANSFER_IN' && entry.relatedAccount) return `Transfer from ${FEE_ACCOUNT_LABELS[entry.relatedAccount]}`;
  return PASSBOOK_ENTRY_LABELS[entry.kind];
}

export function passbookRows(entries: PassbookEntry[], account: FeeAccount) {
  let balance = 0;
  return entries.filter((entry) => entry.account === account).map((entry) => {
    if (entry.historical) return { ...entry, balance: null };
    balance += entry.amountPaise;
    return { ...entry, balance };
  });
}
