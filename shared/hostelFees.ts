import { parseFeeAmount } from './feeAmounts';

export const HOSTEL_COMPONENTS = ['ACCOMMODATION', 'FOOD'] as const;
export type HostelComponent = typeof HOSTEL_COMPONENTS[number];
export const HOSTEL_LABELS: Record<HostelComponent, string> = { ACCOMMODATION: 'Accommodation', FOOD: 'Food' };
export const DEFAULT_RECEIPT_START = 1;
export const MAX_RECEIPT_NUMBER = 999999999;

export interface HostelAllocation {
  component: HostelComponent;
  from: string;
  to: string;
  amount: number;
}

export function monthsInRange(from: string, to: string): string[] {
  const valid = /^\d{4}-(0[1-9]|1[0-2])$/;
  if (!valid.test(from) || !valid.test(to)) return [];
  const index = (month: string) => Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1;
  const start = index(from);
  const count = index(to) - start + 1;
  if (count < 1 || count > 12) return [];
  return Array.from({ length: count }, (_, offset) => {
    const month = start + offset;
    return `${String(Math.floor(month / 12)).padStart(4, '0')}-${String(month % 12 + 1).padStart(2, '0')}`;
  });
}

export function parseHostelAllocations(value: unknown, total: number | null): HostelAllocation[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > HOSTEL_COMPONENTS.length || total === null) {
    throw new Error('Select Food, Accommodation, or both and enter the amount paid.');
  }
  const used = new Set<HostelComponent>();
  let sumPaise = 0;
  const allocations = value.map((entry: Partial<HostelAllocation> | null) => {
    const component = entry?.component;
    if (!component || !HOSTEL_COMPONENTS.includes(component) || used.has(component)) {
      throw new Error('Each hostel fee can appear once per receipt.');
    }
    const { from, to } = entry!;
    if (typeof from !== 'string' || typeof to !== 'string' || !monthsInRange(from, to).length) {
      throw new Error(`Choose a valid range of 1 to 12 months for ${HOSTEL_LABELS[component]}.`);
    }
    const amount = parseFeeAmount(entry!.amount);
    if (!(amount > 0)) throw new Error(`Enter a positive amount for ${HOSTEL_LABELS[component]}.`);
    used.add(component);
    sumPaise += Math.round(amount * 100);
    return { component, from, to, amount };
  });
  if (sumPaise !== Math.round(total * 100)) {
    const money = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
    throw new Error(`Allocated total ₹${money.format(sumPaise / 100)} does not match Amount Paid ₹${money.format(total)}. Adjust the food and accommodation allocations to match.`);
  }
  return allocations;
}

export function readHostelAllocations(value: string | null): HostelAllocation[] {
  return value ? JSON.parse(value) as HostelAllocation[] : [];
}

export function monthlyAllocations(allocation: HostelAllocation) {
  const months = monthsInRange(allocation.from, allocation.to);
  const paise = Math.round(allocation.amount * 100);
  const base = Math.floor(paise / months.length);
  const remainder = paise % months.length;
  return months.map((month, index) => ({ month, amount: (base + (index < remainder ? 1 : 0)) / 100 }));
}

export function parseReceiptNumber(value: unknown): number {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value.trim()))) return NaN;
  const number = Number(value);
  return Number.isInteger(number) && number > 0 && number <= MAX_RECEIPT_NUMBER ? number : NaN;
}
