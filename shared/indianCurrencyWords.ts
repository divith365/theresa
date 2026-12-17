import { parseFeeAmount } from './feeAmounts';

const SMALL_NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS_WORDS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];

function numberToWords(value: number): string {
  if (value < 20) return SMALL_NUMBER_WORDS[value];
  if (value < 100) return `${TENS_WORDS[Math.floor(value / 10)]}${value % 10 ? ` ${SMALL_NUMBER_WORDS[value % 10]}` : ''}`;
  if (value < 1000) return `${SMALL_NUMBER_WORDS[Math.floor(value / 100)]} hundred${value % 100 ? ` ${numberToWords(value % 100)}` : ''}`;

  for (const [unit, divisor] of [['crore', 10_000_000], ['lakh', 100_000], ['thousand', 1_000]] as const) {
    if (value >= divisor) {
      const major = Math.floor(value / divisor);
      const remainder = value % divisor;
      return `${numberToWords(major)} ${unit}${remainder ? ` ${numberToWords(remainder)}` : ''}`;
    }
  }

  return '';
}

export function amountInIndianWords(rawAmount: string): string {
  const amount = parseFeeAmount(rawAmount);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000_000) return '';

  const rupees = Math.floor(amount);
  const paise = Math.round((amount - rupees) * 100);
  return `${numberToWords(rupees)} rupees${paise ? ` and ${numberToWords(paise)} paise` : ''} only`;
}
