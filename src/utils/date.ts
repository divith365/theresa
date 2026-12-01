const IST_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const IST_SHORT_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

const IST_DATE_ONLY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function formatIST(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${IST_FORMATTER.format(d)} IST`;
}

export function formatISTShort(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return IST_SHORT_FORMATTER.format(d);
}

export function getISTDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return IST_DATE_ONLY.format(d); // YYYY-MM-DD in IST
}

export function formatMarksValue(marksObtained: number | null, isAbsent: boolean): string {
  if (isAbsent) return 'AB';
  if (marksObtained === null || marksObtained === undefined) return '–';
  return Number.isInteger(marksObtained) ? String(marksObtained) : marksObtained.toFixed(1);
}
