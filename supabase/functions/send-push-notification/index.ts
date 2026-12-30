// Supabase Edge Function: send-push-notification
// Triggered by a Supabase Database Webhook on INSERT into public.notifications.
// Features:
//   - Verifies PUSH_DISPATCH_SECRET (via Authorization: Bearer or x-webhook-secret)
//   - Respects public.notification_preferences (*_push columns + legacy fallbacks)
//   - Delivers to Android/iOS native tokens via FCM HTTP v1 (OAuth2 service account JWT)
//     with Android channel_id="myscholar_default" and APNs headers
//     (apns-push-type: alert, apns-priority: 10)
//   - Delivers to Web/iOS 16.4+ PWA subscriptions via WEB_PUSH_RELAY_URL or direct VAPID
//   - Marks expired/invalid tokens (404, 410, UNREGISTERED, BadDeviceToken) is_active = false
//
// Deploy: npx supabase functions deploy send-push-notification --no-verify-jwt
// Required Secrets:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   PUSH_DISPATCH_SECRET
//   FIREBASE_SERVICE_ACCOUNT_JSON (or FCM_SERVICE_ACCOUNT_JSON)
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT (for Web Push)
//   WEB_PUSH_RELAY_URL (https://vppnkktmckbnjehzpnbq.supabase.co/functions/v1/web-push-relay)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

interface WebhookNotificationRecord {
  id?: string;
  user_id?: string;
  category?: string;
  title?: string;
  body?: string;
  action_url?: string | null;
  metadata?: Record<string, unknown>;
}

interface NotificationPrefsRow {
  peer_requests_push?: boolean | null;
  messages_push?: boolean | null;
  courses_push?: boolean | null;
  admin_push?: boolean | null;
  peer_requests?: boolean | null;
  messages?: boolean | null;
  courses?: boolean | null;
  admin_alerts?: boolean | null;
  push_enabled?: boolean | null;
}

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
};

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function base64UrlEncode(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function pemToDerBytes(pem: string): Uint8Array {
  const cleaned = pem
    .replace(/\\n/g, '\n')
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function loadFirebaseServiceAccount(): FirebaseServiceAccount | null {
  const rawJson =
    Deno.env.get('FIREBASE_SERVICE_ACCOUNT_JSON')?.trim() ||
    Deno.env.get('FCM_SERVICE_ACCOUNT_JSON')?.trim() ||
    '';
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as Partial<FirebaseServiceAccount>;
      if (parsed.project_id && parsed.client_email && parsed.private_key) {
        return {
          project_id: parsed.project_id,
          client_email: parsed.client_email,
          private_key: parsed.private_key,
          token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token',
        };
      }
    } catch {
      console.warn('[send-push-notification] Invalid Firebase/FCM service account JSON secret.');
    }
  }
  const projectId = Deno.env.get('FCM_PROJECT_ID')?.trim() ?? '';
  const clientEmail = Deno.env.get('FCM_CLIENT_EMAIL')?.trim() ?? '';
  const privateKey = Deno.env.get('FCM_PRIVATE_KEY')?.trim() ?? '';
  if (projectId && clientEmail && privateKey) {
    return {
      project_id: projectId,
      client_email: clientEmail,
      private_key: privateKey,
      token_uri: 'https://oauth2.googleapis.com/token',
    };
  }
  return null;
}

let cachedGoogleAccessToken: { token: string; expiresAtMs: number; projectId: string } | null = null;

