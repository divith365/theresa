import { useEffect, useState } from 'react';
import { BellRing, Share, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import {
  enablePushNotifications,
  getNotificationPermission,
  isIosDevice,
  isPushSupported,
  isStandalonePwa,
  syncExistingPushSubscription,
} from '../../utils/push';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';

const PROMPT_SEEN_PREFIX = 'theresa_push_prompt_seen_v1_';
const IOS_BANNER_DISMISSED_KEY = 'theresa_ios_push_banner_dismissed_v1';

export function PushNotificationPrompt() {
  const { session } = useAuth();
  const { showToast } = useToast();
  const [open, setOpen] = useState(false);
  const [enabling, setEnabling] = useState(false);

  useEffect(() => {
    if (!session) {
      setOpen(false);
      return;
    }

    // If permission was already granted, silently ensure subscription is synced for current user
    if (getNotificationPermission() === 'granted') {
      void syncExistingPushSubscription();
      return;
    }

    // On iOS non-standalone Safari, the iOS helper banner explains Add to Home Screen first
    if (isIosDevice() && !isStandalonePwa()) return;
    if (!isPushSupported()) return;

    const perm = getNotificationPermission();
    if (perm !== 'default') return;

    const seenKey = `${PROMPT_SEEN_PREFIX}${session.userId}`;
    if (localStorage.getItem(seenKey)) return;

    const timer = window.setTimeout(() => setOpen(true), 600);
    return () => window.clearTimeout(timer);
  }, [session]);

  if (!session || !open) return null;

  const markSeen = () => {
    localStorage.setItem(`${PROMPT_SEEN_PREFIX}${session.userId}`, '1');
    setOpen(false);
  };

  const handleAllow = async () => {
    setEnabling(true);
    try {
      const result = await enablePushNotifications();
      localStorage.setItem(`${PROMPT_SEEN_PREFIX}${session.userId}`, '1');
      setOpen(false);
      if (result.status === 'subscribed') {
        showToast('Push notifications enabled for new notices!');
      } else if (result.status === 'denied') {
        showToast('Notifications blocked. You can enable them anytime in Profile.', 'info');
      } else {
        showToast('Push notifications are not supported on this browser.', 'info');
      }
    } catch (err) {
      localStorage.setItem(`${PROMPT_SEEN_PREFIX}${session.userId}`, '1');
      setOpen(false);
      showToast(
        err instanceof Error ? err.message : 'Could not enable push notifications.',
        'error'
      );
    } finally {
      setEnabling(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={markSeen}
      title="Get notified about new notices"
      maxWidthClass="max-w-sm"
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <BellRing className="h-6 w-6" />
          </div>
          <p className="text-sm leading-relaxed text-slate-600">
            Receive instant alerts on your device when faculty or college admin post urgent
            announcements, exam schedules, or circulars—even when the app is closed.
          </p>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" onClick={markSeen} disabled={enabling}>
            Not now
          </Button>
          <Button
            type="button"
            variant="primary"
            loading={enabling}
            leftIcon={<BellRing className="h-4 w-4" />}
            onClick={() => void handleAllow()}
          >
            Allow Notifications
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export function IosInstallBanner() {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(IOS_BANNER_DISMISSED_KEY) === '1';
    } catch {
      return false;
    }
  });

  if (dismissed || !isIosDevice() || isStandalonePwa()) {
    return null;
  }

  return (
    <div className="flex items-center justify-between gap-2 bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900">
      <div className="flex items-center gap-2 min-w-0">
        <Share className="h-4 w-4 shrink-0 text-amber-700" />
        <p className="leading-snug">
          <span className="font-semibold">iPhone/iPad:</span> Tap <span className="font-semibold">Share</span>, then{' '}
          <span className="font-semibold">Add to Home Screen</span> to get notifications.
        </p>
      </div>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(IOS_BANNER_DISMISSED_KEY, '1');
          } catch {
            // ignore
          }
          setDismissed(true);
        }}
        aria-label="Dismiss iPhone install hint"
        className="shrink-0 rounded-lg p-1 text-amber-700 hover:bg-amber-100"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
