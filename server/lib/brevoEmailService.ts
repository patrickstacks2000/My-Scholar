import crypto from 'node:crypto';
import { supabaseAdmin, SUPABASE_SERVICE_ROLE_KEY } from './supabaseAdmin.ts';

export const BREVO_API_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
export const SUPPORT_CONTACT_EMAIL = 'myscholarsupport@axiomtech.run.place';
export const BREVO_REPLY_TO = {
  email: SUPPORT_CONTACT_EMAIL,
  name: 'Axiom Youth Foundation / My Scholar',
} as const;

export type TransactionalEmailType =
  | 'payment_receipt'
  | 'auth_verification_or_reset'
  | 'payment_failed'
  | 'subscription_expiry_reminder'
  | 'lecturer_verification_status'
  | 'welcome_onboarding';

export interface BrevoDispatchParams {
  emailType: TransactionalEmailType;
  dedupeKey: string;
  paymentId?: string | null;
  toEmail: string;
  toName?: string | null;
  userId?: string | null;
  subject: string;
  htmlContent: string;
  textContent: string;
  tags?: string[];
  payloadMetadata?: Record<string, unknown>;
}

export interface BrevoDispatchResult {
  attempted: boolean;
  sent: boolean;
  idempotentSkip: boolean;
  providerMessageId: string | null;
  sentAt: string | null;
  error?: string;
}

export interface BrevoSenderIdentity {
  name: string;
  email: string;
}

