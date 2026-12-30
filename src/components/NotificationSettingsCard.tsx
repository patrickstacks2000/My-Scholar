import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, BellRing, CheckCircle2, Loader2, Smartphone } from 'lucide-react';
import { getSupabaseAccessToken } from '../lib/supabase';
import {
  fetchActivePushDeviceCount,
  getNotificationPermissionState,
  isIosSafariNotInstalled,
  isPushNotificationSupported,
  registerPushSubscription,
  unsubscribeBrowserFromPush,
} from '../lib/pushNotifications';
import { usePermissionRequest } from '../hooks/usePermissionRequest';
import { PermissionExplanationModal } from './PermissionExplanationModal';
import {
  getPermissionBlockedMessage,
  normalizePermissionStatus,
  requestNotificationAccess,
} from '../utils/permissions';

interface NotificationPreferencesState {
  peer_requests_push: boolean;
  messages_push: boolean;
  courses_push: boolean;
  admin_push: boolean;
  push_enabled: boolean;
}

const DEFAULT_PREFS: NotificationPreferencesState = {
  peer_requests_push: true,
  messages_push: true,
  courses_push: true,
  admin_push: true,
  push_enabled: true,
};

export function NotificationSettingsCard() {
  const [prefs, setPrefs] = useState<NotificationPreferencesState>(DEFAULT_PREFS);
  const [activeDeviceCount, setActiveDeviceCount] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const notificationPermission = usePermissionRequest({
    readStatus: () => normalizePermissionStatus(getNotificationPermissionState()),
    request: requestNotificationAccess,
    explainer: {
      title: 'Turn on push alerts?',
      description:
        'My Scholar can notify you about direct messages, course unlocks and payment receipts. In-app alerts in the bell keep working either way.',
      bullets: [
        'You can turn this off again any time from this screen.',
        'Android shows its own permission dialog after you confirm here.',
      ],
      confirmLabel: 'Enable Alerts',
      cancelLabel: 'Not now',
    },
  });
  const permission = notificationPermission.status;
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadPreferences = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const token = await getSupabaseAccessToken();
      if (!token) {
        setLoading(false);
        return;
      }
      const [res, count] = await Promise.all([
        fetch('/api/notifications/preferences', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetchActivePushDeviceCount(token),
      ]);
      setActiveDeviceCount(count);
      if (!res.ok) throw new Error('Unable to load notification preferences.');
      const data = (await res.json()) as {
        preferences?: Partial<
          NotificationPreferencesState & {
            peer_requests?: boolean;
            messages?: boolean;
            courses?: boolean;
            admin_alerts?: boolean;
          }
        >;
      };
      if (data.preferences) {
        const p = data.preferences;
        setPrefs({
          peer_requests_push: (p.peer_requests_push ?? p.peer_requests) !== false,
          messages_push: (p.messages_push ?? p.messages) !== false,
          courses_push: (p.courses_push ?? p.courses) !== false,
          admin_push: (p.admin_push ?? p.admin_alerts) !== false,
          push_enabled: p.push_enabled !== false,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to load preferences.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPreferences();
  }, [loadPreferences]);

  const persistPreferences = async (next: NotificationPreferencesState) => {
    setPrefs(next);
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const token = await getSupabaseAccessToken();
      if (!token) throw new Error('Sign in again to save notification settings.');
      const res = await fetch('/api/notifications/preferences', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          ...next,
          // Keep legacy column aliases aligned on older schemas
          peer_requests: next.peer_requests_push,
          messages: next.messages_push,
          courses: next.courses_push,
          admin_alerts: next.admin_push,
        }),
      });
      if (!res.ok) throw new Error('Unable to save notification settings.');
      setStatusMsg('Notification preferences saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleEnableOrMutePush = async () => {
    setPushBusy(true);
    setStatusMsg(null);
    setErrorMsg(null);
    try {
      const token = await getSupabaseAccessToken();
      if (permission === 'granted') {
        await unsubscribeBrowserFromPush(token);
        setStatusMsg('Push alerts muted on this device.');
      } else {
        const granted = await notificationPermission.requestPermission();
        if (granted !== 'granted') {
          setErrorMsg(
            granted === 'denied'
              ? `${getPermissionBlockedMessage('notifications')} In-app alerts still appear in the bell.`
              : 'Notification permission was not granted.'
          );
          return;
        }
        const res = await registerPushSubscription({ accessToken: token });
        await notificationPermission.refresh();
        if (res.ok) setStatusMsg(res.message);
        else setErrorMsg(res.message);
      }
      if (token) {
        const count = await fetchActivePushDeviceCount(token);
        setActiveDeviceCount(count);
      }
    } finally {
      setPushBusy(false);
    }
  };

  const pushSupported = isPushNotificationSupported();
  const iosNeedsHomeScreen = isIosSafariNotInstalled();

  const toggleItems: Array<{
    key: keyof NotificationPreferencesState;
    label: string;
    description: string;
  }> = [
    {
      key: 'peer_requests_push',
      label: 'Friend & Peer Requests',
      description: 'Push when someone sends or accepts a connection request.',
    },
    {
      key: 'messages_push',
      label: 'Direct Messages',
      description: 'Push when you receive a new direct message.',
    },
    {
      key: 'courses_push',
      label: 'Courses, Payments & Enrollments',
      description: 'Push for subscription activations, course unlocks, quizzes, and certificates.',
    },
    {
      key: 'admin_push',
      label: 'Admin Announcements',
      description: 'Receive official My Scholar updates and scheduled notices.',
    },
    {
      key: 'push_enabled',
      label: 'Allow Push Notifications',
      description: 'Master toggle for device push delivery across all registered devices.',
    },
  ];

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-slate-900">
            <BellRing className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
            <span>Notification Preferences</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Choose which alerts trigger push delivery. Active registered devices:{' '}
            <span className="font-semibold text-slate-900 tabular-nums" data-testid="active-push-device-count">
              {activeDeviceCount}
            </span>
          </p>
        </div>
        {pushSupported && !iosNeedsHomeScreen && (
          <button
            type="button"
            disabled={pushBusy || permission === 'denied'}
            onClick={() => void handleEnableOrMutePush()}
            className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
              permission === 'granted'
                ? 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                : 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
            }`}
          >
            {pushBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />}
            <span>
              {permission === 'granted'
                ? 'Mute This Device'
                : permission === 'denied'
                  ? 'Blocked in Settings'
                  : 'Enable Push on This Device'}
            </span>
          </button>
        )}
      </div>

      {iosNeedsHomeScreen && (
        <div className="flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2.5 text-xs text-slate-800">
          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
          <span>
            On iPhone Safari, tap <strong>Share → Add to Home Screen</strong> to install My Scholar and enable push notifications (iOS 16.4+).
          </span>
        </div>
      )}

      {permission === 'denied' && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-950"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span>
            {getPermissionBlockedMessage('notifications')} In-app alerts still appear in the bell —
            see <strong>Settings → Permissions &amp; Privacy</strong> for the full guide.
          </span>
        </div>
      )}

      {errorMsg && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div role="status" className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{statusMsg}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 py-4 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading preferences…
        </div>
      ) : (
        <div className="divide-y divide-slate-100">
          {toggleItems.map((item) => (
            <label
              key={item.key}
              className="flex min-h-[52px] cursor-pointer items-center justify-between gap-4 py-3"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">{item.label}</p>
                <p className="text-xs text-slate-500">{item.description}</p>
              </div>
              <input
                type="checkbox"
                checked={prefs[item.key]}
                disabled={saving}
                onChange={(e) => {
                  const next = { ...prefs, [item.key]: e.target.checked };
                  void persistPreferences(next);
                }}
                className="h-5 w-5 shrink-0 rounded border-slate-300 text-[#1E3A5F] focus:ring-[#1E3A5F]"
              />
            </label>
          ))}
        </div>
      )}

      <PermissionExplanationModal
        open={notificationPermission.explanationOpen}
        explainer={notificationPermission.explainer}
        pending={notificationPermission.pending}
        onConfirm={() => void notificationPermission.confirmExplanation()}
        onCancel={notificationPermission.cancelExplanation}
      />
    </section>
  );
}
