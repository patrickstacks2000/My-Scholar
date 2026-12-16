import type { Profile } from './academic';

export type SubscriptionPlanId = 'tier_1' | 'tier_2';

export type PaymentMethodId =
  | 'mtn_momo'
  | 'airtel_money'
  | 'zamtel_kwacha'
  | 'card';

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
    id: 'tier_1',
    name: 'Tier 1 — Course-Aligned',
    shortTitle: 'Tier 1',
    priceZmw: 25,
    billingLabel: 'ZMW 25 / month',
    badgeLabel: 'Tier 1 · ZMW 25/mo (Course-Aligned)',
    summary:
      'Access to File Hub, Video Hub, and Kuzipa scoped strictly to your registered program of study.',
    features: [
      'Full File Hub PDFs & past papers for your degree program',
      'Video Hub lectures & worked tutorials for your courses',
      'Kuzipa AI study routing & Assignment Assistant guidance',
    ],
  },
  {
    id: 'tier_2',
    name: 'Tier 2 Pro — Unlimited Scholar',
    shortTitle: 'Tier 2 Pro',
    priceZmw: 50,
    billingLabel: 'ZMW 50 / month',
    badgeLabel: 'Tier 2 Pro · ZMW 50/mo (Unlimited)',
    summary:
      'Unrestricted access across all faculties, universities, and international resources, plus cross-course Kuzipa assistance.',
    features: [
      'Unrestricted File Hub & Video Hub across all universities & faculties',
      'International reference materials & cross-faculty past papers',
      'Cross-course Kuzipa AI study retrieval & Assignment Assistant',
    ],
  },
];

export interface PaymentMethodOption {
  id: PaymentMethodId;
  label: string;
  hint: string;
}

export const PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    id: 'mtn_momo',
    label: 'MTN MoMo',
    hint: 'MTN Mobile Money (+26096 / +26076)',
  },
  {
    id: 'airtel_money',
    label: 'Airtel Money',
    hint: 'Airtel Money (+26097 / +26077)',
  },
  {
    id: 'zamtel_kwacha',
    label: 'Zamtel Kwacha',
    hint: 'Zamtel Kwacha (+26095 / +26075)',
  },
  {
    id: 'card',
    label: 'Card',
    hint: 'Visa / Mastercard debit or credit card',
  },
];

export interface SubscriptionState {
  normalizedTier: 'trial' | 'tier_1' | 'tier_2' | 'expired';
  isTrialActive: boolean;
  hasActivePaidPlan: boolean;
  isAccessExpired: boolean;
  trialHoursLeft: number;
  trialDaysLeft: number;
  trialRemainingShort: string;
  topBarBadgeLabel: string;
  detailLabel: string;
  scopeDescription: string;
}

