export type UserType = 'ADMIN' | 'TEACHER' | 'STUDENT';
export type AccountStatus = 'PENDING_PIN' | 'ACTIVE' | 'LOCKED';
export type AudienceType = 'EVERYONE' | 'ALL_STUDENTS' | 'ALL_TEACHERS' | 'YEAR';
export type AttachmentType = 'IMAGE' | 'PDF';

export type WaitUntilContext = Pick<ExecutionContext, 'waitUntil'>;

export interface Env {
  DB: D1Database;
  ASSETS?: Fetcher;
  ATTACHMENTS?: R2Bucket;
  BACKUPS?: R2Bucket;
  BACKUP_GITHUB_TOKEN?: string;
  JWT_SECRET?: string;
  ADMIN_PHONE?: string;
  ADMIN_PIN?: string;
  SEED_SAMPLE_DATA?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface JwtClaims {
  sessionVersion?: number;
  sub: string;
  userType: UserType;
  phone: string;
  exp: number;
  iat: number;
}

export interface AuthedUser {
  id: string;
  phone: string;
  userType: UserType;
  status: AccountStatus;
  name: string;
  isSuperAdmin: boolean;
}

export class HttpError extends Error {
  status: number;
  code?: string;
  details?: Record<string, unknown>;

  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function uid(prefix: string): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}-${rand}`;
}
