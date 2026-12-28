import { supabaseAdmin, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from './supabaseAdmin.ts';

export type NotificationCategory = 'general' | 'payment' | 'lecturer' | 'dm' | 'study' | 'system';

export interface TransactionalNotificationInput {
  userId: string;
  title: string;
  body: string;
  category?: NotificationCategory;
  linkSection?: string | null;
  metadata?: Record<string, unknown>;
}

export interface SanitizedPushSubscription {
  endpoint: string;
  p256dh: string | null;
  auth: string | null;
  fcmToken: string | null;
  platform: 'web' | 'twa' | 'android' | 'ios';
  userAgent: string | null;
}

export type TelemetryEventType = 'crash' | 'error' | 'latency';

export interface SanitizedTelemetryEvent {
  eventType: TelemetryEventType;
  route: string | null;
  message: string | null;
  stackTrace: string | null;
  latencyMs: number | null;
  statusCode: number | null;
  appVersion: string | null;
  metadata: Record<string, unknown>;
}

const VALID_CATEGORIES = new Set<NotificationCategory>([
  'general',
  'payment',
  'lecturer',
  'dm',
  'study',
  'system',
]);

const VALID_TELEMETRY_TYPES = new Set<TelemetryEventType>(['crash', 'error', 'latency']);

export function redactTelemetrySecrets(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, '[REDACTED_JWT]')
    .replace(/\b(sb_secret|sk_live|sk_test|AIza|xoxb-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_KEY]');
}

export function sanitizeTelemetryPayload(raw: unknown): SanitizedTelemetryEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const rawType = String(obj.eventType ?? obj.event_type ?? '').trim().toLowerCase() as TelemetryEventType;
  if (!VALID_TELEMETRY_TYPES.has(rawType)) {
    return null;
  }

  const route =
    typeof obj.route === 'string' && obj.route.trim()
      ? redactTelemetrySecrets(obj.route.trim()).slice(0, 240)
      : null;
  const message =
    typeof obj.message === 'string' && obj.message.trim()
      ? redactTelemetrySecrets(obj.message.trim()).slice(0, 600)
      : null;
  const stackTrace =
    typeof obj.stackTrace === 'string' && obj.stackTrace.trim()
      ? redactTelemetrySecrets(obj.stackTrace.trim()).slice(0, 2500)
      : typeof obj.stack === 'string' && obj.stack.trim()
        ? redactTelemetrySecrets(obj.stack.trim()).slice(0, 2500)
        : null;

  const parsedLatency = Number(obj.latencyMs ?? obj.latency_ms);
  const latencyMs =
    Number.isFinite(parsedLatency) && parsedLatency >= 0 && parsedLatency <= 600_000
      ? Math.round(parsedLatency)
      : null;

  const parsedStatus = Number(obj.statusCode ?? obj.status_code);
  const statusCode =
    Number.isInteger(parsedStatus) && parsedStatus >= 100 && parsedStatus <= 599
      ? parsedStatus
      : null;

  const appVersion =
    typeof obj.appVersion === 'string' && obj.appVersion.trim()
      ? obj.appVersion.trim().slice(0, 64)
      : null;

  const safeMeta: Record<string, unknown> = {};
  if (obj.metadata && typeof obj.metadata === 'object' && !Array.isArray(obj.metadata)) {
    const entries = Object.entries(obj.metadata as Record<string, unknown>).slice(0, 12);
    for (const [k, v] of entries) {
      const cleanKey = k.trim().slice(0, 48);
      if (!cleanKey || /token|secret|password|authorization|key/i.test(cleanKey)) continue;
      if (typeof v === 'string') {
        safeMeta[cleanKey] = redactTelemetrySecrets(v).slice(0, 240);
      } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
        safeMeta[cleanKey] = v;
      }
    }
  }

  return {
    eventType: rawType,
    route,
    message,
    stackTrace,
    latencyMs,
    statusCode,
    appVersion,
    metadata: safeMeta,
  };
}

