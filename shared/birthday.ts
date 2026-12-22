export const BIRTHDAY_FORMAT_ERROR = 'Enter a valid birthday as DD-MM or DD-MM-YYYY.';

export function normalizeBirthday(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2})-(\d{2})(?:-(\d{4}))?$/.exec(value);
  if (!match || match[3] === '0000') return null;
  const [, day, month, year = '2000'] = match;
  const iso = `${year}-${month}-${day}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : value;
}

export function isValidBirthday(value: unknown): boolean {
  return normalizeBirthday(value) !== null;
}

const birthdayClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric',
});

export function getWelcomeCelebrations(birthday?: string | null, joiningDate?: string | null, now = new Date()) {
  const parts = birthdayClock.formatToParts(now);
  const day = parts.find((part) => part.type === 'day')?.value;
  const month = parts.find((part) => part.type === 'month')?.value;
  const year = Number(parts.find((part) => part.type === 'year')?.value);
  const joined = /^(\d{4})-(\d{2})-(\d{2})$/.exec(joiningDate ?? '');
  return {
    birthday: birthday?.slice(0, 5) === `${day}-${month}`,
    anniversaryYears: joined && joined[2] === month && joined[3] === day && year > Number(joined[1])
      ? year - Number(joined[1]) : 0,
  };
}
