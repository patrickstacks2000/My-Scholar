// Supabase Edge Function: web-push-relay
// Relays Web Push notifications via npm:web-push@3.6.7 using VAPID credentials.
// Deploy: npx supabase functions deploy web-push-relay --no-verify-jwt
// Required Secrets:
//   PUSH_DISPATCH_SECRET
//   VAPID_PUBLIC_KEY
//   VAPID_PRIVATE_KEY
//   VAPID_SUBJECT (default: mailto:myscholarsupport@axiomtech.run.place)

import webpush from 'npm:web-push@3.6.7';

interface WebPushRelayPayload {
  subscription?: {
    endpoint?: string;
    keys?: {
      p256dh?: string;
      auth?: string;
    };
  };
  payload?: {
    title?: string;
    body?: string;
    url?: string;
    category?: string;
    tag?: string;
  };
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

  const dispatchSecret =
    Deno.env.get('PUSH_DISPATCH_SECRET')?.trim() ||
    Deno.env.get('PUSH_WEBHOOK_SECRET')?.trim() ||
    Deno.env.get('WEB_PUSH_RELAY_SECRET')?.trim() ||
    '';

  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const headerSecret = (req.headers.get('x-webhook-secret') ?? '').trim();

  const authorized =
    Boolean(dispatchSecret) &&
    (timingSafeMatch(bearer, dispatchSecret) || timingSafeMatch(headerSecret, dispatchSecret));

  if (!authorized) {
    return new Response(JSON.stringify({ error: 'Unauthorized.' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const vapidPublicKey = Deno.env.get('VAPID_PUBLIC_KEY')?.trim() ?? '';
  const vapidPrivateKey = Deno.env.get('VAPID_PRIVATE_KEY')?.trim() ?? '';
  const vapidSubject =
    Deno.env.get('VAPID_SUBJECT')?.trim() || 'mailto:myscholarsupport@axiomtech.run.place';

  if (!vapidPublicKey || !vapidPrivateKey) {
    return new Response(JSON.stringify({ error: 'VAPID keys not configured.' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let bodyJson: WebPushRelayPayload;
  try {
    bodyJson = (await req.json()) as WebPushRelayPayload;
  } catch {
    return new Response(JSON.stringify({ error: 'Invalid JSON payload.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const sub = bodyJson.subscription;
  const endpoint = String(sub?.endpoint ?? '').trim();
  const p256dh = String(sub?.keys?.p256dh ?? '').trim();
  const auth = String(sub?.keys?.auth ?? '').trim();

  if (!endpoint || !p256dh || !auth) {
    return new Response(JSON.stringify({ error: 'Invalid or incomplete subscription object.' }), {
      status: 400,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const notificationPayload = JSON.stringify({
    title: String(bodyJson.payload?.title ?? 'My Scholar').trim(),
    body: String(bodyJson.payload?.body ?? 'New notification').trim(),
    url: String(bodyJson.payload?.url ?? '/').trim(),
    category: String(bodyJson.payload?.category ?? 'system').trim(),
    tag: String(bodyJson.payload?.tag ?? 'myscholar-alert').trim(),
  });

  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
    const result = await webpush.sendNotification(
      {
        endpoint,
        keys: { p256dh, auth },
      },
      notificationPayload,
      { TTL: 3600 }
    );

    return new Response(
      JSON.stringify({
        ok: true,
        statusCode: result.statusCode || 201,
      }),
      {
        status: 200,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    );
  } catch (err) {
    const statusCode = (err as { statusCode?: number } | null)?.statusCode || 502;
    const errorMessage = err instanceof Error ? err.message : String(err);

    return new Response(
      JSON.stringify({
        ok: false,
        statusCode,
        error: errorMessage,
      }),
      {
        status: statusCode === 404 || statusCode === 410 ? 410 : 502,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      }
    );
  }
});
