import type { Request, Response, NextFunction } from 'express';
import { supabaseAdmin } from './supabaseAdmin.ts';
import {
  evaluatePaidAccessRecord,
  type PaidAccessDecision,
  type PaidAccessEvaluationInput,
  type PaidAccessIdentity,
  type PaidAccessPolicy,
} from './paidAccessPolicy.ts';

export {
  evaluatePaidAccessRecord,
  type PaidAccessDecision,
  type PaidAccessEvaluationInput,
  type PaidAccessIdentity,
  type PaidAccessPolicy,
};

export async function checkPaidCourseEnrollment(
  userId: string,
  courseId: string,
  isAdmin = false
): Promise<{ enrolled: boolean; isOwner: boolean }> {
  if (isAdmin) return { enrolled: true, isOwner: true };

  const { data: courseRow } = await supabaseAdmin
    .from('short_courses')
    .select('lecturer_id')
    .eq('id', courseId)
    .maybeSingle();

  const isOwner = Boolean(courseRow?.lecturer_id && courseRow.lecturer_id === userId);
  if (isOwner) return { enrolled: true, isOwner: true };

  const { data: modernEnroll } = await supabaseAdmin
    .from('course_enrollments')
    .select('id')
    .eq('course_id', courseId)
    .eq('user_id', userId)
    .maybeSingle();

  if (modernEnroll?.id) {
    return { enrolled: true, isOwner: false };
  }

  // Check short_course_enrollments with strict payment verification
  let legacyEnroll:
    | { id?: string | null; status?: string | null; payment_verified?: boolean | null }
    | null = null;
  const legacyRes = await supabaseAdmin
    .from('short_course_enrollments')
    .select('id, status, payment_verified')
    .eq('course_id', courseId)
    .eq('user_id', userId)
    .maybeSingle();

  if (!legacyRes.error) {
    legacyEnroll = legacyRes.data as typeof legacyEnroll;
  } else if (
    legacyRes.error.code === '42703' ||
    legacyRes.error.code === 'PGRST204' ||
    (legacyRes.error.message ?? '').toLowerCase().includes('payment_verified')
  ) {
    // Migration not applied yet: read legacy row & verify an approved short_course payment exists
    const fallback = await supabaseAdmin
      .from('short_course_enrollments')
      .select('id')
      .eq('course_id', courseId)
      .eq('user_id', userId)
      .maybeSingle();
    if (fallback.data?.id) {
      const { data: paymentRow } = await supabaseAdmin
        .from('payments')
        .select('id')
        .eq('user_id', userId)
        .eq('plan', `short_course:${courseId}`)
        .in('status', ['approved', 'completed'])
        .limit(1)
        .maybeSingle();
      legacyEnroll = {
        id: fallback.data.id,
        status: 'active',
        payment_verified: Boolean(paymentRow?.id),
      };
    }
  }

  const decision = evaluatePaidAccessRecord({
    isAdmin,
    isCourseOwner: isOwner,
    requiresPaidCourse: courseId,
    courseEnrollment: modernEnroll,
    legacyCourseEnrollment: legacyEnroll,
  });

  return { enrolled: decision.allowed, isOwner: false };
}

export async function assertPaidAccess(
  identity: PaidAccessIdentity | null,
  policy: PaidAccessPolicy
): Promise<PaidAccessDecision> {
  if (!identity || (!identity.isAdmin && !identity.userId)) {
    return {
      allowed: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    };
  }

  if (identity.isAdmin) {
    return { allowed: true };
  }

  const userId = String(identity.userId || '').trim();
  if (!userId) {
    return {
      allowed: false,
      status: 401,
      code: 'AUTH_REQUIRED',
      error: 'Authentication is required.',
    };
  }

  if (policy.requiresPaidCourse) {
    const check = await checkPaidCourseEnrollment(userId, policy.requiresPaidCourse, false);
    if (!check.enrolled) {
      return {
        allowed: false,
        status: 403,
        code: 'PAID_COURSE_REQUIRED',
        error:
          'Active verified short-course enrollment is required. A ZMW 30 monthly subscription does not unlock paid Short Courses.',
      };
    }
  }

  if (policy.requiresPaidMaterial) {
    const resourceId = policy.requiresPaidMaterial;
    let isPaidResource = true;
    let isResourceOwner = false;

    const { data: resRow, error: resErr } = await supabaseAdmin
      .from('resources')
      .select('id, is_paid, submitted_by_user_id, contributor_id, uploaded_by')
      .eq('id', resourceId)
      .maybeSingle();

    if (!resErr && resRow) {
      isPaidResource = resRow.is_paid === true;
      isResourceOwner =
        resRow.submitted_by_user_id === userId ||
        resRow.contributor_id === userId ||
        resRow.uploaded_by === userId;
    } else if (resErr && (resErr.code === '42703' || resErr.code === 'PGRST204')) {
      // Legacy resources table without is_paid column defaults to free study resource
      isPaidResource = false;
    }

    let unlockRow: { id?: string | null; verified?: boolean | null } | null = null;
    if (isPaidResource && !isResourceOwner) {
      const { data: unlockData, error: unlockErr } = await supabaseAdmin
        .from('paid_material_unlocks')
        .select('id, verified')
        .eq('user_id', userId)
        .eq('resource_id', resourceId)
        .maybeSingle();
      if (!unlockErr) {
        unlockRow = unlockData;
      }
    }

    const decision = evaluatePaidAccessRecord({
      isAdmin: false,
      isResourceOwner,
      requiresPaidMaterial: resourceId,
      isPaidResource,
      materialUnlock: unlockRow,
    });
    if (!decision.allowed) return decision;
  }

  return { allowed: true };
}

export function assertPaidAccessMiddleware(
  resolvePolicy: (req: Request) => PaidAccessPolicy,
  resolveIdentity: (req: Request) => Promise<PaidAccessIdentity | null>
) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const identity = await resolveIdentity(req);
    const decision = await assertPaidAccess(identity, resolvePolicy(req));
    if (!decision.allowed) {
      res.status(decision.status).json({ error: decision.error, code: decision.code });
      return;
    }
    next();
  };
}
