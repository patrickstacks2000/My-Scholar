import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';

/**
 * Tracks the active software keyboard height on iOS / Android.
 * - Uses `@capacitor/keyboard` events on native Capacitor builds (WKWebView / Android WebView).
 * - Falls back to `window.visualViewport` resize/scroll listeners on iOS Safari / Chrome PWA.
 */
export function useIosKeyboardOffset(): number {
  const [keyboardOffset, setKeyboardOffset] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let active = true;
    const isNative = Capacitor.isNativePlatform();
    const listeners: Array<{ remove: () => Promise<void> }> = [];

    if (isNative) {
      void Keyboard.addListener('keyboardWillShow', (info) => {
        if (!active) return;
        const height = Number(info?.keyboardHeight ?? 0);
        setKeyboardOffset(Number.isFinite(height) && height > 0 ? Math.round(height) : 0);
      })
        .then((handle) => {
          if (active) listeners.push(handle);
          else void handle.remove();
        })
        .catch(() => undefined);

      void Keyboard.addListener('keyboardWillHide', () => {
        if (!active) return;
        setKeyboardOffset(0);
      })
        .then((handle) => {
          if (active) listeners.push(handle);
          else void handle.remove();
        })
        .catch(() => undefined);
    }

    // VisualViewport fallback for iOS Safari / installed Home Screen PWA (and extra safety on WKWebView)
    const vv = window.visualViewport;
    const updateFromViewport = () => {
      if (!active || !vv) return;
      const rawOffset = Math.round(window.innerHeight - vv.height - vv.offsetTop);
      setKeyboardOffset(rawOffset > 80 ? rawOffset : 0);
    };

    if (vv) {
      vv.addEventListener('resize', updateFromViewport);
      vv.addEventListener('scroll', updateFromViewport);
    }

    return () => {
      active = false;
      for (const handle of listeners) {
        void handle.remove().catch(() => undefined);
      }
      if (vv) {
        vv.removeEventListener('resize', updateFromViewport);
        vv.removeEventListener('scroll', updateFromViewport);
      }
    };
  }, []);

  return keyboardOffset;
}
