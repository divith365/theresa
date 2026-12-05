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

const IST_DATE_TIME_DMY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});

export function formatDateDMY(value: string | null | undefined): string {
  if (!value) return '—';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(date);
}

export function formatISTDateTimeDMY(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return IST_DATE_TIME_DMY.format(date);
}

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

export const WEEKDAY_OPTIONS: ReadonlyArray<{ day: number; short: string; label: string }> = [
  { day: 0, short: 'Sun', label: 'Sunday' },
  { day: 1, short: 'Mon', label: 'Monday' },
  { day: 2, short: 'Tue', label: 'Tuesday' },
  { day: 3, short: 'Wed', label: 'Wednesday' },
  { day: 4, short: 'Thu', label: 'Thursday' },
  { day: 5, short: 'Fri', label: 'Friday' },
  { day: 6, short: 'Sat', label: 'Saturday' },
];

const UTC_HOLIDAY_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC',
  weekday: 'short',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
});

export function formatHolidayDate(dateStr: string): string {
  const ms = Date.parse(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(ms)) return dateStr;
  return UTC_HOLIDAY_FORMATTER.format(new Date(ms));
}

export function calculateLeaveDays(
  startDate: string,
  endDate: string,
  weeklyOffDays: readonly number[],
  holidayDates: Iterable<string>
): { calendarDays: number; chargeableDays: number; excludedDays: number } {
  if (!startDate || !endDate) {
    return { calendarDays: 0, chargeableDays: 0, excludedDays: 0 };
  }
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const endMs = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) {
    return { calendarDays: 0, chargeableDays: 0, excludedDays: 0 };
  }
  const calendarDays = Math.floor((endMs - startMs) / 86_400_000) + 1;
  if (calendarDays > 90) {
    return { calendarDays, chargeableDays: calendarDays, excludedDays: 0 };
  }

  const offSet = new Set(weeklyOffDays);
  const holidaySet = new Set(holidayDates);
  let chargeableDays = 0;

  for (let ms = startMs; ms <= endMs; ms += 86_400_000) {
    const dt = new Date(ms);
    const iso = dt.toISOString().slice(0, 10);
    if (!offSet.has(dt.getUTCDay()) && !holidaySet.has(iso)) {
      chargeableDays += 1;
    }
  }

  return {
    calendarDays,
    chargeableDays,
    excludedDays: calendarDays - chargeableDays,
  };
}

const UTC_MONTH_FORMATTER = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC',
  month: 'short',
});

export function formatMonthYYYYMM(month: string | null | undefined): string {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return month || '—';
  const dt = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return month;
  return `${UTC_MONTH_FORMATTER.format(dt)}-${month.slice(0, 4)}`;
}

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatINR(amount: number | null | undefined): string {
  if (amount === null || amount === undefined || Number.isNaN(amount)) return '—';
  return INR_FORMATTER.format(amount);
}


