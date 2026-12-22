export const GREETING_AUDIENCES = ['STUDENT', 'TEACHER', 'BOTH'] as const;
export const GREETING_MAX_LENGTH = 200;

export interface ScheduledGreetingInput {
  message: string;
  audience: typeof GREETING_AUDIENCES[number];
  startsOn: string;
  endsOn: string;
  animate: boolean;
}

export type ScheduledGreeting = ScheduledGreetingInput & { id: string };
export type DashboardGreeting = Pick<ScheduledGreeting, 'id' | 'message' | 'animate'>;

const istDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function greetingDateInIST(now = new Date()): string {
  return istDay.format(now);
}

function parseDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value);
  if (!match || match[3] === '0000') return null;
  const iso = `${match[3]}-${match[2]}-${match[1]}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export function parseScheduledGreeting(input: unknown): { greeting: ScheduledGreetingInput } | { error: string } {
  if (!input || typeof input !== 'object') return { error: 'Enter the greeting details.' };
  const { message, audience, startsOn, endsOn, animate } = input as Partial<ScheduledGreetingInput>;
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || text.length > GREETING_MAX_LENGTH) return { error: `Enter a message of 1 to ${GREETING_MAX_LENGTH} characters.` };
  if (!audience || !GREETING_AUDIENCES.includes(audience)) return { error: 'Choose who should see the greeting.' };
  const start = parseDate(startsOn);
  const end = parseDate(endsOn);
  if (!start || !end) return { error: 'Enter valid dates in DD-MM-YYYY format.' };
  if (end < start) return { error: 'Show Until must be on or after Show From.' };
  if (typeof animate !== 'boolean') return { error: 'Choose whether to show the celebration effect.' };
  return { greeting: { message: text, audience, startsOn: start, endsOn: end, animate } };
}
