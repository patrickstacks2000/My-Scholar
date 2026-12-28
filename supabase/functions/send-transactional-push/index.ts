// Supabase Edge Function Template: send-transactional-push
// Deploy with: supabase functions deploy send-transactional-push
// Required Supabase Secrets (Dashboard -> Edge Functions -> Secrets):
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   PUSH_WEBHOOK_SECRET (optional shared header secret for server-to-function calls)
//   VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT (or FCM_SERVER_KEY for Android/FCM)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

interface PushPayloadRequest {
  userId: string;
  title: string;
  body: string;
  category?: string;
  linkSection?: string;
  url?: string;
  metadata?: Record<string, unknown>;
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
  const webhookSecret = Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() ?? '';

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Server secrets are not configured.' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const headerSecret = (req.headers.get('x-webhook-secret') ?? '').trim();

  const authorizedByServiceRole = timingSafeMatch(bearer, serviceRoleKey);
  const authorizedByWebhookSecret = Boolean(webhookSecret && timingSafeMatch(headerSecret, webhookSecret));
  if (!authorizedByServiceRole && !authorizedByWebhookSecret) {
    return new Response(JSON.stringify({ error: 'Unauthorized caller.' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let payload: PushPayloadRequest;
  try {
    payload = (await req.json()) as PushPayloadRequest;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON request body.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const userId = String(payload.userId ?? '').trim();
  const title = String(payload.title ?? '').trim().slice(0, 140);
  const body = String(payload.body ?? '').trim().slice(0, 500);
  if (!userId || !title || !body) {
    return new Response(JSON.stringify({ error: 'userId, title, and body are required.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Always persist transactional in-app notification for the Bell Drawer
  const { data: notifRow, error: notifErr } = await adminClient
    .from('in_app_notifications')
    .insert({
      user_id: userId,
      title,
      body,
      category: String(payload.category || 'general').slice(0, 48),
      link_section: payload.linkSection ? String(payload.linkSection).slice(0, 48) : null,
      metadata: payload.metadata ?? {},
    })
    .select('id, created_at')
    .single();

  if (notifErr) {
    return new Response(JSON.stringify({ error: notifErr.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  // 2. Fetch active browser/mobile push subscriptions for this user
  const { data: subs } = await adminClient
    .from('push_subscriptions')
    .select('id, endpoint, p256dh, auth, platform')
    .eq('user_id', userId);

  const subscriptions = subs ?? [];
  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim() ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY')?.trim() ?? '';
  const fcmServerKey = Deno.env.get('FCM_SERVER_KEY')?.trim() ?? '';

  let sentCount = 0;
  let skippedCount = 0;
  const staleIds: string[] = [];

  for (const sub of subscriptions) {
    const endpoint = String(sub.endpoint ?? '').trim();
    if (!endpoint) continue;

    // FCM Token / Endpoint dispatch when FCM_SERVER_KEY is configured
    if (fcmServerKey && endpoint.startsWith('https://fcm.googleapis.com/')) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `key=${fcmServerKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            notification: { title, body },
            data: {
              url: payload.url || '/',
              section: payload.linkSection || 'dashboard',
              category: payload.category || 'general',
            },
          }),
        });
        if (res.status === 404 || res.status === 410) {
          staleIds.push(String(sub.id));
        } else if (res.ok) {
          sentCount += 1;
        } else {
          skippedCount += 1;
        }
      } catch {
        skippedCount += 1;
      }
      continue;
    }

    // Standard Web Push VAPID delivery hook (import npm:web-push@3.6.7 in Deno if sending encrypted payloads)
    if (vapidPublicKey && vapidPrivateKey) {
      // NOTE: Enable `import webpush from 'npm:web-push@3.6.7'` when VAPID secrets are set in Supabase.
      // Leaving encrypted VAPID dispatch guarded so zero private key material lives in code.
      skippedCount += 1;
    } else {
      skippedCount += 1;
    }
  }

  if (staleIds.length > 0) {
    await adminClient.from('push_subscriptions').delete().in('id', staleIds);
  }

  return new Response(
    JSON.stringify({
      ok: true,
      notificationId: notifRow.id,
      subscriptionsFound: subscriptions.length,
      sentCount,
      skippedCount,
      prunedStale: staleIds.length,
    }),
    {
      status: 200,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    }
  );
});
