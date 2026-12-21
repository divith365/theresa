import { json, readJson, recordAdminAction, requireAuth } from '../helpers';
import {
  assertAttendanceEnabled,
  getAppModuleSettings,
  ENTITLEMENT_SETTING_KEYS,
  FEATURE_SETTING_KEYS,
  SETTING_KEYS,
  upsertAppSetting,
} from '../settings';
import { type Env, HttpError, uid } from '../types';

export type AttendanceMode = 'CAMPUS' | 'WFH';

interface LocationDbRow {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  radius_meters: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

interface AttendanceDbRow {
  id: string;
  teacher_id: string;
  user_id: string;
  attendance_date: string;
  mode: AttendanceMode;
  punch_in_at: string;
  punch_in_lat: number | null;
  punch_in_lng: number | null;
  punch_in_accuracy: number | null;
  punch_in_location_id: string | null;
  punch_in_location_name: string | null;
  punch_in_distance_m: number | null;
  punch_out_at: string | null;
  punch_out_lat: number | null;
  punch_out_lng: number | null;
  punch_out_accuracy: number | null;
  punch_out_location_id: string | null;
  punch_out_location_name: string | null;
  punch_out_distance_m: number | null;
  wfh_note: string | null;
  created_at: string;
  updated_at: string;
}

function getISTTodayDateKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function validateCoordinates(latRaw: unknown, lngRaw: unknown): { lat: number; lng: number } {
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new HttpError(400, 'Valid latitude (-90 to 90) is required.');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new HttpError(400, 'Valid longitude (-180 to 180) is required.');
  }
  return { lat, lng };
}

function optionalCoordinates(
  latRaw: unknown,
  lngRaw: unknown,
  accRaw: unknown
): { lat: number | null; lng: number | null; accuracy: number | null } {
  if (latRaw === undefined || latRaw === null || lngRaw === undefined || lngRaw === null) {
    return { lat: null, lng: null, accuracy: null };
  }
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { lat: null, lng: null, accuracy: null };
  }
  const acc = Number(accRaw);
  return {
    lat,
    lng,
    accuracy: Number.isFinite(acc) && acc >= 0 ? Math.round(acc) : null,
  };
}

