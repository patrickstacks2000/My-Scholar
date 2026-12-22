import {
  isEntitlementActive,
  type UserEntitlement,
} from '../../src/utils/entitlements.ts';

export interface PaidAccessPolicy {
  requiresPaidCourse?: string | null;
  requiresPaidMaterial?: string | null;
}

export interface PaidAccessIdentity {
  userId?: string | null;
  isAdmin?: boolean;
}

export interface PaidAccessEvaluationInput {
  isAdmin?: boolean;
  isCourseOwner?: boolean;
  isResourceOwner?: boolean;
  requiresPaidCourse?: string | null;
  requiresPaidMaterial?: string | null;
  isPaidResource?: boolean;
  nowMs?: number;
  // Explicitly passed in tests to assert ZMW 30 subscriptions NEVER bypass paid course/material access
  subscriptionTier?: string | null;
  // Optional authoritative row from public.user_entitlements for this resource
  courseEntitlement?: Pick<UserEntitlement, 'status' | 'expires_at' | 'entitlement_type'> | null;
  materialEntitlement?: Pick<UserEntitlement, 'status' | 'expires_at' | 'entitlement_type'> | null;
  courseEnrollment?: { id?: string | null } | null;
  legacyCourseEnrollment?: {
    id?: string | null;
    status?: string | null;
    payment_verified?: boolean | null;
  } | null;
  materialUnlock?: {
    id?: string | null;
    verified?: boolean | null;
  } | null;
}

export type PaidAccessDecision =
  | { allowed: true }
  | { allowed: false; status: 401 | 403; code: string; error: string };

export function evaluatePaidAccessRecord(input: PaidAccessEvaluationInput): PaidAccessDecision {
  // Note: input.subscriptionTier (e.g., 'tier_2', 'tier_2_pro') is intentionally NEVER treated
  // as unlocking paid short courses or paid study materials.
  void input.subscriptionTier;
  const nowMs = input.nowMs ?? Date.now();

  if (input.isAdmin) {
    return { allowed: true };
  }

  if (input.requiresPaidCourse) {
    if (input.isCourseOwner) {
      return { allowed: true };
    }
    if (input.courseEntitlement !== undefined && input.courseEntitlement !== null) {
      if (!isEntitlementActive(input.courseEntitlement, nowMs)) {
        return {
          allowed: false,
          status: 403,
          code: 'PAID_COURSE_REQUIRED',
          error:
            'Your short-course access is expired or revoked. Please renew or verify your enrollment.',
        };
      }
      return { allowed: true };
    }

    const hasVerifiedModern = Boolean(input.courseEnrollment?.id);
    const legacy = input.legacyCourseEnrollment;
    const hasVerifiedLegacy = Boolean(
      legacy?.id &&
        legacy.payment_verified === true &&
        (legacy.status === undefined || legacy.status === null || legacy.status === 'active')
    );

    if (!hasVerifiedModern && !hasVerifiedLegacy) {
      return {
        allowed: false,
        status: 403,
        code: 'PAID_COURSE_REQUIRED',
        error:
          'Active verified short-course enrollment is required. A ZMW 30 monthly subscription does not unlock paid Short Courses.',
      };
    }
  }

  if (input.requiresPaidMaterial && input.isPaidResource !== false) {
    if (input.isResourceOwner) {
      return { allowed: true };
    }
    if (input.materialEntitlement !== undefined && input.materialEntitlement !== null) {
      if (!isEntitlementActive(input.materialEntitlement, nowMs)) {
        return {
          allowed: false,
          status: 403,
          code: 'PAID_MATERIAL_REQUIRED',
          error:
            'Your paid material access has been revoked or expired. A ZMW 30 monthly subscription does not unlock paid study materials.',
        };
      }
      return { allowed: true };
    }

    if (input.materialUnlock?.verified !== true) {
      return {
        allowed: false,
        status: 403,
        code: 'PAID_MATERIAL_REQUIRED',
        error:
          'Verified payment for this paid material is required. A ZMW 30 monthly subscription does not unlock paid study materials.',
      };
    }
  }

  return { allowed: true };
}
