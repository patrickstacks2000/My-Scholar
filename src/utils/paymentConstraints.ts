export type PaymentPlan =
  | 'student'
  | 'lecturer'
  | 'subscription'
  | 'subscription_30'
  | 'monthly'
  | 'quarterly'
  | 'semester'
  | 'annual'
  | 'short_course'
  | 'course'
  | 'paid_material'
  | 'material'
  | 'resource'
  | 'past_paper'
  | 'slide_deck'
  | 'tuition'
  | 'lecturer_tuition'
  | 'exam_pack'
  | 'custom'
  | 'manual_custom'
  | 'other';

export type PaymentMethod =
  | 'mtn_momo'
  | 'airtel_money'
  | 'zamtel_kwacha'
  | 'bank_transfer'
  | 'manual_mobile_money'
  | 'mobile_money'
  | 'cash'
  | 'card'
  | 'other';

export type PaymentKind = 'subscription' | 'short_course' | 'resource' | 'tuition';

export type PaymentStatus =
  | 'pending'
  | 'pending_verification'
  | 'processing'
  | 'paid'
  | 'verified'
  | 'approved'
  | 'completed'
  | 'rejected'
  | 'failed'
  | 'cancelled'
  | 'refunded';

export interface PlanOption {
  plan: PaymentPlan;
  kind: PaymentKind;
  audience: 'student' | 'lecturer' | 'all';
  label: string;
}

export const MAX_PAYMENT_AMOUNT_ZMW = 10_000;

export const ALLOWED_PAYMENT_PLANS: readonly PaymentPlan[] = [
  'student',
  'lecturer',
  'subscription',
  'subscription_30',
  'monthly',
  'quarterly',
  'semester',
  'annual',
  'short_course',
  'course',
  'paid_material',
  'material',
  'resource',
  'past_paper',
  'slide_deck',
  'tuition',
  'lecturer_tuition',
  'exam_pack',
  'custom',
  'manual_custom',
  'other',
] as const;

export const ALLOWED_PAYMENT_METHODS: readonly PaymentMethod[] = [
  'mtn_momo',
  'airtel_money',
  'zamtel_kwacha',
  'bank_transfer',
  'manual_mobile_money',
  'mobile_money',
  'cash',
  'card',
  'other',
] as const;

const ALLOWED_PLAN_SET = new Set<string>(ALLOWED_PAYMENT_PLANS);
const ALLOWED_METHOD_SET = new Set<string>(ALLOWED_PAYMENT_METHODS);

export const PAYMENT_CATALOG: PlanOption[] = [
  { plan: 'student', kind: 'subscription', audience: 'student', label: 'Student Subscription' },
  { plan: 'semester', kind: 'subscription', audience: 'student', label: 'Semester Pass' },
  { plan: 'lecturer', kind: 'subscription', audience: 'lecturer', label: 'Lecturer Subscription' },
  { plan: 'subscription_30', kind: 'subscription', audience: 'all', label: '30-Day Subscription' },
  { plan: 'monthly', kind: 'subscription', audience: 'all', label: 'Monthly Plan' },
  { plan: 'quarterly', kind: 'subscription', audience: 'all', label: 'Quarterly Plan' },
  { plan: 'annual', kind: 'subscription', audience: 'all', label: 'Annual Plan' },
  { plan: 'subscription', kind: 'subscription', audience: 'all', label: 'Platform Subscription' },
  { plan: 'short_course', kind: 'short_course', audience: 'student', label: 'Short Course' },
  { plan: 'course', kind: 'short_course', audience: 'student', label: 'Course Enrollment' },
  { plan: 'paid_material', kind: 'resource', audience: 'all', label: 'Paid Material' },
  { plan: 'material', kind: 'resource', audience: 'all', label: 'Study Material' },
  { plan: 'resource', kind: 'resource', audience: 'all', label: 'Paid Resource' },
  { plan: 'past_paper', kind: 'resource', audience: 'student', label: 'Past Paper' },
  { plan: 'slide_deck', kind: 'resource', audience: 'student', label: 'Slide Deck' },
  { plan: 'exam_pack', kind: 'resource', audience: 'student', label: 'Exam Pack' },
  { plan: 'tuition', kind: 'tuition', audience: 'student', label: 'Tuition Session' },
  { plan: 'lecturer_tuition', kind: 'tuition', audience: 'all', label: 'Lecturer Tuition' },
  { plan: 'custom', kind: 'resource', audience: 'all', label: 'Custom Payment' },
  { plan: 'manual_custom', kind: 'resource', audience: 'all', label: 'Manual Payment' },
  { plan: 'other', kind: 'resource', audience: 'all', label: 'Other Payment' },
];

export function getPlansForAudience(audience: 'student' | 'lecturer' | 'all'): PlanOption[] {
  if (audience === 'all') return [...PAYMENT_CATALOG];
  return PAYMENT_CATALOG.filter(
    (entry) => entry.audience === audience || entry.audience === 'all'
  );
}

