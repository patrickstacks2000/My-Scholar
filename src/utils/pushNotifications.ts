const PUSH_DISMISSED_KEY = 'myscholar_push_prompt_dismissed_v1';
const PUSH_ACTION_EVENT = 'myscholar:meaningful-push-action';

export function isPushNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function isPushPromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(PUSH_DISMISSED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function dismissPushPrompt(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PUSH_DISMISSED_KEY, 'true');
  } catch {
    // Ignore storage issues
  }
}

export function notifyMeaningfulActionForPush(reason: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(PUSH_ACTION_EVENT, { detail: { reason } }));
}

export function getMeaningfulPushEventName(): string {
  return PUSH_ACTION_EVENT;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const clean = base64String.trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function detectPushPlatform(): 'twa' | 'android' | 'ios' | 'web' {
  if (typeof window === 'undefined') return 'web';
  const referrer = document.referrer || '';
  if (referrer.startsWith('android-app://')) return 'twa';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'web';
}

export async function subscribeBrowserToPush(params: {
  accessToken: string | null;
  vapidPublicKey?: string | null;
}): Promise<{
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  serverSynced: boolean;
  message: string;
}> {
  if (!isPushNotificationSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      serverSynced: false,
      message: 'This browser does not support web push notifications.',
    };
  }

  let permission: NotificationPermission = Notification.permission;
  if (permission === 'default') {
    permission = await Notification.requestPermission();
  }

  if (permission !== 'granted') {
    return {
      ok: false,
      permission,
      serverSynced: false,
      message:
        permission === 'denied'
          ? 'Notifications are blocked in your browser settings. In-app alerts still work.'
          : 'Notification permission was not granted.',
    };
  }

  const publicKey =
    (params.vapidPublicKey || '').trim() ||
    String(import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();

  if (!publicKey) {
    return {
      ok: true,
      permission,
      serverSynced: false,
      message: 'Browser alerts allowed. Server push key (VITE_VAPID_PUBLIC_KEY) is not configured yet.',
    };
  }

  try {
    const registration =
      (await navigator.serviceWorker.getRegistration('/')) ||
      (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
    const readyReg = (await navigator.serviceWorker.ready) || registration;

    let sub = await readyReg.pushManager.getSubscription();
    if (!sub) {
      sub = await readyReg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    if (!params.accessToken) {
      return {
        ok: true,
        permission,
        serverSynced: false,
        message: 'Push permission granted. Sign in to sync device alerts.',
      };
    }

    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${params.accessToken}`,
      },
      body: JSON.stringify({
        subscription: sub.toJSON(),
        platform: detectPushPlatform(),
      }),
    });

    if (!res.ok) {
      return {
        ok: false,
        permission,
        serverSynced: false,
        message: 'Browser permission granted, but failed to register device on the server.',
      };
    }

    return {
      ok: true,
      permission,
      serverSynced: true,
      message: 'Push alerts enabled on this device.',
    };
  } catch (err) {
    return {
      ok: false,
      permission,
      serverSynced: false,
      message: err instanceof Error ? err.message : 'Unable to activate push alerts right now.',
    };
  }
}

export async function unsubscribeBrowserFromPush(accessToken: string | null): Promise<void> {
  if (!isPushNotificationSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    const endpoint = sub?.endpoint || '';
    if (sub) {
      await sub.unsubscribe().catch(() => undefined);
    }
    if (accessToken) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => undefined);
    }
  } catch {
    // Ignore unsubscribe failures
  }
}
