import { json, readJson, recordAdminAction, recordStudentActivity, requireAuth } from '../helpers';
import { sendNoticePushNotifications } from '../push';
import {
  assertNotificationsEnabledForRole,
  getAppModuleSettings,
  isNotificationsEnabledForRole,
} from '../settings';
import {
  type AttachmentType,
  type AudienceType,
  type AuthedUser,
  type Env,
  HttpError,
  uid,
} from '../types';

const MAX_TITLE_LEN = 80;
const MAX_MESSAGE_LEN = 1000;
const MAX_LINK_LEN = 500;
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
const DAILY_NOTICE_LIMIT = 20;

interface NoticeDbRow {
  id: string;
  title: string;
  message: string;
  link: string | null;
  attachment_url: string | null;
  attachment_type: AttachmentType | null;
  attachment_name: string | null;
  attachment_r2_key: string | null;
  audience_type: AudienceType;
  audience_year: number | null;
  is_urgent: number;
  is_pinned: number;
  expires_at: string | null;
  created_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  creator_name: string;
  creator_role: string | null;
  is_read?: number;
  read_count?: number;
}

function getISTStartOfDayISO(): string {
  const istDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return new Date(`${istDate}T00:00:00.000+05:30`).toISOString();
}

function parseExpiryDate(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const dt = new Date(`${trimmed}T23:59:59.999+05:30`);
    if (Number.isNaN(dt.getTime())) {
      throw new HttpError(400, 'Invalid expiry date.');
    }
    return dt.toISOString();
  }

  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new HttpError(400, 'Invalid expiry date format.');
  }
  return parsed.toISOString();
}

function validateLink(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_LINK_LEN) {
    throw new HttpError(400, `Link must be ${MAX_LINK_LEN} characters or fewer.`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new HttpError(400, 'Link must be a valid URL starting with http:// or https://.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'Link must start with http:// or https://.');
  }
  return parsed.toString();
}

function detectFileSignature(bytes: Uint8Array): {
  contentType: string;
  attachmentType: AttachmentType;
} | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: 'image/jpeg', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return { contentType: 'image/png', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { contentType: 'image/webp', attachmentType: 'IMAGE' };
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return { contentType: 'application/pdf', attachmentType: 'PDF' };
  }
  return null;
}

function sanitizeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() || 'attachment';
  return base.replace(/[^\w.\-() ]+/g, '_').slice(0, 120) || 'attachment';
}

function validateAudience(
  user: AuthedUser,
  audienceTypeRaw: unknown,
  audienceYearRaw: unknown
): { audienceType: AudienceType; audienceYear: number | null } {
  const allowedAll: AudienceType[] = ['EVERYONE', 'ALL_STUDENTS', 'ALL_TEACHERS', 'YEAR'];
  const audienceType = String(audienceTypeRaw ?? '') as AudienceType;
  if (!allowedAll.includes(audienceType)) {
    throw new HttpError(400, 'Invalid target audience.');
  }

  if (user.userType === 'TEACHER') {
    if (audienceType !== 'ALL_STUDENTS' && audienceType !== 'YEAR') {
      throw new HttpError(
        403,
        'Teachers can only post notices to All Students or a specific year.'
      );
    }
  }

  let audienceYear: number | null = null;
  if (audienceType === 'YEAR') {
    const yr = Number(audienceYearRaw);
    if (!Number.isInteger(yr) || yr < 1 || yr > 4) {
      throw new HttpError(400, 'Please select a valid year (1–4).');
    }
    audienceYear = yr;
  }

  return { audienceType, audienceYear };
}

async function getStudentYear(db: D1Database, userId: string): Promise<number | null> {
  const row = await db
    .prepare('SELECT year FROM students WHERE user_id = ?')
    .bind(userId)
    .first<{ year: number }>();
  return row?.year ?? null;
}

function isNoticeExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  return new Date(expiresAt).getTime() <= Date.now();
}

function canUserViewNotice(
  notice: Pick<NoticeDbRow, 'deleted_at' | 'expires_at' | 'audience_type' | 'audience_year' | 'created_by'>,
  user: AuthedUser,
  studentYear: number | null,
  allowExpiredForAdmin: boolean
): boolean {
  if (notice.deleted_at) return false;
  if (isNoticeExpired(notice.expires_at)) {
    if (!(user.userType === 'ADMIN' && allowExpiredForAdmin)) {
      return false;
    }
  }
  if (user.userType === 'ADMIN') return true;
  if (user.userType === 'TEACHER') {
    return (
      notice.audience_type === 'EVERYONE' ||
      notice.audience_type === 'ALL_TEACHERS' ||
      notice.created_by === user.id
    );
  }
  return (
    notice.audience_type === 'EVERYONE' ||
    notice.audience_type === 'ALL_STUDENTS' ||
    (notice.audience_type === 'YEAR' &&
      studentYear !== null &&
      notice.audience_year === studentYear)
  );
}

