import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { supabase } from './supabase';

export const APP_RESUME_EVENT = 'myscholar:app-resume';
export const DEEP_LINK_EVENT = 'myscholar:deep-link';

/**
 * Validates that an external URL uses safe http/https scheme before opening.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Opens an external payment/mobile-money/receipt URL in an in-app Safari/Chrome sheet
 * on native Capacitor builds (never breaking WKWebView auth state), falling back cleanly on web.
 */
export async function openExternalPaymentSheet(rawUrl: string): Promise<boolean> {
  if (!isSafeExternalUrl(rawUrl)) return false;
  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({
        url: rawUrl,
        presentationStyle: 'popover',
      });
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof window !== 'undefined') {
    const anchor = document.createElement('a');
    anchor.href = rawUrl;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    return true;
  }
  return false;
}

/**
 * Safely closes the in-app browser sheet on native Capacitor builds if open.
 */
export async function closeExternalPaymentSheet(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await Browser.close();
  } catch {
    // Sheet may not be open
  }
}

/**
 * Registers foreground resume & Universal Link / custom URL scheme handlers for
 * iOS WKWebView, Android Capacitor, and Web Safari/PWA.
 *
 * Returns a cleanup callback to unregister listeners.
 */
export function registerNativeLifecycleHandlers(callbacks: {
  onResume?: () => void;
  onDeepLink?: (url: string) => void;
}): () => void {
  if (typeof window === 'undefined') return () => undefined;

  let disposed = false;
  const handles: Array<{ remove: () => Promise<void> }> = [];
  let lastResumeAt = 0;

  const triggerResume = async () => {
    const now = Date.now();
    if (now - lastResumeAt < 1500) return;
    lastResumeAt = now;

    try {
      await supabase.auth.startAutoRefresh();
      const { data } = await supabase.auth.getSession();
      if (data.session) {
        const expiresAtMs = (data.session.expires_at ?? 0) * 1000;
        if (expiresAtMs && expiresAtMs - now < 5 * 60_000) {
          await supabase.auth.refreshSession();
        }
      }
    } catch {
      // Auth refresh will retry automatically on next cycle
    }

    if (disposed) return;
    window.dispatchEvent(new CustomEvent(APP_RESUME_EVENT, { detail: { at: now } }));
    callbacks.onResume?.();
  };

  const handleVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void triggerResume();
    } else if (document.visibilityState === 'hidden') {
      try {
        void supabase.auth.stopAutoRefresh();
      } catch {
        // Ignore
      }
    }
  };

  const handlePageShow = (event: PageTransitionEvent) => {
    if (event.persisted) {
      void triggerResume();
    }
  };

  const handleOnline = () => {
    void triggerResume();
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('pageshow', handlePageShow);
  window.addEventListener('online', handleOnline);

  if (Capacitor.isNativePlatform()) {
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (disposed) return;
      if (isActive) {
        void triggerResume();
      } else {
        try {
          void supabase.auth.stopAutoRefresh();
        } catch {
          // Ignore
        }
      }
    })
      .then((h) => {
        if (disposed) void h.remove();
        else handles.push(h);
      })
      .catch(() => undefined);

    void CapApp.addListener('appUrlOpen', ({ url }) => {
      if (disposed || !url) return;
      void closeExternalPaymentSheet();
      window.dispatchEvent(new CustomEvent(DEEP_LINK_EVENT, { detail: { url } }));
      callbacks.onDeepLink?.(url);
    })
      .then((h) => {
        if (disposed) void h.remove();
        else handles.push(h);
      })
      .catch(() => undefined);
  }

  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('pageshow', handlePageShow);
    window.removeEventListener('online', handleOnline);
    for (const h of handles) {
      void h.remove().catch(() => undefined);
    }
  };
}
