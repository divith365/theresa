import {
  buildSessionCookie,
  clearSessionCookie,
  hashPin,
  signSessionJwt,
  verifyPin,
} from '../crypto';
import {
  enforceLoginRateLimit,
  getJwtSecret,
  getUserDisplayName,
  isValidIndianPhone,
  json,
  normalizeIndianPhone,
  readJson,
  recordLoginLog,
  recordStudentActivity,
  requireAuth,
  validatePinFormat,
} from '../helpers';
import { type AccountStatus, type Env, HttpError, type UserType } from '../types';

export async function handleAuthRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path === '/api/v1/auth/check-phone' && method === 'POST') {
    const body = await readJson<{ phone?: string }>(request);
    const phone = normalizeIndianPhone(body.phone ?? '');
    if (!isValidIndianPhone(phone)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    }
    const row = await env.DB.prepare(
      'SELECT status FROM users WHERE phone = ? AND is_active = 1'
    )
      .bind(phone)
      .first<{ status: AccountStatus }>();

    return json({ status: row ? row.status : 'NOT_FOUND' });
  }

  if (path === '/api/v1/auth/set-pin' && method === 'POST') {
    await enforceLoginRateLimit(env.DB, request);
    const body = await readJson<{ phone?: string; pin?: string }>(request);
    const phone = normalizeIndianPhone(body.phone ?? '');
    const pin = body.pin ?? '';
    if (!isValidIndianPhone(phone)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    }
    validatePinFormat(pin);

    const user = await env.DB.prepare(
      'SELECT id, phone, user_type, status, is_active, is_super_admin FROM users WHERE phone = ? AND is_active = 1'
    )
      .bind(phone)
      .first<{ id: string; phone: string; user_type: UserType; status: AccountStatus; is_active: number; is_super_admin: number }>();

    if (!user) {
      throw new HttpError(404, 'Phone number not registered. Contact your college admin.');
    }
    if (user.status !== 'PENDING_PIN') {
      throw new HttpError(400, 'PIN is already set for this account. Please log in with your PIN.');
    }

    const pinHash = await hashPin(pin);
    const now = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE users SET pin_hash = ?, status = 'ACTIVE', failed_attempts = 0, locked_at = NULL, last_login_at = ? WHERE id = ?"
    )
      .bind(pinHash, now, user.id)
      .run();

    await recordLoginLog(env.DB, {
      phoneAttempted: phone,
      userId: user.id,
      userType: user.user_type,
      result: 'PIN_SET',
      request,
    });

    const name = await getUserDisplayName(env.DB, user.id, user.user_type);
    if (user.user_type === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: user.id,
        actorUserId: user.id,
        actorName: name,
        actorRole: 'STUDENT',
        category: 'AUTH',
        action: 'PIN_SET',
        summary: 'Activated student account and set 4-digit PIN',
        details: { phone },
      }).catch(() => {});
    }

    const { token, expiresAt } = await signSessionJwt(
      { id: user.id, userType: user.user_type, phone: user.phone },
      getJwtSecret(env)
    );

    return json(
      {
        token,
        userId: user.id,
        userType: user.user_type,
        phone: user.phone,
        name,
        status: 'ACTIVE',
        expiresAt,
        isSuperAdmin: user.is_super_admin === 1,
      },
      200,
      { 'Set-Cookie': buildSessionCookie(token, request.url) }
    );
  }

  if (path === '/api/v1/auth/login' && method === 'POST') {
    await enforceLoginRateLimit(env.DB, request);
    const body = await readJson<{ phone?: string; pin?: string }>(request);
    const phone = normalizeIndianPhone(body.phone ?? '');
    const pin = body.pin ?? '';

    if (!isValidIndianPhone(phone)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    }
    validatePinFormat(pin);

    const user = await env.DB.prepare(
      'SELECT id, phone, user_type, pin_hash, status, failed_attempts, is_active, is_super_admin FROM users WHERE phone = ?'
    )
      .bind(phone)
      .first<{
        id: string;
        phone: string;
        user_type: UserType;
        pin_hash: string | null;
        status: AccountStatus;
        failed_attempts: number;
        is_active: number;
        is_super_admin: number;
      }>();

    if (!user) {
      await recordLoginLog(env.DB, {
        phoneAttempted: phone,
        userId: null,
        userType: null,
        result: 'FAIL_UNKNOWN_PHONE',
        request,
      });
      throw new HttpError(401, 'Phone number not registered. Contact your college admin.', 'NOT_FOUND');
    }

    if (user.is_active !== 1) {
      await recordLoginLog(env.DB, {
        phoneAttempted: phone,
        userId: user.id,
        userType: user.user_type,
        result: 'FAIL_DEACTIVATED',
        request,
      });
      throw new HttpError(403, 'Account has been deactivated. Contact your college admin.', 'DEACTIVATED');
    }

    if (user.status === 'LOCKED') {
      await recordLoginLog(env.DB, {
        phoneAttempted: phone,
        userId: user.id,
        userType: user.user_type,
        result: 'FAIL_LOCKED',
        request,
      });
      throw new HttpError(403, 'Account locked. Contact admin.', 'LOCKED');
    }

    if (user.status === 'PENDING_PIN') {
      throw new HttpError(400, 'Please set your 4-digit PIN first.', 'PENDING_PIN');
    }

    const ok = await verifyPin(pin, user.pin_hash);
    if (!ok) {
      await recordLoginLog(env.DB, {
        phoneAttempted: phone,
        userId: user.id,
        userType: user.user_type,
        result: 'FAIL_WRONG_PIN',
        request,
      });

      if (user.user_type !== 'ADMIN' || user.is_super_admin !== 1) {
        const nextFailed = user.failed_attempts + 1;
        const remaining = Math.max(0, 3 - nextFailed);
        const nowLocked = nextFailed >= 3;
        await env.DB.prepare(
          'UPDATE users SET failed_attempts = ?, status = ?, locked_at = ? WHERE id = ?'
        )
          .bind(
            nextFailed,
            nowLocked ? 'LOCKED' : user.status,
            nowLocked ? new Date().toISOString() : null,
            user.id
          )
          .run();

        if (user.user_type === 'STUDENT') {
          const stuName = await getUserDisplayName(env.DB, user.id, 'STUDENT');
          await recordStudentActivity(env.DB, {
            studentUserId: user.id,
            actorUserId: user.id,
            actorName: stuName,
            actorRole: 'STUDENT',
            category: 'AUTH',
            action: nowLocked ? 'ACCOUNT_LOCKED' : 'LOGIN_FAILED',
            summary: nowLocked
              ? 'Account locked after 3 failed PIN attempts'
              : `Failed login attempt (${remaining} attempt${remaining === 1 ? '' : 's'} left)`,
            details: { phone, failedAttempts: nextFailed },
          }).catch(() => {});
        }

        if (nowLocked) {
          throw new HttpError(403, user.user_type === 'ADMIN'
            ? 'Account locked after 3 failed PIN attempts. Contact Super Admin.'
            : 'Account locked after 3 failed PIN attempts. Contact admin.', 'LOCKED', {
            remainingAttempts: 0,
          });
        }
        throw new HttpError(
          401,
          `Incorrect PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} left.`,
          'WRONG_PIN',
          { remainingAttempts: remaining }
        );
      }

      throw new HttpError(401, 'Invalid phone number or PIN.', 'WRONG_PIN');
    }

    // Success
    await env.DB.prepare('UPDATE users SET failed_attempts = 0, last_login_at = ? WHERE id = ?')
      .bind(new Date().toISOString(), user.id)
      .run();

    await recordLoginLog(env.DB, {
      phoneAttempted: phone,
      userId: user.id,
      userType: user.user_type,
      result: 'SUCCESS',
      request,
    });

    const name = await getUserDisplayName(env.DB, user.id, user.user_type);
    if (user.user_type === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: user.id,
        actorUserId: user.id,
        actorName: name,
        actorRole: 'STUDENT',
        category: 'AUTH',
        action: 'LOGIN_SUCCESS',
        summary: 'Signed in to student portal',
        details: { phone },
      }).catch(() => {});
    }

    const { token, expiresAt } = await signSessionJwt(
      { id: user.id, userType: user.user_type, phone: user.phone },
      getJwtSecret(env)
    );

    return json(
      {
        token,
        userId: user.id,
        userType: user.user_type,
        phone: user.phone,
        name,
        status: user.status,
        expiresAt,
        isSuperAdmin: user.is_super_admin === 1,
      },
      200,
      { 'Set-Cookie': buildSessionCookie(token, request.url) }
    );
  }

  if (path === '/api/v1/auth/change-pin' && method === 'POST') {
    const authed = await requireAuth(request, env);
    const body = await readJson<{ currentPin?: string; newPin?: string }>(request);
    const currentPin = body.currentPin ?? '';
    const newPin = body.newPin ?? '';
    validatePinFormat(currentPin);
    validatePinFormat(newPin);

    const row = await env.DB.prepare('SELECT pin_hash FROM users WHERE id = ?')
      .bind(authed.id)
      .first<{ pin_hash: string | null }>();

    if (!row || !(await verifyPin(currentPin, row.pin_hash))) {
      throw new HttpError(400, 'Current PIN is incorrect.');
    }
    if (currentPin === newPin) {
      throw new HttpError(400, 'New PIN must be different from your current PIN.');
    }

    const nextHash = await hashPin(newPin);
    await env.DB.prepare('UPDATE users SET pin_hash = ? WHERE id = ?').bind(nextHash, authed.id).run();
    await recordLoginLog(env.DB, {
      phoneAttempted: authed.phone,
      userId: authed.id,
      userType: authed.userType,
      result: 'PIN_CHANGED',
      request,
    });

    if (authed.userType === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: authed.id,
        actorUserId: authed.id,
        actorName: authed.name,
        actorRole: 'STUDENT',
        category: 'AUTH',
        action: 'PIN_CHANGED',
        summary: 'Changed account 4-digit PIN',
        details: { phone: authed.phone },
      }).catch(() => {});
    }

    return json({ ok: true });
  }

  if (path === '/api/v1/auth/logout' && method === 'POST') {
    return json({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request.url) });
  }

  if (path === '/api/v1/me' && method === 'GET') {
    const authed = await requireAuth(request, env);
    return json({
      userId: authed.id,
      userType: authed.userType,
      phone: authed.phone,
      name: authed.name,
      status: authed.status,
      expiresAt: new Date(Date.now() + 12 * 3600 * 1000).toISOString(),
      isSuperAdmin: authed.isSuperAdmin,
    });
  }

  return null;
}
