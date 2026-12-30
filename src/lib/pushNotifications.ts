import { Capacitor } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import { supabase } from './supabase';

const PUSH_DISMISSED_KEY = 'myscholar_push_prompt_dismissed_v1';
const PUSH_DEVICE_KEY_STORAGE = 'myscholar_push_device_key_v1';
const PUSH_ACTION_EVENT = 'myscholar:meaningful-push-action';
export const MYSCHOLAR_ANDROID_CHANNEL_ID = 'myscholar_default';

let nativeListenersRegistered = false;

export interface PushRegistrationResult {
  ok: boolean;
  permission: NotificationPermission | 'unsupported';
  serverSynced: boolean;
  platform: 'web' | 'twa' | 'android' | 'ios';
  deviceKey: string;
  message: string;
}

export function getOrCreatePushDeviceKey(): string {
  if (typeof window === 'undefined') return 'server';
  try {
    const existing = window.localStorage.getItem(PUSH_DEVICE_KEY_STORAGE);
    if (existing && existing.length >= 8 && existing.length <= 128) {
      return existing;
    }
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(PUSH_DEVICE_KEY_STORAGE, generated);
    return generated;
  } catch {
    return `ephemeral-${Date.now()}`;
  }
}

export function isNativePushPlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export function isIosStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const standalone =
    (navigator as Navigator & { standalone?: boolean }).standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true;
  return isIos && standalone;
}

export function isIosSafariNotInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return false;
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  return isIos && !isIosStandalonePwa();
}

export function isPushNotificationSupported(): boolean {
  if (typeof window === 'undefined') return false;
  if (Capacitor.isNativePlatform()) return true;
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export function getNotificationPermissionState(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined') return 'unsupported';
  if (Capacitor.isNativePlatform()) {
    return 'default';
  }
  if (!('Notification' in window)) return 'unsupported';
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
  if (Capacitor.isNativePlatform()) {
    const plat = Capacitor.getPlatform();
    if (plat === 'ios') return 'ios';
    if (plat === 'android') return 'android';
  }
  const referrer = document.referrer || '';
  if (referrer.startsWith('android-app://')) return 'twa';
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'web';
}

async function persistSubscriptionToServerOrSupabase(params: {
  accessToken: string | null;
  endpoint: string;
  platform: 'web' | 'twa' | 'android' | 'ios';
  deviceKey: string;
  fcmToken?: string | null;
  subscriptionJson?: PushSubscriptionJSON | null;
}): Promise<boolean> {
  if (params.accessToken) {
    try {
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${params.accessToken}`,
        },
        body: JSON.stringify({
          endpoint: params.endpoint,
          fcmToken: params.fcmToken ?? undefined,
          subscription: params.subscriptionJson ?? undefined,
          platform: params.platform,
          deviceKey: params.deviceKey,
        }),
      });
      if (res.ok) return true;
    } catch {
      // Fall through to direct Supabase upsert
    }
  }

  // Authenticated direct upsert fallback (protected by RLS on public.push_subscriptions)
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const userId = sessionData.session?.user?.id;
    if (!userId) return false;
    const nowIso = new Date().toISOString();
    const p256dh = params.subscriptionJson?.keys?.p256dh ?? null;
    const auth = params.subscriptionJson?.keys?.auth ?? null;

    const { error } = await supabase.from('push_subscriptions').upsert(
      {
        user_id: userId,
        platform: params.platform,
        endpoint: params.endpoint,
        fcm_token: params.fcmToken ?? null,
        p256dh,
        auth,
        device_key: params.deviceKey,
        is_active: true,
        last_seen_at: nowIso,
      },
      { onConflict: 'user_id,endpoint' }
    );
    return !error;
  } catch {
    return false;
  }
}

function dispatchPushNavigateUrl(rawUrl: string | null | undefined, section?: string | null): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = (rawUrl ?? '').trim();
  if (cleanUrl) {
    window.dispatchEvent(new CustomEvent('myscholar:deep-link', { detail: { url: cleanUrl } }));
    return;
  }
  if (section) {
    window.dispatchEvent(new CustomEvent('myscholar:push-navigate', { detail: { section } }));
  }
}

async function ensureNativeAndroidChannel(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') return;
  try {
    await PushNotifications.createChannel({
      id: MYSCHOLAR_ANDROID_CHANNEL_ID,
      name: 'My Scholar Alerts',
      description: 'Requests, messages, course unlocks, and official admin updates.',
      importance: 5, // IMPORTANCE_HIGH
      visibility: 1, // VISIBILITY_PUBLIC
      sound: 'default',
      vibration: true,
      lights: true,
    });
  } catch {
    // Channel may already exist or API < 26
  }
}

export async function registerNativePushListeners(params: {
  getAccessToken: () => Promise<string | null>;
  onForegroundNotification?: (title: string, body: string, actionUrl?: string | null) => void;
}): Promise<void> {
  if (!Capacitor.isNativePlatform() || nativeListenersRegistered) return;
  nativeListenersRegistered = true;

  await ensureNativeAndroidChannel();

  await PushNotifications.addListener('registration', async (token) => {
    const cleanToken = (token?.value ?? '').trim();
    if (!cleanToken) return;
    const platform = detectPushPlatform();
    const deviceKey = getOrCreatePushDeviceKey();
    const accessToken = await params.getAccessToken();
    const endpoint = platform === 'ios' ? `apns://${cleanToken}` : `fcm://${cleanToken}`;
    await persistSubscriptionToServerOrSupabase({
      accessToken,
      endpoint,
      fcmToken: cleanToken,
      platform,
      deviceKey,
    });
  });

  await PushNotifications.addListener('registrationError', (err) => {
    console.warn('[pushNotifications] Native registration error:', err?.error);
  });

  await PushNotifications.addListener('pushNotificationReceived', (notification) => {
    const data = (notification.data ?? {}) as Record<string, unknown>;
    const actionUrl = typeof data.url === 'string' ? data.url : typeof data.action_url === 'string' ? data.action_url : null;
    params.onForegroundNotification?.(
      notification.title || 'My Scholar',
      notification.body || 'You have a new notification.',
      actionUrl
    );
    window.dispatchEvent(new CustomEvent('myscholar:notification-received', { detail: notification }));
  });

  await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
    const data = (action.notification?.data ?? {}) as Record<string, unknown>;
    const actionUrl =
      typeof data.url === 'string'
        ? data.url
        : typeof data.action_url === 'string'
          ? data.action_url
          : null;
    const section = typeof data.section === 'string' ? data.section : null;
    dispatchPushNavigateUrl(actionUrl, section);
  });
}

