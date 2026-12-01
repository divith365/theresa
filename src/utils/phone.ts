/**
 * Normalize a raw Indian mobile input to a 10-digit string.
 * Strips spaces, dashes, +91 prefix, and leading 0.
 */
export function normalizeIndianPhone(raw: string): string {
  const digits = raw.replace(/[^\d]/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

export function isValidIndianPhone(raw: string): boolean {
  const normalized = normalizeIndianPhone(raw);
  return /^[6-9]\d{9}$/.test(normalized);
}

export function formatPhoneDisplay(phone: string): string {
  const norm = normalizeIndianPhone(phone);
  if (norm.length !== 10) return phone;
  return `${norm.slice(0, 5)} ${norm.slice(5)}`;
}