export function getPlanOption(planId: SubscriptionPlanId): SubscriptionPlanOption {
  return SUBSCRIPTION_PLANS.find((p) => p.id === planId) ?? SUBSCRIPTION_PLANS[0];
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
  > & { role?: Profile['role'] },
  nowMs: number = Date.now()
): SubscriptionState {
  if (profile.role === 'admin') {
    return {
      normalizedTier: 'tier_2',
      isTrialActive: false,
      hasActivePaidPlan: true,
      isAccessExpired: false,
      trialHoursLeft: 0,
      trialDaysLeft: 0,
      trialRemainingShort: '',
      topBarBadgeLabel: 'Tier 2 Pro · Admin Unlimited',
      detailLabel: 'Tier 2 Pro · Unlimited Scholar',
      scopeDescription:
        'Unrestricted Tier 2 Pro access across all universities, faculties, hubs, and publishing tools.',
    };
  }

  const rawTier = (profile.subscription_tier ?? '').trim().toLowerCase();

  const trialEndMs = profile.trial_ends_at ? Date.parse(profile.trial_ends_at) : NaN;
  const isTrialActive =
    rawTier === 'trial' && Number.isFinite(trialEndMs) && trialEndMs > nowMs;

  const isTier1 = rawTier === 'tier_1';
  const isTier2 = rawTier === 'tier_2' || rawTier === 'tier_2_pro';
  const subEndMs = profile.subscription_ends_at
    ? Date.parse(profile.subscription_ends_at)
    : NaN;
  const isSubValid =
    !profile.subscription_ends_at || (Number.isFinite(subEndMs) && subEndMs > nowMs);

  const hasActivePaidPlan = (isTier1 || isTier2) && isSubValid;
  const isAccessExpired = !isTrialActive && !hasActivePaidPlan;

  if (isTrialActive) {
    const remaining = formatTrialRemaining(trialEndMs - nowMs);
    return {
      normalizedTier: 'trial',
      isTrialActive: true,
      hasActivePaidPlan: false,
      isAccessExpired: false,
      trialHoursLeft: remaining.hoursLeft,
      trialDaysLeft: remaining.daysLeft,
      trialRemainingShort: remaining.shortText,
      topBarBadgeLabel: `7-Day Trial: ${remaining.shortText}`,
      detailLabel: `7-Day Free Trial (${remaining.shortText})`,
      scopeDescription:
        'Full 7-day trial access scoped to your registered university and degree program.',
    };
  }

  if (hasActivePaidPlan && isTier2) {
    return {
      normalizedTier: 'tier_2',
      isTrialActive: false,
      hasActivePaidPlan: true,
      isAccessExpired: false,
      trialHoursLeft: 0,
      trialDaysLeft: 0,
      trialRemainingShort: '',
      topBarBadgeLabel: 'Tier 2 Pro · ZMW 50/mo (Unlimited)',
      detailLabel: 'Tier 2 Pro · Unlimited Scholar',
      scopeDescription:
        'Unrestricted access across all faculties, universities, and international resources, plus cross-course Kuzipa assistance.',
    };
  }

  if (hasActivePaidPlan && isTier1) {
    return {
      normalizedTier: 'tier_1',
      isTrialActive: false,
      hasActivePaidPlan: true,
      isAccessExpired: false,
      trialHoursLeft: 0,
      trialDaysLeft: 0,
      trialRemainingShort: '',
      topBarBadgeLabel: 'Tier 1 · ZMW 25/mo (Course-Aligned)',
      detailLabel: 'Tier 1 · Course-Aligned',
      scopeDescription:
        'Program-scoped access to File Hub, Video Hub, and Kuzipa AI for your degree program.',
    };
  }

  return {
    normalizedTier: 'expired',
    isTrialActive: false,
    hasActivePaidPlan: false,
    isAccessExpired: true,
    trialHoursLeft: 0,
    trialDaysLeft: 0,
    trialRemainingShort: 'Ended',
    topBarBadgeLabel: 'Trial Ended',
    detailLabel: 'Trial Ended — Plan Required',
    scopeDescription:
      'Your trial or subscription period has ended. Choose Tier 1 or Tier 2 Pro to restore access.',
  };
}

export function normalizeZambianPhoneInput(raw: string | null | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '+260';
  return trimmed;
}

export function validateMobileMoneyPayment(
  payerPhone: string,
  paymentMethod: PaymentMethodId = 'mtn_momo'
): string | null {
  const compactPhone = payerPhone.replace(/[\s()-]/g, '');
  if (!compactPhone) {
    return 'Enter your Zambian mobile number (e.g. +260977123456).';
  }

  const validZambianMobile = /^(\+?260\d{9}|0[579]\d{8})$/.test(compactPhone);
  const validGeneralPhone = /^\+?\d{9,15}$/.test(compactPhone);

  if (paymentMethod !== 'card' && !validZambianMobile) {
    return 'Enter a valid Zambian mobile money number (e.g. +260977123456 or 0977123456).';
  }

  if (paymentMethod === 'card' && !validGeneralPhone) {
    return 'Enter a valid billing phone number (e.g. +260977123456).';
  }

  return null;
}

export function validateUpgradePaymentInput(params: {
  plan: SubscriptionPlanId | null | undefined;
  paymentMethod: PaymentMethodId | null | undefined;
  payerPhone: string;
}): string | null {
  if (params.plan !== 'tier_1' && params.plan !== 'tier_2') {
    return 'Select a subscription plan.';
  }
  if (
    !params.paymentMethod ||
    !PAYMENT_METHODS.some((m) => m.id === params.paymentMethod)
  ) {
    return 'Select a payment method.';
  }

  return validateMobileMoneyPayment(params.payerPhone, params.paymentMethod);
}