export function parseBrevoSender(
  rawFrom: string | undefined | null,
  fallbackName = 'My Scholar'
): BrevoSenderIdentity {
  const trimmed = String(rawFrom ?? '').trim();
  const angleMatch = trimmed.match(/^(.*)<([^<>@\s]+@[^<>@\s]+\.[^<>@\s]+)>$/);
  if (angleMatch) {
    const parsedName = angleMatch[1].replace(/^["']|["']$/g, '').trim() || fallbackName;
    return { name: parsedName, email: angleMatch[2].trim() };
  }
  return {
    name: fallbackName.trim() || 'My Scholar',
    email: trimmed && trimmed.includes('@') ? trimmed : 'myscholarsupport@axiomtech.run.place',
  };
}

export function escapeEmailHtml(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isMissingDeliveriesTableError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '42P01' || err.code === 'PGRST205') return true;
  const msg = String(err.message ?? '').toLowerCase();
  return msg.includes('email_deliveries') && (msg.includes('does not exist') || msg.includes('could not find'));
}

function buildAppBaseUrl(): string {
  const raw =
    process.env.APP_URL?.trim() ||
    process.env.VITE_APP_URL?.trim() ||
    'https://myscholar.app';
  return raw.replace(/\/+$/, '');
}

async function resolveUserEmailAndName(
  userId: string | null | undefined,
  hintEmail?: string | null,
  hintName?: string | null
): Promise<{ email: string; name: string }> {
  let email = String(hintEmail ?? '').trim();
  let name = String(hintName ?? '').trim();
  const cleanId = String(userId ?? '').trim();

  if (cleanId && (!email || !name)) {
    const { data: prof } = await supabaseAdmin
      .from('profiles')
      .select('email, correspondence_email, full_name, username')
      .eq('id', cleanId)
      .maybeSingle();

    if (prof) {
      if (!email) email = String(prof.correspondence_email || prof.email || '').trim();
      if (!name) name = String(prof.full_name || prof.username || '').trim();
    }

    if (!email && SUPABASE_SERVICE_ROLE_KEY) {
      try {
        const authRes = await supabaseAdmin.auth.admin.getUserById(cleanId);
        if (authRes.data?.user?.email) {
          email = authRes.data.user.email.trim();
        }
      } catch {
        // Ignore auth admin lookup error
      }
    }
  }

  return {
    email,
    name: name || 'Scholar',
  };
}

/**
 * Core idempotent server-side Brevo transactional email dispatcher.
 * Deduplicates via `public.email_deliveries` (`dedupe_key` unique).
 * Never sends when a `sent` row already exists; stores `provider_message_id` and `sent_at` on 2xx.
 */
export async function dispatchBrevoTransactionalEmail(
  params: BrevoDispatchParams,
  fetchImpl: typeof fetch = fetch
): Promise<BrevoDispatchResult> {
  const dedupeKey = String(params.dedupeKey ?? '').trim();
  const toEmail = String(params.toEmail ?? '').trim();
  const toName = String(params.toName ?? '').trim() || 'Scholar';

  if (!dedupeKey) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_dedupe_key',
    };
  }

  if (!toEmail || !toEmail.includes('@')) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_recipient_email',
    };
  }

  const apiKey = process.env.BREVO_API_KEY?.trim() || '';
  if (!apiKey) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'BREVO_API_KEY is not configured in server environment.',
    };
  }

  // 1. Check / claim dedupe_key (and payment_id + email_type) in public.email_deliveries
  let deliveriesTableAvailable = true;
  let deliveryRowId: string | null = null;
  let priorAttempts = 0;
  try {
    const existingRes = params.paymentId
      ? await supabaseAdmin
          .from('email_deliveries')
          .select('id, status, provider_message_id, sent_at, attempt_count')
          .eq('payment_id', params.paymentId)
          .eq('email_type', params.emailType)
          .maybeSingle()
      : await supabaseAdmin
          .from('email_deliveries')
          .select('id, status, provider_message_id, sent_at, attempt_count')
          .eq('dedupe_key', dedupeKey)
          .maybeSingle();

    if (existingRes.error) {
      if (isMissingDeliveriesTableError(existingRes.error)) {
        deliveriesTableAvailable = false;
      }
    } else if (existingRes.data) {
      if (existingRes.data.status === 'sent') {
        return {
          attempted: false,
          sent: false,
          idempotentSkip: true,
          providerMessageId: existingRes.data.provider_message_id
            ? String(existingRes.data.provider_message_id)
            : null,
          sentAt: existingRes.data.sent_at ? String(existingRes.data.sent_at) : null,
        };
      }
      deliveryRowId = String(existingRes.data.id);
      priorAttempts = Number(existingRes.data.attempt_count ?? 0) || 0;
      await supabaseAdmin
        .from('email_deliveries')
        .update({
          status: 'pending',
          recipient_email: toEmail,
          last_error: null,
          error_message: null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', deliveryRowId);
    } else {
      const insertRes = await supabaseAdmin
        .from('email_deliveries')
        .insert({
          payment_id: params.paymentId || null,
          dedupe_key: dedupeKey,
          email_type: params.emailType,
          recipient_email: toEmail,
          user_id: params.userId || null,
          status: 'pending',
          provider: 'brevo',
          payload: params.payloadMetadata ?? {},
        })
        .select('id')
        .maybeSingle();

      if (insertRes.error) {
        if (isMissingDeliveriesTableError(insertRes.error)) {
          deliveriesTableAvailable = false;
        } else if (insertRes.error.code === '23505') {
          const raceCheck = await supabaseAdmin
            .from('email_deliveries')
            .select('id, status, provider_message_id, sent_at, attempt_count')
            .eq('dedupe_key', dedupeKey)
            .maybeSingle();
          if (raceCheck.data?.status === 'sent') {
            return {
              attempted: false,
              sent: false,
              idempotentSkip: true,
              providerMessageId: raceCheck.data.provider_message_id
                ? String(raceCheck.data.provider_message_id)
                : null,
              sentAt: raceCheck.data.sent_at ? String(raceCheck.data.sent_at) : null,
            };
          }
          deliveryRowId = raceCheck.data?.id ? String(raceCheck.data.id) : null;
          priorAttempts = Number(raceCheck.data?.attempt_count ?? 0) || 0;
        }
      } else if (insertRes.data?.id) {
        deliveryRowId = String(insertRes.data.id);
      }
    }
  } catch {
    deliveriesTableAvailable = false;
  }

  // 2. Call Brevo SMTP API v3 with bounded retry/backoff on 429 & 5xx
  const sender = parseBrevoSender(
    process.env.BREVO_FROM_EMAIL,
    process.env.BREVO_FROM_NAME || 'My Scholar'
  );

  const maxAttempts = 3;
  let lastError = 'Brevo dispatch failed';
  let attemptsUsed = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attemptsUsed = attempt;
    try {
      const res = await fetchImpl(BREVO_API_ENDPOINT, {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender,
          replyTo: BREVO_REPLY_TO,
          to: [{ email: toEmail, name: toName }],
          subject: params.subject,
          htmlContent: params.htmlContent,
          textContent: params.textContent,
          headers: {
            'X-MyScholar-Dedupe-Key': dedupeKey,
            ...(params.paymentId ? { 'X-MyScholar-Payment-Id': params.paymentId } : {}),
          },
          tags: params.tags && params.tags.length > 0 ? params.tags : [params.emailType],
        }),
        signal: AbortSignal.timeout(8000),
      });

      const json = (await res.json().catch(() => ({}))) as {
        messageId?: string;
        message?: string;
      };

      if (res.ok) {
        const sentAtIso = new Date().toISOString();
        const providerId = String(json.messageId || `brevo:${dedupeKey}`).trim();

        if (deliveriesTableAvailable) {
          await supabaseAdmin
            .from('email_deliveries')
            .update({
              status: 'sent',
              provider_message_id: providerId,
              sent_at: sentAtIso,
              attempt_count: priorAttempts + attemptsUsed,
              last_error: null,
              error_message: null,
              updated_at: sentAtIso,
            })
            .eq(deliveryRowId ? 'id' : 'dedupe_key', deliveryRowId ?? dedupeKey);
        }

        return {
          attempted: true,
          sent: true,
          idempotentSkip: false,
          providerMessageId: providerId,
          sentAt: sentAtIso,
        };
      }

      lastError = json.message || `Brevo HTTP ${res.status}`;
      const isRetryable = res.status === 429 || res.status >= 500;
      if (!isRetryable || attempt === maxAttempts) {
        break;
      }
      const backoffMs = Math.min(2000, 300 * Math.pow(2, attempt - 1));
      await new Promise((r) => setTimeout(r, backoffMs));
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (attempt === maxAttempts) {
        break;
      }
      const backoffMs = Math.min(2000, 300 * Math.pow(2, attempt - 1));
      await new Promise((r) => setTimeout(r, backoffMs));
    }
  }

  const truncatedErr = lastError.slice(0, 500);
  if (deliveriesTableAvailable) {
    await supabaseAdmin
      .from('email_deliveries')
      .update({
        status: 'failed',
        last_error: truncatedErr,
        error_message: truncatedErr,
        attempt_count: priorAttempts + attemptsUsed,
        updated_at: new Date().toISOString(),
      })
      .eq(deliveryRowId ? 'id' : 'dedupe_key', deliveryRowId ?? dedupeKey);
  }
  return {
    attempted: true,
    sent: false,
    idempotentSkip: false,
    providerMessageId: null,
    sentAt: null,
    error: truncatedErr,
  };
}

