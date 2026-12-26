import { supabase } from './supabase';
import {
  ALLOWED_PAYMENT_METHODS,
  ALLOWED_PAYMENT_PLANS,
  extractMissingColumnFromPostgrestError,
  getPlansForAudience,
  isValidPaymentAmountZmw,
  MAX_PAYMENT_AMOUNT_ZMW,
  normalizePaymentMethod,
  normalizePaymentPlan,
  PAYMENT_CATALOG,
  validatePaymentRecordInput,
  type PaymentKind,
  type PaymentMethod,
  type PaymentPlan,
  type PaymentStatus,
  type PlanOption,
} from '../utils/paymentConstraints';

export {
  ALLOWED_PAYMENT_METHODS,
  ALLOWED_PAYMENT_PLANS,
  getPlansForAudience,
  isValidPaymentAmountZmw,
  MAX_PAYMENT_AMOUNT_ZMW,
  normalizePaymentMethod,
  normalizePaymentPlan,
  PAYMENT_CATALOG,
  type PaymentKind,
  type PaymentMethod,
  type PaymentPlan,
  type PaymentStatus,
  type PlanOption,
};

export interface PaymentTarget {
  userId: string;
  plan: PaymentPlan;
  paymentKind?: PaymentKind;
  amountZmw: number;
  paymentMethod: PaymentMethod;
  referenceCode: string;
  status?: PaymentStatus;
  payerPhone?: string | null;
  paymentPurpose?: string | null;
  notes?: string | null;
  shortCourseId?: string | null;
  courseId?: string | null;
  enrollmentId?: string | null;
  resourceId?: string | null;
  resourceType?: string | null;
  tutorId?: string | null;
  lecturerId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export interface RecordedPayment {
  id: string;
  user_id: string;
  plan: PaymentPlan;
  payment_kind?: PaymentKind | null;
  amount_zmw: number;
  payment_method: PaymentMethod;
  reference_code: string;
  status: string;
  [key: string]: unknown;
}

const OPTIONAL_PAYMENT_COLUMNS = new Set([
  'payment_kind',
  'provider',
  'payment_reference',
  'verification_status',
  'payer_phone',
  'payment_purpose',
  'payment_category',
  'payment_type',
  'notes',
  'short_course_id',
  'course_id',
  'enrollment_id',
  'resource_id',
  'resource_type',
  'tutor_id',
  'lecturer_id',
  'metadata',
]);

function inferPaymentKind(plan: PaymentPlan, explicit?: PaymentKind): PaymentKind {
  if (explicit) return explicit;
  const catalogEntry = PAYMENT_CATALOG.find((entry) => entry.plan === plan);
  if (catalogEntry) return catalogEntry.kind;
  return 'subscription';
}

export async function recordPayment(target: PaymentTarget): Promise<RecordedPayment> {
  const cleanUserId = target.userId.trim();
  const cleanRef = target.referenceCode.trim();
  const roundedAmount = Math.round(Number(target.amountZmw) * 100) / 100;

  const validationError = validatePaymentRecordInput({
    userId: cleanUserId,
    amountZmw: roundedAmount,
    referenceCode: cleanRef,
  });
  if (validationError) {
    throw new Error(validationError);
  }

  const normalizedPlan = normalizePaymentPlan(target.plan, target.paymentKind);
  const normalizedMethod = normalizePaymentMethod(target.paymentMethod);
  const resolvedKind = inferPaymentKind(normalizedPlan, target.paymentKind);
  const resolvedStatus = target.status ?? 'pending';
  const courseId = target.courseId?.trim() || target.shortCourseId?.trim() || null;
  const shortCourseId = target.shortCourseId?.trim() || target.courseId?.trim() || null;
  const tutorId = target.tutorId?.trim() || target.lecturerId?.trim() || null;
  const lecturerId = target.lecturerId?.trim() || target.tutorId?.trim() || null;

  const payload: Record<string, unknown> = {
    user_id: cleanUserId,
    plan: normalizedPlan,
    payment_kind: resolvedKind,
    amount_zmw: roundedAmount,
    payment_method: normalizedMethod,
    provider: normalizedMethod,
    reference_code: cleanRef,
    payment_reference: cleanRef,
    status: resolvedStatus,
    ...(target.payerPhone?.trim() ? { payer_phone: target.payerPhone.trim() } : {}),
    ...(target.paymentPurpose?.trim() ? { payment_purpose: target.paymentPurpose.trim() } : {}),
    ...(target.notes?.trim() ? { notes: target.notes.trim() } : {}),
    ...(shortCourseId ? { short_course_id: shortCourseId } : {}),
    ...(courseId ? { course_id: courseId } : {}),
    ...(target.enrollmentId?.trim() ? { enrollment_id: target.enrollmentId.trim() } : {}),
    ...(target.resourceId?.trim() ? { resource_id: target.resourceId.trim() } : {}),
    ...(target.resourceType?.trim() ? { resource_type: target.resourceType.trim() } : {}),
    ...(tutorId ? { tutor_id: tutorId } : {}),
    ...(lecturerId ? { lecturer_id: lecturerId } : {}),
    ...(target.metadata ? { metadata: target.metadata } : {}),
  };

  // Strip only optional columns reported missing by PostgREST schema drift.
  for (let attempt = 0; attempt < OPTIONAL_PAYMENT_COLUMNS.size; attempt += 1) {
    const { data, error } = await supabase
      .from('payments')
      .insert(payload)
      .select('id, user_id, plan, amount_zmw, payment_method, reference_code, status')
      .single();

    if (!error && data) {
      return data as RecordedPayment;
    }

    const missingColumn = extractMissingColumnFromPostgrestError(error);
    if (missingColumn && OPTIONAL_PAYMENT_COLUMNS.has(missingColumn) && missingColumn in payload) {
      delete payload[missingColumn];
      continue;
    }

    if (error?.code === '23505') {
      throw new Error(
        `Transaction reference "${cleanRef}" has already been submitted. Please check your SMS or contact support.`
      );
    }

    throw new Error(
      error?.message || 'Unable to record payment request. Please try again.'
    );
  }

  throw new Error('Unable to record payment request due to incompatible database schema.');
}