function mapLocation(r: LocationDbRow) {
  return {
    id: r.id,
    name: r.name,
    latitude: r.latitude,
    longitude: r.longitude,
    radiusMeters: r.radius_meters,
    isActive: r.is_active === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapAttendanceRecord(r: AttendanceDbRow) {
  return {
    id: r.id,
    teacherId: r.teacher_id,
    userId: r.user_id,
    attendanceDate: r.attendance_date,
    mode: r.mode,
    punchInAt: r.punch_in_at,
    punchInLat: r.punch_in_lat,
    punchInLng: r.punch_in_lng,
    punchInAccuracy: r.punch_in_accuracy,
    punchInLocationId: r.punch_in_location_id,
    punchInLocationName: r.punch_in_location_name,
    punchInDistanceM: r.punch_in_distance_m !== null ? Math.round(r.punch_in_distance_m) : null,
    punchOutAt: r.punch_out_at,
    punchOutLat: r.punch_out_lat,
    punchOutLng: r.punch_out_lng,
    punchOutAccuracy: r.punch_out_accuracy,
    punchOutLocationId: r.punch_out_location_id,
    punchOutLocationName: r.punch_out_location_name,
    punchOutDistanceM: r.punch_out_distance_m !== null ? Math.round(r.punch_out_distance_m) : null,
    wfhNote: r.wfh_note,
  };
}

async function matchGeoFence(
  db: D1Database,
  lat: number,
  lng: number,
  allowWfh: boolean
): Promise<{ locationId: string; locationName: string; distanceMeters: number }> {
  const activeLocations = await db
    .prepare(
      `SELECT id, name, latitude, longitude, radius_meters, is_active, created_at, updated_at
       FROM attendance_locations
       WHERE is_active = 1`
    )
    .all<LocationDbRow>();

  if (activeLocations.results.length === 0) {
    throw new HttpError(
      400,
      'No active campus geo-fence locations are configured by admin yet.'
    );
  }

  let matched: { id: string; name: string; dist: number } | null = null;
  let nearest: { name: string; dist: number; radius: number } | null = null;

  for (const loc of activeLocations.results) {
    const dist = haversineMeters(lat, lng, loc.latitude, loc.longitude);
    if (!nearest || dist < nearest.dist) {
      nearest = { name: loc.name, dist, radius: loc.radius_meters };
    }
    if (dist <= loc.radius_meters && (!matched || dist < matched.dist)) {
      matched = { id: loc.id, name: loc.name, dist };
    }
  }

  if (!matched) {
    const detail = nearest
      ? `Nearest: ${nearest.name} (${Math.round(nearest.dist)}m away; allowed radius: ${nearest.radius}m).`
      : '';
    const wfhHint = allowWfh ? ' You can choose Work From Home (WFH) if away from campus.' : '';
    throw new HttpError(
      403,
      `You are outside all allowed campus geo-fence locations. ${detail}${wfhHint}`.trim()
    );
  }

  return {
    locationId: matched.id,
    locationName: matched.name,
    distanceMeters: Math.round(matched.dist),
  };
}

async function isTeacherWfhAllowed(
  db: D1Database,
  teacherId: string,
  globalAllowWfh: boolean
): Promise<boolean> {
  if (!globalAllowWfh) return false;
  const row = await db
    .prepare('SELECT allow_wfh FROM teacher_wfh_permissions WHERE teacher_id = ?')
    .bind(teacherId)
    .first<{ allow_wfh: number }>();
  return row ? row.allow_wfh === 1 : true;
}

export async function handleAttendanceRoutes(
  path: string,
  method: string,
  request: Request,
  env: Env
): Promise<Response | null> {
  if (path.startsWith('/api/v1/admin/attendance')) {
    await requireAuth(request, env, ['ADMIN']);
    assertAttendanceEnabled(await getAppModuleSettings(env.DB));
  }
  // Module feature settings (any authenticated user)
  if (path === '/api/v1/settings/modules' && method === 'GET') {
    await requireAuth(request, env);
    const settings = await getAppModuleSettings(env.DB);
    return json(settings, 200, { 'Cache-Control': 'no-store' });
  }

  if (path === '/api/v1/admin/settings/feature-entitlements' && method === 'PATCH') {
    const superAdmin = await requireAuth(request, env, ['ADMIN']);
    if (!superAdmin.isSuperAdmin) throw new HttpError(403, 'Super Admin access required.');
    const body = await readJson<{ feature?: string; features?: string[]; enabled?: boolean }>(request);
    const features = body.features ?? (body.feature ? [body.feature] : []);
    if (!features.length || features.length > 20 || features.some((feature) => !Object.hasOwn(FEATURE_SETTING_KEYS, feature)) || typeof body.enabled !== 'boolean') {
      throw new HttpError(400, 'Choose a valid feature and enabled value.');
    }
    const now = new Date().toISOString();
    await env.DB.batch(features.map((feature) => env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind(ENTITLEMENT_SETTING_KEYS[feature as keyof typeof ENTITLEMENT_SETTING_KEYS], String(body.enabled), now, superAdmin.id)));
    await recordAdminAction(env.DB, superAdmin.id, 'FEATURE_ENTITLEMENT_UPDATED', null, features.join(', '), { enabled: body.enabled });
    return json(await getAppModuleSettings(env.DB));
  }

  // Admin: update module feature settings (separate Teacher & Student toggles)
  if (path === '/api/v1/admin/settings/modules' && method === 'PATCH') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      attendanceEnabled?: boolean;
      leaveEnabled?: boolean;
      allowWfh?: boolean;
      teacherNotificationsEnabled?: boolean;
      teacherRoleLabelsEnabled?: boolean;
      studentAttendanceEnabled?: boolean;
      feeManagementEnabled?: boolean;
      studentFeeEnabled?: boolean;
      studentNotificationsEnabled?: boolean;
      accountLockControlsEnabled?: boolean;
      marksEnabled?: boolean;
      activeSemesters?: number[];
    }>(request);

    const patches: Array<[keyof typeof body, string]> = [
      ['attendanceEnabled', SETTING_KEYS.ATTENDANCE_ENABLED],
      ['leaveEnabled', SETTING_KEYS.LEAVE_ENABLED],
      ['allowWfh', SETTING_KEYS.ALLOW_WFH],
      ['teacherNotificationsEnabled', SETTING_KEYS.TEACHER_NOTIFICATIONS_ENABLED],
      ['teacherRoleLabelsEnabled', SETTING_KEYS.TEACHER_ROLE_LABELS_ENABLED],
      ['studentAttendanceEnabled', SETTING_KEYS.STUDENT_ATTENDANCE_ENABLED],
      ['feeManagementEnabled', SETTING_KEYS.FEE_MANAGEMENT_ENABLED],
      ['studentFeeEnabled', SETTING_KEYS.STUDENT_FEE_ENABLED],
      ['studentNotificationsEnabled', SETTING_KEYS.STUDENT_NOTIFICATIONS_ENABLED],
      ['accountLockControlsEnabled', SETTING_KEYS.ACCOUNT_LOCK_CONTROLS_ENABLED],
      ['marksEnabled', SETTING_KEYS.MARKS_ENABLED],
    ];

    const requested = patches.filter(([prop]) => typeof body[prop] === 'boolean');
    if (body.activeSemesters !== undefined && (!Array.isArray(body.activeSemesters) || body.activeSemesters.length === 0 ||
        body.activeSemesters.some((semester) => !Number.isInteger(semester) || semester < 1 || semester > 8) ||
        new Set(body.activeSemesters).size !== body.activeSemesters.length)) {
      throw new HttpError(400, 'Select at least one valid semester (1–8).');
    }
    const current = await getAppModuleSettings(env.DB);
    if (requested.some(([prop]) => body[prop] === true && !current.featureEntitlements[prop as keyof typeof current.featureEntitlements])) {
      throw new HttpError(403, 'This feature is not available. Contact Super Admin.');
    }
    const now = new Date().toISOString();
    const statements = requested.map(([prop, settingKey]) => env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind(settingKey, String(body[prop]), now, admin.id));
    if (body.activeSemesters) statements.push(env.DB.prepare(
      `INSERT INTO app_settings (key, value, updated_at, updated_by) VALUES ('active_semesters', ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`
    ).bind(JSON.stringify(body.activeSemesters.slice().sort((a, b) => a - b)), now, admin.id));
    if (statements.length) await env.DB.batch(statements);

    const updated = await getAppModuleSettings(env.DB);
    await recordAdminAction(env.DB, admin.id, 'MODULE_SETTINGS_UPDATED', null, 'Portal Modules', {
      ...updated,
    });
    return json(updated);
  }

  // Admin: list geo-fence locations
  if (path === '/api/v1/admin/attendance/locations' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const [settings, rows] = await Promise.all([
      getAppModuleSettings(env.DB),
      env.DB.prepare(
        `SELECT id, name, latitude, longitude, radius_meters, is_active, created_at, updated_at
         FROM attendance_locations
         ORDER BY created_at ASC`
      ).all<LocationDbRow>(),
    ]);
    return json({
      allowWfh: settings.allowWfh,
      items: rows.results.map(mapLocation),
    });
  }

  // Admin: create geo-fence location
  if (path === '/api/v1/admin/attendance/locations' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      name?: string;
      latitude?: number;
      longitude?: number;
      radiusMeters?: number;
      isActive?: boolean;
    }>(request);

    const name = (body.name ?? '').trim();
    if (!name || name.length > 80) {
      throw new HttpError(400, 'Location name is required (max 80 characters).');
    }
    const { lat, lng } = validateCoordinates(body.latitude, body.longitude);
    const radius = Number(body.radiusMeters ?? 150);
    if (!Number.isInteger(radius) || radius < 20 || radius > 5000) {
      throw new HttpError(400, 'Radius must be a whole number between 20 and 5000 meters.');
    }
    const isActive = body.isActive !== false ? 1 : 0;

    const existingCount = await env.DB.prepare('SELECT COUNT(*) AS c FROM attendance_locations').first<{
      c: number;
    }>();
    if ((existingCount?.c ?? 0) >= 10) {
      throw new HttpError(400, 'Maximum of 10 geo-fence locations allowed.');
    }

    const id = uid('loc');
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO attendance_locations (id, name, latitude, longitude, radius_meters, is_active, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, name, lat, lng, radius, isActive, now, now)
      .run();

    await recordAdminAction(env.DB, admin.id, 'GEOFENCE_LOCATION_ADDED', null, name, {
      latitude: lat,
      longitude: lng,
      radiusMeters: radius,
    });

    const row = await env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?')
      .bind(id)
      .first<LocationDbRow>();
    return json(row ? mapLocation(row) : { id }, 201);
  }

  // Admin: update or delete geo-fence location
  const locMatch = path.match(/^\/api\/v1\/admin\/attendance\/locations\/([^/]+)$/);
  if (locMatch) {
    const locId = decodeURIComponent(locMatch[1]);
    if (method === 'PATCH') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?')
        .bind(locId)
        .first<LocationDbRow>();
      if (!existing) throw new HttpError(404, 'Location not found.');

      const body = await readJson<{
        name?: string;
        latitude?: number;
        longitude?: number;
        radiusMeters?: number;
        isActive?: boolean;
      }>(request);

      const name = body.name !== undefined ? body.name.trim() : existing.name;
      if (!name || name.length > 80) {
        throw new HttpError(400, 'Location name is required (max 80 characters).');
      }
      const coords =
        body.latitude !== undefined || body.longitude !== undefined
          ? validateCoordinates(body.latitude ?? existing.latitude, body.longitude ?? existing.longitude)
          : { lat: existing.latitude, lng: existing.longitude };
      const radius =
        body.radiusMeters !== undefined ? Number(body.radiusMeters) : existing.radius_meters;
      if (!Number.isInteger(radius) || radius < 20 || radius > 5000) {
        throw new HttpError(400, 'Radius must be a whole number between 20 and 5000 meters.');
      }
      const isActive =
        body.isActive !== undefined ? (body.isActive ? 1 : 0) : existing.is_active;

      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE attendance_locations
         SET name = ?, latitude = ?, longitude = ?, radius_meters = ?, is_active = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(name, coords.lat, coords.lng, radius, isActive, now, locId)
        .run();

      await recordAdminAction(env.DB, admin.id, 'GEOFENCE_LOCATION_UPDATED', null, name, {
        locationId: locId,
        radiusMeters: radius,
        isActive: isActive === 1,
      });

      const updated = await env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?')
        .bind(locId)
        .first<LocationDbRow>();
      return json(updated ? mapLocation(updated) : { id: locId });
    }

    if (method === 'DELETE') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare('SELECT * FROM attendance_locations WHERE id = ?')
        .bind(locId)
        .first<LocationDbRow>();
      if (!existing) throw new HttpError(404, 'Location not found.');

      // Preserve historical attendance location names while clearing FK IDs
      await env.DB.batch([
        env.DB.prepare(
          'UPDATE teacher_attendance SET punch_in_location_id = NULL WHERE punch_in_location_id = ?'
        ).bind(locId),
        env.DB.prepare(
          'UPDATE teacher_attendance SET punch_out_location_id = NULL WHERE punch_out_location_id = ?'
        ).bind(locId),
        env.DB.prepare('DELETE FROM attendance_locations WHERE id = ?').bind(locId),
      ]);

      await recordAdminAction(env.DB, admin.id, 'GEOFENCE_LOCATION_DELETED', null, existing.name, {
        locationId: locId,
      });
      return json({ ok: true });
    }
  }

  // Admin: export attendance summary & punch logs for a date range
  if (path === '/api/v1/admin/attendance/export' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const today = getISTTodayDateKey();
    const defaultStart = `${today.slice(0, 7)}-01`;
    const rawStart = (url.searchParams.get('startDate') ?? '').trim();
    const rawEnd = (url.searchParams.get('endDate') ?? '').trim();
    const startDate = /^\d{4}-\d{2}-\d{2}$/.test(rawStart) ? rawStart : defaultStart;
    const endDate = /^\d{4}-\d{2}-\d{2}$/.test(rawEnd) ? rawEnd : today;
    if (endDate < startDate) {
      throw new HttpError(400, 'End date cannot be earlier than start date.');
    }
    const rangeDays =
      Math.floor((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86_400_000) + 1;
    if (rangeDays > 366) {
      throw new HttpError(400, 'Export date range cannot exceed 366 days.');
    }

    const [teachersRes, attRes, leavesRes] = await Promise.all([
      env.DB.prepare(
        `SELECT t.id AS teacher_id, t.user_id, t.name, u.phone, r.name AS role_label_name
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN role_labels r ON r.id = t.role_label_id
         WHERE u.is_active = 1
         ORDER BY t.name ASC`
      ).all<{
        teacher_id: string;
        user_id: string;
        name: string;
        phone: string;
        role_label_name: string | null;
      }>(),
      env.DB.prepare(
        `SELECT * FROM teacher_attendance
         WHERE attendance_date >= ? AND attendance_date <= ?
         ORDER BY attendance_date DESC, created_at DESC`
      )
        .bind(startDate, endDate)
        .all<AttendanceDbRow>(),
      env.DB.prepare(
        `SELECT teacher_id, start_date, end_date FROM teacher_leaves
         WHERE status = 'APPROVED' AND NOT (end_date < ? OR start_date > ?)`
      )
        .bind(startDate, endDate)
        .all<{ teacher_id: string; start_date: string; end_date: string }>(),
    ]);

    const teacherById = new Map(teachersRes.results.map((t) => [t.teacher_id, t]));
    const summaryMap = new Map<
      string,
      {
        campusDays: number;
        wfhDays: number;
        totalPunchedDays: number;
        missingPunchOutDays: number;
        approvedLeaveDaysInRange: number;
      }
    >();
    for (const t of teachersRes.results) {
      summaryMap.set(t.teacher_id, {
        campusDays: 0,
        wfhDays: 0,
        totalPunchedDays: 0,
        missingPunchOutDays: 0,
        approvedLeaveDaysInRange: 0,
      });
    }

    for (const r of attRes.results) {
      const s = summaryMap.get(r.teacher_id);
      if (!s) continue;
      s.totalPunchedDays += 1;
      if (r.mode === 'CAMPUS') s.campusDays += 1;
      else s.wfhDays += 1;
      if (!r.punch_out_at) s.missingPunchOutDays += 1;
    }

    const rangeStartMs = Date.parse(`${startDate}T00:00:00Z`);
    const rangeEndMs = Date.parse(`${endDate}T00:00:00Z`);
    for (const l of leavesRes.results) {
      const s = summaryMap.get(l.teacher_id);
      if (!s) continue;
      const lStartMs = Math.max(rangeStartMs, Date.parse(`${l.start_date}T00:00:00Z`));
      const lEndMs = Math.min(rangeEndMs, Date.parse(`${l.end_date}T00:00:00Z`));
      if (lEndMs >= lStartMs) {
        s.approvedLeaveDaysInRange += Math.floor((lEndMs - lStartMs) / 86_400_000) + 1;
      }
    }

    const teachers = teachersRes.results.map((t) => ({
      teacherId: t.teacher_id,
      name: t.name,
      phone: t.phone,
      roleLabelName: t.role_label_name,
      ...(summaryMap.get(t.teacher_id)!),
    }));

    const logs = attRes.results
      .map((r) => {
        const t = teacherById.get(r.teacher_id);
        return {
          ...mapAttendanceRecord(r),
          teacherName: t?.name ?? 'Teacher',
          teacherPhone: t?.phone ?? '',
          roleLabelName: t?.role_label_name ?? null,
        };
      })
      .sort((a, b) => {
        const dCmp = b.attendanceDate.localeCompare(a.attendanceDate);
        return dCmp !== 0 ? dCmp : a.teacherName.localeCompare(b.teacherName);
      });

    return json({ startDate, endDate, teachers, logs });
  }

  // Admin: daily attendance roster
  if (path === '/api/v1/admin/attendance' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const url = new URL(request.url);
    const rawDate = (url.searchParams.get('date') ?? '').trim();
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : getISTTodayDateKey();

    const [settings, locationsRes, teachersRes, attRes, leavesRes] = await Promise.all([
      getAppModuleSettings(env.DB),
      env.DB.prepare('SELECT * FROM attendance_locations ORDER BY created_at ASC').all<LocationDbRow>(),
      env.DB.prepare(
        `SELECT t.id AS teacher_id, t.user_id, t.name, u.phone, r.name AS role_label_name
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN role_labels r ON r.id = t.role_label_id
         WHERE u.is_active = 1
         ORDER BY t.name ASC`
      ).all<{
        teacher_id: string;
        user_id: string;
        name: string;
        phone: string;
        role_label_name: string | null;
      }>(),
      env.DB.prepare('SELECT * FROM teacher_attendance WHERE attendance_date = ?')
        .bind(date)
        .all<AttendanceDbRow>(),
      env.DB.prepare(
        `SELECT teacher_id FROM teacher_leaves
         WHERE status = 'APPROVED' AND start_date <= ? AND end_date >= ?`
      )
        .bind(date, date)
        .all<{ teacher_id: string }>(),
    ]);

    const attMap = new Map(attRes.results.map((r) => [r.teacher_id, r]));
    const onLeaveSet = new Set(leavesRes.results.map((r) => r.teacher_id));

    let campusCount = 0;
    let wfhCount = 0;
    let onLeaveCount = 0;
    let absentCount = 0;

    const items = teachersRes.results.map((t) => {
      const rec = attMap.get(t.teacher_id);
      const onLeave = onLeaveSet.has(t.teacher_id);
      if (rec) {
        if (rec.mode === 'CAMPUS') campusCount += 1;
        else wfhCount += 1;
      } else if (onLeave) {
        onLeaveCount += 1;
      } else {
        absentCount += 1;
      }
      return {
        teacherId: t.teacher_id,
        userId: t.user_id,
        name: t.name,
        phone: t.phone,
        roleLabelName: t.role_label_name,
        onApprovedLeave: onLeave,
        record: rec ? mapAttendanceRecord(rec) : null,
      };
    });

    return json({
      date,
      allowWfh: settings.allowWfh,
      locations: locationsRes.results.map(mapLocation),
      summary: {
        totalTeachers: teachersRes.results.length,
        campusCount,
        wfhCount,
        onLeaveCount,
        absentCount,
      },
      items,
    });
  }

  // Admin: list per-teacher WFH permissions
  if (path === '/api/v1/admin/attendance/wfh-permissions' && method === 'GET') {
    await requireAuth(request, env, ['ADMIN']);
    const [settings, rows] = await Promise.all([
      getAppModuleSettings(env.DB),
      env.DB.prepare(
        `SELECT t.id AS teacher_id, t.user_id, t.name, u.phone, r.name AS role_label_name,
                COALESCE(w.allow_wfh, 1) AS allow_wfh
         FROM teachers t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN role_labels r ON r.id = t.role_label_id
         LEFT JOIN teacher_wfh_permissions w ON w.teacher_id = t.id
         WHERE u.is_active = 1
         ORDER BY t.name ASC`
      ).all<{
        teacher_id: string;
        user_id: string;
        name: string;
        phone: string;
        role_label_name: string | null;
        allow_wfh: number;
      }>(),
    ]);

    return json({
      globalAllowWfh: settings.allowWfh,
      items: rows.results.map((r) => ({
        teacherId: r.teacher_id,
        userId: r.user_id,
        name: r.name,
        phone: r.phone,
        roleLabelName: r.role_label_name,
        allowWfh: r.allow_wfh === 1,
      })),
    });
  }

  // Admin: set / reset WFH permissions for selected or all teachers in one go
  if (path === '/api/v1/admin/attendance/wfh-permissions/bulk' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      scope?: 'selected' | 'all';
      teacherIds?: string[];
      allowWfh?: boolean;
    }>(request);

    if (typeof body.allowWfh !== 'boolean') {
      throw new HttpError(400, 'allowWfh boolean is required.');
    }
    const scope = body.scope === 'all' ? 'all' : 'selected';
    const allowVal = body.allowWfh ? 1 : 0;

    let targetIds: string[] = [];
    if (scope === 'all') {
      const activeTeachers = await env.DB.prepare(
        `SELECT t.id FROM teachers t
         JOIN users u ON u.id = t.user_id
         WHERE u.is_active = 1`
      ).all<{ id: string }>();
      targetIds = activeTeachers.results.map((t) => t.id);
    } else {
      const requested = Array.from(
        new Set((body.teacherIds ?? []).map((id) => String(id).trim()).filter(Boolean))
      );
      if (requested.length === 0) {
        throw new HttpError(400, 'Select at least one teacher.');
      }
      const placeholders = requested.map(() => '?').join(', ');
      const validTeachers = await env.DB.prepare(
        `SELECT t.id FROM teachers t
         JOIN users u ON u.id = t.user_id
         WHERE u.is_active = 1 AND t.id IN (${placeholders})`
      )
        .bind(...requested)
        .all<{ id: string }>();
      targetIds = validTeachers.results.map((t) => t.id);
    }

    if (targetIds.length === 0) {
      return json({ ok: true, updatedCount: 0 });
    }

    const now = new Date().toISOString();
    const stmts = targetIds.map((teacherId) =>
      env.DB.prepare(
        `INSERT INTO teacher_wfh_permissions (teacher_id, allow_wfh, updated_at, updated_by)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(teacher_id) DO UPDATE SET
           allow_wfh = excluded.allow_wfh,
           updated_at = excluded.updated_at,
           updated_by = excluded.updated_by`
      ).bind(teacherId, allowVal, now, admin.id)
    );
    await env.DB.batch(stmts);

    await recordAdminAction(
      env.DB,
      admin.id,
      'TEACHER_WFH_BULK_UPDATED',
      null,
      scope === 'all' ? 'All teachers' : `${targetIds.length} teacher(s)`,
      { scope, allowWfh: body.allowWfh, updatedCount: targetIds.length }
    );

    return json({ ok: true, updatedCount: targetIds.length });
  }

  // Admin: mark / punch attendance on behalf of a teacher
  if (path === '/api/v1/admin/attendance' && method === 'POST') {
    const admin = await requireAuth(request, env, ['ADMIN']);
    const body = await readJson<{
      teacherId?: string;
      attendanceDate?: string;
      mode?: string;
      punchInTime?: string;
      punchOutTime?: string | null;
      locationId?: string | null;
      note?: string | null;
    }>(request);

    const teacherId = (body.teacherId ?? '').trim();
    if (!teacherId) throw new HttpError(400, 'Teacher is required.');
    const teacher = await env.DB.prepare(
      `SELECT t.id, t.user_id, t.name FROM teachers t
       JOIN users u ON u.id = t.user_id
       WHERE t.id = ? AND u.is_active = 1`
    )
      .bind(teacherId)
      .first<{ id: string; user_id: string; name: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher not found.');

    const attendanceDate = (body.attendanceDate ?? '').trim() || getISTTodayDateKey();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate)) {
      throw new HttpError(400, 'Attendance date must be YYYY-MM-DD.');
    }

    const existing = await env.DB.prepare(
      'SELECT id FROM teacher_attendance WHERE teacher_id = ? AND attendance_date = ?'
    )
      .bind(teacher.id, attendanceDate)
      .first<{ id: string }>();
    if (existing) {
      throw new HttpError(409, 'Attendance already exists for this date. Use Adjust instead.');
    }

    const mode: AttendanceMode = body.mode === 'WFH' ? 'WFH' : 'CAMPUS';
    const inTime = (body.punchInTime ?? '').trim();
    if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(inTime)) {
      throw new HttpError(400, 'Valid Punch In time (HH:MM) is required.');
    }
    const punchInAt = new Date(`${attendanceDate}T${inTime}:00.000+05:30`).toISOString();

    let punchOutAt: string | null = null;
    const outTime = (body.punchOutTime ?? '').trim();
    if (outTime) {
      if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(outTime)) {
        throw new HttpError(400, 'Punch Out time must be HH:MM.');
      }
      punchOutAt = new Date(`${attendanceDate}T${outTime}:00.000+05:30`).toISOString();
      if (Date.parse(punchOutAt) < Date.parse(punchInAt)) {
        throw new HttpError(400, 'Punch Out time cannot be earlier than Punch In time.');
      }
    }

    const note = (body.note ?? '').trim();
    if (note.length > 250) {
      throw new HttpError(400, 'Note must be 250 characters or fewer.');
    }

    let locId: string | null = null;
    let locName = 'Work From Home';
    if (mode === 'CAMPUS') {
      const requestedLocId = (body.locationId ?? '').trim();
      if (requestedLocId) {
        const loc = await env.DB.prepare('SELECT id, name FROM attendance_locations WHERE id = ?')
          .bind(requestedLocId)
          .first<{ id: string; name: string }>();
        if (loc) {
          locId = loc.id;
          locName = loc.name;
        } else {
          locName = 'Campus (Marked by Admin)';
        }
      } else {
        locName = 'Campus (Marked by Admin)';
      }
    }

    const id = uid('att');
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO teacher_attendance (
        id, teacher_id, user_id, attendance_date, mode,
        punch_in_at, punch_in_location_id, punch_in_location_name,
        punch_out_at, punch_out_location_id, punch_out_location_name,
        wfh_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        teacher.id,
        teacher.user_id,
        attendanceDate,
        mode,
        punchInAt,
        locId,
        locName,
        punchOutAt,
        punchOutAt ? locId : null,
        punchOutAt ? locName : null,
        note || null,
        now,
        now
      )
      .run();

    await recordAdminAction(
      env.DB,
      admin.id,
      'ATTENDANCE_MARKED_BY_ADMIN',
      teacher.user_id,
      teacher.name,
      { attendanceDate, mode, punchInTime: inTime, punchOutTime: outTime || null }
    );

    const created = await env.DB.prepare('SELECT * FROM teacher_attendance WHERE id = ?')
      .bind(id)
      .first<AttendanceDbRow>();
    return json(created ? mapAttendanceRecord(created) : { id }, 201);
  }

  // Admin: adjust punch time / mode / note or delete attendance punch
  const adminAttMatch = path.match(/^\/api\/v1\/admin\/attendance\/([^/]+)$/);
  if (adminAttMatch) {
    const attId = decodeURIComponent(adminAttMatch[1]);

    if (method === 'PATCH') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare(
        `SELECT a.*, t.name AS teacher_name
         FROM teacher_attendance a
         JOIN teachers t ON t.id = a.teacher_id
         WHERE a.id = ?`
      )
        .bind(attId)
        .first<AttendanceDbRow & { teacher_name: string }>();
      if (!existing) throw new HttpError(404, 'Attendance record not found.');

      const body = await readJson<{
        mode?: string;
        punchInTime?: string;
        punchOutTime?: string | null;
        locationId?: string | null;
        note?: string | null;
      }>(request);

      const mode: AttendanceMode =
        body.mode === 'WFH' ? 'WFH' : body.mode === 'CAMPUS' ? 'CAMPUS' : existing.mode;

      let punchInAt = existing.punch_in_at;
      if (body.punchInTime !== undefined) {
        const inTime = body.punchInTime.trim();
        if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(inTime)) {
          throw new HttpError(400, 'Valid Punch In time (HH:MM) is required.');
        }
        punchInAt = new Date(`${existing.attendance_date}T${inTime}:00.000+05:30`).toISOString();
      }

      let punchOutAt = existing.punch_out_at;
      if (body.punchOutTime !== undefined) {
        const outTime = (body.punchOutTime ?? '').trim();
        if (!outTime) {
          punchOutAt = null;
        } else {
          if (!/^([01]\d|2[0-3]):([0-5]\d)$/.test(outTime)) {
            throw new HttpError(400, 'Punch Out time must be HH:MM.');
          }
          punchOutAt = new Date(`${existing.attendance_date}T${outTime}:00.000+05:30`).toISOString();
        }
      }

      if (punchOutAt && Date.parse(punchOutAt) < Date.parse(punchInAt)) {
        throw new HttpError(400, 'Punch Out time cannot be earlier than Punch In time.');
      }

      let note = existing.wfh_note;
      if (body.note !== undefined) {
        const trimmed = (body.note ?? '').trim();
        if (trimmed.length > 250) {
          throw new HttpError(400, 'Note must be 250 characters or fewer.');
        }
        note = trimmed || null;
      }

      let inLocId = existing.punch_in_location_id;
      let inLocName = existing.punch_in_location_name;
      let outLocId = existing.punch_out_location_id;
      let outLocName = existing.punch_out_location_name;

      if (mode === 'WFH') {
        inLocId = null;
        inLocName = 'Work From Home';
        outLocId = null;
        outLocName = punchOutAt ? 'Work From Home' : null;
      } else {
        if (body.locationId !== undefined) {
          const reqLocId = (body.locationId ?? '').trim();
          if (reqLocId) {
            const loc = await env.DB.prepare('SELECT id, name FROM attendance_locations WHERE id = ?')
              .bind(reqLocId)
              .first<{ id: string; name: string }>();
            if (loc) {
              inLocId = loc.id;
              inLocName = loc.name;
              if (punchOutAt) {
                outLocId = loc.id;
                outLocName = loc.name;
              }
            }
          } else {
            inLocId = null;
            inLocName = 'Campus (Adjusted by Admin)';
            if (punchOutAt) {
              outLocId = null;
              outLocName = 'Campus (Adjusted by Admin)';
            }
          }
        } else if (existing.mode === 'WFH') {
          inLocId = null;
          inLocName = 'Campus (Adjusted by Admin)';
        }
        if (!punchOutAt) {
          outLocId = null;
          outLocName = null;
        } else if (!outLocName) {
          outLocId = inLocId;
          outLocName = inLocName || 'Campus (Adjusted by Admin)';
        }
      }

      const now = new Date().toISOString();
      await env.DB.prepare(
        `UPDATE teacher_attendance
         SET mode = ?, punch_in_at = ?, punch_in_location_id = ?, punch_in_location_name = ?,
             punch_out_at = ?, punch_out_location_id = ?, punch_out_location_name = ?,
             wfh_note = ?, updated_at = ?
         WHERE id = ?`
      )
        .bind(
          mode,
          punchInAt,
          inLocId,
          inLocName,
          punchOutAt,
          outLocId,
          outLocName,
          note,
          now,
          attId
        )
        .run();

      await recordAdminAction(
        env.DB,
        admin.id,
        'ATTENDANCE_ADJUSTED',
        existing.user_id,
        existing.teacher_name,
        { attendanceDate: existing.attendance_date, mode }
      );

      const updated = await env.DB.prepare('SELECT * FROM teacher_attendance WHERE id = ?')
        .bind(attId)
        .first<AttendanceDbRow>();
      return json(updated ? mapAttendanceRecord(updated) : { id: attId });
    }

    if (method === 'DELETE') {
      const admin = await requireAuth(request, env, ['ADMIN']);
      const existing = await env.DB.prepare(
        `SELECT a.id, a.user_id, a.attendance_date, a.mode, t.name AS teacher_name
         FROM teacher_attendance a
         JOIN teachers t ON t.id = a.teacher_id
         WHERE a.id = ?`
      )
        .bind(attId)
        .first<{
          id: string;
          user_id: string;
          attendance_date: string;
          mode: AttendanceMode;
          teacher_name: string;
        }>();
      if (!existing) throw new HttpError(404, 'Attendance record not found.');

      await env.DB.prepare('DELETE FROM teacher_attendance WHERE id = ?').bind(attId).run();
      await recordAdminAction(
        env.DB,
        admin.id,
        'ATTENDANCE_DELETED',
        existing.user_id,
        existing.teacher_name,
        { attendanceDate: existing.attendance_date, mode: existing.mode }
      );
      return json({ ok: true });
    }
  }

  // Teacher: get today's punch state, active campus locations, and recent history
  if (path === '/api/v1/me/attendance' && method === 'GET') {
    const user = await requireAuth(request, env, ['TEACHER']);
    const settings = await getAppModuleSettings(env.DB);
    assertAttendanceEnabled(settings);

    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const todayDate = getISTTodayDateKey();
    const [effectiveAllowWfh, locationsRes, historyRes] = await Promise.all([
      isTeacherWfhAllowed(env.DB, teacher.id, settings.allowWfh),
      env.DB.prepare(
        'SELECT * FROM attendance_locations WHERE is_active = 1 ORDER BY created_at ASC'
      ).all<LocationDbRow>(),
      env.DB.prepare(
        `SELECT * FROM teacher_attendance
         WHERE teacher_id = ?
         ORDER BY attendance_date DESC
         LIMIT 30`
      )
        .bind(teacher.id)
        .all<AttendanceDbRow>(),
    ]);

    const mappedHistory = historyRes.results.map(mapAttendanceRecord);
    const todayRecord = mappedHistory.find((r) => r.attendanceDate === todayDate) ?? null;

    return json({
      todayDate,
      allowWfh: effectiveAllowWfh,
      locations: locationsRes.results.map(mapLocation),
      todayRecord,
      history: mappedHistory,
    });
  }

  // Teacher: punch in (CAMPUS geo-fence or WFH)
  if (path === '/api/v1/me/attendance/punch-in' && method === 'POST') {
    const user = await requireAuth(request, env, ['TEACHER']);
    const settings = await getAppModuleSettings(env.DB);
    assertAttendanceEnabled(settings);

    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const body = await readJson<{
      mode?: string;
      latitude?: number | null;
      longitude?: number | null;
      accuracy?: number | null;
      wfhNote?: string | null;
    }>(request);

    const mode: AttendanceMode = body.mode === 'WFH' ? 'WFH' : 'CAMPUS';
    const todayDate = getISTTodayDateKey();

    const existing = await env.DB.prepare(
      'SELECT id FROM teacher_attendance WHERE teacher_id = ? AND attendance_date = ?'
    )
      .bind(teacher.id, todayDate)
      .first<{ id: string }>();
    if (existing) {
      throw new HttpError(409, 'You have already punched in today.');
    }

    const effectiveAllowWfh = await isTeacherWfhAllowed(env.DB, teacher.id, settings.allowWfh);

    let lat: number | null = null;
    let lng: number | null = null;
    let accuracy: number | null = null;
    let locationId: string | null = null;
    let locationName: string | null = null;
    let distanceM: number | null = null;
    let wfhNote: string | null = null;

    if (mode === 'WFH') {
      if (!effectiveAllowWfh) {
        throw new HttpError(
          403,
          settings.allowWfh
            ? 'Work From Home attendance is disabled for your account by admin.'
            : 'Work From Home attendance is currently disabled by admin.'
        );
      }
      const note = (body.wfhNote ?? '').trim();
      if (note.length > 250) {
        throw new HttpError(400, 'WFH note must be 250 characters or fewer.');
      }
      wfhNote = note || null;
      const opt = optionalCoordinates(body.latitude, body.longitude, body.accuracy);
      lat = opt.lat;
      lng = opt.lng;
      accuracy = opt.accuracy;
      locationName = 'Work From Home';
    } else {
      const coords = validateCoordinates(body.latitude, body.longitude);
      const matched = await matchGeoFence(env.DB, coords.lat, coords.lng, effectiveAllowWfh);
      lat = coords.lat;
      lng = coords.lng;
      const accNum = Number(body.accuracy);
      accuracy = Number.isFinite(accNum) && accNum >= 0 ? Math.round(accNum) : null;
      locationId = matched.locationId;
      locationName = matched.locationName;
      distanceM = matched.distanceMeters;
    }

    const id = uid('att');
    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO teacher_attendance (
        id, teacher_id, user_id, attendance_date, mode,
        punch_in_at, punch_in_lat, punch_in_lng, punch_in_accuracy,
        punch_in_location_id, punch_in_location_name, punch_in_distance_m,
        wfh_note, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        teacher.id,
        user.id,
        todayDate,
        mode,
        now,
        lat,
        lng,
        accuracy,
        locationId,
        locationName,
        distanceM,
        wfhNote,
        now,
        now
      )
      .run();

    const row = await env.DB.prepare('SELECT * FROM teacher_attendance WHERE id = ?')
      .bind(id)
      .first<AttendanceDbRow>();
    return json(row ? mapAttendanceRecord(row) : { id }, 201);
  }

  // Teacher: punch out
  if (path === '/api/v1/me/attendance/punch-out' && method === 'POST') {
    const user = await requireAuth(request, env, ['TEACHER']);
    const settings = await getAppModuleSettings(env.DB);
    assertAttendanceEnabled(settings);

    const teacher = await env.DB.prepare('SELECT id FROM teachers WHERE user_id = ?')
      .bind(user.id)
      .first<{ id: string }>();
    if (!teacher) throw new HttpError(404, 'Teacher profile not found.');

    const todayDate = getISTTodayDateKey();
    const existing = await env.DB.prepare(
      'SELECT * FROM teacher_attendance WHERE teacher_id = ? AND attendance_date = ?'
    )
      .bind(teacher.id, todayDate)
      .first<AttendanceDbRow>();

    if (!existing) {
      throw new HttpError(400, 'You need to punch in before punching out.');
    }
    if (existing.punch_out_at) {
      throw new HttpError(409, 'You have already punched out today.');
    }

    const body = await readJson<{
      latitude?: number | null;
      longitude?: number | null;
      accuracy?: number | null;
    }>(request).catch(() => ({
      latitude: null,
      longitude: null,
      accuracy: null,
    }));

    let lat: number | null = null;
    let lng: number | null = null;
    let accuracy: number | null = null;
    let locationId: string | null = null;
    let locationName: string | null = null;
    let distanceM: number | null = null;

    if (existing.mode === 'CAMPUS') {
      const coords = validateCoordinates(body.latitude, body.longitude);
      const matched = await matchGeoFence(env.DB, coords.lat, coords.lng, false);
      lat = coords.lat;
      lng = coords.lng;
      const accNum = Number(body.accuracy);
      accuracy = Number.isFinite(accNum) && accNum >= 0 ? Math.round(accNum) : null;
      locationId = matched.locationId;
      locationName = matched.locationName;
      distanceM = matched.distanceMeters;
    } else {
      const opt = optionalCoordinates(body.latitude, body.longitude, body.accuracy);
      lat = opt.lat;
      lng = opt.lng;
      accuracy = opt.accuracy;
      locationName = 'Work From Home';
    }

    const now = new Date().toISOString();
    await env.DB.prepare(
      `UPDATE teacher_attendance
       SET punch_out_at = ?, punch_out_lat = ?, punch_out_lng = ?, punch_out_accuracy = ?,
           punch_out_location_id = ?, punch_out_location_name = ?, punch_out_distance_m = ?,
           updated_at = ?
       WHERE id = ?`
    )
      .bind(now, lat, lng, accuracy, locationId, locationName, distanceM, now, existing.id)
      .run();

    const updated = await env.DB.prepare('SELECT * FROM teacher_attendance WHERE id = ?')
      .bind(existing.id)
      .first<AttendanceDbRow>();
    return json(updated ? mapAttendanceRecord(updated) : { id: existing.id });
  }

  return null;
}
