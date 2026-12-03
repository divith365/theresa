import type { NoticeAudienceType } from '../types';
import { getISTDateKey } from './date';

export function formatYearOrdinal(year: number | null | undefined): string {
  if (year === 1) return '1st Year';
  if (year === 2) return '2nd Year';
  if (year === 3) return '3rd Year';
  if (year === 4) return '4th Year';
  return `Year ${year ?? ''}`.trim();
}

export function formatAudienceLabel(
  audienceType: NoticeAudienceType,
  audienceYear?: number | null
): string {
  if (audienceType === 'EVERYONE') return 'Everyone';
  if (audienceType === 'ALL_STUDENTS') return 'All Students';
  if (audienceType === 'ALL_TEACHERS') return 'All Teachers';
  return formatYearOrdinal(audienceYear);
}

export function toDateInputIST(iso: string | null | undefined): string {
  if (!iso) return '';
  return getISTDateKey(iso);
}

export function getDefaultExpiryDateIST(daysAhead = 14): string {
  const todayIST = getISTDateKey(new Date().toISOString());
  const baseMs = Date.parse(`${todayIST}T00:00:00Z`);
  if (Number.isNaN(baseMs)) return '';
  return new Date(baseMs + daysAhead * 86_400_000).toISOString().slice(0, 10);
}

export interface TextSegment {
  type: 'text' | 'link';
  value: string;
}

const URL_REGEX = /(https?:\/\/[^\s<>"']+)/gi;

/**
 * Splits plain text into safe text and http/https link segments without using innerHTML.
 */
export function splitPlainTextWithLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_REGEX)) {
    const idx = match.index ?? 0;
    let url = match[0];

    // Strip trailing punctuation like '.', ',', ')', ';' from URL match
    let trailing = '';
    while (/[.,);!?]$/.test(url)) {
      trailing = url.slice(-1) + trailing;
      url = url.slice(0, -1);
    }

    if (idx > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, idx) });
    }
    if (url) {
      segments.push({ type: 'link', value: url });
    }
    if (trailing) {
      segments.push({ type: 'text', value: trailing });
    }
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) });
  }

  return segments;
}