function wrapEmailLayout(eyebrow: string, heading: string, bodyHtml: string): string {
  return `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">${escapeEmailHtml(eyebrow)}</p>
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">${escapeEmailHtml(heading)}</h1>
      ${bodyHtml}
      <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0 16px;" />
      <p style="margin: 0; font-size: 12px; line-height: 1.5; color: #64748b;">
        Need help? Reply to this email or contact <strong>${SUPPORT_CONTACT_EMAIL}</strong> · Axiom Youth Foundation / My Scholar.
      </p>
    </div>
  </div>`;
}

// ---------------------------------------------------------------------------
// 2. auth_verification_or_reset
// ---------------------------------------------------------------------------
export async function sendAuthVerificationOrResetEmail(params: {
  kind: 'verification' | 'reset';
  toEmail: string;
  toName?: string | null;
  userId?: string | null;
  actionLink: string;
  expiresMinutes?: number;
  tokenId?: string;
}): Promise<BrevoDispatchResult> {
  const expiresMinutes = Math.max(5, Math.round(params.expiresMinutes ?? 60));
  const digest = crypto
    .createHash('sha256')
    .update(`${params.kind}:${params.toEmail}:${params.tokenId || params.actionLink}`)
    .digest('hex')
    .slice(0, 24);
  const dedupeKey = `auth_${params.kind}:${digest}`;
  const isReset = params.kind === 'reset';
  const safeName = escapeEmailHtml(params.toName || 'Scholar');
  const safeLink = escapeEmailHtml(params.actionLink);

  const subject = isReset
    ? 'Reset your My Scholar password'
    : 'Verify your My Scholar email address';
  const ctaLabel = isReset ? 'Reset Password' : 'Verify Email Address';
  const lead = isReset
    ? 'We received a request to reset your My Scholar account password.'
    : 'Confirm your email address to activate your My Scholar account.';

  const htmlContent = wrapEmailLayout(
    'My Scholar · Account Security',
    isReset ? 'Password Reset Request' : 'Confirm Your Email',
    `
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #475569;">Hello ${safeName}, ${escapeEmailHtml(lead)}</p>
      <p style="margin: 0 0 20px;">
        <a href="${safeLink}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 14px; padding: 12px 20px; border-radius: 8px;">${ctaLabel}</a>
      </p>
      <p style="margin: 0 0 12px; font-size: 13px; color: #334155;"><strong>One-time link expiry:</strong> This link expires in ${expiresMinutes} minutes and can only be used once.</p>
      <p style="margin: 0; font-size: 12px; color: #64748b; word-break: break-all;">If the button does not work, copy this URL: ${safeLink}</p>
    `
  );

  const textContent = [
    `My Scholar — ${isReset ? 'Password Reset' : 'Email Verification'}`,
    `Hello ${params.toName || 'Scholar'}, ${lead}`,
    `${ctaLabel}: ${params.actionLink}`,
    `This one-time link expires in ${expiresMinutes} minutes.`,
    `Support: ${SUPPORT_CONTACT_EMAIL}`,
  ].join('\n');

  return dispatchBrevoTransactionalEmail({
    emailType: 'auth_verification_or_reset',
    dedupeKey,
    toEmail: params.toEmail,
    toName: params.toName,
    userId: params.userId,
    subject,
    htmlContent,
    textContent,
    tags: ['auth', params.kind],
    payloadMetadata: { kind: params.kind, expires_minutes: expiresMinutes },
  });
}