/**
 * Maps legacy or UI plan identifiers (e.g. `lecturer_monthly`, `lecturer_annual`, `tier_2`,
 * `exam_unlock`, `general`) to literals accepted by `public.payments_plan_check`.
 */
export function normalizePaymentPlan(
  rawPlan: string | null | undefined,
  fallbackKind?: string | null
): PaymentPlan {
  const cleaned = String(rawPlan ?? '').trim().toLowerCase();

  if (ALLOWED_PLAN_SET.has(cleaned)) {
    return cleaned as PaymentPlan;
  }

  switch (cleaned) {
    case 'lecturer_monthly':
    case 'lecturer_30':
    case 'lecturer_plan':
    case 'lecturer_subscription':
      return 'lecturer';
    case 'lecturer_annual':
    case 'lecturer_yearly':
    case 'student_annual':
    case 'yearly':
      return 'annual';
    case 'student_monthly':
    case 'student_30':
    case 'tier_1':
    case 'tier_2':
    case 'tier_2_pro':
      return 'subscription_30';
    case 'student_semester':
      return 'semester';
    case 'exam_unlock':
    case 'exam':
      return 'exam_pack';
    case 'general':
    case 'general_payment':
      return 'other';
    default:
      break;
  }

  if (cleaned.startsWith('short_course:')) return 'short_course';
  if (cleaned.startsWith('paid_material:')) return 'paid_material';
  if (cleaned.startsWith('tuition:')) return 'tuition';
  if (cleaned.startsWith('lecturer_')) return 'lecturer';

  const kind = String(fallbackKind ?? '').trim().toLowerCase();
  if (kind === 'short_course') return 'short_course';
  if (kind === 'paid_material' || kind === 'resource') return 'paid_material';
  if (kind === 'tuition') return 'tuition';
  if (kind === 'exam_unlock') return 'exam_pack';
  if (kind === 'subscription') return 'subscription';
  return 'other';
}

/**
 * Maps UI/legacy payment method identifiers (e.g. `zamtel_money`) to literals accepted by
 * the live `public.payments` payment_method check constraint.
 */
export function normalizePaymentMethod(
  rawMethod: string | null | undefined,
  fallback: PaymentMethod = 'airtel_money'
): PaymentMethod {
  const cleaned = String(rawMethod ?? '').trim().toLowerCase();

  if (ALLOWED_METHOD_SET.has(cleaned)) {
    return cleaned as PaymentMethod;
  }

  switch (cleaned) {
    case 'zamtel':
    case 'zamtel_money':
      return 'zamtel_kwacha';
    case 'airtel':
      return 'airtel_money';
    case 'mtn':
    case 'mtn_money':
      return 'mtn_momo';
    case 'bank':
      return 'bank_transfer';
    case 'momo':
      return 'mobile_money';
    case 'manual':
      return 'manual_mobile_money';
    default:
      return fallback;
  }
}

export function isValidPaymentAmountZmw(amount: number): boolean {
  return Number.isFinite(amount) && amount > 0 && amount <= MAX_PAYMENT_AMOUNT_ZMW;
}

export function validatePaymentRecordInput(input: {
  userId?: string | null;
  amountZmw: number;
  referenceCode?: string | null;
}): string | null {
  if (!String(input.userId ?? '').trim()) {
    return 'A signed-in user is required to record a payment.';
  }
  const rounded = Math.round(Number(input.amountZmw) * 100) / 100;
  if (!isValidPaymentAmountZmw(rounded)) {
    return `Payment amount must be greater than ZMW 0 and no more than ZMW ${MAX_PAYMENT_AMOUNT_ZMW.toLocaleString()}.`;
  }
  if (!String(input.referenceCode ?? '').trim()) {
    return 'Transaction reference / SMS code is required.';
  }
  return null;
}

export function extractMissingColumnFromPostgrestError(
  error: { code?: string | null; message?: string | null } | null | undefined
): string | null {
  if (!error) return null;
  const isMissingCode = error.code === '42703' || error.code === 'PGRST204';
  const msg = String(error.message ?? '');
  if (!isMissingCode && !/column .* does not exist|could not find the .* column/i.test(msg)) {
    return null;
  }

  const pgrstMatch = msg.match(/Could not find the '([^']+)' column/i);
  if (pgrstMatch?.[1]) return pgrstMatch[1];

  const pgMatch = msg.match(/column (?:"?[a-zA-Z0-9_]+"?\.)?"?([a-zA-Z0-9_]+)"? does not exist/i);
  if (pgMatch?.[1]) return pgMatch[1];

  return null;
}

const SUBSCRIPTION_PLAN_DURATION_DAYS: Record<string, number> = {
  annual: 365,
  lecturer_annual: 365,
  student_annual: 365,
  yearly: 365,
  semester: 150,
  student_semester: 150,
  quarterly: 90,
  monthly: 30,
  student: 30,
  lecturer: 30,
  lecturer_monthly: 30,
  subscription: 30,
  subscription_30: 30,
  tier_1: 30,
  tier_2: 30,
  tier_2_pro: 30,
};

