export const FEE_ACCOUNTS = ['COLLEGE', 'ACCOMMODATION', 'FOOD'] as const;
export type FeeAccount = typeof FEE_ACCOUNTS[number];
export const FEE_ACCOUNT_LABELS: Record<FeeAccount, string> = {
  COLLEGE: 'College Fee',
  ACCOMMODATION: 'Hostel Accommodation',
  FOOD: 'Hostel Food',
};

export type PassbookPostingKind = 'BILL' | 'CHARGE' | 'CREDIT' | 'REFUND';

export interface PassbookEntry {
  id: string;
  account: FeeAccount;
  kind: PassbookPostingKind | 'PAYMENT';
  amountPaise: number;
  date: string;
  reason: string;
  period: string | null;
  receiptId: string | null;
  receiptNumber: number | null;
  historical?: boolean;
}

export interface PassbookStudent {
  id: string;
  name: string;
  rollNumber: string;
  semester: number;
}

export interface PassbookPosting {
  operationId: string;
  account: FeeAccount;
  kind: PassbookPostingKind;
  amount: string;
  reason: string;
  period?: string;
  studentIds: string[];
}

export function passbookBalance(entries: PassbookEntry[], account: FeeAccount): number {
  return entries.reduce((sum, entry) => entry.account === account && !entry.historical ? sum + entry.amountPaise : sum, 0);
}