async function getFcmV1AccessToken(account: FirebaseServiceAccount): Promise<string | null> {
  const nowMs = Date.now();
  if (
    cachedGoogleAccessToken &&
    cachedGoogleAccessToken.projectId === account.project_id &&
    cachedGoogleAccessToken.expiresAtMs - nowMs > 60_000
  ) {
    return cachedGoogleAccessToken.token;
  }

  try {
    const nowSec = Math.floor(nowMs / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64UrlEncode(
      JSON.stringify({
        iss: account.client_email,
        scope: 'https://www.googleapis.com/auth/firebase.messaging',
        aud: account.token_uri || 'https://oauth2.googleapis.com/token',
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const signingInput = `${header}.${claims}`;

    const cryptoKey = await crypto.subtle.importKey(
      'pkcs8',
      pemToDerBytes(account.private_key),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const signatureBuf = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      new TextEncoder().encode(signingInput)
    );
    const jwt = `${signingInput}.${base64UrlEncode(new Uint8Array(signatureBuf))}`;

    const tokenRes = await fetch(account.token_uri || 'https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: jwt,
      }),
    });
    if (!tokenRes.ok) {
      console.warn('[send-push-notification] OAuth token exchange failed:', tokenRes.status);
      return null;
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) return null;
    cachedGoogleAccessToken = {
      token: tokenJson.access_token,
      projectId: account.project_id,
      expiresAtMs: nowMs + (Number(tokenJson.expires_in) || 3500) * 1000,
    };
    return tokenJson.access_token;
  } catch (err) {
    console.warn('[send-push-notification] Failed to mint FCM v1 token:', err);
    return null;
  }
}

function shouldDeactivateFcmResponse(status: number, bodyText: string): boolean {
  if (status === 404 || status === 410) return true;
  if (/UNREGISTERED|BadDeviceToken|DeviceTokenNotForTopic|registration-token-not-registered/i.test(bodyText)) {
    return true;
  }
  return false;
}

function categoryAllowedByPreferences(
  category: string,
  prefs: NotificationPrefsRow | null
): boolean {
  if (!prefs) return true;
  if (prefs.push_enabled === false) return false;
  switch (category.toLowerCase()) {
    case 'peer_request':
      return (prefs.peer_requests_push ?? prefs.peer_requests) !== false;
    case 'message':
      return (prefs.messages_push ?? prefs.messages) !== false;
    case 'course':
    case 'payment':
      return (prefs.courses_push ?? prefs.courses) !== false;
    case 'admin':
      return (prefs.admin_push ?? prefs.admin_alerts) !== false;
    default:
      return true;
  }
}

function isSafeActionUrl(raw: string): string {
  const clean = raw.trim();
  if (clean.startsWith('/') || /^https?:\/\//i.test(clean)) return clean;
  return '/';
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const dispatchSecret =
    Deno.env.get('PUSH_DISPATCH_SECRET')?.trim() ||
    Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() ||
    Deno.env.get('WEB_PUSH_RELAY_SECRET')?.trim() ||
    '';
  const legacyWebhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Supabase secrets missing.' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const headerSecret = (req.headers.get('x-webhook-secret') ?? '').trim();
  const authorized =
    timingSafeMatch(bearer, serviceRoleKey) ||
    Boolean(
      dispatchSecret &&
        (timingSafeMatch(bearer, dispatchSecret) || timingSafeMatch(headerSecret, dispatchSecret))
    ) ||
    Boolean(
      legacyWebhookSecret &&
        (timingSafeMatch(bearer, legacyWebhookSecret) ||
          timingSafeMatch(headerSecret, legacyWebhookSecret))
    );

  if (!authorized) {
    return new Response(JSON.stringify({ error: 'Unauthorized.' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let bodyJson: Record<string, unknown>;
  try {
    bodyJson = (await req.json()) as Record<string, unknown>;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON payload.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const record = (
    bodyJson.record && typeof bodyJson.record === 'object' ? bodyJson.record : bodyJson
  ) as WebhookNotificationRecord;

  const userId = String(record.user_id ?? '').trim();
  const title = String(record.title ?? '').trim().slice(0, 140);
  const body = String(record.body ?? '').trim().slice(0, 400);
  const category = String(record.category ?? 'system').trim().toLowerCase();
  const actionUrl = isSafeActionUrl(record.action_url ? String(record.action_url) : '/');

  if (!userId || !title || !body) {
    return new Response(JSON.stringify({ error: 'user_id, title, and body are required.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let prefs: NotificationPrefsRow | null = null;
  const prefsModern = await adminClient
    .from('notification_preferences')
    .select(
      'peer_requests_push, messages_push, courses_push, admin_push, peer_requests, messages, courses, admin_alerts, push_enabled'
    )
    .eq('user_id', userId)
    .maybeSingle();

  if (!prefsModern.error) {
    prefs = prefsModern.data as NotificationPrefsRow | null;
  } else {
    const prefsLegacy = await adminClient
      .from('notification_preferences')
      .select('peer_requests, messages, courses, admin_alerts, push_enabled')
      .eq('user_id', userId)
      .maybeSingle();
    if (!prefsLegacy.error) {
      prefs = prefsLegacy.data as NotificationPrefsRow | null;
    }
  }

  if (!categoryAllowedByPreferences(category, prefs)) {
    return new Response(JSON.stringify({ ok: true, skippedReason: 'disabled_by_preference' }), {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const { data: subs } = await adminClient
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, fcm_token, platform')
    .eq('user_id', userId)
    .eq('is_active', true);

  const subscriptions = (subs ?? []) as Array<{
    id: string;
    endpoint: string;
    p256dh?: string | null;
    auth?: string | null;
    fcm_token?: string | null;
    platform?: string | null;
  }>;

  if (subscriptions.length === 0) {
    return new Response(JSON.stringify({ ok: true, subscriptionsFound: 0, sent: 0 }), {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const serviceAccount = loadFirebaseServiceAccount();
  const fcmV1Token = serviceAccount ? await getFcmV1AccessToken(serviceAccount) : null;
  const fcmLegacyServerKey = Deno.env.get('FCM_SERVER_KEY')?.trim() ?? '';
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim() ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY')?.trim() ?? '';
  const vapidSubject =
    Deno.env.get('VAPID_SUBJECT')?.trim() || 'mailto:myscholarsupport@axiomtech.run.place';
  const webPushRelayUrl =
    Deno.env.get('WEB_PUSH_RELAY_URL')?.trim() ||
    'https://vppnkktmckbnjehzpnbq.supabase.co/functions/v1/web-push-relay';

  let sent = 0;
  let skipped = 0;
  const deactivatedIds: string[] = [];

  for (const sub of subscriptions) {
    const endpoint = String(sub.endpoint ?? '').trim();
    if (!endpoint) continue;

    const isNativeToken = Boolean(
      sub.fcm_token || endpoint.startsWith('fcm://') || endpoint.startsWith('apns://')
    );

    // 2a. Native Android / iOS delivery via FCM HTTP v1 (with APNs headers)
    if (isNativeToken) {
      const token = (sub.fcm_token || endpoint.replace(/^(fcm|apns):\/\//, '')).trim();
      if (!token) {
        skipped += 1;
        continue;
      }

      if (serviceAccount && fcmV1Token) {
        try {
          const fcmUrl = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
            serviceAccount.project_id
          )}/messages:send`;
          const res = await fetch(fcmUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${fcmV1Token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              message: {
                token,
                notification: { title, body },
                data: {
                  url: actionUrl,
                  action_url: actionUrl,
                  category,
                  notification_id: String(record.id ?? ''),
                },
                android: {
                  priority: 'HIGH',
                  notification: {
                    channel_id: 'myscholar_default',
                    sound: 'default',
                    click_action: 'FLUTTER_NOTIFICATION_CLICK',
                  },
                },
                apns: {
                  headers: {
                    'apns-push-type': 'alert',
                    'apns-priority': '10',
                  },
                  payload: {
                    aps: {
                      alert: { title, body },
                      sound: 'default',
                      'content-available': 1,
                    },
                  },
                },
              },
            }),
          });
          if (res.ok) {
            sent += 1;
          } else {
            const errText = await res.text().catch(() => '');
            if (shouldDeactivateFcmResponse(res.status, errText)) {
              deactivatedIds.push(sub.id);
            } else {
              skipped += 1;
            }
          }
        } catch {
          skipped += 1;
        }
        continue;
      }

      if (fcmLegacyServerKey) {
        try {
          const res = await fetch('https://fcm.googleapis.com/fcm/send', {
            method: 'POST',
            headers: {
              Authorization: `key=${fcmLegacyServerKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              to: token,
              priority: 'high',
              notification: {
                title,
                body,
                android_channel_id: 'myscholar_default',
                sound: 'default',
              },
              data: {
                url: actionUrl,
                action_url: actionUrl,
                category,
                notification_id: record.id ?? null,
              },
            }),
          });
          const respText = await res.text().catch(() => '');
          if (shouldDeactivateFcmResponse(res.status, respText)) {
            deactivatedIds.push(sub.id);
          } else if (res.ok) {
            sent += 1;
          } else {
            skipped += 1;
          }
        } catch {
          skipped += 1;
        }
        continue;
      }

      skipped += 1;
      continue;
    }

    // 2b. Web Push delivery via `web-push-relay` Edge Function (or direct VAPID fallback)
    if (endpoint.startsWith('https://')) {
      let relayed = false;
      if (webPushRelayUrl) {
        try {
          const relayRes = await fetch(webPushRelayUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(dispatchSecret ? { Authorization: `Bearer ${dispatchSecret}` } : {}),
              ...(dispatchSecret ? { 'x-webhook-secret': dispatchSecret } : {}),
            },
            body: JSON.stringify({
              subscription: {
                endpoint,
                keys: { p256dh: sub.p256dh, auth: sub.auth },
              },
              payload: {
                title,
                body,
                url: actionUrl,
                category,
                tag: `myscholar:${category}:${record.id ?? Date.now()}`,
              },
            }),
          });

          if (relayRes.status === 404 || relayRes.status === 410) {
            deactivatedIds.push(sub.id);
            relayed = true;
          } else if (relayRes.ok) {
            sent += 1;
            relayed = true;
          } else {
            const relayErr = await relayRes.json().catch(() => ({})) as { statusCode?: number };
            if (relayErr.statusCode === 404 || relayErr.statusCode === 410) {
              deactivatedIds.push(sub.id);
              relayed = true;
            }
          }
        } catch {
          // Fall through to direct VAPID
        }
      }

      if (relayed) continue;

      if (vapidPublicKey && vapidPrivateKey && sub.p256dh && sub.auth) {
        try {
          const webpushMod = await import('npm:web-push@3.6.7');
          const webpush = webpushMod.default ?? webpushMod;
          webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
          await webpush.sendNotification(
            {
              endpoint,
              keys: { p256dh: sub.p256dh, auth: sub.auth },
            },
            JSON.stringify({
              title,
              body,
              url: actionUrl,
              category,
              tag: `myscholar:${category}:${record.id ?? Date.now()}`,
            }),
            { TTL: 3600 }
          );
          sent += 1;
        } catch (err) {
          const statusCode = (err as { statusCode?: number } | null)?.statusCode ?? 0;
          const msg = err instanceof Error ? err.message : String(err);
          if (shouldDeactivateFcmResponse(statusCode, msg)) {
            deactivatedIds.push(sub.id);
          } else {
            skipped += 1;
          }
        }
        continue;
      }
    }

    skipped += 1;
  }

  if (deactivatedIds.length > 0) {
    await adminClient
      .from('push_subscriptions')
      .update({ is_active: false, last_seen_at: new Date().toISOString() })
      .in('id', deactivatedIds);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      subscriptionsFound: subscriptions.length,
      sent,
      skipped,
      deactivated: deactivatedIds.length,
      fcmV1Configured: Boolean(serviceAccount && fcmV1Token),
    }),
    { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
  );
});
