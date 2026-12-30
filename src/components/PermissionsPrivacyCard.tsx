import React, { useCallback, useEffect, useState } from 'react';
import { BellRing, ChevronDown, ChevronUp, Mic, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { getNotificationPermissionState } from '../lib/pushNotifications';
import {
  ANDROID_APP_ID,
  ANDROID_APP_NAME,
  getAndroidPermissionSettingsPath,
  getAndroidPermissionSteps,
  getPermissionStatusLabel,
  normalizePermissionStatus,
  readMicrophonePermissionStatus,
  type AppPermissionStatus,
  type PermissionKind,
} from '../utils/permissions';

function StatusPill({ status }: { status: AppPermissionStatus }) {
  const tone =
    status === 'granted'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
      : status === 'denied'
        ? 'border-amber-200 bg-amber-50 text-amber-900'
        : 'border-slate-200 bg-slate-50 text-slate-700';
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${tone}`}
    >
      {getPermissionStatusLabel(status)}
    </span>
  );
}

function GuideList({ kind }: { kind: PermissionKind }) {
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-semibold text-slate-900">
        {kind === 'microphone' ? 'Microphone' : 'Notifications'} · Android Settings
      </p>
      <p className="text-[11px] text-slate-500">{getAndroidPermissionSettingsPath(kind)}</p>
      <ol className="list-decimal space-y-1 pl-4 text-xs text-slate-600">
        {getAndroidPermissionSteps(kind).map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

/**
 * Compact Settings summary of the permissions My Scholar can ask for.
 * Read-only status + Android Settings guidance — never triggers a prompt itself.
 */
export function PermissionsPrivacyCard() {
  const [micStatus, setMicStatus] = useState<AppPermissionStatus>('prompt');
  const [notificationStatus, setNotificationStatus] = useState<AppPermissionStatus>('prompt');
  const [refreshing, setRefreshing] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  const refreshStatuses = useCallback(async () => {
    const [mic, notification] = await Promise.all([
      readMicrophonePermissionStatus(),
      Promise.resolve(normalizePermissionStatus(getNotificationPermissionState())),
    ]);
    setMicStatus(mic);
    setNotificationStatus(notification);
  }, []);

  useEffect(() => {
    void refreshStatuses();
  }, [refreshStatuses]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshStatuses();
    } finally {
      setRefreshing(false);
    }
  };

  const rows: Array<{ kind: PermissionKind; label: string; description: string; status: AppPermissionStatus }> = [
    {
      kind: 'microphone',
      label: 'Microphone',
      description: 'Used only when you tap Start Live Voice or the mic button. Never requested on launch.',
      status: micStatus,
    },
    {
      kind: 'notifications',
      label: 'Notifications',
      description: 'Asked only when you switch on push alerts. In-app alerts always work without it.',
      status: notificationStatus,
    },
  ];

  return (
    <section
      data-testid="permissions-privacy-card"
      className="space-y-4 rounded-xl border border-slate-200 bg-white p-5 shadow-xs sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-base font-semibold text-slate-900">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
            <span>Permissions &amp; Privacy</span>
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            My Scholar asks for each permission only when you use the feature that needs it.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={refreshing}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="divide-y divide-slate-100">
        {rows.map((row) => (
          <div key={row.kind} className="flex items-start justify-between gap-3 py-3">
            <div className="flex min-w-0 items-start gap-2.5">
              {row.kind === 'microphone' ? (
                <Mic className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              ) : (
                <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-900">{row.label}</p>
                <p className="text-xs text-slate-500">{row.description}</p>
              </div>
            </div>
            <StatusPill status={row.status} />
          </div>
        ))}
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-3">
        <p className="flex items-start gap-2 text-xs text-slate-600">
          <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
          <span>
            Uploads (PDFs, images, documents) use the standard device file picker — My Scholar never
            asks for storage permissions. App ID: <span className="font-medium text-slate-800">{ANDROID_APP_ID}</span>
          </span>
        </p>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setGuideOpen((prev) => !prev)}
          aria-expanded={guideOpen}
          className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#1E3A5F] hover:underline"
        >
          {guideOpen ? (
            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span>How to enable in Android Settings</span>
        </button>
        {guideOpen && (
          <div className="mt-2 grid grid-cols-1 gap-4 rounded-lg border border-slate-200 bg-white p-3.5 sm:grid-cols-2">
            <GuideList kind="microphone" />
            <GuideList kind="notifications" />
            <p className="text-[11px] text-slate-500 sm:col-span-2">
              In the installed {ANDROID_APP_NAME} app ({ANDROID_APP_ID}), these settings are managed by
              Android — changing them here takes effect the next time you use the feature.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
