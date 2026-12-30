// Supabase Edge Function: send-expiring-subscription-reminders
// Daily scheduled cron job querying public.expiring_subscriptions_3d and sending Brevo reminders.
// Deploy: npx supabase functions deploy send-expiring-subscription-reminders --no-verify-jwt
// Required Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, BREVO_API_KEY, CRON_SECRET (or RECEIPT_WEBHOOK_SECRET)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
};

function timingSafeMatch(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseBrevoSender(rawFrom: string, fallbackName: string): { name: string; email: string } {
  const trimmed = rawFrom.trim();
  const angleMatch = trimmed.match(/^(.*)<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>$/);
  if (angleMatch) {
    const parsedName = angleMatch[1].replace(/^["']|["']$/g, '').trim() || fallbackName;
    return { name: parsedName, email: angleMatch[2].trim() };
  }
  return {
    name: fallbackName || 'My Scholar',
    email: trimmed || 'myscholarsupport@axiomtech.run.place',
  };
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
  const cronSecret =
    Deno.env.get('CRON_SECRET')?.trim() || Deno.env.get('RECEIPT_WEBHOOK_SECRET')?.trim() || '';
  const brevoApiKey = Deno.env.get('BREVO_API_KEY')?.trim() ?? '';
  const sender = parseBrevoSender(
    Deno.env.get('BREVO_FROM_EMAIL')?.trim() || 'myscholarsupport@axiomtech.run.place',
    Deno.env.get('BREVO_FROM_NAME')?.trim() || 'My Scholar'
  );
  const appBaseUrl = (Deno.env.get('APP_URL')?.trim() || 'https://myscholar.app').replace(/\/+$/, '');

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Supabase secrets missing.' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  const headerCron = (req.headers.get('x-cron-secret') ?? '').trim();
  if (
    !timingSafeMatch(bearer, serviceRoleKey) &&
    !(cronSecret && (timingSafeMatch(headerCron, cronSecret) || timingSafeMatch(bearer, cronSecret)))
  ) {
    return new Response(JSON.stringify({ error: 'Unauthorized.' }), {
      status: 401,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  if (!brevoApiKey) {
    return new Response(JSON.stringify({ error: 'BREVO_API_KEY is not configured.' }), {
      status: 503,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: expiringRows, error: viewErr } = await adminClient
    .from('expiring_subscriptions_3d')
    .select('*');

  if (viewErr) {
    return new Response(JSON.stringify({ error: viewErr.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of (expiringRows ?? []) as Array<Record<string, unknown>>) {
    const userId = String(row.user_id ?? '').trim();
    const expiresAtIso = String(row.expires_at ?? '').trim();
    const email = String(row.email ?? '').trim();
    const name = String(row.full_name ?? row.username ?? 'Scholar').trim() || 'Scholar';
    if (!userId || !expiresAtIso || !email.includes('@')) continue;

    const expiresDate = expiresAtIso.slice(0, 10);
    const dedupeKey = `sub_exp_3d:${userId}:${expiresDate}`;

    const existing = await adminClient
      .from('email_deliveries')
      .select('status')
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();

    if (!existing.error && existing.data?.status === 'sent') {
      skipped += 1;
      continue;
    }

    const formattedExpiry = new Date(expiresAtIso).toLocaleDateString('en-ZM', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    const advanceRenewUrl = `${appBaseUrl}/?section=payments&billing_mode=advance`;

    const subject = `My Scholar Renewal Reminder · Subscription expires ${formattedExpiry}`;
    const htmlContent = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
        <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
          <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Subscription Renewal</p>
          <h1 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">Your Monthly Plan Expires Soon</h1>
          <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #475569;">Hello ${escapeHtml(name)}, your My Scholar monthly subscription expires on <strong>${escapeHtml(formattedExpiry)} (UTC)</strong>.</p>
          <p style="margin: 0 0 16px; font-size: 13px; color: #334155;">Plan: <strong>ZMW 30.00 / 30 days</strong>. Renewing in advance stacks an extra 30 days onto your current expiry date.</p>
          <p style="margin: 0 0 16px;"><a href="${escapeHtml(advanceRenewUrl)}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Renew in Advance (ZMW 30)</a></p>
          <p style="margin: 0; font-size: 12px; color: #64748b;">Support: <strong>myscholarsupport@axiomtech.run.place</strong> · Axiom Youth Foundation / My Scholar</p>
        </div>
      </div>`;
    const textContent = `Hello ${name}, your ZMW 30 / 30 days My Scholar plan expires on ${formattedExpiry} (UTC). Renew in advance: ${advanceRenewUrl}. Support: myscholarsupport@axiomtech.run.place`;

    const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoApiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        replyTo: { email: 'myscholarsupport@axiomtech.run.place', name: 'Axiom Youth Foundation / My Scholar' },
        to: [{ email, name }],
        subject,
        htmlContent,
        textContent,
        tags: ['subscription-expiry-3d'],
      }),
    });

    const brevoJson = (await brevoRes.json().catch(() => ({}))) as { messageId?: string; message?: string };
    const nowIso = new Date().toISOString();

    if (brevoRes.ok) {
      sent += 1;
      await adminClient.from('email_deliveries').upsert(
        {
          dedupe_key: dedupeKey,
          email_type: 'subscription_expiry_reminder',
          recipient_email: email,
          user_id: userId,
          status: 'sent',
          provider: 'brevo',
          provider_message_id: String(brevoJson.messageId || `brevo:${dedupeKey}`),
          sent_at: nowIso,
          payload: { expires_at: expiresAtIso, expires_date: expiresDate },
          updated_at: nowIso,
        },
        { onConflict: 'dedupe_key' }
      );
    } else {
      failed += 1;
      await adminClient.from('email_deliveries').upsert(
        {
          dedupe_key: dedupeKey,
          email_type: 'subscription_expiry_reminder',
          recipient_email: email,
          user_id: userId,
          status: 'failed',
          provider: 'brevo',
          error_message: brevoJson.message || `Brevo HTTP ${brevoRes.status}`,
          updated_at: nowIso,
        },
        { onConflict: 'dedupe_key' }
      );
    }
  }

  return new Response(
    JSON.stringify({ ok: true, checked: (expiringRows ?? []).length, sent, skipped, failed }),
    { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
  );
});
