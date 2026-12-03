import type { AudienceType, Env } from './types';

function b64urlEncode(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function utf8(str: string): Uint8Array<ArrayBuffer> {
  const encoded = new TextEncoder().encode(str);
  const out = new Uint8Array(new ArrayBuffer(encoded.length));
  out.set(encoded);
  return out;
}

async function signVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64: string,
  privateKeyB64: string
): Promise<string> {
  const pubBytes = b64urlDecode(publicKeyB64);
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) {
    throw new Error('Invalid VAPID public key format.');
  }
  const x = b64urlEncode(pubBytes.subarray(1, 33));
  const y = b64urlEncode(pubBytes.subarray(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d: privateKeyB64,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const now = Math.floor(Date.now() / 1000);
  const header = b64urlEncode(utf8(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const payload = b64urlEncode(
    utf8(
      JSON.stringify({
        aud: audience,
        exp: now + 12 * 3600,
        sub: subject,
      })
    )
  );
  const signingInput = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    signingKey,
    utf8(signingInput)
  );
  return `${signingInput}.${b64urlEncode(new Uint8Array(signature))}`;
}

/**
 * Encrypts a Web Push payload according to RFC 8291 (aes128gcm content encoding).
 */
export async function encryptPushPayload(
  payloadText: string,
  p256dhB64: string,
  authB64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPubBytes = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authB64);

  if (uaPubBytes.length !== 65 || uaPubBytes[0] !== 0x04) {
    throw new Error('Invalid subscriber p256dh key.');
  }
  if (authSecret.length !== 16) {
    throw new Error('Invalid subscriber auth key.');
  }

  const uaPubKey = await crypto.subtle.importKey(
    'raw',
    uaPubBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )) as CryptoKeyPair;

  const asPubRaw = new Uint8Array(
    (await crypto.subtle.exportKey('raw', asKeyPair.publicKey)) as ArrayBuffer
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPubKey } as unknown as SubtleCryptoDeriveKeyAlgorithm,
      asKeyPair.privateKey,
      256
    )
  );

  const ecdhKey = await crypto.subtle.importKey('raw', ecdhSecret, 'HKDF', false, ['deriveBits']);
  const webPushInfo = concatBytes(utf8('WebPush: info\0'), uaPubBytes, asPubRaw);
  const ikm = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: authSecret, info: webPushInfo },
      ecdhKey,
      256
    )
  );

  const prkKey = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const salt = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const cekBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: utf8('Content-Encoding: aes128gcm\0'),
    },
    prkKey,
    128
  );

  const nonceBits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt,
      info: utf8('Content-Encoding: nonce\0'),
    },
    prkKey,
    96
  );

  const cekKey = await crypto.subtle.importKey('raw', cekBits, 'AES-GCM', false, ['encrypt']);
  const paddedPlaintext = concatBytes(utf8(payloadText), new Uint8Array([0x02]));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonceBits, tagLength: 128 },
      cekKey,
      paddedPlaintext
    )
  );

  // Header: salt (16) || rs (4, big-endian 4096) || idlen (1 = 65) || keyid (65)
  const recordHeader = new Uint8Array(new ArrayBuffer(5));
  new DataView(recordHeader.buffer).setUint32(0, 4096, false);
  recordHeader[4] = asPubRaw.length; // 65

  return concatBytes(salt, recordHeader, asPubRaw, ciphertext);
}

interface PushTarget {
  subId: string;
  endpoint: string;
  p256dhKey: string;
  authKey: string;
}

const RETRY_DELAYS_MS = [500, 1500, 3000];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function deliverSinglePush(
  env: Env,
  target: PushTarget,
  payloadJson: string,
  isUrgent: boolean,
  publicKey: string,
  privateKey: string,
  subject: string
): Promise<void> {
  let encrypted: Uint8Array<ArrayBuffer>;
  try {
    encrypted = await encryptPushPayload(payloadJson, target.p256dhKey, target.authKey);
  } catch (err) {
    console.warn('Push encryption failed for subscription', target.subId, err);
    await env.DB.prepare('UPDATE push_subscriptions SET is_active = 0 WHERE id = ?')
      .bind(target.subId)
      .run();
    return;
  }

  let origin: string;
  try {
    origin = new URL(target.endpoint).origin;
  } catch {
    await env.DB.prepare('UPDATE push_subscriptions SET is_active = 0 WHERE id = ?')
      .bind(target.subId)
      .run();
    return;
  }

  const jwt = await signVapidJwt(origin, subject, publicKey, privateKey);

  for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt++) {
    try {
      const res = await fetch(target.endpoint, {
        method: 'POST',
        headers: {
          Authorization: `vapid t=${jwt}, k=${publicKey}`,
          'Content-Type': 'application/octet-stream',
          'Content-Encoding': 'aes128gcm',
          TTL: '86400',
          Urgency: isUrgent ? 'high' : 'normal',
        },
        body: encrypted,
      });

      if (res.status === 404 || res.status === 410) {
        await env.DB.prepare('UPDATE push_subscriptions SET is_active = 0 WHERE id = ?')
          .bind(target.subId)
          .run();
        return;
      }

      if (res.ok) {
        await env.DB.prepare('UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?')
          .bind(new Date().toISOString(), target.subId)
          .run();
        return;
      }

      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
      } else {
        console.warn(`Push delivery failed after retries (${res.status}) for ${target.subId}`);
      }
    } catch (err) {
      if (attempt < RETRY_DELAYS_MS.length) {
        await sleep(RETRY_DELAYS_MS[attempt]);
      } else {
        console.warn('Push network error after retries for', target.subId, err);
      }
    }
  }
}

