export type UserType = 'ADMIN' | 'TEACHER' | 'STUDENT';
export type AccountStatus = 'PENDING_PIN' | 'ACTIVE' | 'LOCKED';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  JWT_SECRET?: string;
  ADMIN_PHONE?: string;
  ADMIN_PIN?: string;
  SEED_SAMPLE_DATA?: string;
}

export interface JwtClaims {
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
