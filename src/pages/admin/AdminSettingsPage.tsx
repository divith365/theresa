import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, CalendarOff, ChevronRight, Home, MapPin, Settings } from 'lucide-react';
import { api, ApiError } from '../../api/client';
import { queryKeys, useModuleSettings } from '../../api/hooks';
import { AppShell } from '../../components/layout/AppShell';
import { Badge } from '../../components/ui/Badge';
import { ErrorBanner, LoadingSkeleton } from '../../components/ui/States';
import { useToast } from '../../context/ToastContext';
import type { ModuleSettings } from '../../types';

type ToggleKey = keyof ModuleSettings;

interface ModuleCardConfig {
  key: ToggleKey;
  title: string;
  enabledText: string;
  disabledText: string;
  description: string;
  icon: typeof MapPin;
  iconBgClass: string;
  managePath?: string;
  manageLabel?: string;
}

const MODULE_CONTROLS: ModuleCardConfig[] = [
  {
    key: 'attendanceEnabled',
    title: 'Teacher Attendance',
    enabledText: 'Enabled',
    disabledText: 'Disabled',
    description:
      'Geo-fence campus punch-in/out, work-from-home attendance, daily logs, and Excel exports.',
    icon: MapPin,
    iconBgClass: 'bg-emerald-50 text-emerald-700',
    managePath: '/admin/attendance',
    manageLabel: 'Manage Locations & Logs',
  },
  {
    key: 'leaveEnabled',
    title: 'Teacher Leave & Holidays',
    enabledText: 'Enabled',
    disabledText: 'Disabled',
    description:
      'Leave applications, admin approvals, annual allocations, weekly off days, and yearly holiday list.',
    icon: CalendarOff,
    iconBgClass: 'bg-teal-50 text-teal-700',
    managePath: '/admin/leaves',
    manageLabel: 'Manage Leaves & Holidays',
  },
  {
    key: 'notificationsEnabled',
    title: 'Notifications & Notices',
    enabledText: 'Enabled',
    disabledText: 'Disabled',
    description:
      'College notice board, dashboard notification bell, unread badges, and device push notifications.',
    icon: Bell,
    iconBgClass: 'bg-amber-50 text-amber-700',
    managePath: '/notices',
    manageLabel: 'Open Notice Board',
  },
];

export function AdminSettingsPage() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const queryClient = useQueryClient();
  const modulesQuery = useModuleSettings();
  const [updatingKey, setUpdatingKey] = useState<ToggleKey | null>(null);

  const settings: ModuleSettings = modulesQuery.data ?? {
    attendanceEnabled: true,
    leaveEnabled: true,
    allowWfh: true,
    notificationsEnabled: true,
  };

  const handleToggle = async (key: ToggleKey, nextVal: boolean, label: string) => {
    setUpdatingKey(key);
    try {
      await api.updateModuleSettings({ [key]: nextVal });
      void queryClient.invalidateQueries({ queryKey: queryKeys.moduleSettings });
      void queryClient.invalidateQueries({ queryKey: queryKeys.unreadNoticeCount });
      void queryClient.invalidateQueries({ queryKey: queryKeys.adminActionLogs });
      showToast(`${label} ${nextVal ? 'enabled' : 'disabled'}.`);
    } catch (err) {
      showToast(err instanceof ApiError ? err.message : 'Failed to update setting.', 'error');
    } finally {
      setUpdatingKey(null);
    }
  };

  return (
    <AppShell
      title="Portal Settings"
      subtitle="Enable or disable modules & notifications"
      showBack
      backTo="/admin"
    >
      <div className="space-y-5">
        {modulesQuery.isLoading ? (
          <LoadingSkeleton rows={3} />
        ) : modulesQuery.isError ? (
          <ErrorBanner
            message={
              modulesQuery.error instanceof ApiError
                ? modulesQuery.error.message
                : 'Failed to load portal settings.'
            }
            onRetry={() => void modulesQuery.refetch()}
          />
        ) : (
          <>
            <section className="space-y-2.5">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-teal-700" />
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Module &amp; Feature Controls
                </h2>
              </div>

              <div className="space-y-3">
                {MODULE_CONTROLS.map((item) => {
                  const Icon = item.icon;
                  const enabled = settings[item.key];
                  return (
                    <div
                      key={item.key}
                      className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div
                            className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${item.iconBgClass}`}
                          >
                            <Icon className="h-5 w-5" />
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm font-bold text-slate-900">{item.title}</p>
                              <Badge tone={enabled ? 'emerald' : 'slate'}>
                                {enabled ? item.enabledText : item.disabledText}
                              </Badge>
                            </div>
                            <p className="mt-1 text-xs leading-relaxed text-slate-500">
                              {item.description}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          role="switch"
                          aria-checked={enabled}
                          aria-label={`Toggle ${item.title}`}
                          disabled={updatingKey === item.key}
                          onClick={() => void handleToggle(item.key, !enabled, item.title)}
                          className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 disabled:opacity-50 ${
                            enabled ? 'bg-teal-700' : 'bg-slate-300'
                          }`}
                        >
                          <span
                            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                              enabled ? 'translate-x-6' : 'translate-x-1'
                            }`}
                          />
                        </button>
                      </div>

                      {enabled && item.managePath && item.manageLabel && (
                        <div className="border-t border-slate-100 pt-2.5">
                          <button
                            type="button"
                            onClick={() => navigate(item.managePath!)}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:underline"
                          >
                            <span>{item.manageLabel}</span>
                            <ChevronRight className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Secondary Attendance Policy */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Attendance Policies
              </h2>

              <div className="rounded-2xl border border-slate-200 bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700">
                      <Home className="h-5 w-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-bold text-slate-900">
                          Work From Home (WFH) Global Switch
                        </p>
                        <Badge tone={settings.allowWfh ? 'emerald' : 'slate'}>
                          {settings.allowWfh ? 'Allowed' : 'Blocked'}
                        </Badge>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        Allow approved teachers to punch attendance from home when Attendance is
                        enabled. Individual teacher WFH permissions can be managed in Teacher
                        Attendance.
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={settings.allowWfh}
                    aria-label="Toggle Global Work From Home"
                    disabled={updatingKey === 'allowWfh'}
                    onClick={() =>
                      void handleToggle('allowWfh', !settings.allowWfh, 'Work From Home (WFH)')
                    }
                    className={`relative mt-0.5 inline-flex h-7 w-12 shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 disabled:opacity-50 ${
                      settings.allowWfh ? 'bg-teal-700' : 'bg-slate-300'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                        settings.allowWfh ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </button>
                </div>
              </div>
            </section>
          </>
        )}
      </div>
    </AppShell>
  );
}
