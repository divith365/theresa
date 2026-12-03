import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Clock,
  Download,
  Edit3,
  Home,
  LocateFixed,
  MapPin,
  Plus,
  ShieldAlert,
  Trash2,
  Users,
} from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { EmptyState, ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type {
  AdminTeacherAttendanceRow,
  AttendanceLocation,
  AttendanceMode,
  TeacherAttendanceRecord,
} from '../../types';
import { formatISTShort, getISTDateKey } from '../../utils/date';
import {
  exportAttendanceRangeToExcel,
  exportDailyAttendanceToExcel,
} from '../../utils/excel';

type PageTab = 'daily' | 'geofence';

function toISTTimeInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

export function AdminAttendancePage() {
  const { showToast } = useToast();
  const queryClient = useQueryClient();

  const todayIST = getISTDateKey(new Date().toISOString());
  const [tab, setTab] = useState<PageTab>('daily');
  const [date, setDate] = useState(todayIST);
  const [togglingSetting, setTogglingSetting] = useState(false);

  // Export modal state
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [exportStart, setExportStart] = useState(`${todayIST.slice(0, 7)}-01`);
  const [exportEnd, setExportEnd] = useState(todayIST);
  const [exporting, setExporting] = useState(false);

  // Location modal state
  const [locModalOpen, setLocModalOpen] = useState(false);
  const [editingLoc, setEditingLoc] = useState<AttendanceLocation | null>(null);
  const [locName, setLocName] = useState('');
  const [locLat, setLocLat] = useState('');
  const [locLng, setLocLng] = useState('');
  const [locRadius, setLocRadius] = useState('150');
  const [locActive, setLocActive] = useState(true);
  const [capturingGps, setCapturingGps] = useState(false);
  const [savingLoc, setSavingLoc] = useState(false);
  const [deleteLocTarget, setDeleteLocTarget] = useState<AttendanceLocation | null>(null);
  const [deletingLoc, setDeletingLoc] = useState(false);

  // Per-teacher WFH state
  const [wfhSearch, setWfhSearch] = useState('');
  const [selectedWfhIds, setSelectedWfhIds] = useState<string[]>([]);
  const [updatingWfh, setUpdatingWfh] = useState(false);

  // Admin mark / adjust / delete attendance state
  const [attModalTarget, setAttModalTarget] = useState<{
    row: AdminTeacherAttendanceRow;
    record: TeacherAttendanceRecord | null;
  } | null>(null);
  const [attMode, setAttMode] = useState<AttendanceMode>('CAMPUS');
  const [attInTime, setAttInTime] = useState('');
  const [attOutTime, setAttOutTime] = useState('');
  const [attLocationId, setAttLocationId] = useState('');
  const [attNote, setAttNote] = useState('');
  const [savingAtt, setSavingAtt] = useState(false);
  const [deleteAttTarget, setDeleteAttTarget] = useState<AdminTeacherAttendanceRow | null>(null);
  const [deletingAtt, setDeletingAtt] = useState(false);

  const modulesQuery = useModuleSettings();
  const attendanceEnabled = modulesQuery.data?.attendanceEnabled ?? true;
  const allowWfh = modulesQuery.data?.allowWfh ?? true;

  const dailyQuery = useQuery({
    queryKey: queryKeys.adminAttendance(date),
    queryFn: () => api.getAdminAttendance(date),
  });

  const locationsQuery = useQuery({
    queryKey: queryKeys.adminAttendanceLocations,
    queryFn: () => api.getAttendanceLocations(),
  });

  const wfhPermsQuery = useQuery({
    queryKey: queryKeys.adminWfhPermissions,
    queryFn: () => api.getTeacherWfhPermissions(),
  });

  const handleBulkWfhUpdate = async (
    scope: 'selected' | 'all',
    nextAllowWfh: boolean,
    explicitIds?: string[]
  ) => {
    const teacherIds = explicitIds ?? selectedWfhIds;
    if (scope === 'selected' && teacherIds.length === 0) return;
    setUpdatingWfh(true);
    try {
      const res = await api.updateTeacherWfhPermissions({
        scope,
        teacherIds: scope === 'selected' ? teacherIds : undefined,
        allowWfh: nextAllowWfh,
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminWfhPermissions });
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      if (!explicitIds) setSelectedWfhIds([]);
      showToast(
        `${nextAllowWfh ? 'Enabled' : 'Disabled'} WFH for ${res.updatedCount} teacher${
          res.updatedCount === 1 ? '' : 's'
        }.`
      );
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update WFH permissions.', 'error');
    } finally {
      setUpdatingWfh(false);
    }
  };

  const handleToggleSetting = async (
    key: 'attendanceEnabled' | 'allowWfh',
    value: boolean
  ) => {
    setTogglingSetting(true);
    try {
      await api.updateModuleSettings({ [key]: value });
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(
        key === 'attendanceEnabled'
          ? `Teacher attendance module ${value ? 'enabled' : 'disabled'}.`
          : `Work From Home (WFH) ${value ? 'allowed' : 'disabled'}.`
      );
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update setting.', 'error');
    } finally {
      setTogglingSetting(false);
    }
  };

  const openNewLocation = () => {
    setEditingLoc(null);
    setLocName('');
    setLocLat('');
    setLocLng('');
    setLocRadius('150');
    setLocActive(true);
    setLocModalOpen(true);
  };

  const openEditLocation = (loc: AttendanceLocation) => {
    setEditingLoc(loc);
    setLocName(loc.name);
    setLocLat(String(loc.latitude));
    setLocLng(String(loc.longitude));
    setLocRadius(String(loc.radiusMeters));
    setLocActive(loc.isActive);
    setLocModalOpen(true);
  };

  const handleUseCurrentGps = () => {
    if (!navigator.geolocation) {
      showToast('GPS is not supported on this device/browser.', 'error');
      return;
    }
    setCapturingGps(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocLat(pos.coords.latitude.toFixed(6));
        setLocLng(pos.coords.longitude.toFixed(6));
        setCapturingGps(false);
        showToast('Captured current GPS coordinates.');
      },
      (err) => {
        setCapturingGps(false);
        showToast(err.message || 'Unable to capture GPS coordinates.', 'error');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  };

  const handlePasteCoords = (raw: string) => {
    const match = raw.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (match) {
      setLocLat(match[1]);
      setLocLng(match[2]);
    }
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const lat = Number(locLat);
    const lng = Number(locLng);
    const radius = Number(locRadius);
    if (!locName.trim()) {
      showToast('Location name is required.', 'error');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      showToast('Enter a valid latitude (-90 to 90).', 'error');
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      showToast('Enter a valid longitude (-180 to 180).', 'error');
      return;
    }
    if (!Number.isInteger(radius) || radius < 20 || radius > 5000) {
      showToast('Radius must be between 20 and 5000 meters.', 'error');
      return;
    }

    setSavingLoc(true);
    try {
      if (editingLoc) {
        await api.updateAttendanceLocation(editingLoc.id, {
          name: locName.trim(),
          latitude: lat,
          longitude: lng,
          radiusMeters: radius,
          isActive: locActive,
        });
        showToast('Location updated.');
      } else {
        await api.createAttendanceLocation({
          name: locName.trim(),
          latitude: lat,
          longitude: lng,
          radiusMeters: radius,
          isActive: locActive,
        });
        showToast('Geo-fence location added.');
      }
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      setLocModalOpen(false);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save location.', 'error');
    } finally {
      setSavingLoc(false);
    }
  };

  const handleToggleLocActive = async (loc: AttendanceLocation) => {
    try {
      await api.updateAttendanceLocation(loc.id, { isActive: !loc.isActive });
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      showToast(`${loc.name} ${loc.isActive ? 'paused' : 'activated'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update location.', 'error');
    }
  };

  const handleDeleteLocation = async () => {
    if (!deleteLocTarget) return;
    setDeletingLoc(true);
    try {
      await api.deleteAttendanceLocation(deleteLocTarget.id);
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast('Geo-fence location removed.');
      setDeleteLocTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete location.', 'error');
    } finally {
      setDeletingLoc(false);
    }
  };

  const daily = dailyQuery.data;
  const locations = locationsQuery.data?.items ?? [];
  const wfhTeachers = wfhPermsQuery.data?.items ?? [];
  const filteredWfhTeachers = wfhTeachers.filter((t) => {
    const q = wfhSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      t.phone.includes(q) ||
      (t.roleLabelName ?? '').toLowerCase().includes(q)
    );
  });
  const filteredWfhIds = filteredWfhTeachers.map((t) => t.teacherId);
  const allFilteredWfhSelected =
    filteredWfhIds.length > 0 && filteredWfhIds.every((id) => selectedWfhIds.includes(id));

  const toggleWfhSelect = (teacherId: string) => {
    setSelectedWfhIds((prev) =>
      prev.includes(teacherId) ? prev.filter((id) => id !== teacherId) : [...prev, teacherId]
    );
  };

  const handleExportRange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!exportStart || !exportEnd) {
      showToast('Select both start and end dates.', 'error');
      return;
    }
    if (exportEnd < exportStart) {
      showToast('End date cannot be earlier than start date.', 'error');
      return;
    }
    setExporting(true);
    try {
      const res = await api.exportAdminAttendance(exportStart, exportEnd);
      await exportAttendanceRangeToExcel(res);
      showToast(`Exported attendance (${exportStart} to ${exportEnd}).`);
      setExportModalOpen(false);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const openAttModal = (row: AdminTeacherAttendanceRow) => {
    const rec = row.record;
    setAttModalTarget({ row, record: rec });
    if (rec) {
      setAttMode(rec.mode);
      setAttInTime(toISTTimeInput(rec.punchInAt));
      setAttOutTime(toISTTimeInput(rec.punchOutAt));
      setAttLocationId(rec.punchInLocationId ?? '');
      setAttNote(rec.wfhNote ?? '');
    } else {
      setAttMode('CAMPUS');
      setAttInTime(toISTTimeInput(new Date().toISOString()) || '09:00');
      setAttOutTime('');
      setAttLocationId(locations.find((l) => l.isActive)?.id ?? '');
      setAttNote('');
    }
  };

  const handleSaveAtt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!attModalTarget) return;
    if (!attInTime) {
      showToast('Punch In time is required.', 'error');
      return;
    }
    if (attOutTime && attOutTime < attInTime) {
      showToast('Punch Out time cannot be earlier than Punch In time.', 'error');
      return;
    }
    setSavingAtt(true);
    try {
      if (attModalTarget.record) {
        await api.adminAdjustAttendance(attModalTarget.record.id, {
          mode: attMode,
          punchInTime: attInTime,
          punchOutTime: attOutTime || null,
          locationId: attMode === 'CAMPUS' ? attLocationId || null : null,
          note: attNote.trim() || null,
        });
        showToast(`Updated attendance for ${attModalTarget.row.name}.`);
      } else {
        await api.adminMarkAttendance({
          teacherId: attModalTarget.row.teacherId,
          attendanceDate: date,
          mode: attMode,
          punchInTime: attInTime,
          punchOutTime: attOutTime || null,
          locationId: attMode === 'CAMPUS' ? attLocationId || null : null,
          note: attNote.trim() || null,
        });
        showToast(`Marked attendance for ${attModalTarget.row.name}.`);
      }
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      setAttModalTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to save attendance.', 'error');
    } finally {
      setSavingAtt(false);
    }
  };

  const handleDeleteAtt = async () => {
    if (!deleteAttTarget?.record) return;
    setDeletingAtt(true);
    try {
      await api.adminDeleteAttendance(deleteAttTarget.record.id);
      void queryClient.invalidateQueries({ queryKey: ['attendance'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(`Deleted attendance punch for ${deleteAttTarget.name}.`, 'info');
      setDeleteAttTarget(null);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to delete punch.', 'error');
    } finally {
      setDeletingAtt(false);
    }
  };

  return (
    <AppShell
      title="Teacher Attendance"
      subtitle="Geo-fence locations, WFH & daily punch logs"
      showBack
      backTo="/admin"
      headerRight={
        <Button
          size="sm"
          variant="outline"
          leftIcon={<Download className="h-4 w-4" />}
          onClick={() => setExportModalOpen(true)}
        >
          Export .xlsx
        </Button>
      }
    >
      <div className="space-y-5">
        {!modulesQuery.isLoading && !attendanceEnabled && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4">
            <div className="flex items-center gap-2.5 text-amber-900">
              <ShieldAlert className="h-5 w-5 shrink-0" />
              <div className="text-xs">
                <p className="font-bold">Teacher Attendance Module is Disabled</p>
                <p>Teachers cannot see or punch attendance until you enable it.</p>
              </div>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={togglingSetting}
              onClick={() => void handleToggleSetting('attendanceEnabled', true)}
            >
              Enable Module
            </Button>
          </div>
        )}

        {/* Tab Bar */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5">
          <button
            type="button"
            onClick={() => setTab('daily')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${
              tab === 'daily' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Daily Attendance
          </button>
          <button
            type="button"
            onClick={() => setTab('geofence')}
            className={`min-h-[40px] rounded-xl text-xs font-semibold transition-colors ${
              tab === 'geofence' ? 'bg-teal-700 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            Geo-Fence &amp; WFH ({locations.filter((l) => l.isActive).length})
          </button>
        </div>

        {/* TAB 1: DAILY ATTENDANCE */}
        {tab === 'daily' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-3.5">
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-teal-700" />
                <span className="text-xs font-semibold text-slate-700">Attendance Date (IST)</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                  aria-label="Filter attendance date"
                  className="min-h-[40px] rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900"
                />
                {daily && (
                  <Button
                    size="sm"
                    variant="outline"
                    leftIcon={<Download className="h-3.5 w-3.5" />}
                    onClick={() => void exportDailyAttendanceToExcel(daily)}
                  >
                    Export Day
                  </Button>
                )}
              </div>
            </div>

            {dailyQuery.isLoading ? (
              <LoadingSkeleton rows={3} />
            ) : dailyQuery.isError ? (
              <ErrorBanner
                message={
                  dailyQuery.error instanceof ApiError
                    ? dailyQuery.error.message
                    : 'Failed to load attendance.'
                }
                onRetry={() => void dailyQuery.refetch()}
              />
            ) : daily ? (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-3.5">
                    <p className="text-xs font-semibold text-emerald-800">On Campus</p>
                    <p className="mt-1 text-2xl font-bold text-emerald-900 tabular-nums">
                      {daily.summary.campusCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-3.5">
                    <p className="text-xs font-semibold text-teal-800">Work From Home</p>
                    <p className="mt-1 text-2xl font-bold text-teal-900 tabular-nums">
                      {daily.summary.wfhCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-3.5">
                    <p className="text-xs font-semibold text-amber-800">On Leave</p>
                    <p className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
                      {daily.summary.onLeaveCount}
                    </p>
                  </div>
                  <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
                    <p className="text-xs font-medium text-slate-500">Not Punched</p>
                    <p className="mt-1 text-2xl font-bold text-slate-900 tabular-nums">
                      {daily.summary.absentCount}
                    </p>
                  </div>
                </div>

                {daily.items.length === 0 ? (
                  <EmptyState title="No teachers found" description="Add teachers to track attendance." />
                ) : (
                  <div className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                    {daily.items.map((row) => (
                      <div
                        key={row.teacherId}
                        className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-bold text-slate-900">{row.name}</p>
                            {row.record ? (
                              <Badge tone={row.record.mode === 'CAMPUS' ? 'emerald' : 'teal'}>
                                {row.record.mode === 'CAMPUS' ? 'Campus' : 'WFH'}
                              </Badge>
                            ) : row.onApprovedLeave ? (
                              <Badge tone="amber">Approved Leave</Badge>
                            ) : (
                              <Badge tone="slate">Not Punched</Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            {row.roleLabelName || 'Faculty'} · {row.phone}
                          </p>
                          {row.record && (
                            <p className="text-xs text-slate-600">
                              In: {formatISTShort(row.record.punchInAt)}
                              {row.record.mode === 'CAMPUS' && row.record.punchInLocationName
                                ? ` (${row.record.punchInLocationName}${
                                    row.record.punchInDistanceM !== null
                                      ? ` · ${row.record.punchInDistanceM}m`
                                      : ''
                                  })`
                                : ''}
                              {row.record.punchOutAt
                                ? ` · Out: ${formatISTShort(row.record.punchOutAt)}${
                                    row.record.mode === 'CAMPUS' && row.record.punchOutLocationName
                                      ? ` (${row.record.punchOutLocationName})`
                                      : ''
                                  }`
                                : ''}
                            </p>
                          )}
                          {row.record?.wfhNote && (
                            <p className="text-xs text-slate-500">
                              Note: {row.record.wfhNote}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          {row.record ? (
                            <>
                              <Button
                                size="sm"
                                variant="outline"
                                leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                                onClick={() => openAttModal(row)}
                              >
                                Adjust
                              </Button>
                              <Button
                                size="sm"
                                variant="danger"
                                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                                onClick={() => setDeleteAttTarget(row)}
                              >
                                Delete
                              </Button>
                            </>
                          ) : (
                            <Button
                              size="sm"
                              variant="outline"
                              leftIcon={<Clock className="h-3.5 w-3.5" />}
                              onClick={() => openAttModal(row)}
                            >
                              Mark Punch
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}

        {/* TAB 2: GEO-FENCE & WFH SETTINGS */}
        {tab === 'geofence' && (
          <div className="space-y-4">
            {/* Allow WFH Card */}
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Home className="h-5 w-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-900">Allow Work From Home (WFH)</p>
                  <p className="text-xs text-slate-500">
                    When enabled, teachers can punch in as WFH even when outside campus geo-fences.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={allowWfh}
                disabled={togglingSetting}
                onClick={() => void handleToggleSetting('allowWfh', !allowWfh)}
                className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                  allowWfh ? 'bg-teal-700' : 'bg-slate-300'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 transform rounded-full bg-white transition-transform ${
                    allowWfh ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {/* Geo-Fence Locations Header */}
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Campus Geo-Fence Locations
                </h2>
                <p className="text-xs text-slate-500">
                  Teachers can punch in if they are inside any active location below (2–3+ supported).
                </p>
              </div>
              <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openNewLocation}>
                Add Location
              </Button>
            </div>

            {locationsQuery.isLoading ? (
              <LoadingSkeleton rows={2} />
            ) : locations.length === 0 ? (
              <EmptyState
                icon={<MapPin className="h-6 w-6" />}
                title="No geo-fence locations yet"
                description="Add 1 or more campus/hospital coordinates so teachers can punch campus attendance."
                action={
                  <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={openNewLocation}>
                    Add First Location
                  </Button>
                }
              />
            ) : (
              <div className="space-y-2.5">
                {locations.map((loc) => (
                  <div
                    key={loc.id}
                    className="flex flex-col justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">{loc.name}</p>
                        <Badge tone={loc.isActive ? 'emerald' : 'slate'}>
                          {loc.isActive ? 'Active' : 'Paused'}
                        </Badge>
                        <Badge tone="teal">{loc.radiusMeters}m radius</Badge>
                      </div>
                      <p className="text-xs text-slate-500 tabular-nums">
                        {loc.latitude.toFixed(6)}, {loc.longitude.toFixed(6)}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleToggleLocActive(loc)}
                      >
                        {loc.isActive ? 'Pause' : 'Activate'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        leftIcon={<Edit3 className="h-3.5 w-3.5" />}
                        onClick={() => openEditLocation(loc)}
                      >
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                        onClick={() => setDeleteLocTarget(loc)}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Per-Teacher WFH Permissions & Bulk Set / Reset */}
            <div className="space-y-3 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Per-Teacher WFH Permissions (
                    {wfhTeachers.filter((t) => t.allowWfh).length}/{wfhTeachers.length} allowed)
                  </h2>
                  <p className="text-xs text-slate-500">
                    Select multiple teachers to enable/disable WFH in one go, or reset all.
                  </p>
                </div>
                {wfhTeachers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={updatingWfh}
                      onClick={() => void handleBulkWfhUpdate('all', true)}
                    >
                      Allow All
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={updatingWfh}
                      onClick={() => void handleBulkWfhUpdate('all', false)}
                    >
                      Disable All
                    </Button>
                  </div>
                )}
              </div>

              {!allowWfh && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  Global WFH switch above is currently <strong>OFF</strong>, so WFH is disabled for
                  all teachers until you turn the global switch back on.
                </div>
              )}

              {wfhPermsQuery.isLoading ? (
                <LoadingSkeleton rows={2} />
              ) : wfhTeachers.length === 0 ? (
                <EmptyState
                  title="No active teachers"
                  description="Add teachers first to manage WFH permissions."
                />
              ) : (
                <div className="space-y-2.5 rounded-2xl border border-slate-200 bg-white p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <input
                      type="search"
                      value={wfhSearch}
                      onChange={(e) => setWfhSearch(e.target.value)}
                      placeholder="Filter teachers by name, role, or phone..."
                      className="min-h-[40px] flex-1 min-w-[180px] rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                    />
                    <div className="flex flex-wrap items-center gap-1.5">
                      {filteredWfhIds.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedWfhIds(allFilteredWfhSelected ? [] : filteredWfhIds)
                          }
                          className="min-h-[36px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                        >
                          {allFilteredWfhSelected ? 'Clear Selection' : 'Select All'}
                        </button>
                      )}
                      {selectedWfhIds.length > 0 && (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            loading={updatingWfh}
                            onClick={() => void handleBulkWfhUpdate('selected', true)}
                          >
                            Enable WFH ({selectedWfhIds.length})
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            loading={updatingWfh}
                            onClick={() => void handleBulkWfhUpdate('selected', false)}
                          >
                            Disable WFH ({selectedWfhIds.length})
                          </Button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-slate-100 rounded-xl border border-slate-100">
                    {filteredWfhTeachers.length === 0 ? (
                      <p className="p-4 text-center text-xs text-slate-500">
                        No teachers match your search.
                      </p>
                    ) : (
                      filteredWfhTeachers.map((t) => {
                        const checked = selectedWfhIds.includes(t.teacherId);
                        return (
                          <div
                            key={t.teacherId}
                            className={`flex items-center justify-between gap-3 px-3 py-2.5 ${
                              checked ? 'bg-teal-50/40' : ''
                            }`}
                          >
                            <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleWfhSelect(t.teacherId)}
                                className="h-4 w-4 shrink-0 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                              />
                              <div className="min-w-0">
                                <p className="truncate text-sm font-semibold text-slate-900">
                                  {t.name}
                                </p>
                                <p className="truncate text-xs text-slate-500">
                                  {t.roleLabelName || 'Faculty'} · {t.phone}
                                </p>
                              </div>
                            </label>

                            <div className="flex shrink-0 items-center gap-2">
                              <Badge tone={t.allowWfh ? 'emerald' : 'slate'}>
                                {t.allowWfh ? 'WFH Allowed' : 'Campus Only'}
                              </Badge>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={t.allowWfh}
                                aria-label={`Toggle WFH for ${t.name}`}
                                disabled={updatingWfh}
                                onClick={() =>
                                  void handleBulkWfhUpdate('selected', !t.allowWfh, [t.teacherId])
                                }
                                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                                  t.allowWfh ? 'bg-teal-700' : 'bg-slate-300'
                                }`}
                              >
                                <span
                                  className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white transition-transform ${
                                    t.allowWfh ? 'translate-x-5.5' : 'translate-x-1'
                                  }`}
                                />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Location Modal */}
      <Modal
        open={locModalOpen}
        onClose={() => setLocModalOpen(false)}
        title={editingLoc ? 'Edit Geo-Fence Location' : 'Add Geo-Fence Location'}
        subtitle="Teachers within this radius can punch campus attendance"
      >
        <form onSubmit={(e) => void handleSaveLocation(e)} className="space-y-4">
          <Input
            label="Location Name"
            required
            maxLength={80}
            value={locName}
            onChange={(e) => setLocName(e.target.value)}
            placeholder="e.g., Main Campus or Hospital Block"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-teal-200 bg-teal-50/70 p-3">
            <span className="text-xs font-medium text-teal-900">
              Standing at this campus? Capture GPS automatically:
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              loading={capturingGps}
              leftIcon={<LocateFixed className="h-4 w-4" />}
              onClick={handleUseCurrentGps}
            >
              Use My Current GPS
            </Button>
          </div>

          <Input
            label="Quick Paste from Google Maps (Optional)"
            placeholder="Paste e.g. 12.9915, 77.5521"
            onChange={(e) => handlePasteCoords(e.target.value)}
            hint="Copy coordinates from Google Maps and paste here to auto-fill Lat & Lng."
          />

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              label="Latitude"
              type="number"
              step="any"
              required
              value={locLat}
              onChange={(e) => setLocLat(e.target.value)}
              placeholder="12.991500"
            />
            <Input
              label="Longitude"
              type="number"
              step="any"
              required
              value={locLng}
              onChange={(e) => setLocLng(e.target.value)}
              placeholder="77.552100"
            />
          </div>

          <Input
            label="Allowed Radius (meters)"
            type="number"
            min={20}
            max={5000}
            required
            value={locRadius}
            onChange={(e) => setLocRadius(e.target.value)}
            hint="Recommended: 100m – 300m (min 20m, max 5000m)"
          />

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={locActive}
              onChange={(e) => setLocActive(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
            />
            <span>Location is active</span>
          </label>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setLocModalOpen(false)}
              disabled={savingLoc}
            >
              Cancel
            </Button>
            <Button type="submit" loading={savingLoc}>
              {editingLoc ? 'Save Changes' : 'Add Location'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={deleteLocTarget !== null}
        onClose={() => setDeleteLocTarget(null)}
        onConfirm={() => void handleDeleteLocation()}
        title="Delete Geo-Fence Location"
        description={
          deleteLocTarget
            ? `Remove "${deleteLocTarget.name}" from allowed campus locations? Past attendance logs will keep the location name.`
            : ''
        }
        confirmLabel="Delete Location"
        loading={deletingLoc}
      />

      {/* Export Attendance Date Range Modal */}
      <Modal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Export Attendance (.xlsx)"
        subtitle="Includes per-teacher summary & daily punch-in/out logs"
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleExportRange(e)} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="att-export-start" className="mb-1 block text-sm font-medium text-slate-700">
                Start Date <span className="text-rose-600">*</span>
              </label>
              <input
                id="att-export-start"
                type="date"
                required
                value={exportStart}
                onChange={(e) => {
                  const val = e.target.value;
                  setExportStart(val);
                  if (exportEnd < val) setExportEnd(val);
                }}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>
            <div>
              <label htmlFor="att-export-end" className="mb-1 block text-sm font-medium text-slate-700">
                End Date <span className="text-rose-600">*</span>
              </label>
              <input
                id="att-export-end"
                type="date"
                required
                min={exportStart}
                value={exportEnd}
                onChange={(e) => setExportEnd(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
              />
            </div>
          </div>

          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setExportModalOpen(false)}
              disabled={exporting}
            >
              Cancel
            </Button>
            <Button type="submit" loading={exporting} leftIcon={<Download className="h-4 w-4" />}>
              Download .xlsx
            </Button>
          </div>
        </form>
      </Modal>

      {/* Mark / Adjust Teacher Attendance Modal */}
      <Modal
        open={attModalTarget !== null}
        onClose={() => setAttModalTarget(null)}
        title={attModalTarget?.record ? 'Adjust Teacher Attendance' : 'Mark Attendance for Teacher'}
        subtitle={
          attModalTarget ? `${attModalTarget.row.name} · ${date} (IST)` : undefined
        }
        maxWidthClass="max-w-md"
      >
        {attModalTarget && (
          <form onSubmit={(e) => void handleSaveAtt(e)} className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAttMode('CAMPUS')}
                className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                  attMode === 'CAMPUS'
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <MapPin className="h-4 w-4" />
                Campus
              </button>
              <button
                type="button"
                onClick={() => setAttMode('WFH')}
                className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border text-xs font-semibold transition-colors ${
                  attMode === 'WFH'
                    ? 'border-teal-700 bg-teal-50 text-teal-800'
                    : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                }`}
              >
                <Home className="h-4 w-4" />
                WFH
              </button>
            </div>

            {attMode === 'CAMPUS' && locations.length > 0 && (
              <div>
                <label htmlFor="admin-att-loc" className="mb-1 block text-sm font-medium text-slate-700">
                  Campus Location (Optional)
                </label>
                <select
                  id="admin-att-loc"
                  value={attLocationId}
                  onChange={(e) => setAttLocationId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                >
                  <option value="">Campus (Marked/Adjusted by Admin)</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="admin-att-in" className="mb-1 block text-sm font-medium text-slate-700">
                  Punch In Time (IST) <span className="text-rose-600">*</span>
                </label>
                <input
                  id="admin-att-in"
                  type="time"
                  required
                  value={attInTime}
                  onChange={(e) => setAttInTime(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label htmlFor="admin-att-out" className="block text-sm font-medium text-slate-700">
                    Punch Out (IST)
                  </label>
                  {attOutTime && (
                    <button
                      type="button"
                      onClick={() => setAttOutTime('')}
                      className="text-xs font-semibold text-teal-700 hover:underline"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <input
                  id="admin-att-out"
                  type="time"
                  value={attOutTime}
                  onChange={(e) => setAttOutTime(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-100"
                />
              </div>
            </div>

            <Input
              label="Note (Optional)"
              maxLength={250}
              value={attNote}
              onChange={(e) => setAttNote(e.target.value)}
              placeholder="e.g., GPS issue / marked by admin"
            />

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                type="button"
                variant="outline"
                onClick={() => setAttModalTarget(null)}
                disabled={savingAtt}
              >
                Cancel
              </Button>
              <Button type="submit" loading={savingAtt}>
                {attModalTarget.record ? 'Save Changes' : 'Save Attendance'}
              </Button>
            </div>
          </form>
        )}
      </Modal>

      <ConfirmDialog
        open={deleteAttTarget !== null}
        onClose={() => setDeleteAttTarget(null)}
        onConfirm={() => void handleDeleteAtt()}
        title="Delete Attendance Punch"
        description={
          deleteAttTarget
            ? `Delete ${deleteAttTarget.name}'s attendance punch for ${date}? They will be marked as Not Punched and can punch again if needed.`
            : ''
        }
        confirmLabel="Delete Punch"
        loading={deletingAtt}
      />
    </AppShell>
  );
}
