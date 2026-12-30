import React, { useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, RefreshCw, ShieldCheck, Store } from 'lucide-react';
import { getStoreLabel, type ClientPlatform } from '../lib/platform';
import {
  STORE_BILLING_UNAVAILABLE_MESSAGE,
  getStoreBillingBridge,
  restoreStorePurchases,
} from '../lib/storeBilling';

interface StoreNativeCheckoutPanelProps {
  platform: Extract<ClientPlatform, 'android' | 'ios'>;
  itemKey?: string;
  itemTitle?: string;
  amountZmw?: number;
  onCancel?: () => void;
}

/**
 * Store-native checkout surface for Android/iOS builds.
 *
 * App Store and Google Play rules forbid selling digital unlocks through external
 * mobile-money checkout inside the app, so this panel replaces the web checkout form.
 */
export function StoreNativeCheckoutPanel({
  platform,
  itemKey = 'subscription:30d',
  itemTitle = 'MyScholar Unlimited Subscription (30 days)',
  amountZmw,
  onCancel,
}: StoreNativeCheckoutPanelProps) {
  const storeLabel = getStoreLabel(platform);
  const bridge = getStoreBillingBridge();
  const [buying, setBuying] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<'info' | 'success' | 'error'>('info');

  const handleBuy = async () => {
    if (!bridge) {
      setNoticeTone('error');
      setNotice(STORE_BILLING_UNAVAILABLE_MESSAGE);
      return;
    }
    setBuying(true);
    setNotice(null);
    try {
      const result = await bridge.purchase({
        itemKey,
        title: itemTitle,
        amountZmw: amountZmw ?? 0,
      });
      if (result.status === 'purchased') {
        setNoticeTone('success');
        setNotice(`Purchase completed through ${storeLabel}. Your access activates as soon as the store confirms payment.`);
      } else if (result.status === 'pending') {
        setNoticeTone('info');
        setNotice(`Your ${storeLabel} purchase is pending. Access unlocks automatically once the store completes it.`);
      } else {
        setNoticeTone('info');
        setNotice('Purchase cancelled. Nothing was charged.');
      }
    } catch (err) {
      setNoticeTone('error');
      setNotice(err instanceof Error ? err.message : `The ${storeLabel} purchase could not be completed.`);
    } finally {
      setBuying(false);
    }
  };

  const handleRestore = async () => {
    setRestoring(true);
    setNotice(null);
    try {
      const result = await restoreStorePurchases();
      setNoticeTone(result.active ? 'success' : 'info');
      setNotice(result.message);
    } catch {
      setNoticeTone('error');
      setNotice('Restore Purchases could not reach your account. Check your connection and try again.');
    } finally {
      setRestoring(false);
    }
  };

  const toneClasses =
    noticeTone === 'success'
      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
      : noticeTone === 'error'
        ? 'border-red-200 bg-red-50 text-red-800'
        : 'border-slate-200 bg-slate-50 text-slate-700';

  return (
    <div className="space-y-4" data-testid="store-native-checkout">
      <div className="rounded-xl border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
          <Store className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
          <span>Buy in {storeLabel}</span>
        </div>
        <p className="text-xs sm:text-sm leading-relaxed text-slate-700">
          Digital unlocks bought inside the {platform === 'android' ? 'Android' : 'iOS'} app are
          purchased through {storeLabel}. {itemTitle}
          {typeof amountZmw === 'number' && amountZmw > 0 ? ` — ZMW ${amountZmw}` : ''}.
        </p>
        <p className="text-xs leading-relaxed text-slate-600">
          The final price, taxes and currency shown by {storeLabel} at confirmation apply. Mobile
          money checkout is available on the My Scholar website in your browser.
        </p>

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleBuy}
            disabled={buying || restoring}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap"
          >
            {buying ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Opening {storeLabel}…</span>
              </>
            ) : (
              <span>Buy with {storeLabel}</span>
            )}
          </button>

          <button
            type="button"
            onClick={handleRestore}
            disabled={buying || restoring}
            className="inline-flex items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
          >
            {restoring ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Restoring…</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                <span>Restore Purchases</span>
              </>
            )}
          </button>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={buying || restoring}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
          )}
        </div>

        {notice && (
          <div
            role="status"
            className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs leading-relaxed ${toneClasses}`}
          >
            {noticeTone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : noticeTone === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <span>{notice}</span>
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
          <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
          <span>Your account status across platforms</span>
        </div>
        <ul className="list-disc pl-4 space-y-1.5 text-xs leading-relaxed text-slate-700">
          <li>
            Sign in with the same My Scholar account on the website and in the app — a subscription
            or short course bought on the web applies here too.
          </li>
          <li>
            Store purchases are tied to your account, not the device, so Restore Purchases brings
            them back after reinstalling or switching phones.
          </li>
          <li>
            Billing, cancellation and refunds for store purchases are handled by {storeLabel}. Web
            mobile-money purchases follow our{' '}
            <a
              href="/billing-refunds"
              className="font-medium text-[#1E3A5F] hover:underline underline-offset-4"
            >
              Billing &amp; Refunds policy
            </a>
            .
          </li>
        </ul>
      </div>
    </div>
  );
}
