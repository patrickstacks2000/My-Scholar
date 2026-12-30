// Supabase Edge Function: send-email-reminders
// Reads due reminders from public.reminder_logs, sends transactional emails via Brevo,
// and records the delivery result (sent_at, provider_message_id, last_error, attempt_count).
// Idempotent: rows are claimed pending -> processing, and only rows holding a claim send.
// Secrets: BREVO_API_KEY, BREVO_SENDER_EMAIL, BREVO_SENDER_NAME, SUPABASE_SERVICE_ROLE_KEY.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Client-Info, Apikey, X-Cron-Secret',
};

const SUPPORT_EMAIL = 'myscholarsupport@axiomtech.run.place';
const APP_URLS = ['https://my-scholar.fly.dev', 'https://axiomtech.run.place'];
const MAX_ATTEMPTS = 3;
const BATCH_SIZE = 25;

function escapeHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildReminderEmail(params: {
  recipientName: string;
  subject: string;
  bodyText: string;
  deepLink: string;
}): { subject: string; htmlContent: string; textContent: string } {
  const safeName = escapeHtml(params.recipientName);
  const safeSubject = escapeHtml(params.subject);
  const safeBodyHtml = escapeHtml(params.bodyText).replace(/\r?\n/g, '<br />');
  const safeLink = escapeHtml(params.deepLink);

  const htmlContent = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Reminder</p>
      <h1 style="margin: 0 0 16px; font-size: 20px; color: #0f172a;">${safeSubject}</h1>
      <p style="margin: 0 0 12px; font-size: 14px; color: #334155;">Hello ${safeName},</p>
      <div style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #1e293b;">${safeBodyHtml}</div>
      <p style="margin: 0 0 20px;">
        <a href="${safeLink}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 11px 20px; border-radius: 8px;">Open My Scholar</a>
      </p>
      <p style="margin: 0 0 12px; font-size: 12px; color: #64748b; word-break: break-all;">
        If the button does not work, copy this link: ${safeLink}
      </p>
      <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
      <p style="margin: 0; font-size: 12px; color: #64748b;">
        Also available at <strong>${escapeHtml(APP_URLS[1])}</strong> · Questions? Reach us at <strong>${SUPPORT_EMAIL}</strong><br />
        Axiom Youth Foundation / My Scholar
      </p>
    </div>
  </div>`;

  const textContent = [
    `My Scholar — ${params.subject}`,
    `Hello ${params.recipientName},`,
    params.bodyText,
    `Open My Scholar: ${params.deepLink}`,
    `Also available at ${APP_URLS[1]}`,
    `Support: ${SUPPORT_EMAIL} · Axiom Youth Foundation / My Scholar`,
  ].join('\n');

  return { subject: params.subject, htmlContent, textContent };
}

async function sendViaBrevo(params: {
  apiKey: string;
  senderEmail: string;
  senderName: string;
  toEmail: string;
  toName: string;
  subject: string;
  htmlContent: string;
  textContent: string;
  dedupeKey: string;
  reminderType: string;
}): Promise<{ ok: boolean; messageId: string | null; error: string | null }> {
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': params.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: params.senderName, email: params.senderEmail },
        replyTo: { email: SUPPORT_EMAIL, name: 'Axiom Youth Foundation / My Scholar' },
        to: [{ email: params.toEmail, name: params.toName }],
        subject: params.subject,
        htmlContent: params.htmlContent,
        textContent: params.textContent,
        headers: { 'X-MyScholar-Dedupe-Key': params.dedupeKey },
        tags: ['reminder', params.reminderType],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const json = (await res.json().catch(() => ({}))) as { messageId?: string; message?: string };
    if (res.ok) {
      return { ok: true, messageId: String(json.messageId || `brevo:${params.dedupeKey}`), error: null };
    }
    return { ok: false, messageId: null, error: json.message || `Brevo HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, messageId: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function claimDueReminder(
  admin: SupabaseClient,
  rowId: string
): Promise<boolean> {
  const { data, error } = await admin
    .from('reminder_logs')
    .update({ status: 'processing', updated_at: new Date().toISOString() })
    .eq('id', rowId)
    .in('status', ['pending', 'failed'])
    .lt('attempt_count', MAX_ATTEMPTS)
    .select('id')
    .maybeSingle();

  return Boolean(data?.id) && !error;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
    const brevoApiKey = Deno.env.get('BREVO_API_KEY')?.trim() ?? '';
    const senderEmail = Deno.env.get('BREVO_SENDER_EMAIL')?.trim() || 'myscholarsupport@axiomtech.run.place';
    const senderName = Deno.env.get('BREVO_SENDER_NAME')?.trim() || 'My Scholar';

    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'Supabase server secrets missing.' }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Authorization: service-role key (server) or a shared cron secret.
    const bearer = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
    const cronSecret = Deno.env.get('CRON_SECRET')?.trim() ?? '';
    const headerCron = (req.headers.get('x-cron-secret') ?? '').trim();
    const authedViaCron = Boolean(cronSecret) && (bearer === cronSecret || headerCron === cronSecret);
    if (bearer !== serviceRoleKey && !authedViaCron) {
      return new Response(JSON.stringify({ error: 'Unauthorized.' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    if (!brevoApiKey) {
      return new Response(JSON.stringify({ error: 'BREVO_API_KEY is not configured.' }), {
        status: 503,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Optional body: { testReminderId } to force-send a single pending test reminder
    // even if it already attempted; otherwise all due reminders are processed.
    let testReminderId = '';
    try {
      const body = (await req.json()) as { testReminderId?: string } | null;
      if (body && typeof body.testReminderId === 'string') {
        testReminderId = body.testReminderId.trim();
      }
    } catch {
      // no body is fine
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    let query = admin
      .from('reminder_logs')
      .select('id, user_id, recipient_email, recipient_name, reminder_type, subject, body_text, deep_link, dedupe_key, attempt_count')
      .in('status', ['pending', 'failed'])
      .lt('attempt_count', MAX_ATTEMPTS)
      .lte('scheduled_for', new Date().toISOString())
      .order('scheduled_for', { ascending: true })
      .limit(BATCH_SIZE);

    if (testReminderId) {
      query = query.eq('id', testReminderId);
    }

    const { data: dueRows, error: dueErr } = await query;
    if (dueErr) {
      return new Response(JSON.stringify({ error: dueErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let sent = 0;
    let failed = 0;
    const results: Array<{ id: string; status: string; error?: string }> = [];

    for (const row of (dueRows ?? []) as Array<{
      id: string;
      recipient_email: string;
      recipient_name?: string | null;
      reminder_type: string;
      subject?: string | null;
      body_text?: string | null;
      deep_link?: string | null;
      dedupe_key?: string | null;
      attempt_count?: number | null;
    }>) {
      // Skip anything already sent (idempotency belt-and-suspenders).
      const prior = await admin
        .from('reminder_logs')
        .select('status')
        .eq('id', row.id)
        .maybeSingle();
      if (prior.data?.status === 'sent') {
        results.push({ id: row.id, status: 'idempotent_skip' });
        continue;
      }

      const claimed = await claimDueReminder(admin, row.id);
      if (!claimed) {
        results.push({ id: row.id, status: 'claim_lost' });
        continue;
      }

      if (!row.recipient_email || !row.recipient_email.includes('@')) {
        await admin
          .from('reminder_logs')
          .update({
            status: 'failed',
            last_error: 'missing_recipient_email',
            attempt_count: (row.attempt_count ?? 0) + 1,
            updated_at: new Date().toISOString(),
          })
          .eq('id', row.id);
        failed += 1;
        results.push({ id: row.id, status: 'failed', error: 'missing_recipient_email' });
        continue;
      }

      const deepLink = row.deep_link?.trim() || APP_URLS[0];
      const { subject, htmlContent, textContent } = buildReminderEmail({
        recipientName: row.recipient_name?.trim() || 'Scholar',
        subject: row.subject?.trim() || 'My Scholar Reminder',
        bodyText: row.body_text?.trim() || '',
        deepLink,
      });

      const brevo = await sendViaBrevo({
        apiKey: brevoApiKey,
        senderEmail,
        senderName,
        toEmail: row.recipient_email,
        toName: row.recipient_name?.trim() || 'Scholar',
        subject,
        htmlContent,
        textContent,
        dedupeKey: row.dedupe_key || `reminder:${row.id}`,
        reminderType: row.reminder_type,
      });

      const nowIso = new Date().toISOString();
      if (brevo.ok) {
        await admin
          .from('reminder_logs')
          .update({
            status: 'sent',
            provider: 'brevo',
            provider_message_id: brevo.messageId,
            sent_at: nowIso,
            attempt_count: (row.attempt_count ?? 0) + 1,
            last_error: null,
            updated_at: nowIso,
          })
          .eq('id', row.id);
        sent += 1;
        results.push({ id: row.id, status: 'sent', providerId: brevo.messageId ?? undefined });
      } else {
        await admin
          .from('reminder_logs')
          .update({
            status: 'failed',
            last_error: (brevo.error || 'Brevo dispatch failed').slice(0, 500),
            attempt_count: (row.attempt_count ?? 0) + 1,
            updated_at: nowIso,
          })
          .eq('id', row.id);
        failed += 1;
        results.push({ id: row.id, status: 'failed', error: brevo.error ?? undefined });
      }
    }

    return new Response(JSON.stringify({ ok: true, checked: dueRows?.length ?? 0, sent, failed, results }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Unexpected dispatch failure.' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
