export type CanonicalPaymentTargetType =
  | 'subscription'
  | 'course'
  | 'short_course'
  | 'paper'
  | 'paid_material'
  | 'tuition'
  | 'exam_unlock'
  | 'general';

export type PaymentHandlerRoute =
  | 'subscription_access'
  | 'course_enrollment'
  | 'short_course_enrollment'
  | 'paper_unlock'
  | 'material_unlock'
  | 'tuition_booking'
  | 'exam_pack_unlock'
  | 'manual_review';

export interface PaymentRoutingInput {
  id?: string | null;
  item_type?: string | null;
  item_key?: string | null;
  payment_category?: string | null;
  payment_type?: string | null;
  payment_kind?: string | null;
  plan?: string | null;
  course_id?: string | null;
  short_course_id?: string | null;
  paper_id?: string | null;
  resource_id?: string | null;
  booking_id?: string | null;
  enrollment_id?: string | null;
  lecturer_id?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface CanonicalPaymentTarget {
  itemType: CanonicalPaymentTargetType;
  itemKey: string;
  targetId: string | null;
  targetLabel: string;
  requiresTargetId: boolean;
  isValid: boolean;
  validationError: string | null;
  entitlementType:
    | 'subscription'
    | 'course'
    | 'short_course'
    | 'paid_material'
    | 'tuition'
    | 'exam_unlock'
    | null;
  resourceId: string | null;
  handlerRoute: PaymentHandlerRoute;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_ID_REGEX = /^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/;

const SUBSCRIPTION_PLAN_ALIASES = new Set([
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
]);

const KNOWN_ITEM_TYPES = new Set<CanonicalPaymentTargetType>([
  'subscription',
  'course',
  'short_course',
  'paper',
  'paid_material',
  'tuition',
  'exam_unlock',
  'general',
]);

export function isStrictTargetUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function isSafeTargetId(value: unknown): value is string {
  return typeof value === 'string' && SAFE_ID_REGEX.test(value.trim());
}

export function formatPaymentTargetLabel(itemType: CanonicalPaymentTargetType): string {
  switch (itemType) {
    case 'subscription':
      return 'Monthly Subscription';
    case 'course':
      return 'Full Course';
    case 'short_course':
      return 'Short Course';
    case 'paper':
      return 'Past Paper';
    case 'paid_material':
      return 'Paid Study Material';
    case 'tuition':
      return 'Lecturer Meeting / Tuition';
    case 'exam_unlock':
      return 'Exam Pack Unlock';
    default:
      return 'General Payment';
  }
}

function cleanStr(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function extractPrefixedId(raw: string, prefixes: string[]): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  for (const prefix of prefixes) {
    if (lower.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).trim();
      if (prefix === 'tuition_booking:' && rest.includes(':')) {
        return rest.split(':')[0].trim();
      }
      return rest;
    }
  }
  return '';
}

function inferTypeFromItemKey(itemKey: string): CanonicalPaymentTargetType | null {
  const lower = itemKey.trim().toLowerCase();
  if (!lower) return null;
  if (lower.startsWith('subscription:')) return 'subscription';
  if (lower.startsWith('course:')) return 'course';
  if (lower.startsWith('short_course:')) return 'short_course';
  if (lower.startsWith('paper:')) return 'paper';
  if (lower.startsWith('paid_material:')) return 'paid_material';
  if (lower.startsWith('tuition:') || lower.startsWith('tuition_booking:')) return 'tuition';
  if (lower.startsWith('exam_unlock:')) return 'exam_unlock';
  if (lower.startsWith('general:')) return 'general';
  return null;
}

function inferTypeFromPlan(plan: string): CanonicalPaymentTargetType | null {
  const lower = plan.trim().toLowerCase();
  if (!lower) return null;
  if (lower.startsWith('short_course:') || lower === 'short_course') return 'short_course';
  if (lower.startsWith('course:') || lower === 'course') return 'course';
  if (lower.startsWith('paper:') || lower === 'paper') return 'paper';
  if (
    lower.startsWith('paid_material:') ||
    lower === 'paid_material' ||
    lower === 'material' ||
    lower === 'resource' ||
    lower === 'past_paper' ||
    lower === 'slide_deck'
  ) {
    return 'paid_material';
  }
  if (
    lower.startsWith('tuition_booking:') ||
    lower.startsWith('tuition:') ||
    lower === 'tuition' ||
    lower === 'lecturer_tuition' ||
    lower === 'tuition_booking'
  ) {
    return 'tuition';
  }
  if (
    lower.startsWith('exam_unlock:') ||
    lower === 'exam_unlock' ||
    lower === 'exam_pack'
  ) {
    return 'exam_unlock';
  }
  if (lower.startsWith('subscription:') || SUBSCRIPTION_PLAN_ALIASES.has(lower)) {
    return 'subscription';
  }
  return null;
}

/**
 * Resolve any payment record (checkout request, DB row, or webhook payload) into
 * one unambiguous target type, canonical item_key, target ID, and routing handler.
 * Never silently collapses unknown or full-course payments into subscription/short_course.
 */
export function resolveCanonicalPaymentTarget(input: PaymentRoutingInput): CanonicalPaymentTarget {
  const meta = input.metadata && typeof input.metadata === 'object' ? input.metadata : {};
  const explicitItemType = cleanStr(input.item_type).toLowerCase() as CanonicalPaymentTargetType;
  const explicitItemKey = cleanStr(input.item_key);
  const category = cleanStr(input.payment_category).toLowerCase();
  const payType = cleanStr(input.payment_type).toLowerCase();
  const metaPayType = cleanStr(meta.payment_type).toLowerCase();
  const kind = cleanStr(input.payment_kind).toLowerCase();
  const plan = cleanStr(input.plan);

  let itemType: CanonicalPaymentTargetType | null = null;

  if (KNOWN_ITEM_TYPES.has(explicitItemType) && explicitItemType !== 'general') {
    itemType = explicitItemType;
  }

  if (!itemType && explicitItemKey) {
    itemType = inferTypeFromItemKey(explicitItemKey);
  }

  if (!itemType) {
    for (const candidate of [category, payType, metaPayType, kind]) {
      if (candidate === 'resource') {
        itemType = 'paid_material';
        break;
      }
      if (
        KNOWN_ITEM_TYPES.has(candidate as CanonicalPaymentTargetType) &&
        candidate !== 'general'
      ) {
        itemType = candidate as CanonicalPaymentTargetType;
        break;
      }
    }
  }

  if (!itemType && plan) {
    itemType = inferTypeFromPlan(plan);
  }

  // Fallback to explicit target columns when no type label was provided
  if (!itemType) {
    if (cleanStr(input.booking_id) || cleanStr(meta.booking_id)) {
      itemType = 'tuition';
    } else if (cleanStr(input.short_course_id) || cleanStr(meta.short_course_id)) {
      itemType = 'short_course';
    } else if (cleanStr(input.course_id) || cleanStr(meta.course_id)) {
      itemType = 'course';
    } else if (cleanStr(input.paper_id) || cleanStr(meta.paper_id)) {
      itemType = 'paper';
    } else if (cleanStr(input.resource_id) || cleanStr(meta.resource_id)) {
      itemType = 'paid_material';
    } else {
      itemType = 'general';
    }
  }

  const label = formatPaymentTargetLabel(itemType);

  if (itemType === 'subscription') {
    const key =
      explicitItemKey.toLowerCase().startsWith('subscription:') && explicitItemKey.length > 13
        ? explicitItemKey
        : 'subscription:30d';
    return {
      itemType: 'subscription',
      itemKey: key,
      targetId: null,
      targetLabel: label,
      requiresTargetId: false,
      isValid: true,
      validationError: null,
      entitlementType: 'subscription',
      resourceId: 'monthly',
      handlerRoute: 'subscription_access',
    };
  }

  if (itemType === 'course') {
    const targetId =
      cleanStr(input.course_id) ||
      cleanStr(meta.course_id) ||
      extractPrefixedId(explicitItemKey, ['course:']) ||
      extractPrefixedId(plan, ['course:']);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'course',
      itemKey: valid ? `course:${targetId}` : 'course:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid ? null : 'Missing course_id on full course payment.',
      entitlementType: 'course',
      resourceId: valid ? targetId : null,
      handlerRoute: 'course_enrollment',
    };
  }