/**
 * Returns subscription validity duration in days based on the plan literal.
 * Defaults to 30 days for monthly/legacy subscription plans.
 */
export function getSubscriptionDurationDays(plan: string | null | undefined): number {
  const cleaned = String(plan ?? '').trim().toLowerCase();
  if (cleaned in SUBSCRIPTION_PLAN_DURATION_DAYS) {
    return SUBSCRIPTION_PLAN_DURATION_DAYS[cleaned];
  }
  if (cleaned.startsWith('subscription:')) {
    const suffix = cleaned.slice('subscription:'.length).trim();
    if (suffix in SUBSCRIPTION_PLAN_DURATION_DAYS) {
      return SUBSCRIPTION_PLAN_DURATION_DAYS[suffix];
    }
  }
  return 30;
}

export interface PaymentClassificationInput {
  category?: string | null;
  paymentType?: string | null;
  metaPaymentType?: string | null;
  paymentKind?: string | null;
  plan?: string | null;
}

const SUBSCRIPTION_PLAN_SET = new Set(Object.keys(SUBSCRIPTION_PLAN_DURATION_DAYS));

export function isSubscriptionPaymentRecord(input: PaymentClassificationInput): boolean {
  const cat = String(input.category ?? '').trim().toLowerCase();
  const payType = String(input.paymentType ?? '').trim().toLowerCase();
  const metaType = String(input.metaPaymentType ?? '').trim().toLowerCase();
  const kind = String(input.paymentKind ?? '').trim().toLowerCase();
  const plan = String(input.plan ?? '').trim().toLowerCase();

  return (
    cat === 'subscription' ||
    payType === 'subscription' ||
    metaType === 'subscription' ||
    kind === 'subscription' ||
    SUBSCRIPTION_PLAN_SET.has(plan) ||
    plan.startsWith('subscription:')
  );
}

export function isShortCoursePaymentRecord(input: PaymentClassificationInput): boolean {
  const cat = String(input.category ?? '').trim().toLowerCase();
  const payType = String(input.paymentType ?? '').trim().toLowerCase();
  const metaType = String(input.metaPaymentType ?? '').trim().toLowerCase();
  const kind = String(input.paymentKind ?? '').trim().toLowerCase();
  const plan = String(input.plan ?? '').trim().toLowerCase();

  return (
    cat === 'short_course' ||
    payType === 'short_course' ||
    metaType === 'short_course' ||
    kind === 'short_course' ||
    plan === 'short_course' ||
    plan === 'course' ||
    plan.startsWith('short_course:')
  );
}

export function isPaidMaterialPaymentRecord(input: PaymentClassificationInput): boolean {
  const cat = String(input.category ?? '').trim().toLowerCase();
  const payType = String(input.paymentType ?? '').trim().toLowerCase();
  const metaType = String(input.metaPaymentType ?? '').trim().toLowerCase();
  const kind = String(input.paymentKind ?? '').trim().toLowerCase();
  const plan = String(input.plan ?? '').trim().toLowerCase();

  return (
    cat === 'paid_material' ||
    payType === 'paid_material' ||
    metaType === 'paid_material' ||
    kind === 'resource' ||
    plan === 'paid_material' ||
    plan === 'material' ||
    plan === 'resource' ||
    plan === 'past_paper' ||
    plan === 'slide_deck' ||
    plan.startsWith('paid_material:')
  );
}

export function isTuitionPaymentRecord(input: PaymentClassificationInput): boolean {
  const cat = String(input.category ?? '').trim().toLowerCase();
  const payType = String(input.paymentType ?? '').trim().toLowerCase();
  const metaType = String(input.metaPaymentType ?? '').trim().toLowerCase();
  const kind = String(input.paymentKind ?? '').trim().toLowerCase();
  const plan = String(input.plan ?? '').trim().toLowerCase();

  return (
    cat === 'tuition' ||
    payType === 'tuition' ||
    metaType === 'tuition' ||
    kind === 'tuition' ||
    plan === 'tuition' ||
    plan === 'lecturer_tuition' ||
    plan === 'tuition_booking' ||
    plan.startsWith('tuition_booking:')
  );
}

export function isExamUnlockPaymentRecord(input: PaymentClassificationInput): boolean {
  const cat = String(input.category ?? '').trim().toLowerCase();
  const payType = String(input.paymentType ?? '').trim().toLowerCase();
  const metaType = String(input.metaPaymentType ?? '').trim().toLowerCase();
  const plan = String(input.plan ?? '').trim().toLowerCase();

  return (
    cat === 'exam_unlock' ||
    payType === 'exam_unlock' ||
    metaType === 'exam_unlock' ||
    plan === 'exam_unlock' ||
    plan === 'exam_pack' ||
    plan.startsWith('exam_unlock:')
  );
}

