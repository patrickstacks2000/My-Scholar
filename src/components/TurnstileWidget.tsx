import { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          size?: 'normal' | 'compact' | 'flexible';
          action?: string;
          retry?: 'auto' | 'never';
          'refresh-expired'?: 'auto' | 'manual' | 'never';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'timeout-callback'?: () => void;
          'error-callback'?: (errorCode?: string) => boolean | void;
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';

let turnstileScriptPromise: Promise<void> | null = null;

export function getTurnstileSiteKey(): string {
  return String(import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
}

export function isTurnstileConfigured(): boolean {
  return Boolean(getTurnstileSiteKey());
}

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.resolve();
  }
  if (window.turnstile) {
    return Promise.resolve();
  }
  if (turnstileScriptPromise) {
    return turnstileScriptPromise;
  }

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.turnstile) {
        resolve();
        return;
      }
      const onLoad = () => resolve();
      const onError = () => {
        turnstileScriptPromise = null;
        reject(new Error('Failed to load Cloudflare Turnstile verification script.'));
      };
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = TURNSTILE_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      turnstileScriptPromise = null;
      reject(new Error('Failed to load Cloudflare Turnstile verification script.'));
    };
    document.head.appendChild(script);
  });

  return turnstileScriptPromise;
}

export interface TurnstileWidgetProps {
  onToken: (token: string) => void;
  onError?: (message: string | null) => void;
  onExpire?: () => void;
  resetKey?: number;
  action?: string;
  theme?: 'light' | 'dark' | 'auto';
  size?: 'normal' | 'compact' | 'flexible';
  variant?: 'light' | 'glass';
  className?: string;
}

export function TurnstileWidget({
  onToken,
  onError,
  onExpire,
  resetKey = 0,
  action,
  theme = 'light',
  size = 'flexible',
  variant = 'light',
  className = '',
}: TurnstileWidgetProps) {
  const siteKey = getTurnstileSiteKey();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const initialResetKeyRef = useRef<number>(resetKey);
  const onTokenRef = useRef(onToken);
  const onErrorRef = useRef(onError);
  const onExpireRef = useRef(onExpire);

  const [loadFailed, setLoadFailed] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [manualReloadCount, setManualReloadCount] = useState(0);

  onTokenRef.current = onToken;
  onErrorRef.current = onError;
  onExpireRef.current = onExpire;

  useEffect(() => {
    if (!siteKey) return;
    let active = true;
    setLoadFailed(false);
    setStatusMessage(null);

    loadTurnstileScript()
      .then(() => {
        if (!active || !containerRef.current || !window.turnstile) return;
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // ignore stale cleanup error
          }
          widgetIdRef.current = null;
        }
        containerRef.current.innerHTML = '';

        const widgetId = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme,
          size,
          action,
          retry: 'auto',
          'refresh-expired': 'manual',
          callback: (token: string) => {
            if (!active) return;
            setStatusMessage(null);
            onErrorRef.current?.(null);
            onTokenRef.current(token);
          },
          'expired-callback': () => {
            if (!active) return;
            onTokenRef.current('');
            const msg = 'Security check expired (5-minute limit). Please complete it again.';
            setStatusMessage(msg);
            onExpireRef.current?.();
            onErrorRef.current?.(msg);
          },
          'timeout-callback': () => {
            if (!active) return;
            onTokenRef.current('');
            const msg = 'Security check timed out. Click retry to load a fresh check.';
            setStatusMessage(msg);
            onErrorRef.current?.(msg);
          },
          'error-callback': (errorCode?: string) => {
            if (!active) return true;
            onTokenRef.current('');
            const hostname =
              typeof window !== 'undefined' ? window.location.hostname : 'this domain';
            const msg =
              errorCode === '110200'
                ? `Security check is not authorized for "${hostname}" (110200). Add this hostname in Cloudflare Turnstile → Hostname Management, then click retry.`
                : errorCode
                  ? `Security check failed (${errorCode}). Click retry to try again.`
                  : 'Security check could not be completed. Click retry to try again.';
            setStatusMessage(msg);
            onErrorRef.current?.(msg);
            return true;
          },
        });
        widgetIdRef.current = widgetId;
      })
      .catch(() => {
        if (!active) return;
        onTokenRef.current('');
        const msg = 'Unable to load security verification. Check your connection and retry.';
        setLoadFailed(true);
        setStatusMessage(msg);
        onErrorRef.current?.(msg);
      });

    return () => {
      active = false;
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore unmount cleanup error
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, action, theme, size, manualReloadCount]);

  // Reset single-use token whenever resetKey changes after initial render
  useEffect(() => {
    if (!siteKey) return;
    if (resetKey === initialResetKeyRef.current) return;
    initialResetKeyRef.current = resetKey;
    onTokenRef.current('');
    setStatusMessage(null);
    onErrorRef.current?.(null);
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        setManualReloadCount((c) => c + 1);
      }
    }
  }, [siteKey, resetKey]);

  if (!siteKey) {
    return null;
  }

  const handleManualRetry = () => {
    onTokenRef.current('');
    setStatusMessage(null);
    setLoadFailed(false);
    onErrorRef.current?.(null);
    if (!loadFailed && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        return;
      } catch {
        // fall through to full reload
      }
    }
    setManualReloadCount((c) => c + 1);
  };

  const isGlass = variant === 'glass';

  return (
    <div className={`w-full ${className}`}>
      <div
        ref={containerRef}
        className={`flex min-h-[65px] w-full items-center justify-center overflow-hidden rounded-lg ${
          isGlass ? 'bg-white/10 px-1 py-1 backdrop-blur-[2px]' : ''
        }`}
      />
      {statusMessage && (
        <div
          role="alert"
          className={`mt-2 flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
            isGlass
              ? 'border-amber-200/80 bg-amber-50/95 text-amber-950'
              : 'border-amber-200 bg-amber-50 text-amber-900'
          }`}
        >
          <span className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" aria-hidden="true" />
            <span>{statusMessage}</span>
          </span>
          <button
            type="button"
            onClick={handleManualRetry}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 font-semibold text-amber-900 hover:bg-amber-100"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}
    </div>
  );
}