// ---------------------------------------------------------------------------
// 3. payment_failed
// ---------------------------------------------------------------------------
export async function sendPaymentFailedEmail(params: {
  paymentId: string;
  status: 'failed' | 'rejected';
  userId?: string | null;
  recipientEmail?: string | null;
  recipientName?: string | null;
  paymentReference: string;
  itemKey: string;
  itemTitle?: string | null;
  amountZmw?: number | null;
  safeReason?: string | null;
}): Promise<BrevoDispatchResult> {
  const { email, name } = await resolveUserEmailAndName(
    params.userId,
    params.recipientEmail,
    params.recipientName
  );
  if (!email) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_recipient_email',
    };
  }

  const dedupeKey = `payment_failed:${params.paymentId}:${params.status}`;
  const retryUrl = `${buildAppBaseUrl()}/?section=payments&retryRef=${encodeURIComponent(
    params.paymentReference || params.paymentId
  )}`;
  const reasonText =
    String(params.safeReason ?? '').trim() ||
    'Your payment proof could not be verified or the mobile-money transaction did not complete.';
  const amountFormatted =
    typeof params.amountZmw === 'number' && Number.isFinite(params.amountZmw)
      ? `ZMW ${params.amountZmw.toFixed(2)}`
      : null;

  const subject = `Action Required: My Scholar Payment ${
    params.status === 'rejected' ? 'Rejected' : 'Failed'
  } (${params.paymentReference})`;

  const htmlContent = wrapEmailLayout(
    'My Scholar · Payment Notice',
    'Your Payment Needs Attention',
    `
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #475569;">
        Hello ${escapeEmailHtml(name)}, your payment for <strong>${escapeEmailHtml(
          params.itemTitle || params.itemKey
        )}</strong> could not be approved (${escapeEmailHtml(params.status)}). No duplicate charge has been applied.
      </p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 16px;">
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Item Key</td><td style="padding: 8px 0; font-family: monospace; text-align: right; border-bottom: 1px solid #f1f5f9;">${escapeEmailHtml(params.itemKey)}</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Payment Reference</td><td style="padding: 8px 0; font-family: monospace; text-align: right; border-bottom: 1px solid #f1f5f9;">${escapeEmailHtml(params.paymentReference)}</td></tr>
        ${
          amountFormatted
            ? `<tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Submitted Amount</td><td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">${escapeEmailHtml(amountFormatted)}</td></tr>`
            : ''
        }
        <tr><td style="padding: 8px 0; color: #64748b;">Reason</td><td style="padding: 8px 0; text-align: right; color: #991b1b;">${escapeEmailHtml(reasonText)}</td></tr>
      </table>
      <p style="margin: 0;">
        <a href="${escapeEmailHtml(retryUrl)}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Review &amp; Retry Safely</a>
      </p>
    `
  );

  const textContent = [
    'My Scholar — Payment Notice',
    `Hello ${name}, your payment (${params.paymentReference}) for ${params.itemTitle || params.itemKey} is marked ${params.status}.`,
    `Item Key: ${params.itemKey}`,
    `Reference: ${params.paymentReference}`,
    `Reason: ${reasonText}`,
    `Retry safely without double-charging: ${retryUrl}`,
    `Support: ${SUPPORT_CONTACT_EMAIL}`,
  ].join('\n');

  return dispatchBrevoTransactionalEmail({
    emailType: 'payment_failed',
    dedupeKey,
    toEmail: email,
    toName: name,
    userId: params.userId,
    subject,
    htmlContent,
    textContent,
    tags: ['payment-failed', params.status],
    payloadMetadata: {
      payment_id: params.paymentId,
      payment_reference: params.paymentReference,
      item_key: params.itemKey,
      status: params.status,
    },
  });
}

// ---------------------------------------------------------------------------
// 4. subscription_expiry_reminder
// ---------------------------------------------------------------------------
export async function sendSubscriptionExpiryReminderEmail(params: {
  userId: string;
  recipientEmail?: string | null;
  recipientName?: string | null;
  expiresAtIso: string;
}): Promise<BrevoDispatchResult> {
  const { email, name } = await resolveUserEmailAndName(
    params.userId,
    params.recipientEmail,
    params.recipientName
  );
  if (!email) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_recipient_email',
    };
  }

  const expiresDate = params.expiresAtIso.slice(0, 10);
  const dedupeKey = `sub_exp_3d:${params.userId}:${expiresDate}`;
  const formattedExpiry = new Date(params.expiresAtIso).toLocaleDateString('en-ZM', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const advanceRenewUrl = `${buildAppBaseUrl()}/?section=payments&billing_mode=advance`;

  const subject = `My Scholar Renewal Reminder · Subscription expires ${formattedExpiry}`;
  const htmlContent = wrapEmailLayout(
    'My Scholar · Subscription Renewal',
    'Your Monthly Plan Expires Soon',
    `
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #475569;">
        Hello ${escapeEmailHtml(name)}, your My Scholar monthly subscription is scheduled to expire on <strong>${escapeEmailHtml(formattedExpiry)} (UTC)</strong>.
      </p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 18px;">
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Plan</td><td style="padding: 8px 0; font-weight: 600; text-align: right; border-bottom: 1px solid #f1f5f9;">Monthly Access (30 days)</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b; border-bottom: 1px solid #f1f5f9;">Fee</td><td style="padding: 8px 0; font-weight: 700; text-align: right; border-bottom: 1px solid #f1f5f9;">ZMW 30.00 / 30 days</td></tr>
        <tr><td style="padding: 8px 0; color: #64748b;">Current Expiry Date</td><td style="padding: 8px 0; font-weight: 600; text-align: right; color: #92400e;">${escapeEmailHtml(formattedExpiry)}</td></tr>
      </table>
      <p style="margin: 0 0 12px; font-size: 13px; color: #475569;">
        Renewing in advance stacks an extra 30 days directly onto your existing expiry date so you lose zero days.
      </p>
      <p style="margin: 0;">
        <a href="${escapeEmailHtml(advanceRenewUrl)}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Renew in Advance (ZMW 30)</a>
      </p>
    `
  );

  const textContent = [
    'My Scholar — Subscription Expiry Reminder',
    `Hello ${name}, your ZMW 30 / 30 days plan expires on ${formattedExpiry} (UTC).`,
    `Advance renewal stacks 30 extra days onto your current expiry: ${advanceRenewUrl}`,
    `Support: ${SUPPORT_CONTACT_EMAIL}`,
  ].join('\n');

  return dispatchBrevoTransactionalEmail({
    emailType: 'subscription_expiry_reminder',
    dedupeKey,
    toEmail: email,
    toName: name,
    userId: params.userId,
    subject,
    htmlContent,
    textContent,
    tags: ['subscription-expiry-3d'],
    payloadMetadata: { expires_at: params.expiresAtIso, expires_date: expiresDate },
  });
}

// ---------------------------------------------------------------------------
// 5. lecturer_verification_status
// ---------------------------------------------------------------------------
export async function sendLecturerVerificationStatusEmail(params: {
  verificationId: string;
  lecturerId: string;
  status: 'approved' | 'rejected';
  recipientEmail?: string | null;
  recipientName?: string | null;
  reasonOrNote?: string | null;
}): Promise<BrevoDispatchResult> {
  const { email, name } = await resolveUserEmailAndName(
    params.lecturerId,
    params.recipientEmail,
    params.recipientName
  );
  if (!email) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_recipient_email',
    };
  }

  const dedupeKey = `lec_ver:${params.verificationId}:${params.status}`;
  const isApproved = params.status === 'approved';
  const portalUrl = `${buildAppBaseUrl()}/?section=lecturer-onboarding`;
  const subject = isApproved
    ? 'My Scholar Faculty Verification Approved'
    : 'My Scholar Lecturer Verification Update';

  const bodyHtml = isApproved
    ? `
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #475569;">
        Congratulations ${escapeEmailHtml(name)}! Your lecturer credentials have been verified and your faculty profile is now active on My Scholar.
      </p>
      <p style="margin: 0;">
        <a href="${escapeEmailHtml(portalUrl)}" style="display: inline-block; background: #047857; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Open Lecturer Portal</a>
      </p>
    `
    : `
      <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #475569;">
        Hello ${escapeEmailHtml(name)}, your lecturer verification submission was not approved at this time.
      </p>
      <p style="margin: 0 0 16px; padding: 12px; border-radius: 8px; background: #fef2f2; border: 1px solid #fecaca; font-size: 13px; color: #991b1b;">
        <strong>Reviewer feedback:</strong> ${escapeEmailHtml(
          params.reasonOrNote || 'Please upload clearer academic credential documentation.'
        )}
      </p>
      <p style="margin: 0;">
        <a href="${escapeEmailHtml(portalUrl)}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Update Verification Documents</a>
      </p>
    `;

  const htmlContent = wrapEmailLayout(
    'My Scholar · Faculty Verification',
    isApproved ? 'Verified Lecturer Status Approved' : 'Verification Update Required',
    bodyHtml
  );

  const textContent = isApproved
    ? `Congratulations ${name}! Your My Scholar lecturer verification is approved. Open your portal: ${portalUrl}`
    : `Hello ${name}, your lecturer verification was rejected. Reason: ${
        params.reasonOrNote || 'Please upload clearer credentials.'
      }. Update here: ${portalUrl}`;

  return dispatchBrevoTransactionalEmail({
    emailType: 'lecturer_verification_status',
    dedupeKey,
    toEmail: email,
    toName: name,
    userId: params.lecturerId,
    subject,
    htmlContent,
    textContent,
    tags: ['lecturer-verification', params.status],
    payloadMetadata: { verification_id: params.verificationId, status: params.status },
  });
}

// ---------------------------------------------------------------------------
// 6. welcome_onboarding
// ---------------------------------------------------------------------------
export async function sendWelcomeOnboardingEmail(params: {
  userId: string;
  recipientEmail?: string | null;
  recipientName?: string | null;
  role?: string | null;
}): Promise<BrevoDispatchResult> {
  const { email, name } = await resolveUserEmailAndName(
    params.userId,
    params.recipientEmail,
    params.recipientName
  );
  if (!email) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      providerMessageId: null,
      sentAt: null,
      error: 'missing_recipient_email',
    };
  }

  const dedupeKey = `welcome:${params.userId}`;
  const appUrl = buildAppBaseUrl();
  const isLecturer = String(params.role ?? '').trim().toLowerCase() === 'lecturer';

  const subject = 'Welcome to My Scholar — Your Academic Workspace Is Ready';
  const htmlContent = wrapEmailLayout(
    'Axiom Youth Foundation · My Scholar',
    `Welcome aboard, ${name}!`,
    `
      <p style="margin: 0 0 14px; font-size: 14px; line-height: 1.5; color: #475569;">
        Thank you for joining <strong>My Scholar</strong>. Here is what you can explore right away:
      </p>
      <ul style="margin: 0 0 18px; padding-left: 18px; font-size: 13px; line-height: 1.65; color: #334155;">
        <li><strong>Past Papers &amp; Courses:</strong> Browse verified course resources, short courses, and exam practice packs.</li>
        <li><strong>Peer &amp; Lecturer Directory:</strong> Connect with fellow scholars, send friend requests, and join live study rooms.</li>
        ${
          isLecturer
            ? '<li><strong>Faculty Onboarding:</strong> Submit your credentials to publish paid short courses and host verified tuition.</li>'
            : '<li><strong>Flexible Access:</strong> Monthly access plans start at ZMW 30 for 30 days, plus one-time course unlocks.</li>'
        }
      </ul>
      <p style="margin: 0;">
        <a href="${escapeEmailHtml(appUrl)}" style="display: inline-block; background: #1E3A5F; color: #ffffff; text-decoration: none; font-weight: 600; font-size: 13px; padding: 10px 18px; border-radius: 8px;">Open My Scholar</a>
      </p>
    `
  );

  const textContent = [
    `Welcome to My Scholar, ${name}!`,
    'Explore past papers, short courses, study groups, and the Peer & Lecturer Directory.',
    `Open My Scholar: ${appUrl}`,
    `Support: ${SUPPORT_CONTACT_EMAIL}`,
  ].join('\n');

  return dispatchBrevoTransactionalEmail({
    emailType: 'welcome_onboarding',
    dedupeKey,
    toEmail: email,
    toName: name,
    userId: params.userId,
    subject,
    htmlContent,
    textContent,
    tags: ['welcome-onboarding'],
    payloadMetadata: { role: params.role || 'student' },
  });
}

// ---------------------------------------------------------------------------
// Daily cron runner helper for expiring_subscriptions_3d
// ---------------------------------------------------------------------------
export async function runExpiringSubscriptions3dReminders(): Promise<{
  checked: number;
  sent: number;
  skipped: number;
  failed: number;
  results: Array<{ userId: string; status: string; error?: string }>;
}> {
  let rows: Array<{
    user_id?: string;
    email?: string | null;
    full_name?: string | null;
    username?: string | null;
    expires_at?: string | null;
    subscription_ends_at?: string | null;
  }> = [];

  const viewRes = await supabaseAdmin
    .from('expiring_subscriptions_3d')
    .select('*');

  if (!viewRes.error && Array.isArray(viewRes.data)) {
    rows = viewRes.data as typeof rows;
  } else {
    // Fallback query directly on profiles if view is not yet applied
    const nowIso = new Date().toISOString();
    const in3DaysIso = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
    const profRes = await supabaseAdmin
      .from('profiles')
      .select('id, email, correspondence_email, full_name, username, subscription_ends_at')
      .gte('subscription_ends_at', nowIso)
      .lte('subscription_ends_at', in3DaysIso);
    if (!profRes.error && Array.isArray(profRes.data)) {
      rows = (profRes.data as Array<any>).map((p) => ({
        user_id: p.id,
        email: p.correspondence_email || p.email || null,
        full_name: p.full_name || p.username || 'Scholar',
        expires_at: p.subscription_ends_at,
      }));
    }
  }

  let sent = 0;
  let skipped = 0;
  let failed = 0;
  const results: Array<{ userId: string; status: string; error?: string }> = [];

  for (const r of rows) {
    const userId = String(r.user_id ?? '').trim();
    const expiresAtIso = String(r.expires_at ?? r.subscription_ends_at ?? '').trim();
    if (!userId || !expiresAtIso) continue;

    const dispatch = await sendSubscriptionExpiryReminderEmail({
      userId,
      recipientEmail: r.email ?? null,
      recipientName: r.full_name ?? r.username ?? 'Scholar',
      expiresAtIso,
    });

    if (dispatch.idempotentSkip) {
      skipped += 1;
      results.push({ userId, status: 'idempotent_skip' });
    } else if (dispatch.sent) {
      sent += 1;
      results.push({ userId, status: 'sent' });
    } else {
      failed += 1;
      results.push({ userId, status: 'failed', error: dispatch.error });
    }
  }

  return {
    checked: rows.length,
    sent,
    skipped,
    failed,
    results,
  };
}
