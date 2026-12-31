// Supabase Edge Function: dispatch-email-reminders
// Claims due `pending` rows from public.email_reminders in batches, sends
// transactional emails via Brevo POST https://api.brevo.com/v3/smtp/email with
// Idempotency-Key = row.dedupe_key, and records status / last_error / sent_at.
// Also creates matching in-app notifications for `in_app` and `both` reminders.
//
// Deploy:
//   npx supabase functions deploy dispatch-email-reminders --no-verify-jwt
//
// Required Edge Function Secrets:
//   SUPABASE_URL
//   SUPABASE_SERVICE_ROLE_KEY
//   BREVO_API_KEY
//   BREVO_SENDER_EMAIL   (fallback: BREVO_FROM_EMAIL or myscholarsupport@axiomtech.run.place)
//   BREVO_SENDER_NAME    (fallback: BREVO_FROM_NAME or My Scholar)
//   CRON_SECRET          (matches Vault `secret_key` used by pg_cron)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const ALLOWED_ORIGINS = new Set([
  'https://my-scholar.fly.dev',
  'https://axiomtech.run.place',
]);

function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const allowOrigin = ALLOWED_ORIGINS.has(origin) ? origin : 'https://my-scholar.fly.dev';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    Vary: 'Origin',
  };
}

function hasUnsafeEmailHtml(rawHtml: string): boolean {
  return /<\s*(script|iframe|object|embed|form|style\s+[^>]*expression)\b|on[a-z]+\s*=|javascript:/i.test(
    rawHtml
  );
}

const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const MAX_BATCH_SIZE = 50;
const MAX_RETRY_ATTEMPTS = 3;

interface EmailReminderRow {
  id: string;
  user_id: string;
  dedupe_key: string;
  recipient_email?: string | null;
  reminder_type?: string | null;
  channel?: 'email' | 'in_app' | 'both' | null;
  subject: string;
  html_body: string;
  text_body: string;
  scheduled_for: string;
  status: 'pending' | 'processing' | 'sent' | 'failed';
  attempts: number;
  last_error: string | null;
}

function inferReminderMeta(row: EmailReminderRow): {
  channel: 'email' | 'in_app' | 'both';
  reminderType: string;
} {
  const key = String(row.dedupe_key ?? '');
  let channel: 'email' | 'in_app' | 'both' =
    row.channel === 'in_app' || row.channel === 'both' || row.channel === 'email'
      ? row.channel
      : 'email';
  let reminderType = String(row.reminder_type ?? '').trim();

  if (!row.channel) {
    if (key.startsWith('study_in_app_')) channel = 'in_app';
    else if (
      key.startsWith('study_both_') ||
      key.startsWith('renewal_3d_') ||
      key.startsWith('grace_period_')
    ) {
      channel = 'both';
    } else {
      channel = 'email';
    }
  }

  if (!reminderType) {
    if (key.startsWith('renewal_3d_') || key.startsWith('manual_renewal_')) {
      reminderType = 'renewal_reminder_3d';
    } else if (key.startsWith('grace_period_')) {
      reminderType = 'grace_period';
    } else if (key.includes('exam_countdown')) {
      reminderType = 'exam_countdown';
    } else if (key.includes('weekly_topic')) {
      reminderType = 'weekly_topic';
    } else {
      reminderType = 'custom';
    }
  }

  return { channel, reminderType };
}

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

