export type PaymentReceiptItemType =
  | 'subscription'
  | 'course'
  | 'short_course'
  | 'paper'
  | 'paid_material'
  | 'tuition'
  | 'exam_unlock'
  | 'general';

export interface PaymentReceiptInput {
  id?: string | null;
  item_type?: string | null;
  item_key?: string | null;
  payment_category?: string | null;
  payment_type?: string | null;
  plan?: string | null;
  course_id?: string | null;
  short_course_id?: string | null;
  paper_id?: string | null;
  resource_id?: string | null;
  enrollment_id?: string | null;
  billing_mode?: string | null;
  periods?: number | null;
  payment_purpose?: string | null;
  target_title?: string | null;
  amount_zmw?: number | string | null;
  payment_reference?: string | null;
  reference_code?: string | null;
  entitlement_expires_at?: string | null;
  expires_at?: string | null;
  verified_at?: string | null;
  reviewed_at?: string | null;
  created_at?: string | null;
  status?: string | null;
  verification_status?: string | null;
  receipt_sent_at?: string | null;
  receipt_provider_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface PaymentReceiptSummary {
  paymentId: string;
  isSettled: boolean;
  itemType: PaymentReceiptItemType;
  itemTypeLabel: string;
  itemKey: string;
  itemTitle: string;
  amountZmw: number;
  amountFormatted: string;
  paymentReference: string;
  entitlementExpiresAt: string | null;
  entitlementExpiresFormatted: string | null;
  durationDays: number | null;
  isStackedExpiry: boolean;
  accessSummary: string;
  settledAt: string | null;
  receiptSentAt: string | null;
  receiptProviderId: string | null;
  isReceiptSent: boolean;
  summaryRows: Array<{ label: string; value: string }>;
}

const VALID_ITEM_TYPES = new Set<PaymentReceiptItemType>([
  'subscription',
  'course',
  'short_course',
  'paper',
  'paid_material',
  'tuition',
  'exam_unlock',
  'general',
]);

export function isPaymentSettledForReceipt(
  payment: Pick<PaymentReceiptInput, 'status' | 'verification_status'>
): boolean {
  const status = String(payment.status ?? '').trim().toLowerCase();
  const verStatus = String(payment.verification_status ?? '').trim().toLowerCase();

  const revokedOrFailed = new Set([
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
  if (revokedOrFailed.has(status) || revokedOrFailed.has(verStatus)) {
    return false;
  }

  const settledValues = new Set(['approved', 'completed', 'verified']);
  return settledValues.has(status) || settledValues.has(verStatus);
}

export function resolveReceiptItemType(payment: PaymentReceiptInput): PaymentReceiptItemType {
  const explicit = String(payment.item_type ?? '').trim().toLowerCase() as PaymentReceiptItemType;
  if (VALID_ITEM_TYPES.has(explicit)) return explicit;

  const metaObj =
    payment.metadata && typeof payment.metadata === 'object' ? payment.metadata : {};
  const candidates = [
    payment.payment_category,
    payment.payment_type,
    typeof metaObj.payment_type === 'string' ? metaObj.payment_type : null,
  ];
  for (const cand of candidates) {
    const clean = String(cand ?? '').trim().toLowerCase() as PaymentReceiptItemType;
    if (VALID_ITEM_TYPES.has(clean) && clean !== 'general') return clean;
  }

  const plan = String(payment.plan ?? '').trim().toLowerCase();
  if (plan.startsWith('short_course:') || plan === 'short_course') {
    return 'short_course';
  }
  if (plan.startsWith('course:') || plan === 'course') {
    return 'course';
  }
  if (plan.startsWith('paper:') || plan === 'paper') {
    return 'paper';
  }
  if (
    plan.startsWith('paid_material:') ||
    plan === 'paid_material' ||
    plan === 'material' ||
    plan === 'resource' ||
    plan === 'past_paper' ||
    plan === 'slide_deck'
  ) {
    return 'paid_material';
  }
  if (
    plan.startsWith('tuition_booking:') ||
    plan === 'tuition' ||
    plan === 'lecturer_tuition' ||
    plan === 'tuition_booking'
  ) {
    return 'tuition';
  }
  if (plan.startsWith('exam_unlock:') || plan === 'exam_unlock' || plan === 'exam_pack') {
    return 'exam_unlock';
  }
  if (
    plan.startsWith('subscription:') ||
    [
      'subscription',
      'subscription_30',
      'monthly',
      'quarterly',
      'semester',
      'annual',
      'yearly',
      'tier_1',
      'tier_2',
      'tier_2_pro',
      'student',
      'lecturer',
      'lecturer_monthly',
      'lecturer_annual',
    ].includes(plan)
  ) {
    return 'subscription';
  }

  return 'general';
}

export function resolveReceiptItemKey(
  payment: PaymentReceiptInput,
  itemType: PaymentReceiptItemType
): string {
  const explicitKey = String(payment.item_key ?? '').trim();
  if (explicitKey) return explicitKey;

  const metaObj =
    payment.metadata && typeof payment.metadata === 'object' ? payment.metadata : {};
  const plan = String(payment.plan ?? '').trim();
  const planSuffix = plan.includes(':') ? plan.slice(plan.indexOf(':') + 1).trim() : '';

  if (itemType === 'course') {
    const cid =
      String(payment.course_id ?? '').trim() ||
      String(metaObj.course_id ?? '').trim() ||
      planSuffix;
    return cid ? `course:${cid}` : `course:${String(payment.id ?? 'course').trim()}`;
  }
  if (itemType === 'short_course') {
    const scid =
      String(payment.short_course_id ?? '').trim() ||
      String(payment.course_id ?? '').trim() ||
      String(metaObj.short_course_id ?? metaObj.course_id ?? '').trim() ||
      planSuffix;
    return scid ? `short_course:${scid}` : `short_course:${String(payment.id ?? 'short_course').trim()}`;
  }
  if (itemType === 'paper' || itemType === 'paid_material') {
    const pid =
      String(payment.paper_id ?? '').trim() ||
      String(payment.resource_id ?? '').trim() ||
      String(metaObj.paper_id ?? metaObj.resource_id ?? '').trim() ||
      planSuffix;
    if (itemType === 'paper') {
      return pid ? `paper:${pid}` : `paper:${String(payment.id ?? 'paper').trim()}`;
    }
    return pid || String(payment.id ?? 'paid_material').trim();
  }
  if (itemType === 'tuition') {
    const rawBooking =
      String(metaObj.booking_id ?? '').trim() ||
      (planSuffix.includes(':') ? planSuffix.split(':')[0].trim() : planSuffix);
    return rawBooking || String(payment.id ?? 'tuition').trim();
  }
  if (itemType === 'exam_unlock') {
    return (
      String(metaObj.exam_id ?? '').trim() ||
      planSuffix ||
      String(payment.id ?? 'exam_unlock').trim()
    );
  }
  if (itemType === 'subscription') {
    return 'subscription:30d';
  }
  return planSuffix || String(payment.id ?? 'general').trim();
}

export function formatReceiptUtcDate(iso: string | null | undefined): string | null {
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

function getItemTypeLabel(itemType: PaymentReceiptItemType): string {
  switch (itemType) {
    case 'subscription':
      return 'Monthly Subscription';
    case 'course':
      return 'Course Enrollment';
    case 'short_course':
      return 'Short Course Purchase';
    case 'paper':
    case 'paid_material':
      return 'Paper / Study Material Unlock';
    case 'tuition':
      return 'Tuition Booking';
    case 'exam_unlock':
      return 'Exam Pack Unlock';
    default:
      return 'Academic Payment';
  }
}

export function buildPaymentReceiptSummary(payment: PaymentReceiptInput): PaymentReceiptSummary {
  const paymentId = String(payment.id ?? '').trim();
  const isSettled = isPaymentSettledForReceipt(payment);
  const itemType = resolveReceiptItemType(payment);
  const itemKey = resolveReceiptItemKey(payment, itemType);
  const itemTypeLabel = getItemTypeLabel(itemType);

  const metaObj =
    payment.metadata && typeof payment.metadata === 'object' ? payment.metadata : {};
  const amountNum = Number(payment.amount_zmw);
  const amountZmw = Number.isFinite(amountNum) && amountNum >= 0 ? Math.round(amountNum * 100) / 100 : 0;
  const amountFormatted = `ZMW ${amountZmw.toFixed(2)}`;

  const paymentReference =
    String(payment.payment_reference ?? '').trim() ||
    String(payment.reference_code ?? '').trim() ||
    paymentId ||
    'Not recorded';

  const entitlementExpiresAt =
    (typeof payment.entitlement_expires_at === 'string' && payment.entitlement_expires_at.trim()) ||
    (typeof payment.expires_at === 'string' && payment.expires_at.trim()) ||
    (typeof metaObj.entitlement_expires_at === 'string' && metaObj.entitlement_expires_at.trim()) ||
    null;

  const entitlementExpiresFormatted = formatReceiptUtcDate(entitlementExpiresAt);

  const settledAt =
    (typeof payment.verified_at === 'string' && payment.verified_at.trim()) ||
    (typeof payment.reviewed_at === 'string' && payment.reviewed_at.trim()) ||
    (typeof payment.created_at === 'string' && payment.created_at.trim()) ||
    null;

  const receiptSentAt =
    (typeof payment.receipt_sent_at === 'string' && payment.receipt_sent_at.trim()) ||
    (typeof metaObj.receipt_sent_at === 'string' && metaObj.receipt_sent_at.trim()) ||
    null;

  const receiptProviderId =
    (typeof payment.receipt_provider_id === 'string' && payment.receipt_provider_id.trim()) ||
    (typeof metaObj.receipt_provider_id === 'string' && metaObj.receipt_provider_id.trim()) ||
    null;

  const billingMode =
    String(payment.billing_mode ?? metaObj.billing_mode ?? 'standard').trim().toLowerCase() === 'advance'
      ? 'advance'
      : 'standard';
  const rawPeriods = Number(payment.periods ?? metaObj.periods ?? 1);
  const periods = Number.isInteger(rawPeriods) && rawPeriods >= 1 ? rawPeriods : 1;

  const metaDuration = Number(metaObj.duration_days);
  const baseDurationDays =
    Number.isFinite(metaDuration) && metaDuration > 0 ? Math.round(metaDuration) : 30 * periods;

  let isStackedExpiry = Boolean(metaObj.stacked_expiry) || billingMode === 'advance' || periods > 1;
  let totalDaysFromSettlement: number | null = null;
  if (itemType === 'subscription' && entitlementExpiresAt) {
    const endMs = Date.parse(entitlementExpiresAt);
    const anchorMs = settledAt ? Date.parse(settledAt) : Date.now();
    if (Number.isFinite(endMs) && Number.isFinite(anchorMs)) {
      totalDaysFromSettlement = Math.max(1, Math.round((endMs - anchorMs) / 86_400_000));
      if (totalDaysFromSettlement > baseDurationDays + 1) {
        isStackedExpiry = true;
      }
    }
  }

  let accessSummary: string;
  if (itemType === 'subscription') {
    if (isStackedExpiry && entitlementExpiresFormatted) {
      accessSummary = `${baseDurationDays} days added — stacked expiry active until ${entitlementExpiresFormatted}${
        totalDaysFromSettlement ? ` (${totalDaysFromSettlement} days total remaining)` : ''
      }`;
    } else if (entitlementExpiresFormatted) {
      accessSummary = `${baseDurationDays} days active until ${entitlementExpiresFormatted}`;
    } else {
      accessSummary = `${baseDurationDays} days subscription access`;
    }
  } else if (itemType === 'course') {
    accessSummary = `Course ID: ${itemKey} · Active course unlock`;
  } else if (itemType === 'short_course') {
    accessSummary = `Short Course ID: ${itemKey} · Lifetime course enrollment`;
  } else if (itemType === 'paper' || itemType === 'paid_material') {
    accessSummary = `Paper / Material ID: ${itemKey} · Permanent document unlock`;
  } else if (itemType === 'tuition') {
    accessSummary = `Booking ID: ${itemKey} · Confirmed tuition payment`;
  } else if (itemType === 'exam_unlock') {
    accessSummary = `Exam ID: ${itemKey} · Unlocked exam access`;
  } else {
    accessSummary = `Item ID: ${itemKey}`;
  }

  const itemTitle =
    String(payment.payment_purpose ?? '').trim() ||
    String(payment.target_title ?? '').trim() ||
    String(metaObj.target_title ?? '').trim() ||
    itemTypeLabel;

  const typedId =
    (typeof payment.course_id === 'string' && payment.course_id.trim()) ||
    (typeof payment.short_course_id === 'string' && payment.short_course_id.trim()) ||
    (typeof payment.paper_id === 'string' && payment.paper_id.trim()) ||
    (typeof payment.resource_id === 'string' && payment.resource_id.trim()) ||
    null;

  const summaryRows: Array<{ label: string; value: string }> = [
    { label: 'Payment Reference', value: paymentReference },
    { label: 'Amount Paid', value: amountFormatted },
    { label: 'Item Type', value: itemTypeLabel },
    { label: 'Item Key', value: itemKey },
    { label: 'Purchased Item ID', value: typedId || itemKey },
    { label: 'Billing Mode', value: `${billingMode} (${periods} ${periods === 1 ? 'period' : 'periods'})` },
    { label: 'Access & Expiry', value: accessSummary },
  ];

  if (typedId) {
    summaryRows.push({ label: 'Target UUID', value: typedId });
  }

  if (entitlementExpiresFormatted) {
    summaryRows.push({
      label: 'Entitlement Expires',
      value: entitlementExpiresFormatted,
    });
  }

  const settledDateDisplay = formatReceiptUtcDate(settledAt);
  if (settledDateDisplay && isSettled) {
    summaryRows.push({
      label: 'Settled On',
      value: settledDateDisplay,
    });
  }

  return {
    paymentId,
    isSettled,
    itemType,
    itemTypeLabel,
    itemKey,
    itemTitle,
    amountZmw,
    amountFormatted,
    paymentReference,
    entitlementExpiresAt,
    entitlementExpiresFormatted,
    durationDays: itemType === 'subscription' ? baseDurationDays : null,
    isStackedExpiry,
    accessSummary,
    settledAt,
    receiptSentAt,
    receiptProviderId,
    isReceiptSent: Boolean(receiptSentAt || receiptProviderId),
    summaryRows,
  };
}
