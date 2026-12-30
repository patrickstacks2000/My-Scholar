import { Capacitor } from '@capacitor/core';

/**
 * Client platform for store-compliance gating.
 *
 * - `web`     — normal browser / installed PWA (ZMW mobile-money checkout allowed)
 * - `android` — Android Capacitor APK or Trusted Web Activity (Google Play Billing required)
 * - `ios`     — iOS Capacitor binary / WKWebView host (Apple StoreKit required)
 */
export type ClientPlatform = 'web' | 'android' | 'ios';

export const CLIENT_PLATFORM_HEADER = 'X-MyScholar-Client-Platform';

let cachedPlatform: ClientPlatform | null = null;

export interface PlatformSignals {
  capacitorNative: boolean;
  capacitorPlatform?: string;
  userAgent: string;
  referrer: string;
  iosDevice?: boolean;
}

/** Pure detection from raw signals — unit-tested in src/lib/platform.test.ts. */
export function detectPlatformFromSignals(signals: PlatformSignals): ClientPlatform {
  if (signals.capacitorNative) {
    if (signals.capacitorPlatform === 'android') return 'android';
    if (signals.capacitorPlatform === 'ios') return 'ios';
  }

  const ua = signals.userAgent || '';
  const referrer = signals.referrer || '';

  // Android Trusted Web Activity / packaged WebView
  if (referrer.startsWith('android-app://')) return 'android';
  if (/Android/i.test(ua) && (/;\s*wv\)/i.test(ua) || /Version\/\d+\.\d+ Chrome/i.test(ua))) {
    return 'android';
  }

  // iOS binary host: WKWebView user agents omit the Safari token (Safari, Chrome, Firefox,
  // Edge and Opera on iOS all include it, so real browsers stay `web`).
  if (signals.iosDevice && !/Safari\//.test(ua)) return 'ios';

  return 'web';
}

function detectClientPlatform(): ClientPlatform {
  if (typeof window === 'undefined') return 'web';

  let capacitorNative = false;
  let capacitorPlatform: string | undefined;
  try {
    capacitorNative = Capacitor.isNativePlatform();
    capacitorPlatform = Capacitor.getPlatform();
  } catch {
    // Capacitor bridge unavailable (plain browser) — fall through to UA detection
  }

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const iosDevice =
    /iPad|iPhone|iPod/.test(ua) ||
    (typeof navigator !== 'undefined' &&
      navigator.platform === 'MacIntel' &&
      (navigator.maxTouchPoints ?? 0) > 1);

  return detectPlatformFromSignals({
    capacitorNative,
    capacitorPlatform,
    userAgent: ua,
    referrer: typeof document !== 'undefined' ? document.referrer || '' : '',
    iosDevice,
  });
}

export function getClientPlatform(): ClientPlatform {
  if (!cachedPlatform) {
    cachedPlatform = detectClientPlatform();
  }
  return cachedPlatform;
}

export function isStoreNativePlatform(
  platform: ClientPlatform = getClientPlatform()
): platform is 'android' | 'ios' {
  return platform === 'android' || platform === 'ios';
}

export function getStoreLabel(platform: ClientPlatform): string {
  if (platform === 'android') return 'Google Play';
  if (platform === 'ios') return 'App Store';
  return 'the web checkout';
}

/** Headers attached to every checkout call so the API can enforce store rules server-side. */
export function getClientPlatformHeaders(): Record<string, string> {
  return { [CLIENT_PLATFORM_HEADER]: getClientPlatform() };
}