export async function subscribeNativeToPush(params: {
  accessToken: string | null;
}): Promise<PushRegistrationResult> {
  const platform = detectPushPlatform();
  const deviceKey = getOrCreatePushDeviceKey();

  try {
    await ensureNativeAndroidChannel();

    let status = await PushNotifications.checkPermissions();
    if (status.receive === 'prompt' || status.receive === 'prompt-with-rationale') {
      status = await PushNotifications.requestPermissions();
    }

    if (status.receive !== 'granted') {
      return {
        ok: false,
        permission: status.receive === 'denied' ? 'denied' : 'default',
        serverSynced: false,
        platform,
        deviceKey,
        message: 'Notification permission was denied in device settings.',
      };
    }

    const tokenPromise = new Promise<string | null>((resolve) => {
      const timer = window.setTimeout(() => resolve(null), 10_000);
      void PushNotifications.addListener('registration', (token) => {
        window.clearTimeout(timer);
        resolve(token?.value?.trim() || null);
      });
      void PushNotifications.addListener('registrationError', () => {
        window.clearTimeout(timer);
        resolve(null);
      });
    });

    await PushNotifications.register();
    const token = await tokenPromise;

    if (!token) {
      return {
        ok: true,
        permission: 'granted',
        serverSynced: false,
        platform,
        deviceKey,
        message: 'Push permission granted. Completing native token registration in background…',
      };
    }

    const endpoint = platform === 'ios' ? `apns://${token}` : `fcm://${token}`;
    const synced = await persistSubscriptionToServerOrSupabase({
      accessToken: params.accessToken,
      endpoint,
      fcmToken: token,
      platform,
      deviceKey,
    });

    return {
      ok: true,
      permission: 'granted',
      serverSynced: synced,
      platform,
      deviceKey,
      message: synced
        ? `Push alerts enabled on this ${platform === 'ios' ? 'iPhone' : 'Android device'}.`
        : 'Permission granted, but failed to sync device token. Try again when online.',
    };
  } catch (err) {
    return {
      ok: false,
      permission: 'unsupported',
      serverSynced: false,
      platform,
      deviceKey,
      message: err instanceof Error ? err.message : 'Unable to register native push alerts.',
    };
  }
}