  if (itemType === 'short_course') {
    const targetId =
      cleanStr(input.short_course_id) ||
      cleanStr(meta.short_course_id) ||
      cleanStr(input.course_id) ||
      cleanStr(meta.course_id) ||
      extractPrefixedId(explicitItemKey, ['short_course:']) ||
      extractPrefixedId(plan, ['short_course:']);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'short_course',
      itemKey: valid ? `short_course:${targetId}` : 'short_course:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid ? null : 'Missing short_course_id on short course payment.',
      entitlementType: 'short_course',
      resourceId: valid ? targetId : null,
      handlerRoute: 'short_course_enrollment',
    };
  }

  if (itemType === 'paper') {
    const targetId =
      cleanStr(input.paper_id) ||
      cleanStr(meta.paper_id) ||
      cleanStr(input.resource_id) ||
      cleanStr(meta.resource_id) ||
      extractPrefixedId(explicitItemKey, ['paper:', 'paid_material:']) ||
      extractPrefixedId(plan, ['paper:', 'paid_material:']);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'paper',
      itemKey: valid ? `paper:${targetId}` : 'paper:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid ? null : 'Missing paper_id on past paper payment.',
      entitlementType: 'paid_material',
      resourceId: valid ? targetId : null,
      handlerRoute: 'paper_unlock',
    };
  }

  if (itemType === 'paid_material') {
    const targetId =
      cleanStr(input.resource_id) ||
      cleanStr(meta.resource_id) ||
      cleanStr(input.paper_id) ||
      cleanStr(meta.paper_id) ||
      extractPrefixedId(explicitItemKey, ['paid_material:', 'paper:']) ||
      extractPrefixedId(plan, ['paid_material:', 'paper:']);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'paid_material',
      itemKey: valid ? `paid_material:${targetId}` : 'paid_material:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid ? null : 'Missing resource_id on paid study material payment.',
      entitlementType: 'paid_material',
      resourceId: valid ? targetId : null,
      handlerRoute: 'material_unlock',
    };
  }

  if (itemType === 'tuition') {
    const targetId =
      cleanStr(input.booking_id) ||
      cleanStr(meta.booking_id) ||
      extractPrefixedId(explicitItemKey, ['tuition_booking:', 'tuition:']) ||
      extractPrefixedId(plan, ['tuition_booking:', 'tuition:']);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'tuition',
      itemKey: valid ? `tuition:${targetId}` : 'tuition:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid
        ? null
        : 'Missing booking_id on lecturer meeting / tuition payment.',
      entitlementType: 'tuition',
      resourceId: valid ? targetId : null,
      handlerRoute: 'tuition_booking',
    };
  }

  if (itemType === 'exam_unlock') {
    const targetId =
      cleanStr(meta.exam_id) ||
      extractPrefixedId(explicitItemKey, ['exam_unlock:']) ||
      extractPrefixedId(plan, ['exam_unlock:']) ||
      cleanStr(input.id);
    const valid = isSafeTargetId(targetId);
    return {
      itemType: 'exam_unlock',
      itemKey: valid ? `exam_unlock:${targetId}` : 'exam_unlock:',
      targetId: valid ? targetId : null,
      targetLabel: label,
      requiresTargetId: true,
      isValid: valid,
      validationError: valid ? null : 'Missing exam_id on exam unlock payment.',
      entitlementType: 'exam_unlock',
      resourceId: valid ? targetId : null,
      handlerRoute: 'exam_pack_unlock',
    };
  }

  const paymentId = cleanStr(input.id);
  return {
    itemType: 'general',
    itemKey: paymentId ? `general:${paymentId}` : 'general',
    targetId: paymentId || null,
    targetLabel: label,
    requiresTargetId: false,
    isValid: false,
    validationError:
      'Payment type is ambiguous ("general"). Specify subscription, course, short_course, paper, paid_material, tuition, or exam_unlock before granting access.',
    entitlementType: null,
    resourceId: null,
    handlerRoute: 'manual_review',
  };
}
