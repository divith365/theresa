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
      'SELECT status, user_type FROM users WHERE phone = ? AND is_active = 1'
    )
      .bind(phone)
      .first<{ status: AccountStatus; user_type: UserType }>();

    return json({ status: row ? row.status : 'NOT_FOUND', userType: row?.user_type ?? null });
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
    if (user.user_type === 'ADMIN') {
      throw new HttpError(403, 'Contact Super Admin to set a temporary PIN.');
    }
    if (user.status !== 'PENDING_PIN') {
      throw new HttpError(400, 'PIN is already set for this account. Please log in with your PIN.');
    }

    const pinHash = await hashPin(pin);
    const now = new Date().toISOString();
    const activated = await env.DB.prepare(
      `UPDATE users SET pin_hash = ?, status = 'ACTIVE', failed_attempts = 0, locked_at = NULL, last_login_at = ?
       WHERE id = ? AND phone = ? AND is_active = 1 AND status = 'PENDING_PIN' AND pin_hash IS NULL`
    )
      .bind(pinHash, now, user.id, phone)
      .run();
    if (activated.meta.changes !== 1) {
      throw new HttpError(409, 'Your account changed during PIN setup. Check your phone number again.');
    }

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
        summary: 'Activated student account and set 6-digit PIN',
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
    const body = await readJson<{ phone?: string; pin?: string; newPin?: string }>(request);
    const phone = normalizeIndianPhone(body.phone ?? '');
    const pin = body.pin ?? '';

    if (!isValidIndianPhone(phone)) {
      throw new HttpError(400, 'Enter a valid 10-digit Indian mobile number.');
    }
    validatePinFormat(pin, true);

    const user = await env.DB.prepare(
      'SELECT id, phone, user_type, pin_hash, status, failed_attempts, is_active, is_super_admin, must_change_pin, session_version FROM users WHERE phone = ?'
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
        must_change_pin: number;
        session_version: number;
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
      throw new HttpError(400, 'Please set your 6-digit PIN first.', 'PENDING_PIN');
    }

    validatePinFormat(pin, user.user_type === 'ADMIN' && user.is_super_admin === 1);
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
        const now = new Date().toISOString();
        const update = await env.DB.prepare(
          `UPDATE users
           SET failed_attempts = failed_attempts + 1,
               status = CASE WHEN failed_attempts + 1 >= 3 THEN 'LOCKED' ELSE status END,
               locked_at = CASE WHEN failed_attempts + 1 >= 3 THEN COALESCE(locked_at, ?) ELSE locked_at END
           WHERE id = ? AND is_active = 1 AND status = 'ACTIVE' AND pin_hash IS ? AND phone = ?`
        ).bind(now, user.id, user.pin_hash, phone).run();
        const current = await env.DB.prepare(
          'SELECT status, failed_attempts, is_active FROM users WHERE id = ?'
        ).bind(user.id).first<{ status: AccountStatus; failed_attempts: number; is_active: number }>();
        if (update.meta.changes === 0 && current?.status === 'ACTIVE' && current.is_active === 1) {
          throw new HttpError(409, 'Your account changed. Enter your current PIN.');
        }
        if (!current || current.is_active !== 1 || update.meta.changes === 0) {
          const code = current?.is_active !== 1 ? 'DEACTIVATED' : 'LOCKED';
          throw new HttpError(403, code === 'LOCKED' ? 'Account locked. Contact your account administrator.' : 'Account has been deactivated.', code);
        }
        const nextFailed = current.failed_attempts;
        const remaining = Math.max(0, 3 - nextFailed);
        const nowLocked = current.status === 'LOCKED';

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

    let replacementHash: string | null = null;
    if (user.must_change_pin) {
      if (body.newPin === undefined) {
        throw new HttpError(400, 'Choose a new 6-digit PIN to sign in.', 'PIN_CHANGE_REQUIRED');
      }
      if (typeof body.newPin !== 'string') throw new HttpError(400, 'PIN must be exactly 6 digits.');
      validatePinFormat(body.newPin);
      if (body.newPin === pin) throw new HttpError(400, 'Choose a PIN different from your temporary PIN.');
      replacementHash = await hashPin(body.newPin);
    } else if (body.newPin !== undefined) {
      throw new HttpError(409, 'The temporary PIN is no longer active. Sign in with your current PIN.', 'PIN_SETUP_CHANGED');
    }

    const loginUpdate = await env.DB.prepare(
      `UPDATE users SET failed_attempts = 0, last_login_at = ?, pin_hash = COALESCE(?, pin_hash), must_change_pin = 0
       WHERE id = ? AND is_active = 1 AND status = 'ACTIVE' AND pin_hash IS ? AND phone = ? AND session_version = ?`
    )
      .bind(new Date().toISOString(), replacementHash, user.id, user.pin_hash, phone, user.session_version)
      .run();
    if (loginUpdate.meta.changes === 0) {
      throw new HttpError(409, 'Your account changed while signing in. Enter your current PIN.');
    }

    await recordLoginLog(env.DB, {
      phoneAttempted: phone,
      userId: user.id,
      userType: user.user_type,
      result: replacementHash ? 'PIN_CHANGED' : 'SUCCESS',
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
      { id: user.id, userType: user.user_type, phone: user.phone, sessionVersion: user.session_version },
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
    validatePinFormat(currentPin, authed.isSuperAdmin);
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
    const changed = await env.DB.prepare(
      "UPDATE users SET pin_hash = ? WHERE id = ? AND pin_hash = ? AND is_active = 1 AND status = 'ACTIVE'"
    ).bind(nextHash, authed.id, row.pin_hash).run();
    if (changed.meta.changes !== 1) {
      throw new HttpError(409, 'Your account changed while updating the PIN. Sign in again.');
    }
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
        summary: 'Changed account PIN',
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
