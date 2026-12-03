import { useEffect, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { isNotificationsEnabledForRole, useModuleSettings } from '../../api/hooks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  disablePushNotifications,
  enablePushNotifications,
  getActivePushSubscription,
  getNotificationPermission,
  isIosDevice,
  isPushSupported,
  isStandalonePwa,
} from '../../utils/push';
import { Badge } from '../ui/Badge';

export function PushSettingsCard() {
  const { session } = useAuth();
  const { showToast } = useToast();
  const modulesQuery = useModuleSettings();
  const notificationsEnabled = isNotificationsEnabledForRole(
    modulesQuery.data,
    session?.userType
  );

  const [supported] = useState(() => isPushSupported());
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(() =>
    getNotificationPermission()
  );
  const [isSubscribed, setIsSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  const needsIosInstall = isIosDevice() && !isStandalonePwa();

  useEffect(() => {
    if (!supported) return;
    void getActivePushSubscription()
      .then((sub) => setIsSubscribed(Boolean(sub)))
      .catch(() => setIsSubscribed(false));
  }, [supported]);

  const handleToggle = async () => {
    if (busy || !notificationsEnabled) return;
    setBusy(true);
    try {
      if (isSubscribed) {
        await disablePushNotifications();
        setIsSubscribed(false);
        setPermission(getNotificationPermission());
        showToast('Push notifications turned off for this device.', 'info');
      } else {
        const res = await enablePushNotifications();
        setPermission(getNotificationPermission());
        if (res.status === 'subscribed') {
          setIsSubscribed(true);
          showToast('Push notifications enabled for new notices!');
        } else if (res.status === 'denied') {
          setIsSubscribed(false);
          showToast('Permission blocked by browser. Enable in site settings.', 'error');
        } else {
          showToast('Push notifications are not supported on this browser.', 'info');
        }
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to update notification settings.',
        'error'
      );
    } finally {
      setBusy(false);
    }
  };

  if (!modulesQuery.isLoading && !notificationsEnabled) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-start gap-2.5">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-500">
            <BellOff className="h-4.5 w-4.5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">Push Notifications</h3>
              <Badge tone="slate">Disabled by Admin</Badge>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Notifications and notices are currently turned off by the college admin.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isEnabled = isSubscribed && permission === 'granted';

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div
            className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isEnabled ? 'bg-teal-50 text-teal-700' : 'bg-slate-100 text-slate-500'
            }`}
          >
            {isEnabled ? <Bell className="h-4.5 w-4.5" /> : <BellOff className="h-4.5 w-4.5" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">Push Notifications</h3>
              {isEnabled ? (
                <Badge tone="emerald">Enabled</Badge>
              ) : permission === 'denied' ? (
                <Badge tone="rose">Blocked</Badge>
              ) : (
                <Badge tone="slate">Off</Badge>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Enable notifications on this phone or browser to receive new notice alerts even when the
              app is closed.
            </p>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-label="Enable notifications"
          disabled={busy || !supported || needsIosInstall}
          onClick={() => void handleToggle()}
          className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-teal-500 focus:ring-offset-2 disabled:opacity-50 ${
            isEnabled ? 'bg-teal-700' : 'bg-slate-300'
          }`}
        >
          <span
            className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
              isEnabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {needsIosInstall && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          On iPhone/iPad (iOS 16.4+), push notifications work only after installing the app: tap{' '}
          <span className="font-semibold">Share</span>, then{' '}
          <span className="font-semibold">Add to Home Screen</span>, and open the installed app.
        </p>
      )}

      {!needsIosInstall && !supported && (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          This browser does not support Web Push notifications. Try Chrome, Edge, Firefox, or the
          installed mobile PWA.
        </p>
      )}

      {!needsIosInstall && supported && permission === 'denied' && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
          Notifications are currently blocked in your browser or device settings. Open your
          browser&apos;s site settings (lock icon near the address bar) and set Notifications to{' '}
          <span className="font-semibold">Allow</span>, then tap the switch again.
        </p>
      )}
    </div>
  );
}
