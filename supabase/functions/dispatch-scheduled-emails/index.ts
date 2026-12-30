// Supabase Edge Function: dispatch-scheduled-emails
// Picks up due rows from public.email_deliveries where status IN ('scheduled', 'pending')
// and scheduled_for <= now(), atomically claims each row, sends via Brevo, and records outcome.
// Deploy: npx supabase functions deploy dispatch-scheduled-emails --no-verify-jwt
// Required Secrets:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   CRON_SECRET
//   BREVO_API_KEY
//   BREVO_FROM_EMAIL (default: myscholarsupport@axiomtech.run.place)
//   BREVO_FROM_NAME (default: My Scholar)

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
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildHtmlEmail(subject: string, textBody: string, recipientName?: string | null): string {
  const safeSubject = escapeHtml(subject);
  const safeGreeting = recipientName ? `Hello ${escapeHtml(recipientName)},` : 'Hello,';
  const safeBody = escapeHtml(textBody).replace(/\r?\n/g, '<br />');
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Official Notice</p>
        <h1 style="margin: 0 0 16px; font-size: 20px; color: #0f172a;">${safeSubject}</h1>
        <p style="margin: 0 0 12px; font-size: 14px; color: #334155;">${safeGreeting}</p>
        <div style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #1e293b;">${safeBody}</div>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">Support: <strong>myscholarsupport@axiomtech.run.place</strong> · My Scholar</p>
      </div>
    </div>
  `.trim();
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
  const cronSecret = Deno.env.get('CRON_SECRET')?.trim() ?? '';
  const brevoApiKey = Deno.env.get('BREVO_API_KEY')?.trim() ?? '';
  const fromEmail =
    Deno.env.get('BREVO_FROM_EMAIL')?.trim() || 'myscholarsupport@axiomtech.run.place';
  const fromName = Deno.env.get('BREVO_FROM_NAME')?.trim() || 'My Scholar';

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Supabase secrets not configured.' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  const authHeader = req.headers.get('authorization') ?? '';
  const bearer = authHeader.replace(/^Bearer\s+/i, '').trim();
  const headerCron = (req.headers.get('x-cron-secret') ?? '').trim();

  const authorized =
    timingSafeMatch(bearer, serviceRoleKey) ||
    (Boolean(cronSecret) &&
      (timingSafeMatch(bearer, cronSecret) || timingSafeMatch(headerCron, cronSecret)));

  if (!authorized) {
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

  const nowIso = new Date().toISOString();
  const { data: dueRows, error: fetchErr } = await adminClient
    .from('email_deliveries')
    .select('id, recipient_email, user_id, subject, payload, status, scheduled_for')
    .eq('email_type', 'admin_scheduled')
    .in('status', ['scheduled', 'pending'])
    .lte('scheduled_for', nowIso)
    .order('scheduled_for', { ascending: true })
    .limit(50);

  if (fetchErr) {
    return new Response(JSON.stringify({ error: fetchErr.message }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  let sent = 0;
  let failed = 0;
  let skipped = 0;

  for (const row of (dueRows ?? []) as Array<{
    id: string;
    recipient_email: string;
    user_id?: string | null;
    subject?: string | null;
    payload?: { subject?: string; text?: string; recipient_name?: string | null; in_app_notify?: boolean } | null;
    status: string;
  }>) {
    // Atomic claim so overlapping cron ticks never double-send
    const { data: claimed, error: claimErr } = await adminClient
      .from('email_deliveries')
      .update({ status: 'processing', updated_at: new Date().toISOString() })
      .eq('id', row.id)
      .in('status', ['scheduled', 'pending'])
      .select('id')
      .maybeSingle();

    if (claimErr || !claimed) {
      skipped += 1;
      continue;
    }

    const email = String(row.recipient_email ?? '').trim();
    const subject = String(row.subject ?? row.payload?.subject ?? 'My Scholar Notice').trim();
    const textBody = String(row.payload?.text ?? '').trim();
    const recipientName = row.payload?.recipient_name ?? null;

    if (!email.includes('@') || !textBody) {
      failed += 1;
      await adminClient
        .from('email_deliveries')
        .update({
          status: 'failed',
          error_message: 'Missing valid recipient email or message body.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
      continue;
    }

    try {
      const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { email: fromEmail, name: fromName },
          replyTo: { email: fromEmail, name: fromName },
          to: [{ email, ...(recipientName ? { name: recipientName } : {}) }],
          subject,
          htmlContent: buildHtmlEmail(subject, textBody, recipientName),
          textContent: textBody,
          tags: ['admin-scheduled'],
        }),
      });

      const brevoJson = (await brevoRes.json().catch(() => ({}))) as {
        messageId?: string;
        message?: string;
      };
      const doneIso = new Date().toISOString();

      if (brevoRes.ok) {
        sent += 1;
        await adminClient
          .from('email_deliveries')
          .update({
            status: 'sent',
            provider_message_id: brevoJson.messageId ? String(brevoJson.messageId) : null,
            error_message: null,
            sent_at: doneIso,
            updated_at: doneIso,
          })
          .eq('id', row.id);

        if (row.payload?.in_app_notify && row.user_id && row.status === 'scheduled') {
          await adminClient
            .from('notifications')
            .insert({
              user_id: row.user_id,
              category: 'admin',
              title: subject.slice(0, 140),
              body: textBody.slice(0, 300),
              action_url: '/dashboard',
              metadata: { email_delivery_id: row.id },
            })
            .catch(() => undefined);
        }
      } else {
        failed += 1;
        await adminClient
          .from('email_deliveries')
          .update({
            status: 'failed',
            error_message: brevoJson.message || `Brevo HTTP ${brevoRes.status}`,
            updated_at: doneIso,
          })
          .eq('id', row.id);
      }
    } catch (err) {
      failed += 1;
      await adminClient
        .from('email_deliveries')
        .update({
          status: 'failed',
          error_message: err instanceof Error ? err.message : 'Network error sending email.',
          updated_at: new Date().toISOString(),
        })
        .eq('id', row.id);
    }
  }

  return new Response(
    JSON.stringify({ ok: true, checked: (dueRows ?? []).length, sent, failed, skipped }),
    { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
  );
});
