import React, { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { OPERATOR_DETAILS, dispatchOpenLegalDocument } from '../utils/legalDocs';

export function AppInstallGuideCard() {
  const { isInstallable, isInstalled, isIOS, isAndroid, install } = usePWAInstall();
  const [showTroubleshoot, setShowTroubleshoot] = useState(false);
  const [refreshingCache, setRefreshingCache] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);

  const handleRefreshApp = async () => {
    setRefreshingCache(true);
    setRefreshMessage(null);
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update()));
      }
      setRefreshMessage('Checked for updates. Reload the app if a new version was downloaded.');
    } catch {
      setRefreshMessage('Could not check for updates right now. Try again when online.');
    } finally {
      setRefreshingCache(false);
    }
  };

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Smartphone className="h-4.5 w-4.5 text-[#1E3A5F]" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-slate-900">
              Mobile App &amp; Android APK Guide
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            {isInstalled
              ? 'You are running My Scholar in full-screen app mode. Use the controls below to check for updates or troubleshoot the Android APK.'
              : 'Install My Scholar on your home screen for faster access, or use the APK troubleshooting tips below.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isInstalled ? (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Installed</span>
            </span>
          ) : isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#162C49] transition-colors"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Install App</span>
            </button>
          ) : null}

          <button
            type="button"
            disabled={refreshingCache}
            onClick={() => void handleRefreshApp()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${refreshingCache ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Check for Update</span>
          </button>
        </div>
      </div>

      {refreshMessage && (
        <p className="text-xs text-[#1E3A5F] bg-[#1E3A5F]/5 rounded-lg px-3 py-2">
          {refreshMessage}
        </p>
      )}

      {!isInstalled && isIOS && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-700 space-y-1">
          <p className="font-semibold text-slate-900">Install on iPhone or iPad</p>
          <p>
            1. Tap the <strong>Share</strong> button in Safari. 2. Scroll down and tap{' '}
            <strong>Add to Home Screen</strong>.
          </p>
        </div>
      )}

      {!isInstalled && isAndroid && !isInstallable && (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-xs text-slate-700 space-y-1">
          <p className="font-semibold text-slate-900">Install on Android</p>
          <p>
            Open the Chrome menu (⋮) and tap <strong>Install app</strong> or{' '}
            <strong>Add to Home screen</strong>.
          </p>
        </div>
      )}

      <div className="border-t border-slate-100 pt-3">
        <button
          type="button"
          onClick={() => setShowTroubleshoot((v) => !v)}
          className="w-full flex items-center justify-between text-xs font-medium text-slate-700 hover:text-slate-900"
        >
          <span>Android APK address bar showing or app looks outdated?</span>
          {showTroubleshoot ? (
            <ChevronUp className="h-4 w-4 text-slate-500" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
          )}
        </button>
        {showTroubleshoot && (
          <ul className="mt-2.5 space-y-1.5 text-xs text-slate-600 list-disc pl-4 leading-relaxed">
            <li>
              <strong>If a website link shows at the top:</strong> Force-stop Google Chrome in
              Android Settings, wait a few seconds, and reopen My Scholar from your app drawer so
              Chrome re-checks Digital Asset Links.
            </li>
            <li>
              <strong>If the app looks stuck on an older version:</strong> Tap{' '}
              <strong>Check for Update</strong> above, close the app completely, and reopen it on a
              stable internet connection.
            </li>
            <li>
              <strong>Still seeing the bar?</strong> Confirm your installed APK&apos;s SHA-256
              signing fingerprint matches <code className="font-mono text-[11px]">/.well-known/assetlinks.json</code>{' '}
              (Admin Portal → System Readiness).
            </li>
          </ul>
        )}
      </div>

      <div className="border-t border-slate-100 pt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
        <button
          type="button"
          onClick={() => dispatchOpenLegalDocument('privacy')}
          className="font-medium text-[#1E3A5F] hover:underline"
        >
          Privacy Policy
        </button>
        <span aria-hidden="true" className="text-slate-300">·</span>
        <button
          type="button"
          onClick={() => dispatchOpenLegalDocument('terms')}
          className="font-medium text-[#1E3A5F] hover:underline"
        >
          Terms &amp; Conditions
        </button>
        <span aria-hidden="true" className="text-slate-300">·</span>
        <a
          href="#account-deletion"
          className="font-medium text-[#1E3A5F] hover:underline"
        >
          Account &amp; Data Deletion
        </a>
        <span aria-hidden="true" className="text-slate-300">·</span>
        <a
          href={`mailto:${OPERATOR_DETAILS.supportEmail}`}
          className="font-medium text-[#1E3A5F] hover:underline"
        >
          {OPERATOR_DETAILS.supportEmail}
        </a>
      </div>
    </section>
  );
}
