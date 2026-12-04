export function parseFeeAmount(value: unknown): number {
  const amount = typeof value === 'number' ? value :
    typeof value === 'string' && /^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value.trim()) ? Number(value) : NaN;
  return Number.isFinite(amount) && amount >= 0 &&
    Number.isSafeInteger(Math.round(amount * 100)) && Number(amount.toFixed(2)) === amount ? amount : NaN;
}