function parseSender(
  rawEmail: string | undefined,
  rawName: string | undefined
): { email: string; name: string } {
  const emailTrimmed = String(rawEmail ?? '').trim();
  const fallbackName = String(rawName ?? '').trim() || 'My Scholar';
  const angleMatch = emailTrimmed.match(/^(.*)<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>$/);
  if (angleMatch) {
    return {
      name: angleMatch[1].replace(/^["']|["']$/g, '').trim() || fallbackName,
      email: angleMatch[2].trim(),
    };
  }
  return {
    name: fallbackName,
    email: emailTrimmed && emailTrimmed.includes('@')
      ? emailTrimmed
      : 'myscholarsupport@axiomtech.run.place',
  };
}

function buildFallbackHtml(subject: string, textBody: string, recipientName: string): string {
  const safeSubject = escapeHtml(subject);
  const safeName = escapeHtml(recipientName || 'Scholar');
  const safeBody = escapeHtml(textBody).replace(/\r?\n/g, '<br />');
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
      <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
        <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Study Reminder</p>
        <h1 style="margin: 0 0 14px; font-size: 20px; color: #0f172a;">${safeSubject}</h1>
        <p style="margin: 0 0 12px; font-size: 14px; color: #334155;">Hello ${safeName},</p>
        <div style="margin: 0 0 20px; font-size: 14px; line-height: 1.6; color: #1e293b;">${safeBody}</div>
        <p style="margin: 0 0 18px;">
          <a href="https://my-scholar.fly.dev" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Open My Scholar</a>
        </p>
        <hr style="border: 0; border-top: 1px solid #e2e8f0; margin: 18px 0;" />
        <p style="margin: 0; font-size: 12px; color: #64748b;">Support: <strong>myscholarsupport@axiomtech.run.place</strong> · my-scholar.fly.dev · axiomtech.run.place</p>
      </div>
    </div>
  `.trim();
}

async function resolveRecipient(
  adminClient: ReturnType<typeof createClient>,
  row: EmailReminderRow
): Promise<{ email: string; name: string; optedOut: boolean }> {
  let email = String(row.recipient_email ?? '').trim().toLowerCase();
  let name = 'Scholar';
  let optedOut = false;

  try {
    const { data: profile } = await adminClient
      .from('profiles')
      .select('email, correspondence_email, full_name, username')
      .eq('id', row.user_id)
      .maybeSingle();

    if (profile) {
      if (!email) {
        email = String(profile.correspondence_email || profile.email || '')
          .trim()
          .toLowerCase();
      }
      name = String(profile.full_name || profile.username || 'Scholar').trim() || 'Scholar';
    }
  } catch {
    // Continue to auth.admin lookup
  }

  try {
    const { data: authData } = await adminClient.auth.admin.getUserById(row.user_id);
    const authUser = authData?.user;
    if (authUser) {
      if (!email && authUser.email) {
        email = authUser.email.trim().toLowerCase();
      }
      if (authUser.user_metadata?.email_reminders_opt_in === false) {
        optedOut = true;
      }
    }
  } catch {
    // Ignore lookup error
  }

  return { email, name, optedOut };
}

async function insertInAppNotification(
  adminClient: ReturnType<typeof createClient>,
  row: EmailReminderRow
): Promise<void> {
  const payload = {
    user_id: row.user_id,
    category: 'system',
    title: row.subject.slice(0, 140),
    body: row.text_body.slice(0, 300),
    action_url: '/reminders',
  };
  await adminClient.from('notifications').insert(payload).catch(() => undefined);
}

Deno.serve(async (req: Request) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const cronSecret = Deno.env.get('CRON_SECRET')?.trim() ?? '';
  const brevoApiKey = Deno.env.get('BREVO_API_KEY')?.trim() ?? '';
  const sender = parseSender(
    Deno.env.get('BREVO_SENDER_EMAIL') ?? Deno.env.get('BREVO_FROM_EMAIL'),
    Deno.env.get('BREVO_SENDER_NAME') ?? Deno.env.get('BREVO_FROM_NAME')
  );

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: 'Supabase environment secrets missing.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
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
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let requestedBatch = 25;
  try {
    const body = (await req.json()) as { batch_size?: number };
    if (typeof body?.batch_size === 'number' && Number.isFinite(body.batch_size)) {
      requestedBatch = Math.max(1, Math.min(Math.trunc(body.batch_size), MAX_BATCH_SIZE));
    }
  } catch {
    // Empty body is fine
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1. Handle due in-app-only reminders first (does not require Brevo key)
  let inAppDelivered = 0;
  const inAppClaim = await adminClient.rpc('claim_due_in_app_reminders', {
    p_batch_size: requestedBatch,
  });
  if (!inAppClaim.error && Array.isArray(inAppClaim.data)) {
    for (const row of inAppClaim.data as EmailReminderRow[]) {
      await insertInAppNotification(adminClient, row);
      const sentAt = new Date().toISOString();
      await adminClient
        .from('email_reminders')
        .update({ status: 'sent', sent_at: sentAt, last_error: null })
        .eq('id', row.id);
      inAppDelivered += 1;
    }
  }

  // 2. Claim due reminders atomically (RPC if installed, else conditional UPDATE on core columns)
  let claimedRows: EmailReminderRow[] = [];
  const rpcClaim = await adminClient.rpc('claim_due_email_reminders', {
    p_batch_size: requestedBatch,
  });

  if (!rpcClaim.error && Array.isArray(rpcClaim.data)) {
    claimedRows = rpcClaim.data as EmailReminderRow[];
  } else {
    const nowIso = new Date().toISOString();
    const { data: candidates, error: fetchErr } = await adminClient
      .from('email_reminders')
      .select('id, user_id, dedupe_key, subject, html_body, text_body, scheduled_for, status, attempts, last_error')
      .eq('status', 'pending')
      .lte('scheduled_for', nowIso)
      .order('scheduled_for', { ascending: true })
      .limit(requestedBatch);

    if (fetchErr) {
      return new Response(JSON.stringify({ error: fetchErr.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    for (const cand of (candidates ?? []) as EmailReminderRow[]) {
      const nextAttempts = Number(cand.attempts ?? 0) + 1;
      const { data: claimed } = await adminClient
        .from('email_reminders')
        .update({
          status: 'processing',
          attempts: nextAttempts,
        })
        .eq('id', cand.id)
        .eq('status', 'pending')
        .select('id, user_id, dedupe_key, subject, html_body, text_body, scheduled_for, status, attempts, last_error')
        .maybeSingle();
      if (claimed) {
        claimedRows.push(claimed as EmailReminderRow);
      }
    }
  }

  if (claimedRows.length === 0) {
    return new Response(
      JSON.stringify({
        ok: true,
        claimed: 0,
        sent: 0,
        failed: 0,
        requeued: 0,
        skipped: 0,
        inAppDelivered,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }

  if (!brevoApiKey) {
    // Requeue claimed rows cleanly so nothing gets stranded in 'processing'
    for (const row of claimedRows) {
      await adminClient
        .from('email_reminders')
        .update({
          status: 'pending',
          last_error: 'BREVO_API_KEY is not configured.',
        })
        .eq('id', row.id);
    }
    return new Response(JSON.stringify({ error: 'BREVO_API_KEY is not configured.' }), {
      status: 503,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  let sent = 0;
  let failed = 0;
  let requeued = 0;
  let skipped = 0;

  for (const row of claimedRows) {
    const doneIso = new Date().toISOString();
    const { channel, reminderType } = inferReminderMeta(row);

    if (channel === 'in_app') {
      await insertInAppNotification(adminClient, row);
      await adminClient
        .from('email_reminders')
        .update({
          status: 'sent',
          sent_at: doneIso,
          last_error: null,
        })
        .eq('id', row.id);
      inAppDelivered += 1;
      continue;
    }

    if (channel === 'both') {
      await insertInAppNotification(adminClient, row);
    }

    const { email, name, optedOut } = await resolveRecipient(adminClient, row);
    const isEssential =
      reminderType === 'renewal_reminder_3d' || reminderType === 'grace_period';

    if (optedOut && !isEssential) {
      skipped += 1;
      await adminClient
        .from('email_reminders')
        .update({
          status: 'sent',
          sent_at: doneIso,
          last_error: 'Skipped email: user opted out of email reminders.',
        })
        .eq('id', row.id);
      continue;
    }

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      failed += 1;
      await adminClient
        .from('email_reminders')
        .update({
          status: 'failed',
          last_error: 'Missing valid recipient email address.',
        })
        .eq('id', row.id);
      continue;
    }

    const textContent = String(row.text_body ?? '').trim();
    const subject = String(row.subject ?? 'My Scholar Reminder').trim();
    const rawHtml = String(row.html_body ?? '').trim();
    const htmlContent =
      rawHtml && !hasUnsafeEmailHtml(rawHtml)
        ? rawHtml
        : buildFallbackHtml(subject, textContent, name);

    const requestBody = (includeIdempotencyHeader: boolean) => ({
      sender,
      replyTo: { email: sender.email, name: sender.name },
      to: [{ email, name }],
      subject,
      htmlContent,
      textContent,
      headers: {
        ...(includeIdempotencyHeader ? { 'Idempotency-Key': row.dedupe_key } : {}),
        'X-MyScholar-Dedupe-Key': row.dedupe_key,
      },
      tags: ['email-reminder', reminderType || 'custom'],
    });

    try {
      let brevoRes = await fetch(BREVO_ENDPOINT, {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(requestBody(true)),
      });

      let brevoJson = (await brevoRes.json().catch(() => ({}))) as {
        messageId?: string;
        message?: string;
      };

      // If Brevo ever rejects the custom Idempotency-Key header with 400, retry once with X-MyScholar-Dedupe-Key
      if (
        brevoRes.status === 400 &&
        /idempotency/i.test(String(brevoJson.message ?? ''))
      ) {
        brevoRes = await fetch(BREVO_ENDPOINT, {
          method: 'POST',
          headers: {
            'api-key': brevoApiKey,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify(requestBody(false)),
        });
        brevoJson = (await brevoRes.json().catch(() => ({}))) as {
          messageId?: string;
          message?: string;
        };
      }

      const finishIso = new Date().toISOString();

      if (brevoRes.ok) {
        sent += 1;
        await adminClient
          .from('email_reminders')
          .update({
            status: 'sent',
            sent_at: finishIso,
            last_error: null,
          })
          .eq('id', row.id);
      } else {
        const errText = String(brevoJson.message || `Brevo HTTP ${brevoRes.status}`).slice(0, 500);
        const isRetryable = brevoRes.status === 429 || brevoRes.status >= 500;
        if (isRetryable && Number(row.attempts ?? 1) < MAX_RETRY_ATTEMPTS) {
          requeued += 1;
          await adminClient
            .from('email_reminders')
            .update({
              status: 'pending',
              last_error: errText,
            })
            .eq('id', row.id);
        } else {
          failed += 1;
          await adminClient
            .from('email_reminders')
            .update({
              status: 'failed',
              last_error: errText,
            })
            .eq('id', row.id);
        }
      }
    } catch (err) {
      const errText = (err instanceof Error ? err.message : 'Network error calling Brevo.').slice(
        0,
        500
      );
      if (Number(row.attempts ?? 1) < MAX_RETRY_ATTEMPTS) {
        requeued += 1;
        await adminClient
          .from('email_reminders')
          .update({
            status: 'pending',
            last_error: errText,
          })
          .eq('id', row.id);
      } else {
        failed += 1;
        await adminClient
          .from('email_reminders')
          .update({
            status: 'failed',
            last_error: errText,
          })
          .eq('id', row.id);
      }
    }
  }

  return new Response(
    JSON.stringify({
      ok: true,
      claimed: claimedRows.length,
      sent,
      failed,
      requeued,
      skipped,
      inAppDelivered,
    }),
    { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
  );
});
