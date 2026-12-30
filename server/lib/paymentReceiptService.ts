import { supabaseAdmin, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL } from './supabaseAdmin.ts';
import {
  dispatchBrevoTransactionalEmail,
  escapeEmailHtml,
  parseBrevoSender,
  SUPPORT_CONTACT_EMAIL,
} from './brevoEmailService.ts';
import {
  buildPaymentReceiptSummary,
  isPaymentSettledForReceipt,
  type PaymentReceiptInput,
} from '../../src/utils/paymentReceipt.ts';

export type ReceiptDispatchVia = 'edge_function' | 'brevo_direct' | 'already_sent' | 'skipped';

export interface ReceiptDispatchResult {
  attempted: boolean;
  sent: boolean;
  idempotentSkip: boolean;
  receiptSentAt: string | null;
  receiptProviderId: string | null;
  via: ReceiptDispatchVia;
  reason?: string;
}

export { parseBrevoSender };

function buildReceiptEmailBody(input: PaymentReceiptInput, recipientName: string) {
  const summary = buildPaymentReceiptSummary(input);
  const safeName = escapeEmailHtml(recipientName || 'Scholar');
  const safeTitle = escapeEmailHtml(summary.itemTitle);
  const rowsHtml = summary.summaryRows
    .map(
      (row, idx) =>
        `<tr><td style="padding: 8px 0; color: #64748b;${
          idx < summary.summaryRows.length - 1 ? ' border-bottom: 1px solid #f1f5f9;' : ''
        }">${escapeEmailHtml(row.label)}</td><td style="padding: 8px 0; font-weight: 600; text-align: right;${
          idx < summary.summaryRows.length - 1 ? ' border-bottom: 1px solid #f1f5f9;' : ''
        }">${escapeEmailHtml(row.value)}</td></tr>`
    )
    .join('');

  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; padding: 24px; background: #f8fafc;">
    <div style="background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 24px;">
      <p style="margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #1E3A5F;">My Scholar · Official Receipt</p>
      <h1 style="margin: 0 0 12px; font-size: 20px; color: #0f172a;">Payment Confirmed &amp; Settled</h1>
      <p style="margin: 0 0 20px; font-size: 14px; line-height: 1.5; color: #475569;">Hello ${safeName}, your payment for <strong>${safeTitle}</strong> has been verified and your access is active.</p>
      <table style="width: 100%; border-collapse: collapse; font-size: 13px;">
        ${rowsHtml}
      </table>
      <p style="margin: 20px 0 0; font-size: 12px; color: #64748b;">This same receipt summary is also saved in your in-app <strong>Payments &amp; Receipts</strong> view. Need help? Reply to this email or contact <strong>${SUPPORT_CONTACT_EMAIL}</strong>.</p>
    </div>
  </div>`;

  const text = [
    'My Scholar — Official Payment Receipt',
    `Hello ${recipientName || 'Scholar'}, your payment for ${summary.itemTitle} is settled.`,
    ...summary.summaryRows.map((row) => `${row.label}: ${row.value}`),
    `Support: ${SUPPORT_CONTACT_EMAIL}`,
  ].join('\n');

  const subject = `My Scholar Payment Receipt · ${summary.amountFormatted} (${summary.paymentReference})`;

  return { subject, html, text, summary };
}

/**
 * Triggers an idempotent email payment receipt strictly AFTER a payment is settled/approved.
 * Never fires for pending, rejected, refunded, cancelled, or chargeback rows, and never
 * double-sends once payments.receipt_sent_at or email_deliveries("payment_receipt:" + id) is sent.
 */
export async function triggerIdempotentPaymentReceipt(params: {
  payment: Record<string, unknown>;
  profile?: Record<string, unknown> | null;
  itemType?: string | null;
  itemKey?: string | null;
  entitlementExpiresAt?: string | null;
  durationDays?: number | null;
  stackedExpiry?: boolean;
}): Promise<ReceiptDispatchResult> {
  const paymentId = String(params.payment?.id ?? '').trim();
  if (!paymentId) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      receiptSentAt: null,
      receiptProviderId: null,
      via: 'skipped',
      reason: 'missing_payment_id',
    };
  }

  // Merge caller enrichment with authoritative DB row before checking settlement/idempotency
  const { data: latestRow } = await supabaseAdmin
    .from('payments')
    .select('*')
    .eq('id', paymentId)
    .maybeSingle();

  const mergedPayment: Record<string, unknown> = {
    ...(latestRow ?? {}),
    ...params.payment,
    ...(params.itemType ? { item_type: params.itemType } : {}),
    ...(params.itemKey ? { item_key: params.itemKey } : {}),
    ...(params.entitlementExpiresAt ? { entitlement_expires_at: params.entitlementExpiresAt } : {}),
  };

  if (!isPaymentSettledForReceipt(mergedPayment as PaymentReceiptInput)) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      receiptSentAt: null,
      receiptProviderId: null,
      via: 'skipped',
      reason: 'payment_not_settled',
    };
  }

  const dbMeta =
    latestRow?.metadata && typeof latestRow.metadata === 'object'
      ? (latestRow.metadata as Record<string, unknown>)
      : {};
  const existingSentAt =
    (typeof latestRow?.receipt_sent_at === 'string' && latestRow.receipt_sent_at) ||
    (typeof dbMeta.receipt_sent_at === 'string' && dbMeta.receipt_sent_at) ||
    null;
  const existingProviderId =
    (typeof latestRow?.receipt_provider_id === 'string' && latestRow.receipt_provider_id) ||
    (typeof dbMeta.receipt_provider_id === 'string' && dbMeta.receipt_provider_id) ||
    null;

  if (existingSentAt || existingProviderId) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: true,
      receiptSentAt: existingSentAt,
      receiptProviderId: existingProviderId,
      via: 'already_sent',
    };
  }

  const userId = String(mergedPayment.user_id ?? '').trim();
  let recipientEmail = String(
    params.profile?.correspondence_email || params.profile?.email || ''
  ).trim();
  let recipientName = String(
    params.profile?.full_name || params.profile?.username || ''
  ).trim();

  if (userId && (!recipientEmail || !recipientName)) {
    const { data: prof } = await supabaseAdmin
      .from('profiles')
      .select('email, correspondence_email, full_name, username')
      .eq('id', userId)
      .maybeSingle();
    if (prof) {
      if (!recipientEmail) recipientEmail = String(prof.correspondence_email || prof.email || '').trim();
      if (!recipientName) recipientName = String(prof.full_name || prof.username || '').trim();
    }
    if (!recipientEmail && SUPABASE_SERVICE_ROLE_KEY) {
      try {
        const authRes = await supabaseAdmin.auth.admin.getUserById(userId);
        if (authRes.data?.user?.email) recipientEmail = authRes.data.user.email.trim();
      } catch {
        // Ignore auth lookup failures
      }
    }
  }

  const webhookSecret = process.env.RECEIPT_WEBHOOK_SECRET?.trim() || '';

  // 1. Prefer Supabase Edge Function `send-payment-receipt` when deployed & configured with RECEIPT_WEBHOOK_SECRET
  if (SUPABASE_URL && webhookSecret) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'x-webhook-secret': webhookSecret,
      };
      if (SUPABASE_SERVICE_ROLE_KEY) headers.Authorization = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;

      const edgeRes = await fetch(`${SUPABASE_URL}/functions/v1/send-payment-receipt`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          paymentId,
          recipientEmail: recipientEmail || undefined,
          recipientName: recipientName || undefined,
          itemType: params.itemType ?? mergedPayment.item_type ?? undefined,
          itemKey: params.itemKey ?? mergedPayment.item_key ?? undefined,
          entitlementExpiresAt:
            params.entitlementExpiresAt ?? mergedPayment.entitlement_expires_at ?? undefined,
          durationDays: params.durationDays ?? undefined,
          stackedExpiry: params.stackedExpiry ?? undefined,
        }),
        signal: AbortSignal.timeout(7000),
      });

      const edgeJson = (await edgeRes.json().catch(() => ({}))) as {
        ok?: boolean;
        duplicate?: boolean;
        idempotentSkip?: boolean;
        receiptSentAt?: string;
        receiptProviderId?: string;
      };

      const isDup = Boolean(edgeJson.duplicate || edgeJson.idempotentSkip);
      if (edgeRes.ok && edgeJson.ok) {
        return {
          attempted: true,
          sent: !isDup,
          idempotentSkip: isDup,
          receiptSentAt: edgeJson.receiptSentAt ?? null,
          receiptProviderId: edgeJson.receiptProviderId ?? null,
          via: isDup ? 'already_sent' : 'edge_function',
        };
      }
    } catch {
      // Fall through cleanly to direct server Brevo fallback if Edge Function isn't reachable/deployed
    }
  }

  // 2. Direct server-side Brevo Transactional API v3 dispatch with email_deliveries deduplication
  if (!recipientEmail || !recipientEmail.includes('@')) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: false,
      receiptSentAt: null,
      receiptProviderId: null,
      via: 'skipped',
      reason: 'missing_recipient_email',
    };
  }

  const enrichedInput: PaymentReceiptInput = {
    ...(mergedPayment as PaymentReceiptInput),
    metadata: {
      ...dbMeta,
      ...(typeof params.durationDays === 'number' ? { duration_days: params.durationDays } : {}),
      ...(params.stackedExpiry ? { stacked_expiry: true } : {}),
    },
  };
  const { subject, html, text, summary } = buildReceiptEmailBody(
    enrichedInput,
    recipientName || 'Scholar'
  );

  const dispatchResult = await dispatchBrevoTransactionalEmail({
    emailType: 'payment_receipt',
    dedupeKey: `payment_receipt:${paymentId}`,
    paymentId,
    toEmail: recipientEmail,
    toName: recipientName || 'Scholar',
    userId: userId || null,
    subject,
    htmlContent: html,
    textContent: text,
    tags: ['payment-receipt', summary.itemType],
    payloadMetadata: {
      payment_id: paymentId,
      payment_reference: summary.paymentReference,
      amount_zmw: summary.amountZmw,
      item_type: summary.itemType,
      item_key: summary.itemKey,
      entitlement_expires_at: summary.entitlementExpiresAt,
    },
  });

  if (dispatchResult.idempotentSkip) {
    return {
      attempted: false,
      sent: false,
      idempotentSkip: true,
      receiptSentAt: dispatchResult.sentAt,
      receiptProviderId: dispatchResult.providerMessageId,
      via: 'already_sent',
    };
  }

  if (!dispatchResult.sent) {
    return {
      attempted: dispatchResult.attempted,
      sent: false,
      idempotentSkip: false,
      receiptSentAt: null,
      receiptProviderId: null,
      via: dispatchResult.attempted ? 'brevo_direct' : 'skipped',
      reason: dispatchResult.error,
    };
  }

  const sentAtIso = dispatchResult.sentAt || new Date().toISOString();
  const providerId = dispatchResult.providerMessageId || `brevo:${paymentId}`;

  const { error: stampErr } = await supabaseAdmin
    .from('payments')
    .update({
      receipt_sent_at: sentAtIso,
      receipt_provider_id: providerId,
      item_type: summary.itemType,
      item_key: summary.itemKey,
      ...(summary.entitlementExpiresAt
        ? { entitlement_expires_at: summary.entitlementExpiresAt }
        : {}),
    })
    .eq('id', paymentId)
    .is('receipt_sent_at', null);

  if (stampErr && (stampErr.code === '42703' || stampErr.code === 'PGRST204')) {
    await supabaseAdmin
      .from('payments')
      .update({
        metadata: {
          ...dbMeta,
          receipt_sent_at: sentAtIso,
          receipt_provider_id: providerId,
          item_type: summary.itemType,
          item_key: summary.itemKey,
          ...(summary.entitlementExpiresAt
            ? { entitlement_expires_at: summary.entitlementExpiresAt }
            : {}),
        },
      })
      .eq('id', paymentId);
  }

  return {
    attempted: true,
    sent: true,
    idempotentSkip: false,
    receiptSentAt: sentAtIso,
    receiptProviderId: providerId,
    via: 'brevo_direct',
  };
}