export function sanitizePushSubscriptionInput(raw: unknown): SanitizedPushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const nestedSub =
    obj.subscription && typeof obj.subscription === 'object'
      ? (obj.subscription as Record<string, unknown>)
      : obj;

  const rawEndpoint = String(nestedSub.endpoint ?? '').trim();
  const fcmToken =
    typeof obj.fcmToken === 'string' && obj.fcmToken.trim()
      ? obj.fcmToken.trim().slice(0, 512)
      : null;

  let endpoint = rawEndpoint;
  if (!endpoint && fcmToken) {
    endpoint = `fcm://${fcmToken}`;
  }

  if (!endpoint || endpoint.length > 1024) return null;

  if (!endpoint.startsWith('fcm://')) {
    try {
      const parsed = new URL(endpoint);
      if (parsed.protocol !== 'https:') return null;
    } catch {
      return null;
    }
  }

  const keys =
    nestedSub.keys && typeof nestedSub.keys === 'object'
      ? (nestedSub.keys as Record<string, unknown>)
      : {};
  const p256dh = typeof keys.p256dh === 'string' && keys.p256dh.trim() ? keys.p256dh.trim().slice(0, 512) : null;
  const auth = typeof keys.auth === 'string' && keys.auth.trim() ? keys.auth.trim().slice(0, 512) : null;

  const rawPlatform = String(obj.platform ?? 'web').trim().toLowerCase();
  const platform: SanitizedPushSubscription['platform'] =
    rawPlatform === 'twa' || rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';

  const userAgent =
    typeof obj.userAgent === 'string' && obj.userAgent.trim()
      ? obj.userAgent.trim().slice(0, 280)
      : null;

  return {
    endpoint,
    p256dh,
    auth,
    fcmToken,
    platform,
    userAgent,
  };
}

export function getPublicVapidKey(): string | null {
  const key =
    process.env.VITE_VAPID_PUBLIC_KEY?.trim() ||
    process.env.VAPID_PUBLIC_KEY?.trim() ||
    '';
  return key || null;
}

function isMissingNotificationsSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    err.code === '42703' ||
    err.code === 'PGRST204' ||
    /does not exist|schema cache/i.test(String(err.message ?? ''))
  );
}

export async function dispatchTransactionalNotificationAndPush(
  input: TransactionalNotificationInput
): Promise<{ stored: boolean; edgeInvoked: boolean }> {
  const userId = String(input.userId ?? '').trim();
  const title = String(input.title ?? '').trim().slice(0, 140);
  const body = String(input.body ?? '').trim().slice(0, 500);
  if (!userId || !title || !body) {
    return { stored: false, edgeInvoked: false };
  }

  const category: NotificationCategory = VALID_CATEGORIES.has(input.category ?? 'general')
    ? (input.category as NotificationCategory)
    : 'general';
  const linkSection =
    typeof input.linkSection === 'string' && input.linkSection.trim()
      ? input.linkSection.trim().slice(0, 64)
      : null;

  let stored = false;
  try {
    const { error } = await supabaseAdmin.from('in_app_notifications').insert({
      user_id: userId,
      title,
      body,
      category,
      link_section: linkSection,
      metadata: input.metadata ?? {},
    });
    if (!error) {
      stored = true;
    } else if (!isMissingNotificationsSchemaError(error)) {
      console.warn('[notifications.insert]', error.code, error.message);
    }
  } catch (err) {
    console.warn('[notifications.insert.exception]', err instanceof Error ? err.message : String(err));
  }

  let edgeInvoked = false;
  const webhookSecret = process.env.PUSH_WEBHOOK_SECRET?.trim() || '';
  if (SUPABASE_URL && (SUPABASE_SERVICE_ROLE_KEY || webhookSecret)) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (SUPABASE_SERVICE_ROLE_KEY) {
        headers.Authorization = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;
      }
      if (webhookSecret) {
        headers['x-webhook-secret'] = webhookSecret;
      }

      // Edge Function handles push fan-out; skip re-inserting if we already persisted it here.
      const res = await fetch(`${SUPABASE_URL}/functions/v1/send-transactional-push`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          userId,
          title,
          body,
          category,
          linkSection,
          skipInAppInsert: stored,
          data: input.metadata ?? {},
        }),
        signal: AbortSignal.timeout(5000),
      });
      edgeInvoked = res.ok;
    } catch {
      edgeInvoked = false;
    }
  }

  return { stored, edgeInvoked };
}