export async function subscribeBrowserToPush(params: {
  accessToken: string | null;
  vapidPublicKey?: string | null;
}): Promise<PushRegistrationResult> {
  const platform = detectPushPlatform();
  const deviceKey = getOrCreatePushDeviceKey();

  if (Capacitor.isNativePlatform()) {
    return subscribeNativeToPush({ accessToken: params.accessToken });
  }

  if (isIosSafariNotInstalled()) {
    return {
      ok: false,
      permission: 'unsupported',
      serverSynced: false,
      platform,
      deviceKey,
      message: 'On iPhone, tap Share → Add to Home Screen first to enable push notifications (iOS 16.4+).',
    };
  }

  if (!isPushNotificationSupported()) {
    return {
      ok: false,
      permission: 'unsupported',
      serverSynced: false,
      platform,
      deviceKey,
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
      platform,
      deviceKey,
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
      platform,
      deviceKey,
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

    const json = sub.toJSON();
    const synced = await persistSubscriptionToServerOrSupabase({
      accessToken: params.accessToken,
      endpoint: sub.endpoint,
      subscriptionJson: json,
      platform,
      deviceKey,
    });

    return {
      ok: synced || !params.accessToken,
      permission,
      serverSynced: synced,
      platform,
      deviceKey,
      message: synced
        ? 'Push alerts enabled on this device.'
        : 'Browser permission granted, but failed to register device on the server.',
    };
  } catch (err) {
    return {
      ok: false,
      permission,
      serverSynced: false,
      platform,
      deviceKey,
      message: err instanceof Error ? err.message : 'Unable to activate push alerts right now.',
    };
  }
}

export async function registerPushSubscription(params: {
  accessToken: string | null;
  vapidPublicKey?: string | null;
  fcmToken?: string | null;
}): Promise<PushRegistrationResult> {
  const platform = detectPushPlatform();
  const deviceKey = getOrCreatePushDeviceKey();
  const cleanFcm = (params.fcmToken ?? '').trim();

  if (cleanFcm) {
    const endpoint = platform === 'ios' ? `apns://${cleanFcm}` : `fcm://${cleanFcm}`;
    const synced = await persistSubscriptionToServerOrSupabase({
      accessToken: params.accessToken,
      endpoint,
      fcmToken: cleanFcm,
      platform,
      deviceKey,
    });
    if (synced) {
      return {
        ok: true,
        permission: getNotificationPermissionState(),
        serverSynced: true,
        platform,
        deviceKey,
        message: 'Mobile push alerts enabled on this device.',
      };
    }
  }

  return subscribeBrowserToPush({
    accessToken: params.accessToken,
    vapidPublicKey: params.vapidPublicKey,
  });
}

export async function unsubscribeBrowserFromPush(accessToken: string | null): Promise<void> {
  const deviceKey = getOrCreatePushDeviceKey();
  if (Capacitor.isNativePlatform()) {
    if (accessToken) {
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ deviceKey }),
      }).catch(() => undefined);
    }
    return;
  }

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
        body: JSON.stringify({ endpoint, deviceKey }),
      }).catch(() => undefined);
    }
  } catch {
    // Ignore unsubscribe failures
  }
}

export async function fetchActivePushDeviceCount(accessToken: string | null): Promise<number> {
  if (!accessToken) return 0;
  try {
    const res = await fetch('/api/push/devices/count', {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { count?: number };
      return Math.max(0, Math.trunc(Number(data.count ?? 0)));
    }
  } catch {
    // Fall through
  }
  return 0;
}
