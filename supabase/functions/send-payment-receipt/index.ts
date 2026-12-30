// Supabase Edge Function: send-payment-receipt (STAGING ONLY)
// Deploy to STAGING ONLY (fails fast if SUPABASE_URL includes vppnkktmckbnjehzpnbq.supabase.co):
//   npx supabase functions deploy send-payment-receipt --no-verify-jwt
// Required Supabase Edge Function Secrets:
//   SUPABASE_URL (must NOT be vppnkktmckbnjehzpnbq.supabase.co)
//   SUPABASE_SERVICE_ROLE_KEY
//   RECEIPT_WEBHOOK_SECRET
//   BREVO_API_KEY
//   BREVO_FROM_EMAIL (defaults to myscholarsupport@axiomtech.run.place)
//   BREVO_FROM_NAME (defaults to My Scholar)

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

interface SendReceiptRequest {
  paymentId?: string;
  payment_id?: string;
  recipientEmail?: string;
  recipientName?: string;
  itemType?: string;
  item_type?: string;
  itemKey?: string;
  item_key?: string;
  entitlementExpiresAt?: string | null;
  stackedExpiry?: boolean;
  durationDays?: number;
}

const PRODUCTION_REF_HOST = 'vppnkktmckbnjehzpnbq.supabase.co';
const DEFAULT_SUPPORT_EMAIL = 'myscholarsupport@axiomtech.run.place';
const VALID_ITEM_KEY_REGEX = /^(subscription|course|short_course|paper):.+$/;
const MAX_BREVO_ATTEMPTS = 3;

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-webhook-secret',
};

function jsonResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function timingSafeMatch(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return aBytes.length > 0 && bBytes.length > 0 && diff === 0;
}

function escapeHtml(raw: string): string {
  return String(raw ?? '')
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
    email: trimmed && trimmed.includes('@') ? trimmed : DEFAULT_SUPPORT_EMAIL,
  };
}

function isSettledStatus(status: unknown, verStatus: unknown): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  const v = String(verStatus ?? '').trim().toLowerCase();
  const blocked = new Set([
    'pending',
    'pending_verification',
    'rejected',
    'declined',
    'failed',
    'refunded',
    'revoked',
    'cancelled',
    'chargeback',
  ]);
  if (blocked.has(s) || blocked.has(v)) return false;
  const settled = new Set(['approved', 'paid', 'completed', 'verified']);
  return settled.has(s) || settled.has(v);
}

function formatUtcDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toLocaleDateString('en-ZM', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function resolveItemType(payment: Record<string, unknown>, overrideType?: string): string {
  const explicit = String(overrideType || payment.item_type || '').trim().toLowerCase();
  if (['subscription', 'course', 'short_course', 'paper'].includes(explicit)) {
    return explicit;
  }
  if (explicit === 'paid_material') return 'paper';
  const cat = String(payment.payment_category || payment.payment_type || '').trim().toLowerCase();
  if (['subscription', 'course', 'short_course', 'paper'].includes(cat)) {
    return cat;
  }
  if (cat === 'paid_material') return 'paper';
  const plan = String(payment.plan || '').trim().toLowerCase();
  if (plan.startsWith('short_course:') || plan === 'short_course') return 'short_course';
  if (plan.startsWith('course:') || plan === 'course') return 'course';
  if (plan.startsWith('paper:') || plan === 'paper' || plan.startsWith('paid_material:') || plan === 'paid_material') {
    return 'paper';
  }
  if (
    plan.startsWith('subscription:') ||
    ['subscription', 'subscription_30', 'monthly', 'tier_1', 'tier_2', 'tier_2_pro', 'quarterly', 'semester', 'annual', 'yearly'].includes(plan)
  ) {
    return 'subscription';
  }
  return explicit || cat || 'unknown';
}

function resolveItemKey(payment: Record<string, unknown>, itemType: string, overrideKey?: string): string {
  const explicit = String(overrideKey || payment.item_key || '').trim();
  if (explicit) return explicit;
  const meta =
    payment.metadata && typeof payment.metadata === 'object'
      ? (payment.metadata as Record<string, unknown>)
      : {};
  const plan = String(payment.plan || '').trim();
  const suffix = plan.includes(':') ? plan.slice(plan.indexOf(':') + 1).trim() : '';

  if (itemType === 'course') {
    const cid = String(payment.course_id || meta.course_id || suffix || '').trim();
    return cid ? (cid.startsWith('course:') ? cid : `course:${cid}`) : '';
  }
  if (itemType === 'short_course') {
    const scid = String(payment.short_course_id || payment.course_id || meta.short_course_id || meta.course_id || suffix || '').trim();
    return scid ? (scid.startsWith('short_course:') ? scid : `short_course:${scid}`) : '';
  }
  if (itemType === 'paper') {
    const pid = String(payment.paper_id || payment.resource_id || meta.paper_id || meta.resource_id || suffix || '').trim();
    return pid ? (pid.startsWith('paper:') ? pid : `paper:${pid}`) : '';
  }
  if (itemType === 'subscription') {
    return 'subscription:30d';
  }
  return '';
}

function computeBackoffMs(attempt: number, retryAfterHeader: string | null): number {
  const parsedRetry = Number(retryAfterHeader);
  if (Number.isFinite(parsedRetry) && parsedRetry > 0) {
    return Math.min(2000, Math.round(parsedRetry * 1000));
  }
  const base = 300 * Math.pow(2, Math.max(0, attempt - 1));
  const jitter = Math.floor(Math.random() * 120);
  return Math.min(2000, base + jitter);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'Method not allowed' }, 405);
  }

  // 0. Staging-only fail-fast guard against production Supabase project
  const supabaseUrl = Deno.env.get('SUPABASE_URL')?.trim() ?? '';
  if (!supabaseUrl) {
    return jsonResponse({ ok: false, error: 'SUPABASE_URL is not configured.' }, 500);
  }
  if (supabaseUrl.toLowerCase().includes(PRODUCTION_REF_HOST)) {
    console.error('[send-payment-receipt] Refusing execution against production SUPABASE_URL');
    return jsonResponse(
      {
        ok: false,
        error: `Staging-only Edge Function refused to run against production host (${PRODUCTION_REF_HOST}).`,
      },
      403
    );
  }

  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')?.trim() ?? '';
  const webhookSecret = Deno.env.get('RECEIPT_WEBHOOK_SECRET')?.trim() ?? '';
  const brevoApiKey = Deno.env.get('BREVO_API_KEY')?.trim() ?? '';
  const fromName = Deno.env.get('BREVO_FROM_NAME')?.trim() || 'My Scholar';
  const fromEmailRaw = Deno.env.get('BREVO_FROM_EMAIL')?.trim() || DEFAULT_SUPPORT_EMAIL;
  const sender = parseBrevoSender(fromEmailRaw, fromName);

  if (!serviceRoleKey) {
    return jsonResponse({ ok: false, error: 'SUPABASE_SERVICE_ROLE_KEY is not configured.' }, 500);
  }
  if (!webhookSecret) {
    return jsonResponse({ ok: false, error: 'RECEIPT_WEBHOOK_SECRET is not configured.' }, 500);
  }

  // 1. Constant-time validation of RECEIPT_WEBHOOK_SECRET before processing
  const headerSecret = (req.headers.get('x-webhook-secret') ?? '').trim();
  const authHeader = req.headers.get('authorization') ?? '';
  const bearerToken = authHeader.replace(/^Bearer\s+/i, '').trim();
  const validHeaderSecret = timingSafeMatch(headerSecret, webhookSecret);
  const validBearerSecret = timingSafeMatch(bearerToken, webhookSecret);
  if (!validHeaderSecret && !validBearerSecret) {
    return jsonResponse({ ok: false, error: 'Unauthorized: invalid or missing RECEIPT_WEBHOOK_SECRET.' }, 401);
  }

  let body: SendReceiptRequest;
  try {
    body = (await req.json()) as SendReceiptRequest;
  } catch {
    return jsonResponse({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const paymentId = String(body.paymentId ?? body.payment_id ?? '').trim();
  if (!paymentId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId)) {
    return jsonResponse(
      { ok: false, error: 'A valid paymentId UUID is required.', payment_id: paymentId || null },
      400
    );
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 2. Authoritatively load payment from DB
  const { data: payment, error: payErr } = await adminClient
    .from('payments')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();

  if (payErr || !payment) {
    return jsonResponse(
      {
        ok: false,
        error: payErr?.message || 'Payment not found.',
        payment_id: paymentId,
      },
      payErr ? 500 : 404
    );
  }

  // 3. Enforce settled/approved/paid state
  if (!isSettledStatus(payment.status, payment.verification_status)) {
    return jsonResponse(
      {
        ok: false,
        skipped: true,
        reason: 'payment_not_settled',
        payment_id: paymentId,
        status: payment.status,
      },
      409
    );
  }

  // 4. Enforce typed item_key matching ^(subscription|course|short_course|paper):
  const itemType = resolveItemType(payment, body.itemType ?? body.item_type);
  const itemKey = resolveItemKey(payment, itemType, body.itemKey ?? body.item_key);
  if (!VALID_ITEM_KEY_REGEX.test(itemKey)) {
    return jsonResponse(
      {
        ok: false,
        skipped: true,
        reason: 'invalid_item_key',
        error: 'Payment item_key must match ^(subscription|course|short_course|paper):',
        payment_id: paymentId,
        item_key: itemKey || null,
      },
      422
    );
  }

  // 5. Idempotency check on payments.receipt_sent_at / payments.receipt_provider_id
  const meta =
    payment.metadata && typeof payment.metadata === 'object'
      ? (payment.metadata as Record<string, unknown>)
      : {};
  const existingSentAt =
    (typeof payment.receipt_sent_at === 'string' && payment.receipt_sent_at) ||
    (typeof meta.receipt_sent_at === 'string' && meta.receipt_sent_at) ||
    null;
  const existingProviderId =
    (typeof payment.receipt_provider_id === 'string' && payment.receipt_provider_id) ||
    (typeof meta.receipt_provider_id === 'string' && meta.receipt_provider_id) ||
    null;

  if (existingSentAt || existingProviderId) {
    return jsonResponse(
      {
        ok: true,
        duplicate: true,
        idempotentSkip: true,
        payment_id: paymentId,
        item_key: itemKey,
        receiptSentAt: existingSentAt,
        receiptProviderId: existingProviderId,
      },
      200
    );
  }

  // 6. Idempotency check & atomic claim on public.email_deliveries unique (payment_id, email_type)
  const dedupeKey = `payment_receipt:${paymentId}`;
  const { data: existingByPayment } = await adminClient
    .from('email_deliveries')
    .select('id, status, provider_message_id, sent_at, attempt_count')
    .eq('payment_id', paymentId)
    .eq('email_type', 'payment_receipt')
    .maybeSingle();

  if (existingByPayment?.status === 'sent') {
    return jsonResponse(
      {
        ok: true,
        duplicate: true,
        idempotentSkip: true,
        payment_id: paymentId,
        item_key: itemKey,
        receiptSentAt: existingByPayment.sent_at ?? null,
        receiptProviderId: existingByPayment.provider_message_id ?? null,
      },
      200
    );
  }

  const { data: existingByDedupe } = !existingByPayment
    ? await adminClient
        .from('email_deliveries')
        .select('id, status, provider_message_id, sent_at, attempt_count')
        .eq('dedupe_key', dedupeKey)
        .maybeSingle()
    : { data: null };

  if (existingByDedupe?.status === 'sent') {
    return jsonResponse(
      {
        ok: true,
        duplicate: true,
        idempotentSkip: true,
        payment_id: paymentId,
        item_key: itemKey,
        receiptSentAt: existingByDedupe.sent_at ?? null,
        receiptProviderId: existingByDedupe.provider_message_id ?? null,
      },
      200
    );
  }

  if (!brevoApiKey) {
    return jsonResponse(
      {
        ok: false,
        skipped: true,
        reason: 'BREVO_API_KEY is not configured.',
        payment_id: paymentId,
        item_key: itemKey,
      },
      503
    );
  }

  // 7. Resolve recipient email & name
  const userId = String(payment.user_id ?? '').trim();
  let recipientEmail = String(body.recipientEmail ?? '').trim();
  let recipientName = String(body.recipientName ?? '').trim();

  if (userId && (!recipientEmail || !recipientName)) {
    const { data: profileRow } = await adminClient
      .from('profiles')
      .select('email, correspondence_email, full_name, username')
      .eq('id', userId)
      .maybeSingle();

    if (profileRow) {
      if (!recipientEmail) {
        recipientEmail = String(profileRow.correspondence_email || profileRow.email || '').trim();
      }
      if (!recipientName) {
        recipientName = String(profileRow.full_name || profileRow.username || 'Scholar').trim();
      }
    }

    if (!recipientEmail) {
      const authUserRes = await adminClient.auth.admin.getUserById(userId);
      const authEmail = authUserRes.data?.user?.email;
      if (authEmail) {
        recipientEmail = authEmail.trim();
      }
    }
  }

  if (!recipientEmail || !recipientEmail.includes('@')) {
    return jsonResponse(
      {
        ok: false,
        skipped: true,
        reason: 'missing_recipient_email',
        payment_id: paymentId,
        item_key: itemKey,
      },
      422
    );
  }

  const existingDeliveryRow = existingByPayment ?? existingByDedupe;
  let deliveryRowId: string | null = existingDeliveryRow?.id ? String(existingDeliveryRow.id) : null;
  let priorAttempts = Number(existingDeliveryRow?.attempt_count ?? 0) || 0;

  if (!deliveryRowId) {
    const claimInsert = await adminClient
      .from('email_deliveries')
      .insert({
        payment_id: paymentId,
        dedupe_key: dedupeKey,
        email_type: 'payment_receipt',
        recipient_email: recipientEmail,
        user_id: userId || null,
        status: 'pending',
        provider: 'brevo',
        payload: { payment_id: paymentId, item_type: itemType, item_key: itemKey },
      })
      .select('id, status, provider_message_id, sent_at')
      .maybeSingle();

    if (claimInsert.error) {
      if (claimInsert.error.code === '23505') {
        const { data: raceRow } = await adminClient
          .from('email_deliveries')
          .select('id, status, provider_message_id, sent_at, attempt_count')
          .eq('payment_id', paymentId)
          .eq('email_type', 'payment_receipt')
          .maybeSingle();
        if (raceRow?.status === 'sent') {
          return jsonResponse(
            {
              ok: true,
              duplicate: true,
              idempotentSkip: true,
              payment_id: paymentId,
              item_key: itemKey,
              receiptSentAt: raceRow.sent_at ?? null,
              receiptProviderId: raceRow.provider_message_id ?? null,
            },
            200
          );
        }
        deliveryRowId = raceRow?.id ? String(raceRow.id) : null;
        priorAttempts = Number(raceRow?.attempt_count ?? 0) || 0;
      }
    } else if (claimInsert.data?.id) {
      deliveryRowId = String(claimInsert.data.id);
    }
  }

  // 8. Build HTML-escaped email payload
  const amountNum = Number(payment.amount_zmw);
  const amountFormatted = `ZMW ${(Number.isFinite(amountNum) ? amountNum : 0).toFixed(2)}`;
  const paymentReference = String(
    payment.payment_reference || payment.reference_code || paymentId
  ).trim();
  const entitlementExpiresAt =
    (typeof payment.entitlement_expires_at === 'string' && payment.entitlement_expires_at) ||
    (typeof body.entitlementExpiresAt === 'string' && body.entitlementExpiresAt) ||
    (typeof meta.entitlement_expires_at === 'string' && meta.entitlement_expires_at) ||
    null;
  const expiryFormatted = formatUtcDate(entitlementExpiresAt);
  const durationDays =
    typeof body.durationDays === 'number' && body.durationDays > 0
      ? Math.round(body.durationDays)
      : Number(meta.duration_days) > 0
        ? Math.round(Number(meta.duration_days))
        : 30;

  let isStacked = Boolean(body.stackedExpiry || meta.stacked_expiry);
  let remainingDaysLabel = '';
  if (itemType === 'subscription' && entitlementExpiresAt) {
    const endMs = Date.parse(entitlementExpiresAt);
    const settledAnchor =
      Date.parse(String(payment.verified_at || payment.reviewed_at || '')) || Date.now();
    if (Number.isFinite(endMs) && Number.isFinite(settledAnchor)) {
      const totalDays = Math.max(1, Math.round((endMs - settledAnchor) / 86_400_000));
      if (totalDays > durationDays + 1) {
        isStacked = true;
        remainingDaysLabel = ` (${totalDays} days total remaining)`;
      }
    }
  }

  const itemTypeLabelMap: Record<string, string> = {
    subscription: 'Monthly Subscription',
    course: 'Course Access Purchase',
    short_course: 'Short Course Purchase',
    paper: 'Past Paper / Resource Unlock',
  };
  const itemTypeLabel = itemTypeLabelMap[itemType] || 'Academic Payment';

  const accessDetail =
    itemType === 'subscription'
      ? isStacked && expiryFormatted
        ? `${durationDays} days added — stacked expiry until ${expiryFormatted}${remainingDaysLabel}`
        : expiryFormatted
          ? `${durationDays} days active until ${expiryFormatted}`
          : `${durationDays} days subscription access`
      : itemType === 'course'
        ? `Course ID: ${itemKey} · Active course access`
        : itemType === 'short_course'
          ? `Short Course ID: ${itemKey} · Lifetime course access`
          : `Paper / Material ID: ${itemKey} · Permanent document unlock`;

  const itemTitle = String(
    payment.payment_purpose || meta.target_title || itemTypeLabel
  ).trim();
  const safeName = escapeHtml(recipientName || 'Scholar');
  const safeTitle = escapeHtml(itemTitle);
  const safeRef = escapeHtml(paymentReference);
  const safePaymentId = escapeHtml(paymentId);
  const safeType = escapeHtml(itemTypeLabel);
  const safeKey = escapeHtml(itemKey);
  const safeAmount = escapeHtml(amountFormatted);
  const safeAccess = escapeHtml(accessDetail);
  const safeSupport = escapeHtml(DEFAULT_SUPPORT_EMAIL);

  const subject = `My Scholar Payment Receipt · ${amountFormatted} (${paymentReference})`;
  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Official Receipt</p>
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">Payment Confirmed &amp; Settled</h1>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #475569;">Hello ${safeName}, your payment for <strong>${safeTitle}</strong> has been verified and your access is active.</p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Payment ID</td><td style="padding: 8px 0; font-family: monospace; text-align: right; border-bottom: 1px solid #f1f5f9;">${safePaymentId}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Payment Reference</td><td style="padding: 8px 0; font-weight: 600; text-align: right; font-family: monospace; border-bottom: 1px solid #f1f5f9;">${safeRef}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Amount Paid</td><td style="padding: 8px 0; font-weight: 700; text-align: right; border-bottom: 1px solid #f1f5f9;">${safeAmount}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Item Type</td><td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">${safeType}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">${itemType === 'subscription' ? 'Subscription Plan' : 'Item Key / Target ID'}</td><td style="padding: 8px 0; font-family: monospace; text-align: right; border-bottom: 1px solid #f1f5f9;">${itemType === 'subscription' ? `${durationDays} days (${safeKey})` : safeKey}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b;">Access &amp; Expiry</td><td style="padding: 8px 0; font-weight: 600; text-align: right; color: #065f46;">${safeAccess}</td></tr>
      </table>
      <p style="margin: 20px 0 0; font-size: 12px; color: #64748b;">You can also view this receipt anytime inside the <strong>Payments &amp; Receipts</strong> tab in My Scholar. Support: <strong>${safeSupport}</strong>.</p>
    </div>
  </div>`;

  const text = [
    'My Scholar — Official Payment Receipt',
    `Hello ${recipientName || 'Scholar'}, your payment has been settled.`,
    `Payment ID: ${paymentId}`,
    `Payment Reference: ${paymentReference}`,
    `Amount Paid: ${amountFormatted}`,
    `Item Type: ${itemTypeLabel}`,
    itemType === 'subscription' ? `Plan: ${durationDays} days (${itemKey})` : `Item Key: ${itemKey}`,
    `Access & Expiry: ${accessDetail}`,
    `Support: ${DEFAULT_SUPPORT_EMAIL}`,
  ].join('\n');

  // 9. Send via Brevo with bounded retry/backoff on 429 & 5xx
  let lastError = 'Brevo dispatch failed';
  let lastStatus = 502;
  let brevoMessageId: string | null = null;
  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= MAX_BREVO_ATTEMPTS; attempt += 1) {
    attemptsUsed = attempt;
    try {
      const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoApiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          replyTo: { email: DEFAULT_SUPPORT_EMAIL, name: 'My Scholar Support' },
          to: [{ email: recipientEmail, name: recipientName || 'Scholar' }],
          subject,
          htmlContent: html,
          textContent: text,
          headers: {
            'X-MyScholar-Idempotency-Key': `payment-receipt-${paymentId}`,
            'X-MyScholar-Payment-Id': paymentId,
            'X-MyScholar-Item-Key': itemKey,
          },
          tags: ['payment-receipt', itemType],
        }),
        signal: AbortSignal.timeout(7000),
      });

      const brevoJson = (await brevoRes.json().catch(() => ({}))) as {
        messageId?: string;
        message?: string;
      };

      if (brevoRes.ok) {
        brevoMessageId = String(brevoJson.messageId || `brevo:${paymentId}`).trim();
        break;
      }

      lastStatus = brevoRes.status;
      lastError = brevoJson.message || `Brevo HTTP ${brevoRes.status}`;
      const isRetryable = brevoRes.status === 429 || brevoRes.status >= 500;
      if (!isRetryable || attempt === MAX_BREVO_ATTEMPTS) {
        break;
      }
      await sleep(computeBackoffMs(attempt, brevoRes.headers.get('retry-after')));
    } catch (err) {
      lastStatus = 504;
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === MAX_BREVO_ATTEMPTS) {
        break;
      }
      await sleep(computeBackoffMs(attempt, null));
    }
  }

  if (!brevoMessageId) {
    const truncatedErr = `[payment_id=${paymentId} item_key=${itemKey}] ${lastError}`.slice(0, 500);
    console.error('[send-payment-receipt] delivery failed', {
      payment_id: paymentId,
      item_key: itemKey,
      attempts: attemptsUsed,
      providerStatus: lastStatus,
      lastError,
    });
    await adminClient
      .from('email_deliveries')
      .update({
        status: 'failed',
        last_error: truncatedErr,
        error_message: truncatedErr,
        attempt_count: priorAttempts + attemptsUsed,
        updated_at: new Date().toISOString(),
      })
      .eq(deliveryRowId ? 'id' : 'dedupe_key', deliveryRowId ?? dedupeKey)
      .then(() => undefined, () => undefined);

    return jsonResponse(
      {
        ok: false,
        duplicate: false,
        payment_id: paymentId,
        item_key: itemKey,
        providerStatus: lastStatus,
        attempts: attemptsUsed,
        error: truncatedErr,
      },
      502
    );
  }

  // 10. Stamp email_deliveries and payments strictly AFTER Brevo 2xx
  const sentAtIso = new Date().toISOString();

  await adminClient
    .from('email_deliveries')
    .upsert(
      {
        payment_id: paymentId,
        dedupe_key: dedupeKey,
        email_type: 'payment_receipt',
        recipient_email: recipientEmail,
        user_id: userId || null,
        status: 'sent',
        provider: 'brevo',
        provider_message_id: brevoMessageId,
        sent_at: sentAtIso,
        attempt_count: priorAttempts + attemptsUsed,
        last_error: null,
        error_message: null,
        payload: {
          payment_id: paymentId,
          payment_reference: paymentReference,
          item_type: itemType,
          item_key: itemKey,
        },
        updated_at: sentAtIso,
      },
      { onConflict: 'dedupe_key' }
    )
    .then(() => undefined, () => undefined);

  const { error: stampErr } = await adminClient
    .from('payments')
    .update({
      receipt_sent_at: sentAtIso,
      receipt_provider_id: brevoMessageId,
      item_type: itemType,
      item_key: itemKey,
      ...(entitlementExpiresAt ? { entitlement_expires_at: entitlementExpiresAt } : {}),
    })
    .eq('id', paymentId)
    .is('receipt_sent_at', null);

  if (stampErr && (stampErr.code === '42703' || stampErr.code === 'PGRST204')) {
    await adminClient
      .from('payments')
      .update({
        metadata: {
          ...meta,
          receipt_sent_at: sentAtIso,
          receipt_provider_id: brevoMessageId,
          item_type: itemType,
          item_key: itemKey,
          ...(entitlementExpiresAt ? { entitlement_expires_at: entitlementExpiresAt } : {}),
        },
      })
      .eq('id', paymentId);
  }

  return jsonResponse(
    {
      ok: true,
      duplicate: false,
      idempotentSkip: false,
      payment_id: paymentId,
      item_key: itemKey,
      receiptSentAt: sentAtIso,
      receiptProviderId: brevoMessageId,
    },
    200
  );
});