export interface NoticePushInfo {
  id: string;
  title: string;
  message: string;
  isUrgent: boolean;
  audienceType: AudienceType;
  audienceYear: number | null;
  createdBy: string;
}

export async function sendNoticePushNotifications(env: Env, notice: NoticePushInfo): Promise<void> {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  const subject = env.VAPID_SUBJECT?.trim() || 'mailto:admin@theresanursing.edu.in';

  if (!publicKey || !privateKey) {
    console.warn('VAPID keys not configured; skipping push notifications.');
    return;
  }

  const settings = await import('./settings').then((m) => m.getAppModuleSettings(env.DB));
  if (!settings.teacherNotificationsEnabled && !settings.studentNotificationsEnabled) {
    return;
  }

  const disabledTypes: string[] = [];
  if (!settings.teacherNotificationsEnabled) disabledTypes.push("'TEACHER'");
  if (!settings.studentNotificationsEnabled) disabledTypes.push("'STUDENT'");
  const roleFilterSql =
    disabledTypes.length > 0 ? ` AND u.user_type NOT IN (${disabledTypes.join(', ')})` : '';

  let sql = '';
  const bindings: unknown[] = [];

  if (notice.audienceType === 'EVERYONE') {
    sql = `SELECT ps.id, ps.endpoint, ps.p256dh_key, ps.auth_key
           FROM push_subscriptions ps
           JOIN users u ON u.id = ps.user_id
           WHERE ps.is_active = 1 AND u.is_active = 1 AND u.status != 'LOCKED' AND ps.user_id != ?${roleFilterSql}`;
    bindings.push(notice.createdBy);
  } else if (notice.audienceType === 'ALL_TEACHERS') {
    if (!settings.teacherNotificationsEnabled) return;
    sql = `SELECT ps.id, ps.endpoint, ps.p256dh_key, ps.auth_key
           FROM push_subscriptions ps
           JOIN users u ON u.id = ps.user_id
           WHERE ps.is_active = 1 AND u.is_active = 1 AND u.status != 'LOCKED'
             AND u.user_type = 'TEACHER' AND ps.user_id != ?`;
    bindings.push(notice.createdBy);
  } else if (notice.audienceType === 'ALL_STUDENTS') {
    if (!settings.studentNotificationsEnabled) return;
    sql = `SELECT ps.id, ps.endpoint, ps.p256dh_key, ps.auth_key
           FROM push_subscriptions ps
           JOIN users u ON u.id = ps.user_id
           WHERE ps.is_active = 1 AND u.is_active = 1 AND u.status != 'LOCKED'
             AND u.user_type = 'STUDENT'`;
  } else {
    if (!settings.studentNotificationsEnabled) return;
    sql = `SELECT ps.id, ps.endpoint, ps.p256dh_key, ps.auth_key
           FROM push_subscriptions ps
           JOIN users u ON u.id = ps.user_id
           JOIN students s ON s.user_id = u.id
           WHERE ps.is_active = 1 AND u.is_active = 1 AND u.status != 'LOCKED'
             AND u.user_type = 'STUDENT' AND s.year = ?`;
    bindings.push(notice.audienceYear);
  }

  const rows = await env.DB.prepare(sql)
    .bind(...bindings)
    .all<{ id: string; endpoint: string; p256dh_key: string; auth_key: string }>();

  if (rows.results.length === 0) return;

  const cleanText = notice.message.replace(/\s+/g, ' ').trim();
  const snippet = cleanText.length > 100 ? `${cleanText.slice(0, 97)}...` : cleanText;
  const body = notice.isUrgent ? `Urgent: ${snippet}` : snippet;

  const payloadJson = JSON.stringify({
    title: notice.title.slice(0, 80),
    body,
    noticeId: notice.id,
    url: `/notices/${notice.id}`,
  });

  const targets: PushTarget[] = rows.results.map((r) => ({
    subId: r.id,
    endpoint: r.endpoint,
    p256dhKey: r.p256dh_key,
    authKey: r.auth_key,
  }));

  // Deliver in chunks of 15 concurrent requests
  for (let i = 0; i < targets.length; i += 15) {
    const batch = targets.slice(i, i + 15);
    await Promise.allSettled(
      batch.map((t) =>
        deliverSinglePush(env, t, payloadJson, notice.isUrgent, publicKey, privateKey, subject)
      )
    );
  }
}