async function countAudienceUsers(
  db: D1Database,
  audienceType: AudienceType,
  audienceYear: number | null
): Promise<number> {
  if (audienceType === 'EVERYONE') {
    const row = await db
      .prepare(
        "SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND user_type IN ('STUDENT', 'TEACHER')"
      )
      .first<{ c: number }>();
    return row?.c ?? 0;
  }
  if (audienceType === 'ALL_TEACHERS') {
    const row = await db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND user_type = 'TEACHER'")
      .first<{ c: number }>();
    return row?.c ?? 0;
  }
  if (audienceType === 'ALL_STUDENTS') {
    const row = await db
      .prepare("SELECT COUNT(*) AS c FROM users WHERE is_active = 1 AND user_type = 'STUDENT'")
      .first<{ c: number }>();
    return row?.c ?? 0;
  }
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS c
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE u.is_active = 1 AND u.user_type = 'STUDENT' AND s.year = ?`
    )
    .bind(audienceYear)
    .first<{ c: number }>();
  return row?.c ?? 0;
}

function mapNotice(row: NoticeDbRow, viewer: AuthedUser) {
  const canManage = viewer.userType === 'ADMIN' || row.created_by === viewer.id;
  return {
    id: row.id,
    title: row.title,
    message: row.message,
    link: row.link,
    attachmentUrl: row.attachment_url,
    attachmentType: row.attachment_type,
    attachmentName: row.attachment_name,
    audienceType: row.audience_type,
    audienceYear: row.audience_year,
    isUrgent: row.is_urgent === 1,
    isPinned: row.is_pinned === 1,
    expiresAt: row.expires_at,
    isExpired: isNoticeExpired(row.expires_at),
    createdBy: row.created_by,
    creatorName: row.creator_name,
    creatorRole: row.creator_role,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    isRead: row.is_read === 1,
    canEdit: canManage,
    canDelete: canManage,
    canSeeReads: canManage,
    readCount: canManage ? (row.read_count ?? 0) : undefined,
  };
}

interface ParsedNoticeBody {
  title?: string;
  message?: string;
  link?: string | null;
  audienceType?: string;
  audienceYear?: number | string | null;
  isUrgent?: boolean | string;
  isPinned?: boolean | string;
  expiresAt?: string | null;
  removeAttachment?: boolean | string;
  notifyAgain?: boolean | string;
  file?: File | null;
}

function parseBool(val: unknown): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') return val.toLowerCase() === 'true' || val === '1';
  return false;
}

async function parseNoticeRequest(request: Request): Promise<ParsedNoticeBody> {
  const contentType = request.headers.get('Content-Type') || '';
  if (contentType.includes('multipart/form-data')) {
    const form = await request.formData();
    const rawFile = form.get('file');
    const file = rawFile && typeof rawFile !== 'string' && rawFile.size > 0 ? rawFile : null;
    const str = (k: string) => {
      const v = form.get(k);
      return typeof v === 'string' ? v : undefined;
    };
    return {
      title: str('title'),
      message: str('message'),
      link: form.has('link') ? str('link') ?? null : undefined,
      audienceType: str('audienceType'),
      audienceYear: form.has('audienceYear') ? str('audienceYear') ?? null : undefined,
      isUrgent: form.has('isUrgent') ? str('isUrgent') : undefined,
      isPinned: form.has('isPinned') ? str('isPinned') : undefined,
      expiresAt: form.has('expiresAt') ? str('expiresAt') ?? null : undefined,
      removeAttachment: form.has('removeAttachment') ? str('removeAttachment') : undefined,
      notifyAgain: form.has('notifyAgain') ? str('notifyAgain') : undefined,
      file,
    };
  }
  return readJson<ParsedNoticeBody>(request);
}

async function saveAttachmentToR2(
  env: Env,
  noticeId: string,
  file: File
): Promise<{
  r2Key: string;
  attachmentUrl: string;
  attachmentType: AttachmentType;
  attachmentName: string;
}> {
  if (!env.ATTACHMENTS) {
    throw new HttpError(500, 'Attachment storage (R2 ATTACHMENTS) is not configured.');
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    throw new HttpError(400, 'Attachment exceeds the 5 MB size limit.');
  }
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const detected = detectFileSignature(bytes);
  if (!detected) {
    throw new HttpError(400, 'Invalid file type. Only JPG, PNG, WebP, and PDF files are allowed.');
  }

  let dataToStore: ArrayBuffer = buffer;
  let storedEncoding = 'identity';
  if (detected.attachmentType === 'PDF' && typeof CompressionStream !== 'undefined') {
    try {
      const compressedStream = new Blob([buffer])
        .stream()
        .pipeThrough(new CompressionStream('gzip'));
      const compressedBuf = await new Response(compressedStream).arrayBuffer();
      if (compressedBuf.byteLength < buffer.byteLength) {
        dataToStore = compressedBuf;
        storedEncoding = 'gzip';
      }
    } catch {
      // Fallback to uncompressed PDF if CompressionStream fails
    }
  }

  const safeName = sanitizeFilename(file.name);
  const r2Key = `notices/${noticeId}/${Date.now()}-${safeName}`;
  await env.ATTACHMENTS.put(r2Key, dataToStore, {
    httpMetadata: {
      contentType: detected.contentType,
    },
    customMetadata: {
      originalName: safeName,
      storedEncoding,
    },
  });

  return {
    r2Key,
    attachmentUrl: `/api/v1/notices/${noticeId}/attachment?v=${Date.now()}`,
    attachmentType: detected.attachmentType,
    attachmentName: safeName,
  };
}

export async function handleNoticeRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env,
  ctx: Pick<ExecutionContext, 'waitUntil'>
): Promise<Response | null> {
  if (path !== '/api/v1/notices' && !path.startsWith('/api/v1/notices/')) {
    return null;
  }

  // Unread count for badge (excludes expired & deleted notices)
  if (path === '/api/v1/notices/unread-count' && method === 'GET') {
    const user = await requireAuth(request, env);
    const settings = await getAppModuleSettings(env.DB);
    if (!isNotificationsEnabledForRole(settings, user.userType)) {
      return json({ unreadCount: 0 });
    }
    const nowIso = new Date().toISOString();

    let row: { c: number } | null = null;
    if (user.userType === 'ADMIN') {
      row = await env.DB.prepare(
        `SELECT COUNT(*) AS c
         FROM notices n
         WHERE n.deleted_at IS NULL
           AND (n.expires_at IS NULL OR n.expires_at > ?)
           AND NOT EXISTS (
             SELECT 1 FROM notice_reads nr WHERE nr.notice_id = n.id AND nr.user_id = ?
           )`
      )
        .bind(nowIso, user.id)
        .first<{ c: number }>();
    } else if (user.userType === 'TEACHER') {
      row = await env.DB.prepare(
        `SELECT COUNT(*) AS c
         FROM notices n
         WHERE n.deleted_at IS NULL
           AND (n.expires_at IS NULL OR n.expires_at > ?)
           AND (n.audience_type IN ('EVERYONE', 'ALL_TEACHERS') OR n.created_by = ?)
           AND NOT EXISTS (
             SELECT 1 FROM notice_reads nr WHERE nr.notice_id = n.id AND nr.user_id = ?
           )`
      )
        .bind(nowIso, user.id, user.id)
        .first<{ c: number }>();
    } else {
      const studentYear = await getStudentYear(env.DB, user.id);
      if (studentYear === null) {
        return json({ unreadCount: 0 });
      }
      row = await env.DB.prepare(
        `SELECT COUNT(*) AS c
         FROM notices n
         WHERE n.deleted_at IS NULL
           AND (n.expires_at IS NULL OR n.expires_at > ?)
           AND (
             n.audience_type IN ('EVERYONE', 'ALL_STUDENTS')
             OR (n.audience_type = 'YEAR' AND n.audience_year = ?)
           )
           AND NOT EXISTS (
             SELECT 1 FROM notice_reads nr WHERE nr.notice_id = n.id AND nr.user_id = ?
           )`
      )
        .bind(nowIso, studentYear, user.id)
        .first<{ c: number }>();
    }

    return json({ unreadCount: row?.c ?? 0 });
  }

  const noticeUser = await requireAuth(request, env);
  assertNotificationsEnabledForRole(await getAppModuleSettings(env.DB), noticeUser.userType);

  // Audience count preview for confirmation summary
  if (path === '/api/v1/notices/audience-count' && method === 'GET') {
    const user = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const url = new URL(request.url);
    const { audienceType, audienceYear } = validateAudience(
      user,
      url.searchParams.get('audienceType'),
      url.searchParams.get('audienceYear')
    );
    const count = await countAudienceUsers(env.DB, audienceType, audienceYear);
    return json({ count, audienceType, audienceYear });
  }

  // List notices
  if (path === '/api/v1/notices' && method === 'GET') {
    const user = await requireAuth(request, env);
    const url = new URL(request.url);
    const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(url.searchParams.get('pageSize') ?? 20) || 20));
    const filter = url.searchParams.get('filter') ?? 'all'; // 'all' | 'mine' | 'expired'
    const nowIso = new Date().toISOString();

    const conditions: string[] = ['n.deleted_at IS NULL'];
    const bindings: unknown[] = [];

    if (filter === 'expired' && user.userType === 'ADMIN') {
      conditions.push('n.expires_at IS NOT NULL AND n.expires_at <= ?');
      bindings.push(nowIso);
    } else {
      conditions.push('(n.expires_at IS NULL OR n.expires_at > ?)');
      bindings.push(nowIso);
    }

    if (filter === 'mine' && (user.userType === 'ADMIN' || user.userType === 'TEACHER')) {
      conditions.push('n.created_by = ?');
      bindings.push(user.id);
    } else if (filter === 'expired' && user.userType !== 'ADMIN') {
      return json({ items: [], total: 0, page, pageSize, totalPages: 1 });
    } else if (user.userType === 'TEACHER') {
      conditions.push("(n.audience_type IN ('EVERYONE', 'ALL_TEACHERS') OR n.created_by = ?)");
      bindings.push(user.id);
    } else if (user.userType === 'STUDENT') {
      const studentYear = await getStudentYear(env.DB, user.id);
      if (studentYear === null) {
        return json({ items: [], total: 0, page, pageSize, totalPages: 1 });
      }
      conditions.push(
        "(n.audience_type IN ('EVERYONE', 'ALL_STUDENTS') OR (n.audience_type = 'YEAR' AND n.audience_year = ?))"
      );
      bindings.push(studentYear);
    }

    const whereSql = `WHERE ${conditions.join(' AND ')}`;

    const countRow = await env.DB.prepare(`SELECT COUNT(*) AS c FROM notices n ${whereSql}`)
      .bind(...bindings)
      .first<{ c: number }>();

    const total = countRow?.c ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const safePage = Math.min(page, totalPages);
    const offset = (safePage - 1) * pageSize;

    const rows = await env.DB.prepare(
      `SELECT n.id, n.title, n.message, n.link, n.attachment_url, n.attachment_type,
              n.attachment_name, n.attachment_r2_key, n.audience_type, n.audience_year,
              n.is_urgent, n.is_pinned, n.expires_at, n.created_by, n.created_at,
              n.updated_at, n.deleted_at,
              CASE WHEN u.user_type = 'ADMIN' THEN 'College Admin' ELSE COALESCE(t.name, 'Faculty') END AS creator_name,
              CASE WHEN u.user_type = 'ADMIN' THEN 'Admin' ELSE r.name END AS creator_role,
              CASE WHEN nr.id IS NOT NULL THEN 1 ELSE 0 END AS is_read,
              (SELECT COUNT(*) FROM notice_reads nr2 WHERE nr2.notice_id = n.id) AS read_count
       FROM notices n
       JOIN users u ON u.id = n.created_by
       LEFT JOIN teachers t ON t.user_id = n.created_by
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       LEFT JOIN notice_reads nr ON nr.notice_id = n.id AND nr.user_id = ?
       ${whereSql}
       ORDER BY n.is_pinned DESC, n.is_urgent DESC, n.created_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(user.id, ...bindings, pageSize, offset)
      .all<NoticeDbRow>();

    return json({
      items: rows.results.map((r) => mapNotice(r, user)),
      total,
      page: safePage,
      pageSize,
      totalPages,
    });
  }

  // Create notice
  if (path === '/api/v1/notices' && method === 'POST') {
    const user = await requireAuth(request, env, ['ADMIN', 'TEACHER']);

    // Rate limit: 20 notices per user per day (IST)
    const todayStart = getISTStartOfDayISO();
    const dailyCount = await env.DB.prepare(
      'SELECT COUNT(*) AS c FROM notices WHERE created_by = ? AND created_at >= ?'
    )
      .bind(user.id, todayStart)
      .first<{ c: number }>();

    if ((dailyCount?.c ?? 0) >= DAILY_NOTICE_LIMIT) {
      throw new HttpError(
        429,
        `Daily limit reached (${DAILY_NOTICE_LIMIT} notices per day). Please try again tomorrow.`
      );
    }

    const body = await parseNoticeRequest(request);
    const title = (body.title ?? '').trim();
    const message = (body.message ?? '').trim();

    if (!title) throw new HttpError(400, 'Notice title is required.');
    if (title.length > MAX_TITLE_LEN) {
      throw new HttpError(400, `Title must be ${MAX_TITLE_LEN} characters or fewer.`);
    }
    if (!message) throw new HttpError(400, 'Notice message is required.');
    if (message.length > MAX_MESSAGE_LEN) {
      throw new HttpError(400, `Message must be ${MAX_MESSAGE_LEN} characters or fewer.`);
    }

    const { audienceType, audienceYear } = validateAudience(
      user,
      body.audienceType,
      body.audienceYear
    );

    const isUrgent = parseBool(body.isUrgent);
    const isPinned = parseBool(body.isPinned);
    if (isPinned && user.userType !== 'ADMIN') {
      throw new HttpError(403, 'Only Admin can pin notices.');
    }

    const link = validateLink(body.link);
    const expiresAt = parseExpiryDate(body.expiresAt);

    const noticeId = uid('ntc');
    let attachmentUrl: string | null = null;
    let attachmentType: AttachmentType | null = null;
    let attachmentName: string | null = null;
    let attachmentR2Key: string | null = null;

    if (body.file) {
      const saved = await saveAttachmentToR2(env, noticeId, body.file);
      attachmentUrl = saved.attachmentUrl;
      attachmentType = saved.attachmentType;
      attachmentName = saved.attachmentName;
      attachmentR2Key = saved.r2Key;
    }

    const now = new Date().toISOString();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO notices (
          id, title, message, link, attachment_url, attachment_type, attachment_name,
          attachment_r2_key, audience_type, audience_year, is_urgent, is_pinned,
          expires_at, created_by, created_at, updated_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).bind(
        noticeId,
        title,
        message,
        link,
        attachmentUrl,
        attachmentType,
        attachmentName,
        attachmentR2Key,
        audienceType,
        audienceYear,
        isUrgent ? 1 : 0,
        isPinned ? 1 : 0,
        expiresAt,
        user.id,
        now,
        now
      ),
      // Mark as read by the creator so their own post doesn't trigger an unread badge
      env.DB.prepare(
        'INSERT OR IGNORE INTO notice_reads (id, notice_id, user_id, read_at) VALUES (?, ?, ?, ?)'
      ).bind(uid('nrd'), noticeId, user.id, now),
    ]);

    await recordAdminAction(env.DB, user.id, 'NOTICE_POSTED', null, title, {
      noticeId,
      audienceType,
      audienceYear,
      isUrgent,
      isPinned,
    });

    ctx.waitUntil(
      sendNoticePushNotifications(env, {
        id: noticeId,
        title,
        message,
        isUrgent,
        audienceType,
        audienceYear,
        createdBy: user.id,
      })
    );

    const createdRow = await fetchNoticeRowById(env.DB, noticeId, user.id);
    return json(createdRow ? mapNotice(createdRow, user) : { id: noticeId }, 201);
  }

  // Attachment download/view (strictly enforces notice visibility)
  const attachMatch = path.match(/^\/api\/v1\/notices\/([^/]+)\/attachment$/);
  if (attachMatch && method === 'GET') {
    const user = await requireAuth(request, env);
    const noticeId = decodeURIComponent(attachMatch[1]);
    const row = await fetchNoticeRowById(env.DB, noticeId, user.id);
    if (!row) throw new HttpError(404, 'Notice not found.');

    const studentYear = user.userType === 'STUDENT' ? await getStudentYear(env.DB, user.id) : null;
    if (!canUserViewNotice(row, user, studentYear, true)) {
      throw new HttpError(403, 'You do not have permission to access this attachment.');
    }
    if (!row.attachment_r2_key) {
      throw new HttpError(404, 'Attachment not found.');
    }
    if (!env.ATTACHMENTS) {
      throw new HttpError(500, 'Attachment storage (R2 ATTACHMENTS) is not configured.');
    }

    const obj = await env.ATTACHMENTS.get(row.attachment_r2_key);
    if (!obj) {
      throw new HttpError(404, 'Attachment file is missing from storage.');
    }

    const url = new URL(request.url);
    const forceDownload = url.searchParams.get('download') === '1';
    const disposition = forceDownload ? 'attachment' : 'inline';
    const filename = row.attachment_name || (row.attachment_type === 'PDF' ? 'notice.pdf' : 'notice-image');
    const contentType =
      obj.httpMetadata?.contentType ||
      (row.attachment_type === 'PDF' ? 'application/pdf' : 'image/jpeg');

    const bodyStream =
      obj.customMetadata?.storedEncoding === 'gzip' && typeof DecompressionStream !== 'undefined'
        ? obj.body.pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>)
        : obj.body;

    if (forceDownload && user.userType === 'STUDENT') {
      await recordStudentActivity(env.DB, {
        studentUserId: user.id,
        actorUserId: user.id,
        actorName: user.name,
        actorRole: 'STUDENT',
        category: 'NOTICE',
        action: 'NOTICE_ATTACHMENT_DOWNLOADED',
        summary: `Downloaded notice attachment: ${filename}`,
        details: {
          noticeId,
          noticeTitle: row.title,
          fileName: filename,
          attachmentType: row.attachment_type,
        },
      }).catch(() => {});
    }

    return new Response(bodyStream, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Disposition': `${disposition}; filename="${filename.replace(/"/g, '')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, max-age=300',
      },
    });
  }

  // Read receipts (Admin any; Teacher own)
  const readsMatch = path.match(/^\/api\/v1\/notices\/([^/]+)\/reads$/);
  if (readsMatch && method === 'GET') {
    const user = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
    const noticeId = decodeURIComponent(readsMatch[1]);
    const row = await fetchNoticeRowById(env.DB, noticeId, user.id);
    if (!row || row.deleted_at) throw new HttpError(404, 'Notice not found.');

    if (user.userType !== 'ADMIN' && row.created_by !== user.id) {
      throw new HttpError(403, 'You can only view read statistics for notices you posted.');
    }

    let audienceSql = '';
    const bindings: unknown[] = [noticeId];
    if (row.audience_type === 'EVERYONE') {
      audienceSql = `
        SELECT u.id AS user_id, u.user_type,
               COALESCE(t.name, s.name, 'User') AS name,
               s.roll_number, s.year, nr.read_at
        FROM users u
        LEFT JOIN teachers t ON t.user_id = u.id
        LEFT JOIN students s ON s.user_id = u.id
        LEFT JOIN notice_reads nr ON nr.notice_id = ? AND nr.user_id = u.id
        WHERE u.is_active = 1 AND u.user_type IN ('STUDENT', 'TEACHER')
        ORDER BY u.user_type ASC, s.year ASC, s.roll_number ASC, name ASC`;
    } else if (row.audience_type === 'ALL_TEACHERS') {
      audienceSql = `
        SELECT u.id AS user_id, u.user_type, t.name,
               NULL AS roll_number, NULL AS year, nr.read_at
        FROM users u
        JOIN teachers t ON t.user_id = u.id
        LEFT JOIN notice_reads nr ON nr.notice_id = ? AND nr.user_id = u.id
        WHERE u.is_active = 1 AND u.user_type = 'TEACHER'
        ORDER BY t.name ASC`;
    } else if (row.audience_type === 'ALL_STUDENTS') {
      audienceSql = `
        SELECT u.id AS user_id, u.user_type, s.name,
               s.roll_number, s.year, nr.read_at
        FROM users u
        JOIN students s ON s.user_id = u.id
        LEFT JOIN notice_reads nr ON nr.notice_id = ? AND nr.user_id = u.id
        WHERE u.is_active = 1 AND u.user_type = 'STUDENT'
        ORDER BY s.year ASC, s.roll_number ASC, s.name ASC`;
    } else {
      audienceSql = `
        SELECT u.id AS user_id, u.user_type, s.name,
               s.roll_number, s.year, nr.read_at
        FROM users u
        JOIN students s ON s.user_id = u.id
        LEFT JOIN notice_reads nr ON nr.notice_id = ? AND nr.user_id = u.id
        WHERE u.is_active = 1 AND u.user_type = 'STUDENT' AND s.year = ?
        ORDER BY s.roll_number ASC, s.name ASC`;
      bindings.push(row.audience_year);
    }

    const res = await env.DB.prepare(audienceSql)
      .bind(...bindings)
      .all<{
        user_id: string;
        user_type: 'STUDENT' | 'TEACHER';
        name: string;
        roll_number: string | null;
        year: number | null;
        read_at: string | null;
      }>();

    const readBy = res.results
      .filter((r) => r.read_at !== null)
      .map((r) => ({
        userId: r.user_id,
        userType: r.user_type,
        name: r.name,
        rollNumber: r.roll_number,
        year: r.year,
        readAt: r.read_at!,
      }))
      .sort((a, b) => (a.readAt < b.readAt ? 1 : -1));

    const unreadBy = res.results
      .filter((r) => r.read_at === null)
      .map((r) => ({
        userId: r.user_id,
        userType: r.user_type,
        name: r.name,
        rollNumber: r.roll_number,
        year: r.year,
      }));

    return json({
      noticeId,
      totalTarget: res.results.length,
      readCount: readBy.length,
      unreadCount: unreadBy.length,
      readBy,
      unreadBy,
    });
  }

  // Admin: bulk delete notices (expired, all, or selected ids)
  if (path === '/api/v1/notices/bulk-delete' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{ scope?: string; ids?: string[] }>(request);
    const scope =
      body.scope === 'expired'
        ? 'expired'
        : body.scope === 'all'
          ? 'all'
          : body.scope === 'ids'
            ? 'ids'
            : null;
    if (!scope) {
      throw new HttpError(400, "Scope must be 'expired', 'all', or 'ids'.");
    }

    const nowIso = new Date().toISOString();
    let targetRows: D1Result<{ id: string; attachment_r2_key: string | null }>;

    if (scope === 'ids') {
      const ids = Array.from(
        new Set((body.ids ?? []).map((id) => String(id).trim()).filter(Boolean))
      ).slice(0, 100);
      if (ids.length === 0) {
        return json({ ok: true, deletedCount: 0 });
      }
      const placeholders = ids.map(() => '?').join(', ');
      targetRows = await env.DB.prepare(
        `SELECT id, attachment_r2_key FROM notices
         WHERE deleted_at IS NULL AND id IN (${placeholders})`
      )
        .bind(...ids)
        .all<{ id: string; attachment_r2_key: string | null }>();

      if (targetRows.results.length > 0) {
        await env.DB.prepare(
          `UPDATE notices SET deleted_at = ?, updated_at = ?
           WHERE deleted_at IS NULL AND id IN (${placeholders})`
        )
          .bind(nowIso, nowIso, ...ids)
          .run();
      }
    } else if (scope === 'expired') {
      targetRows = await env.DB.prepare(
        `SELECT id, attachment_r2_key FROM notices
         WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`
      )
        .bind(nowIso)
        .all<{ id: string; attachment_r2_key: string | null }>();

      if (targetRows.results.length > 0) {
        await env.DB.prepare(
          `UPDATE notices SET deleted_at = ?, updated_at = ?
           WHERE deleted_at IS NULL AND expires_at IS NOT NULL AND expires_at <= ?`
        )
          .bind(nowIso, nowIso, nowIso)
          .run();
      }
    } else {
      targetRows = await env.DB.prepare(
        `SELECT id, attachment_r2_key FROM notices WHERE deleted_at IS NULL`
      ).all<{ id: string; attachment_r2_key: string | null }>();

      if (targetRows.results.length > 0) {
        await env.DB.prepare(
          `UPDATE notices SET deleted_at = ?, updated_at = ? WHERE deleted_at IS NULL`
        )
          .bind(nowIso, nowIso)
          .run();
      }
    }

    const deletedCount = targetRows.results.length;
    if (deletedCount === 0) {
      return json({ ok: true, deletedCount: 0 });
    }

    if (env.ATTACHMENTS) {
      await Promise.allSettled(
        targetRows.results
          .map((r) => r.attachment_r2_key)
          .filter((key): key is string => Boolean(key))
          .map((key) => env.ATTACHMENTS!.delete(key))
      );
    }

    await recordAdminAction(
      env.DB,
      admin.id,
      'NOTICES_BULK_DELETED',
      null,
      scope === 'expired'
        ? 'Expired notices'
        : scope === 'all'
          ? 'All notices'
          : `${deletedCount} selected notices`,
      { scope, deletedCount }
    );

    return json({ ok: true, deletedCount });
  }

  // Single notice GET / PATCH / DELETE
  const singleMatch = path.match(/^\/api\/v1\/notices\/([^/]+)$/);
  if (singleMatch) {
    const noticeId = decodeURIComponent(singleMatch[1]);

    if (method === 'GET') {
      const user = await requireAuth(request, env);
      const row = await fetchNoticeRowById(env.DB, noticeId, user.id);
      if (!row || row.deleted_at) {
        throw new HttpError(404, 'Notice not found.');
      }

      const studentYear = user.userType === 'STUDENT' ? await getStudentYear(env.DB, user.id) : null;
      if (!canUserViewNotice(row, user, studentYear, true)) {
        throw new HttpError(403, 'You do not have permission to view this notice.');
      }

      // Record read
      const now = new Date().toISOString();
      const readRes = await env.DB.prepare(
        'INSERT OR IGNORE INTO notice_reads (id, notice_id, user_id, read_at) VALUES (?, ?, ?, ?)'
      )
        .bind(uid('nrd'), noticeId, user.id, now)
        .run();

      if (user.userType === 'STUDENT' && (readRes.meta?.changes ?? 0) > 0) {
        await recordStudentActivity(env.DB, {
          studentUserId: user.id,
          actorUserId: user.id,
          actorName: user.name,
          actorRole: 'STUDENT',
          category: 'NOTICE',
          action: 'NOTICE_READ',
          summary: `Read notice: ${row.title}`,
          details: { noticeId, noticeTitle: row.title },
        }).catch(() => {});
      }

      const updated = await fetchNoticeRowById(env.DB, noticeId, user.id);
      return json(mapNotice(updated ?? { ...row, is_read: 1 }, user));
    }

    if (method === 'PATCH') {
      const user = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
      const existing = await fetchNoticeRowById(env.DB, noticeId, user.id);
      if (!existing || existing.deleted_at) {
        throw new HttpError(404, 'Notice not found.');
      }
      if (user.userType !== 'ADMIN' && existing.created_by !== user.id) {
        throw new HttpError(403, 'You can only edit notices you posted.');
      }

      const body = await parseNoticeRequest(request);

      let nextTitle = existing.title;
      if (body.title !== undefined) {
        const t = body.title.trim();
        if (!t) throw new HttpError(400, 'Notice title is required.');
        if (t.length > MAX_TITLE_LEN) {
          throw new HttpError(400, `Title must be ${MAX_TITLE_LEN} characters or fewer.`);
        }
        nextTitle = t;
      }

      let nextMessage = existing.message;
      if (body.message !== undefined) {
        const m = body.message.trim();
        if (!m) throw new HttpError(400, 'Notice message is required.');
        if (m.length > MAX_MESSAGE_LEN) {
          throw new HttpError(400, `Message must be ${MAX_MESSAGE_LEN} characters or fewer.`);
        }
        nextMessage = m;
      }

      let nextAudienceType = existing.audience_type;
      let nextAudienceYear = existing.audience_year;
      if (body.audienceType !== undefined) {
        const validated = validateAudience(user, body.audienceType, body.audienceYear);
        nextAudienceType = validated.audienceType;
        nextAudienceYear = validated.audienceYear;
      }

      const nextIsUrgent =
        body.isUrgent !== undefined ? parseBool(body.isUrgent) : existing.is_urgent === 1;

      let nextIsPinned = existing.is_pinned === 1;
      if (body.isPinned !== undefined) {
        const wanted = parseBool(body.isPinned);
        if (wanted !== nextIsPinned && user.userType !== 'ADMIN') {
          throw new HttpError(403, 'Only Admin can pin or unpin notices.');
        }
        nextIsPinned = wanted;
      }

      const nextLink = body.link !== undefined ? validateLink(body.link) : existing.link;
      const nextExpiresAt =
        body.expiresAt !== undefined ? parseExpiryDate(body.expiresAt) : existing.expires_at;

      let nextAttachmentUrl = existing.attachment_url;
      let nextAttachmentType = existing.attachment_type;
      let nextAttachmentName = existing.attachment_name;
      let nextAttachmentR2Key = existing.attachment_r2_key;

      if (body.file) {
        if (existing.attachment_r2_key && env.ATTACHMENTS) {
          await env.ATTACHMENTS.delete(existing.attachment_r2_key).catch(() => {});
        }
        const saved = await saveAttachmentToR2(env, noticeId, body.file);
        nextAttachmentUrl = saved.attachmentUrl;
        nextAttachmentType = saved.attachmentType;
        nextAttachmentName = saved.attachmentName;
        nextAttachmentR2Key = saved.r2Key;
      } else if (parseBool(body.removeAttachment)) {
        if (existing.attachment_r2_key && env.ATTACHMENTS) {
          await env.ATTACHMENTS.delete(existing.attachment_r2_key).catch(() => {});
        }
        nextAttachmentUrl = null;
        nextAttachmentType = null;
        nextAttachmentName = null;
        nextAttachmentR2Key = null;
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE notices SET
          title = ?, message = ?, link = ?,
          attachment_url = ?, attachment_type = ?, attachment_name = ?, attachment_r2_key = ?,
          audience_type = ?, audience_year = ?, is_urgent = ?, is_pinned = ?,
          expires_at = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(
          nextTitle,
          nextMessage,
          nextLink,
          nextAttachmentUrl,
          nextAttachmentType,
          nextAttachmentName,
          nextAttachmentR2Key,
          nextAudienceType,
          nextAudienceYear,
          nextIsUrgent ? 1 : 0,
          nextIsPinned ? 1 : 0,
          nextExpiresAt,
          now,
          noticeId
        )
        .run();

      const notifyAgain = parseBool(body.notifyAgain);
      await recordAdminAction(env.DB, user.id, 'NOTICE_EDITED', null, nextTitle, {
        noticeId,
        notifyAgain,
      });

      if (notifyAgain && !isNoticeExpired(nextExpiresAt)) {
        ctx.waitUntil(
          sendNoticePushNotifications(env, {
            id: noticeId,
            title: nextTitle,
            message: nextMessage,
            isUrgent: nextIsUrgent,
            audienceType: nextAudienceType,
            audienceYear: nextAudienceYear,
            createdBy: user.id,
          })
        );
      }

      const updated = await fetchNoticeRowById(env.DB, noticeId, user.id);
      return json(updated ? mapNotice(updated, user) : { id: noticeId });
    }

    if (method === 'DELETE') {
      const user = await requireAuth(request, env, ['ADMIN', 'TEACHER']);
      const existing = await fetchNoticeRowById(env.DB, noticeId, user.id);
      if (!existing || existing.deleted_at) {
        throw new HttpError(404, 'Notice not found.');
      }
      if (user.userType !== 'ADMIN' && existing.created_by !== user.id) {
        throw new HttpError(403, 'You can only delete notices you posted.');
      }

      const now = new Date().toISOString();
      await env.DB.prepare('UPDATE notices SET deleted_at = ?, updated_at = ? WHERE id = ?')
        .bind(now, now, noticeId)
        .run();

      if (existing.attachment_r2_key && env.ATTACHMENTS) {
        await env.ATTACHMENTS.delete(existing.attachment_r2_key).catch(() => {});
      }

      await recordAdminAction(env.DB, user.id, 'NOTICE_DELETED', null, existing.title, {
        noticeId,
      });

      return json({ ok: true });
    }
  }

  return null;
}

