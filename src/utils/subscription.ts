import type { Profile } from './academic';
import {
  getLatestActiveSubscriptionEntitlement,
  getLatestActiveTrialEntitlement,
  isPaidSubscriptionTier,
  type UserAccessState,
  type UserEntitlement,
} from './entitlements';

export type SubscriptionPlanId = 'tier_2';

export const MONTHLY_SUBSCRIPTION_PRICE_ZMW = 30;
export const FREE_TRIAL_DAYS = 7;

export type PaymentMethodId = 'airtel_money' | 'mtn_momo' | 'zamtel_money';

export interface SubscriptionPlanOption {
  id: SubscriptionPlanId;
  name: string;
  shortTitle: string;
  priceZmw: number;
  billingLabel: string;
  badgeLabel: string;
  summary: string;
  features: string[];
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanOption[] = [
  {
    id: 'tier_2',
    name: 'MyScholar Monthly Plan',
    shortTitle: 'Monthly Plan',
    priceZmw: MONTHLY_SUBSCRIPTION_PRICE_ZMW,
    billingLabel: 'ZMW 30 / month',
    badgeLabel: 'Subscribed · ZMW 30/mo',
    summary:
      '7-day free trial for new scholars, then ZMW 30/month for standard File Hub, Video Hub, Quizlets, Practice Exams, and Kuzipa AI. Paid Short Courses & paid materials require separate unlocks.',
    features: [
      'Standard File Hub PDFs, textbooks, and past papers across institutions',
      'Standard Video Hub lectures, recorded seminars, and worked tutorials',
      'Kuzipa AI tutor, Assignment Assistant, Quizlets & AI Exam Marking (excludes paid Short Courses & paid study materials)',
    ],
  },
];

export interface PaymentMethodConfig {
  id: PaymentMethodId;
  enabled: boolean;
  label: string;
  method: string;
  number: string;
  accountName: string;
  hint: string;
}

export const PAYMENT_METHODS: Record<PaymentMethodId, PaymentMethodConfig> = {
  airtel_money: {
    id: 'airtel_money',
    enabled: true,
    label: 'Airtel Money',
    method: 'Send Money',
    number: '0975431580',
    accountName: 'Patrick Mukomena',
    hint: 'Enter your Airtel Zambia number (e.g. 0977123456 or +260977123456)',
  },
  mtn_momo: {
    id: 'mtn_momo',
    enabled: false,
    label: 'MTN MoMo (Coming Soon)',
    method: 'Send Money',
    number: '',
    accountName: '',
    hint: 'MTN Mobile Money (+26096 / +26076)',
  },
  zamtel_money: {
    id: 'zamtel_money',
    enabled: false,
    label: 'Zamtel Kwacha (Coming Soon)',
    method: 'Send Money',
    number: '',
    accountName: '',
    hint: 'Zamtel Kwacha (+26095 / +26075)',
  },
};

export const ENABLED_PAYMENT_METHODS: PaymentMethodConfig[] = Object.values(
  PAYMENT_METHODS
).filter((method) => method.enabled);

export const DISABLED_PAYMENT_METHODS_NOTE =
  'MTN MoMo & Zamtel Kwacha coming soon';

export const WHATSAPP_PAYMENT_SUPPORT_NUMBER = '+260975431580';

export function formatPaymentSubmittedBanner(reference: string): string {
  const cleanRef = reference.trim();
  return `Payment submitted (Ref: ${cleanRef}). Access activates once verified. Need help? WhatsApp ${WHATSAPP_PAYMENT_SUPPORT_NUMBER}.`;
}

export interface SubscriptionState {
  normalizedTier: 'trial' | 'tier_2' | 'expired';
  isTrialActive: boolean;
  hasActivePaidPlan: boolean;
  isAccessExpired: boolean;
  isRevoked: boolean;
  hasExpiredSubscription: boolean;
  expiresAt: string | null;
  trialHoursLeft: number;
  trialDaysLeft: number;
  trialRemainingShort: string;
  topBarBadgeLabel: string;
  detailLabel: string;
  scopeDescription: string;
}

export function getPlanOption(_planId?: SubscriptionPlanId | string): SubscriptionPlanOption {
  return SUBSCRIPTION_PLANS[0];
}

export function formatTrialRemaining(remainingMs: number): {
  daysLeft: number;
  hoursLeft: number;
  shortText: string;
} {
  if (remainingMs <= 0) {
    return { daysLeft: 0, hoursLeft: 0, shortText: '0h left' };
  }
  const totalHours = Math.ceil(remainingMs / 3_600_000);
  if (remainingMs < 86_400_000) {
    return {
      daysLeft: 0,
      hoursLeft: Math.max(1, totalHours),
      shortText: `${Math.max(1, totalHours)}h left`,
    };
  }
  const days = Math.floor(remainingMs / 86_400_000);
  return {
    daysLeft: days,
    hoursLeft: totalHours,
    shortText: `${days}d left`,
  };
}

export function computeSubscriptionState(
  profile: Pick<
    Profile,
    'subscription_tier' | 'trial_ends_at' | 'subscription_ends_at'
  > & {
    role?: Profile['role'];
    subscription_status?: Profile['subscription_status'];
  },
  nowMs: number = Date.now(),
  entitlements?: ReadonlyArray<UserEntitlement> | null,
  accessState?: Pick<
    UserAccessState,
    'access_mode' | 'subscription_status' | 'subscription_expires_at'
  > | null
): SubscriptionState {
  if (profile.role === 'admin') {
    return {
      normalizedTier: 'tier_2',
      isTrialActive: false,
      hasActivePaidPlan: true,
      isAccessExpired: false,
      isRevoked: false,
      hasExpiredSubscription: false,
      expiresAt: null,
      trialHoursLeft: 0,
      trialDaysLeft: 0,
      trialRemainingShort: '',
      topBarBadgeLabel: 'Admin · Unlimited',
      detailLabel: 'Admin · Unlimited Access',
      scopeDescription:
        'Unrestricted administrator access across all universities, faculties, hubs, and management tools.',
    };
  }

  const rawTier = (profile.subscription_tier ?? '').trim().toLowerCase();
  const rawStatus = (profile.subscription_status ?? '').trim().toLowerCase();
  const isPaidTier = isPaidSubscriptionTier(rawTier);

  // When user_entitlements has been loaded from Supabase, check active rows first.
  const hasEntitlementSource = Array.isArray(entitlements);

  let hasActivePaidPlan = false;
  let activePaidExpiresAt: string | null = null;
  let isTrialActive = false;
  let trialEndMs = NaN;
  let trialEndIso: string | null = null;
  let isRevoked = rawStatus === 'revoked';

  let hasSubRecord = false;
  let hasRevokedSub = false;
  if (hasEntitlementSource) {
    const activeSub = getLatestActiveSubscriptionEntitlement(entitlements, nowMs);
    const activeTrial = getLatestActiveTrialEntitlement(entitlements, nowMs);
    hasSubRecord = entitlements.some(
      (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'subscription'
    );
    hasRevokedSub = entitlements.some(
      (e) =>
        String(e.entitlement_type ?? '').trim().toLowerCase() === 'subscription' &&
        String(e.status ?? '').trim().toLowerCase() === 'revoked'
    );
    if (activeSub && activeSub.expires_at) {
      hasActivePaidPlan = true;
      activePaidExpiresAt = String(activeSub.expires_at);
      isRevoked = false;
    } else if (activeTrial && activeTrial.expires_at) {
      isTrialActive = true;
      trialEndIso = String(activeTrial.expires_at);
      trialEndMs = Date.parse(trialEndIso);
      isRevoked = false;
    } else if (hasRevokedSub) {
      isRevoked = true;
    }
  }

  // Trust authoritative unified accessState (from RPC / ledger / subscriptions / verified payments)
  // when it carries a concrete future expiry and entitlements didn't explicitly revoke it.
  if (
    !hasActivePaidPlan &&
    !hasRevokedSub &&
    accessState &&
    accessState.access_mode === 'full' &&
    accessState.subscription_expires_at
  ) {
    const stateExpMs = Date.parse(accessState.subscription_expires_at);
    if (Number.isFinite(stateExpMs) && stateExpMs > nowMs) {
      if (accessState.subscription_status === 'trial') {
        if (!isTrialActive) {
          isTrialActive = true;
          trialEndIso = accessState.subscription_expires_at;
          trialEndMs = stateExpMs;
          isRevoked = false;
        }
      } else {
        hasActivePaidPlan = true;
        activePaidExpiresAt = accessState.subscription_expires_at;
        isTrialActive = false;
        isRevoked = false;
      }
    }
  }

  if (
    !hasActivePaidPlan &&
    !isTrialActive &&
    !isRevoked &&
    (!hasEntitlementSource || !hasSubRecord)
  ) {
    // Fallback when user_entitlements hasn't been backfilled for subscription rows yet
    // (including when an old expired trial row exists): ALWAYS require a concrete future expires_at.
    const subEndMs = profile.subscription_ends_at
      ? Date.parse(profile.subscription_ends_at)
      : NaN;
    hasActivePaidPlan =
      isPaidTier &&
      rawStatus !== 'revoked' &&
      Number.isFinite(subEndMs) &&
      subEndMs > nowMs;
    if (hasActivePaidPlan) {
      activePaidExpiresAt = profile.subscription_ends_at ?? null;
    }

    const parsedTrialMs = profile.trial_ends_at ? Date.parse(profile.trial_ends_at) : NaN;
    const hasTrialRow = hasEntitlementSource
      ? entitlements.some(
          (e) => String(e.entitlement_type ?? '').trim().toLowerCase() === 'trial'
        )
      : false;
    isTrialActive =
      !hasActivePaidPlan &&
      !hasTrialRow &&
      rawTier === 'trial' &&
      rawStatus !== 'revoked' &&
      Number.isFinite(parsedTrialMs) &&
      parsedTrialMs > nowMs;
    if (isTrialActive) {
      trialEndMs = parsedTrialMs;
      trialEndIso = profile.trial_ends_at ?? null;
    }
  }

  if (hasActivePaidPlan) {
    const formattedExpiry = activePaidExpiresAt
      ? new Date(activePaidExpiresAt).toLocaleDateString('en-ZM', {
          year: 'numeric',
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        })
      : null;
    return {
      normalizedTier: 'tier_2',
      isTrialActive: false,
      hasActivePaidPlan: true,
      isAccessExpired: false,
      isRevoked: false,
      hasExpiredSubscription: false,
      expiresAt: activePaidExpiresAt,
      trialHoursLeft: 0,
      trialDaysLeft: 0,
      trialRemainingShort: '',
      topBarBadgeLabel: 'Subscribed · ZMW 30/mo',
      detailLabel: formattedExpiry
        ? `MyScholar Monthly · Active until ${formattedExpiry}`
        : 'MyScholar Monthly · ZMW 30/mo',
      scopeDescription:
        'Monthly access to standard File Hub, Video Hub, Quizlets, Practice Exams, and Kuzipa AI (paid Short Courses & paid study materials require separate payment).',
    };
  }

  if (isTrialActive && Number.isFinite(trialEndMs)) {
    const remaining = formatTrialRemaining(trialEndMs - nowMs);
    return {
      normalizedTier: 'trial',
      isTrialActive: true,
      hasActivePaidPlan: false,
      isAccessExpired: false,
      isRevoked: false,
      hasExpiredSubscription: false,
      expiresAt: trialEndIso,
      trialHoursLeft: remaining.hoursLeft,
      trialDaysLeft: remaining.daysLeft,
      trialRemainingShort: remaining.shortText,
      topBarBadgeLabel: `7-Day Trial: ${remaining.shortText}`,
      detailLabel: `7-Day Free Trial (${remaining.shortText})`,
      scopeDescription:
        'Full access during your 7-day free trial, then ZMW 30/month.',
    };
  }

  const hasExpiredSubscription = isPaidTier || rawStatus === 'expired' || isRevoked;

  return {
    normalizedTier: 'expired',
    isTrialActive: false,
    hasActivePaidPlan: false,
    isAccessExpired: true,
    isRevoked,
    hasExpiredSubscription,
    expiresAt: profile.subscription_ends_at ?? profile.trial_ends_at ?? null,
    trialHoursLeft: 0,
    trialDaysLeft: 0,
    trialRemainingShort: 'Expired',
    topBarBadgeLabel: hasExpiredSubscription ? 'Expired / Renew' : 'Trial Ended',
    detailLabel: isRevoked
      ? 'Access Revoked — Renew (ZMW 30/mo)'
      : hasExpiredSubscription
        ? 'Expired / Renew — ZMW 30/mo Required'
        : 'Trial Ended — ZMW 30/mo Required',
    scopeDescription: isRevoked
      ? 'Your subscription payment was refunded or revoked. Renew for ZMW 30/month to restore standard hubs. One-time purchases you own remain unlocked.'
      : 'Your subscription or 7-day trial has expired. Renew for ZMW 30/month to restore standard hubs. Purchased short courses, materials, and tuition remain unlocked.',
  };
}

export function normalizeZambianPhoneInput(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '+260';
  return trimmed;
}

export function validateMobileMoneyPayment(
  payerPhone: string,
  paymentMethod: PaymentMethodId = 'airtel_money'
): string | null {
  const config = PAYMENT_METHODS[paymentMethod];
  if (!config || !config.enabled) {
    return 'This payment method is coming soon. Please use Airtel Money.';
  }

  const compactPhone = payerPhone.replace(/[\s()-]/g, '');
  if (!compactPhone) {
    return 'Enter your Airtel Money phone number (e.g. 0977123456 or +260977123456).';
  }

  const validZambianMobile = /^(\+?260[579]\d{8}|0[579]\d{8})$/.test(compactPhone);
  if (!validZambianMobile) {
    return 'Enter a valid Zambian Airtel phone number (e.g. 0977123456 or +260977123456).';
  }

  return null;
}

export function validatePaymentReference(paymentReference: string): string | null {
  const trimmed = paymentReference.trim();
  if (!trimmed) {
    return 'Enter the Transaction Reference / SMS ID from your Airtel Money confirmation SMS.';
  }
  if (trimmed.length < 4) {
    return 'Transaction Reference / SMS ID must be at least 4 characters.';
  }
  return null;
}

export function validateCheckoutPaymentInput(params: {
  paymentMethod: PaymentMethodId | null | undefined;
  payerPhone: string;
  paymentReference: string;
}): string | null {
  if (!params.paymentMethod || !PAYMENT_METHODS[params.paymentMethod]?.enabled) {
    return 'Select an available payment method (Airtel Money).';
  }

  const phoneErr = validateMobileMoneyPayment(params.payerPhone, params.paymentMethod);
  if (phoneErr) return phoneErr;

  return validatePaymentReference(params.paymentReference);
}

export function validateUpgradePaymentInput(params: {
  plan: SubscriptionPlanId | null | undefined;
  paymentMethod: PaymentMethodId | null | undefined;
  payerPhone: string;
  paymentReference?: string;
}): string | null {
  if (params.plan !== 'tier_2') {
    return 'Select a subscription plan.';
  }

  return validateCheckoutPaymentInput({
    paymentMethod: params.paymentMethod,
    payerPhone: params.payerPhone,
    paymentReference: params.paymentReference ?? '',
  });
}

export type PaymentCategory =
  | 'subscription'
  | 'course'
  | 'short_course'
  | 'paper'
  | 'paid_material'
  | 'tuition'
  | 'exam_unlock'
  | 'general';

export interface CheckoutContext {
  payment_type: PaymentCategory;
  plan?: string | null;
  course_id?: string | null;
  short_course_id?: string | null;
  paper_id?: string | null;
  enrollment_id?: string | null;
  lecturer_id?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  title: string;
  amount_zmw: number;
}

export const PAYMENT_CATEGORIES: Array<{
  id: PaymentCategory;
  label: string;
  description: string;
}> = [
  {
    id: 'subscription',
    label: 'Subscription',
    description: 'Monthly platform access (activates 30 days on verification)',
  },
  {
    id: 'course',
    label: 'Course',
    description: 'Full academic course unlock bound to course_id',
  },
  {
    id: 'short_course',
    label: 'Short Course',
    description: '2–6 week certificate course enrollment (separate from ZMW 30 monthly)',
  },
  {
    id: 'paper',
    label: 'Past Paper / Material',
    description: 'One-time unlock for paid File Hub or Past Paper materials',
  },
  {
    id: 'paid_material',
    label: 'Paid Study Material',
    description: 'One-time unlock for paid File Hub or Video Hub materials',
  },
  {
    id: 'tuition',
    label: 'Tuition Lesson',
    description: '1-on-1 tuition session booking with a verified lecturer',
  },
  {
    id: 'exam_unlock',
    label: 'Exam Unlock',
    description: 'Practice exam packs or assessment reset request',
  },
  {
    id: 'general',
    label: 'General Payment',
    description: 'Other student service or custom amount request',
  },
];

export type PaymentReceiptState =
  | 'pending'
  | 'verified'
  | 'expired'
  | 'revoked'
  | 'rejected';

export interface GeneralPaymentRequest {
  id: string;
  user_id: string;
  amount_zmw: number;
  payment_purpose: string | null;
  payment_category: PaymentCategory | string;
  payment_type?: PaymentCategory | string | null;
  reference_code: string | null;
  plan?: string | null;
  course_id?: string | null;
  short_course_id?: string | null;
  paper_id?: string | null;
  enrollment_id?: string | null;
  lecturer_id?: string | null;
  resource_type?: string | null;
  resource_id?: string | null;
  billing_mode?: 'standard' | 'advance' | string | null;
  periods?: number | null;
  target_title?: string | null;
  target_label?: string | null;
  payer_phone?: string | null;
  payment_reference?: string | null;
  status: string;
  verification_status:
    | 'pending_verification'
    | 'verified'
    | 'rejected'
    | 'expired'
    | 'revoked'
    | string;
  verified_by?: string | null;
  verified_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  expires_at?: string | null;
  entitlement_expires_at?: string | null;
  item_type?: string | null;
  item_key?: string | null;
  receipt_sent_at?: string | null;
  receipt_provider_id?: string | null;
  admin_notes?: string | null;
  rejection_reason?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
}

export function classifyPaymentReceiptState(
  reqItem: Partial<
    Pick<
      GeneralPaymentRequest,
      | 'status'
      | 'verification_status'
      | 'payment_category'
      | 'payment_type'
      | 'plan'
      | 'expires_at'
      | 'entitlement_expires_at'
      | 'verified_at'
      | 'created_at'
      | 'admin_notes'
      | 'rejection_reason'
      | 'metadata'
    >
  >,
  nowMs: number = Date.now()
): {
  state: PaymentReceiptState;
  verStatus: string;
  payStatus: string;
  auditNote: string | null;
} {
  const verStatus = String(
    reqItem.verification_status || reqItem.status || 'pending_verification'
  )
    .trim()
    .toLowerCase();
  const payStatus = String(reqItem.status || '').trim().toLowerCase();
  const metaNote =
    reqItem.metadata &&
    typeof reqItem.metadata === 'object' &&
    typeof reqItem.metadata.admin_audit_note === 'string' &&
    reqItem.metadata.admin_audit_note.trim()
      ? reqItem.metadata.admin_audit_note.trim()
      : null;
  const auditNote =
    (typeof reqItem.admin_notes === 'string' && reqItem.admin_notes.trim()) ||
    (typeof reqItem.rejection_reason === 'string' && reqItem.rejection_reason.trim()) ||
    metaNote ||
    null;

  if (
    payStatus === 'revoked' ||
    payStatus === 'refunded' ||
    payStatus === 'cancelled' ||
    payStatus === 'chargeback' ||
    verStatus === 'revoked' ||
    verStatus === 'refunded' ||
    verStatus === 'cancelled' ||
    verStatus === 'chargeback'
  ) {
    return { state: 'revoked', verStatus, payStatus, auditNote };
  }

  if (
    verStatus === 'rejected' ||
    payStatus === 'rejected' ||
    verStatus === 'declined' ||
    payStatus === 'declined' ||
    payStatus === 'failed'
  ) {
    return { state: 'rejected', verStatus, payStatus, auditNote };
  }

  if (payStatus === 'expired' || verStatus === 'expired') {
    return { state: 'expired', verStatus, payStatus, auditNote };
  }

  const isMarkedVerified =
    verStatus === 'verified' ||
    verStatus === 'approved' ||
    verStatus === 'completed' ||
    payStatus === 'approved' ||
    payStatus === 'completed';

  if (isMarkedVerified) {
    const rawExpiry = reqItem.entitlement_expires_at || reqItem.expires_at;
    const expiresMs = rawExpiry ? Date.parse(rawExpiry) : NaN;
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      return { state: 'expired', verStatus, payStatus, auditNote };
    }
    const cat = String(reqItem.payment_category || reqItem.payment_type || '').toLowerCase();
    const planLower = String(reqItem.plan || '').toLowerCase();
    const isSubReceipt =
      cat === 'subscription' ||
      planLower === 'subscription' ||
      planLower === 'tier_2' ||
      planLower === 'tier_1' ||
      planLower === 'monthly';
    if (isSubReceipt && !rawExpiry) {
      const anchor = reqItem.verified_at || reqItem.created_at;
      const anchorMs = anchor ? Date.parse(anchor) : NaN;
      if (Number.isFinite(anchorMs) && anchorMs + 30 * 86_400_000 <= nowMs) {
        return { state: 'expired', verStatus, payStatus, auditNote };
      }
    }
    return { state: 'verified', verStatus, payStatus, auditNote };
  }

  return { state: 'pending', verStatus, payStatus, auditNote };
}

export function normalizePaymentCategory(raw: unknown): PaymentCategory {
  const val = String(raw ?? '').trim().toLowerCase();
  if (
    val === 'subscription' ||
    val === 'course' ||
    val === 'short_course' ||
    val === 'paper' ||
    val === 'paid_material' ||
    val === 'tuition' ||
    val === 'exam_unlock' ||
    val === 'general'
  ) {
    return val;
  }
  return 'general';
}

export function validateGeneralPaymentRequest(params: {
  amountZmw: number | string;
  paymentPurpose: string;
  paymentCategory?: string;
  referenceCode?: string | null;
}): string | null {
  const parsedAmount = Number(params.amountZmw);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return 'Enter a valid positive amount in ZMW.';
  }
  if (!String(params.paymentPurpose ?? '').trim()) {
    return 'Please state what this payment is for.';
  }
  if (!String(params.referenceCode ?? '').trim()) {
    return 'Reference / SMS Code is mandatory.';
  }
  return null;
}

export function formatPendingVerificationReceipt(
  amountZmw: number,
  purpose: string,
  referenceCode?: string | null
): string {
  const cleanAmount = Number.isFinite(amountZmw) ? amountZmw.toFixed(2) : '0.00';
  const cleanPurpose = purpose.trim();
  const cleanRef = referenceCode?.trim();
  const refSegment = cleanRef ? ` (Ref: ${cleanRef})` : '';
  return `Pending Admin Verification — Your ZMW ${cleanAmount} request for "${cleanPurpose}"${refSegment} has been logged. Access activates once an admin verifies it.`;
}

