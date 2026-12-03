import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  Clock,
  Download,
  Home,
  LocateFixed,
  LogIn,
  LogOut,
  MapPin,
  ShieldOff,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import type { AttendanceLocation, AttendanceMode } from '../../types';
import { formatISTShort } from '../../utils/date';
import { exportMyAttendanceToExcel } from '../../utils/excel';

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getBrowserPosition(): Promise<{ latitude: number; longitude: number; accuracy: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Location services (GPS) are not supported on this browser/device.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Please allow GPS access to punch campus attendance.'));
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          reject(new Error('Unable to determine your GPS location. Please enable device location.'));
        } else {
          reject(new Error('Timed out while fetching GPS location. Please try again.'));
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  });
}

function formatDuration(inIso: string, outIso: string | null): string | null {
  if (!outIso) return null;
  const mins = Math.max(0, Math.round((Date.parse(outIso) - Date.parse(inIso)) / 60000));
  const hrs = Math.floor(mins / 60);
  const rem = mins % 60;
  if (hrs === 0) return `${rem}m`;
  return `${hrs}h ${rem}m`;
}

export function TeacherAttendancePage() {
  const { session } = useAuth();
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled ?? true;

  const attQuery = useQuery({
    queryKey: queryKeys.myAttendance,
    queryFn: () => api.getMyAttendance(),
    enabled: attendanceEnabled,
  });

  const [mode, setMode] = useState<AttendanceMode>('CAMPUS');
  const [wfhNote, setWfhNote] = useState('');
  const [punching, setPunching] = useState(false);
  const [checkingGps, setCheckingGps] = useState(false);
  const [gpsStatus, setGpsStatus] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    nearestName: string;
    nearestDistance: number;
    inRange: boolean;
  } | null>(null);
  const [punchError, setPunchError] = useState('');

  const data = attQuery.data;
  const locations = data?.locations ?? [];
  const todayRecord = data?.todayRecord ?? null;
  const history = data?.history ?? [];

  const computeNearest = (
    lat: number,
    lng: number,
    locs: AttendanceLocation[]
  ): { nearestName: string; nearestDistance: number; inRange: boolean } => {
    if (locs.length === 0) {
      return { nearestName: 'None configured', nearestDistance: 0, inRange: false };
    }
    let matched: { name: string; dist: number } | null = null;
    let nearest: { name: string; dist: number } | null = null;
    for (const loc of locs) {
      const dist = haversineMeters(lat, lng, loc.latitude, loc.longitude);
      if (!nearest || dist < nearest.dist) nearest = { name: loc.name, dist };
      if (dist <= loc.radiusMeters && (!matched || dist < matched.dist)) {
        matched = { name: loc.name, dist };
      }
    }
    const chosen = matched ?? nearest!;
    return {
      nearestName: chosen.name,
      nearestDistance: Math.round(chosen.dist),
      inRange: Boolean(matched),
    };
  };

  const handleCheckGps = async () => {
    setPunchError('');
    setCheckingGps(true);
    try {
      const pos = await getBrowserPosition();
      const summary = computeNearest(pos.latitude, pos.longitude, locations);
      setGpsStatus({
        lat: pos.latitude,
        lng: pos.longitude,
        accuracy: Math.round(pos.accuracy),
        ...summary,
      });
    } catch (err) {
      setPunchError(err instanceof Error ? err.message : 'Unable to get location.');
    } finally {
      setCheckingGps(false);
    }
  };

  const handlePunchIn = async () => {
    setPunchError('');
    setPunching(true);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      let accuracy: number | null = null;

      if (mode === 'CAMPUS') {
        const pos = await getBrowserPosition();
        lat = pos.latitude;
        lng = pos.longitude;
        accuracy = pos.accuracy;
        const summary = computeNearest(lat, lng, locations);
        setGpsStatus({
          lat,
          lng,
          accuracy: Math.round(accuracy),
          ...summary,
        });
      }

      const rec = await api.punchInAttendance({
        mode,
        latitude: lat,
        longitude: lng,
        accuracy,
        wfhNote: mode === 'WFH' ? wfhNote.trim() || undefined : undefined,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myAttendance });
      showToast(
        rec.mode === 'WFH'
          ? 'Punched in (Work From Home).'
          : `Punched in at ${rec.punchInLocationName || 'Campus'}.`
      );
      setWfhNote('');
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Punch in failed.';
      setPunchError(msg);
    } finally {
      setPunching(false);
    }
  };

  const handlePunchOut = async () => {
    if (!todayRecord) return;
    setPunchError('');
    setPunching(true);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      let accuracy: number | null = null;

      if (todayRecord.mode === 'CAMPUS') {
        const pos = await getBrowserPosition();
        lat = pos.latitude;
        lng = pos.longitude;
        accuracy = pos.accuracy;
      }

      const rec = await api.punchOutAttendance({
        latitude: lat,
        longitude: lng,
        accuracy,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.myAttendance });
      showToast(
        rec.mode === 'WFH'
          ? 'Punched out (Work From Home).'
          : `Punched out at ${rec.punchOutLocationName || 'Campus'}.`
      );
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
            : 'Punch out failed.';
      setPunchError(msg);
    } finally {
      setPunching(false);
    }
  };

  return (
    <AppShell
      title="My Attendance"
      subtitle="Geo-fence campus punch & Work From Home"
      showBack
      backTo="/teacher"
      headerRight={
        attendanceEnabled && history.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => void exportMyAttendanceToExcel(session?.name ?? 'Teacher', history)}
          >
            Export
          </Button>
        ) : undefined
      }
    >
      {modulesQuery.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : !attendanceEnabled ? (
        <EmptyState
          icon={<ShieldOff className="h-6 w-6" />}
          title="Attendance Module Disabled"
          description="Teacher attendance has been turned off by the administrator."
        />
      ) : attQuery.isLoading ? (
        <LoadingSkeleton rows={3} />
      ) : attQuery.isError ? (
        <ErrorBanner
          message={
            attQuery.error instanceof ApiError
              ? attQuery.error.message
              : 'Failed to load attendance.'
          }
          onRetry={() => void attQuery.refetch()}
        />
      ) : data ? (
        <div className="space-y-5">
          {/* Today's Punch Card */}
          <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Today · {data.todayDate}
                </p>
                <h2 className="text-base font-bold text-slate-900">
                  {!todayRecord
                    ? 'Ready to Punch In'
                    : !todayRecord.punchOutAt
                      ? 'Currently Punched In'
                      : 'Attendance Completed'}
                </h2>
              </div>
              {todayRecord && (
                <Badge tone={todayRecord.mode === 'CAMPUS' ? 'emerald' : 'teal'}>
                  {todayRecord.mode === 'CAMPUS' ? 'Campus' : 'WFH'}
                </Badge>
              )}
            </div>

            {punchError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                {punchError}
              </div>
            )}

            {!todayRecord ? (
              <div className="space-y-4">
                {/* Mode Toggle */}
                <div className={`grid gap-2 ${data.allowWfh ? 'grid-cols-2' : 'grid-cols-1'}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('CAMPUS');
                      setPunchError('');
                    }}
                    className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                      mode === 'CAMPUS'
                        ? 'border-teal-700 bg-teal-50 text-teal-800'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <MapPin className="h-4 w-4" />
                    <span>Campus (Geo-Fence)</span>
                  </button>
                  {data.allowWfh && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('WFH');
                        setPunchError('');
                      }}
                      className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-colors ${
                        mode === 'WFH'
                          ? 'border-teal-700 bg-teal-50 text-teal-800'
                          : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      <Home className="h-4 w-4" />
                      <span>Work From Home</span>
                    </button>
                  )}
                </div>

                {mode === 'CAMPUS' ? (
                  <div className="space-y-3">
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-700">
                          Allowed Campus Locations ({locations.length})
                        </p>
                        {locations.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleCheckGps()}
                            disabled={checkingGps}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline disabled:opacity-50"
                          >
                            <LocateFixed className="h-3.5 w-3.5" />
                            {checkingGps ? 'Checking...' : 'Check My GPS'}
                          </button>
                        )}
                      </div>

                      {locations.length === 0 ? (
                        <p className="text-xs text-amber-700">
                          No campus geo-fence locations are configured by admin yet.
                          {data.allowWfh ? ' You can use Work From Home instead.' : ''}
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {locations.map((loc) => (
                            <span
                              key={loc.id}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                            >
                              <MapPin className="h-3 w-3 text-teal-700" />
                              {loc.name} ({loc.radiusMeters}m)
                            </span>
                          ))}
                        </div>
                      )}

                      {gpsStatus && (
                        <div
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                            gpsStatus.inRange
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {gpsStatus.inRange
                            ? `Within range: ${gpsStatus.nearestName} (${gpsStatus.nearestDistance}m away · GPS ±${gpsStatus.accuracy}m)`
                            : `Outside fence: nearest is ${gpsStatus.nearestName} (${gpsStatus.nearestDistance}m away · GPS ±${gpsStatus.accuracy}m)`}
                        </div>
                      )}
                    </div>

                    <Button
                      variant="primary"
                      fullWidth
                      loading={punching}
                      disabled={locations.length === 0}
                      leftIcon={<LogIn className="h-4 w-4" />}
                      onClick={() => void handlePunchIn()}
                    >
                      Punch In (Verify Campus Location)
                    </Button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div>
                      <label htmlFor="wfh-note" className="mb-1 block text-xs font-medium text-slate-700">
                        WFH Note (Optional)
                      </label>
                      <input
                        id="wfh-note"
                        type="text"
                        maxLength={250}
                        value={wfhNote}
                        onChange={(e) => setWfhNote(e.target.value)}
                        placeholder="e.g., Preparing lecture notes / online class..."
                        className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                      />
                    </div>

                    <Button
                      variant="primary"
                      fullWidth
                      loading={punching}
                      leftIcon={<Home className="h-4 w-4" />}
                      onClick={() => void handlePunchIn()}
                    >
                      Punch In (Work From Home)
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-800">
                      Punch In
                    </p>
                    <p className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
                      {formatISTShort(todayRecord.punchInAt)}
                    </p>
                    <p className="text-xs text-slate-600">
                      {todayRecord.punchInLocationName || (todayRecord.mode === 'WFH' ? 'Work From Home' : 'Campus')}
                      {todayRecord.punchInDistanceM !== null
                        ? ` · ${todayRecord.punchInDistanceM}m`
                        : ''}
                    </p>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Punch Out
                    </p>
                    {todayRecord.punchOutAt ? (
                      <>
                        <p className="mt-0.5 text-sm font-bold text-slate-900 tabular-nums">
                          {formatISTShort(todayRecord.punchOutAt)}
                        </p>
                        <p className="text-xs text-slate-600">
                          {todayRecord.punchOutLocationName ||
                            (todayRecord.mode === 'WFH' ? 'Work From Home' : 'Campus')}
                          {todayRecord.punchOutDistanceM !== null
                            ? ` · ${todayRecord.punchOutDistanceM}m`
                            : ''}
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-xs text-slate-500">Not punched out yet</p>
                    )}
                  </div>
                </div>

                {todayRecord.wfhNote && (
                  <p className="rounded-xl bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <span className="font-semibold text-slate-600">WFH Note: </span>
                    {todayRecord.wfhNote}
                  </p>
                )}

                {!todayRecord.punchOutAt ? (
                  <Button
                    variant="outline"
                    fullWidth
                    loading={punching}
                    leftIcon={<LogOut className="h-4 w-4 text-rose-600" />}
                    onClick={() => void handlePunchOut()}
                  >
                    {todayRecord.mode === 'CAMPUS'
                      ? 'Punch Out (Verify Campus Location)'
                      : 'Punch Out (Work From Home)'}
                  </Button>
                ) : (
                  <div className="flex items-center justify-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-xs font-semibold text-teal-800">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      Completed for today · Duration:{' '}
                      {formatDuration(todayRecord.punchInAt, todayRecord.punchOutAt)}
                    </span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Attendance History */}
          <section className="space-y-2.5">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 text-teal-700" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Recent Attendance (Last 30 Days)
              </h2>
            </div>

            {history.length === 0 ? (
              <EmptyState
                icon={<MapPin className="h-6 w-6" />}
                title="No attendance records yet"
                description="Your daily campus and WFH punch history will appear here."
              />
            ) : (
              <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {history.map((rec) => {
                  const dur = formatDuration(rec.punchInAt, rec.punchOutAt);
                  return (
                    <div
                      key={rec.id}
                      className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-slate-900 tabular-nums">
                            {rec.attendanceDate}
                          </span>
                          <Badge tone={rec.mode === 'CAMPUS' ? 'emerald' : 'teal'}>
                            {rec.mode === 'CAMPUS' ? 'Campus' : 'WFH'}
                          </Badge>
                          {dur && <Badge tone="slate">{dur}</Badge>}
                        </div>
                        <p className="text-xs text-slate-600">
                          In: {formatISTShort(rec.punchInAt)}
                          {rec.mode === 'CAMPUS' && rec.punchInLocationName
                            ? ` (${rec.punchInLocationName})`
                            : ''}
                          {rec.punchOutAt
                            ? ` · Out: ${formatISTShort(rec.punchOutAt)}${
                                rec.mode === 'CAMPUS' && rec.punchOutLocationName
                                  ? ` (${rec.punchOutLocationName})`
                                  : ''
                              }`
                            : ' · Open'}
                        </p>
                        {rec.wfhNote && (
                          <p className="text-xs text-slate-500">Note: {rec.wfhNote}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : null}
    </AppShell>
  );
}
