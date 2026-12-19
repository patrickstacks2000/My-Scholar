import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePaidAccessRecord } from '../../server/lib/paidAccessPolicy';

test('ZMW 30 monthly subscription NEVER unlocks paid Short Courses', () => {
  const withoutEnrollment = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidCourse: 'course-fin-101',
    subscriptionTier: 'tier_2',
    courseEnrollment: null,
    legacyCourseEnrollment: null,
  });
  assert.equal(withoutEnrollment.allowed, false);
  if (!withoutEnrollment.allowed) {
    assert.equal(withoutEnrollment.status, 403);
    assert.equal(withoutEnrollment.code, 'PAID_COURSE_REQUIRED');
  }

  const unverifiedLegacy = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidCourse: 'course-fin-101',
    subscriptionTier: 'tier_2_pro',
    courseEnrollment: null,
    legacyCourseEnrollment: {
      id: 'enr-pending',
      status: 'pending',
      payment_verified: false,
    },
  });
  assert.equal(unverifiedLegacy.allowed, false);
  if (!unverifiedLegacy.allowed) {
    assert.equal(unverifiedLegacy.code, 'PAID_COURSE_REQUIRED');
  }

  const verifiedLegacy = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidCourse: 'course-fin-101',
    subscriptionTier: 'trial',
    courseEnrollment: null,
    legacyCourseEnrollment: {
      id: 'enr-verified',
      status: 'active',
      payment_verified: true,
    },
  });
  assert.deepEqual(verifiedLegacy, { allowed: true });

  const verifiedModern = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidCourse: 'course-fin-101',
    subscriptionTier: 'trial',
    courseEnrollment: { id: 'ce-1' },
  });
  assert.deepEqual(verifiedModern, { allowed: true });
});

test('ZMW 30 monthly subscription NEVER unlocks paid study materials', () => {
  const blocked = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidMaterial: 'res-paid-1',
    isPaidResource: true,
    subscriptionTier: 'tier_2',
    materialUnlock: null,
  });
  assert.equal(blocked.allowed, false);
  if (!blocked.allowed) {
    assert.equal(blocked.status, 403);
    assert.equal(blocked.code, 'PAID_MATERIAL_REQUIRED');
  }

  const pendingUnlock = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidMaterial: 'res-paid-1',
    isPaidResource: true,
    subscriptionTier: 'tier_2',
    materialUnlock: { id: 'u-1', verified: false },
  });
  assert.equal(pendingUnlock.allowed, false);

  const verifiedUnlock = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidMaterial: 'res-paid-1',
    isPaidResource: true,
    subscriptionTier: 'trial',
    materialUnlock: { id: 'u-1', verified: true },
  });
  assert.deepEqual(verifiedUnlock, { allowed: true });

  const freeResource = evaluatePaidAccessRecord({
    isAdmin: false,
    requiresPaidMaterial: 'res-free-1',
    isPaidResource: false,
    subscriptionTier: 'trial',
    materialUnlock: null,
  });
  assert.deepEqual(freeResource, { allowed: true });
});

test('course owners, resource owners, and admins bypass paid locks cleanly', () => {
  assert.deepEqual(
    evaluatePaidAccessRecord({
      isAdmin: true,
      requiresPaidCourse: 'course-fin-101',
      requiresPaidMaterial: 'res-paid-1',
      isPaidResource: true,
    }),
    { allowed: true }
  );

  assert.deepEqual(
    evaluatePaidAccessRecord({
      isAdmin: false,
      isCourseOwner: true,
      requiresPaidCourse: 'course-fin-101',
    }),
    { allowed: true }
  );

  assert.deepEqual(
    evaluatePaidAccessRecord({
      isAdmin: false,
      isResourceOwner: true,
      requiresPaidMaterial: 'res-paid-1',
      isPaidResource: true,
    }),
    { allowed: true }
  );
});