async function fetchNoticeRowById(
  db: D1Database,
  noticeId: string,
  viewerUserId: string
): Promise<NoticeDbRow | null> {
  return db
    .prepare(
      `SELECT n.id, n.title, n.message, n.link, n.attachment_url, n.attachment_type,
              n.attachment_name, n.attachment_r2_key, n.audience_type, n.audience_year,
              n.is_urgent, n.is_pinned, n.expires_at, n.created_by, n.created_at,
              n.updated_at, n.deleted_at,
              CASE WHEN u.user_type = 'ADMIN' THEN 'College Admin' ELSE COALESCE(t.name, 'Faculty') END AS creator_name,
              CASE WHEN u.user_type = 'ADMIN' THEN 'Admin' ELSE r.name END AS creator_role,
              CASE WHEN nr.id IS NOT NULL THEN 1 ELSE 0 END AS is_read,
              (SELECT COUNT(*) FROM notice_reads nr2 WHERE nr2.notice_id = n.id) AS read_count
       FROM notices n
       JOIN users u ON u.id = n.created_by
       LEFT JOIN teachers t ON t.user_id = n.created_by
       LEFT JOIN role_labels r ON r.id = t.role_label_id
       LEFT JOIN notice_reads nr ON nr.notice_id = n.id AND nr.user_id = ?
       WHERE n.id = ?`
    )
    .bind(viewerUserId, noticeId)
    .first<NoticeDbRow>();
}
