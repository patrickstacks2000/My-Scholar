import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveSubscriptionStatus,
  deriveUserAccessState,
  hasActiveResourceEntitlement,
  hasActiveSubscriptionEntitlement,
  hasSubscriptionTimestampExpired,
  isEntitlementActive,
  isPaidSubscriptionTier,
  isRevocationPaymentStatus,
  normalizeUserAccessState,
  type UserEntitlement,
} from './entitlements';
import { computeSubscriptionState } from './subscription';
import { evaluatePaidAccessRecord } from '../../server/lib/paidAccessPolicy';

const NOW = Date.parse('2026-12-22T10:00:00Z');
const FUTURE = new Date(NOW + 10 * 86_400_000).toISOString();
const PAST = new Date(NOW - 60_000).toISOString();

test('isEntitlementActive enforces status = active and expires_at rules', () => {
  assert.equal(
    isEntitlementActive({ entitlement_type: 'subscription', status: 'active', expires_at: FUTURE }, NOW),
    true
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'subscription', status: 'active', expires_at: PAST }, NOW),
    false
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'subscription', status: 'active', expires_at: null }, NOW),
    false
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'subscription', status: 'revoked', expires_at: FUTURE }, NOW),
    false
  );
  // One-time purchases with NULL expires_at stay active
  assert.equal(
    isEntitlementActive({ entitlement_type: 'short_course', status: 'active', expires_at: null }, NOW),
    true
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'paid_material', status: 'active', expires_at: null }, NOW),
    true
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'tuition', status: 'active', expires_at: null }, NOW),
    true
  );
  assert.equal(
    isEntitlementActive({ entitlement_type: 'short_course', status: 'revoked', expires_at: null }, NOW),
    false
  );
});

test('one-time purchases remain unlocked after subscription expires', () => {
  const entitlements: UserEntitlement[] = [
    {
      user_id: 'u1',
      entitlement_type: 'subscription',
      resource_id: 'monthly',
      status: 'active',
      expires_at: PAST,
    },
    {
      user_id: 'u1',
      entitlement_type: 'short_course',
      resource_id: 'course-101',
      status: 'active',
      expires_at: null,
    },
    {
      user_id: 'u1',
      entitlement_type: 'paid_material',
      resource_id: 'res-202',
      status: 'active',
      expires_at: null,
    },
    {
      user_id: 'u1',
      entitlement_type: 'tuition',
      resource_id: 'book-303',
      status: 'active',
      expires_at: null,
    },
  ];

  assert.equal(hasActiveSubscriptionEntitlement(entitlements, NOW), false);
  assert.equal(deriveSubscriptionStatus(entitlements, NOW), 'expired');
  assert.equal(hasActiveResourceEntitlement(entitlements, 'short_course', 'course-101', NOW), true);
  assert.equal(hasActiveResourceEntitlement(entitlements, 'paid_material', 'res-202', NOW), true);
  assert.equal(hasActiveResourceEntitlement(entitlements, 'material', 'res-202', NOW), true);
  assert.equal(hasActiveResourceEntitlement(entitlements, 'tuition', 'book-303', NOW), true);
});

test('computeSubscriptionState ignores status-only shortcuts when user_entitlements are expired or revoked', () => {
  const revokedEnts: UserEntitlement[] = [
    {
      user_id: 'u1',
      entitlement_type: 'subscription',
      resource_id: 'monthly',
      status: 'revoked',
      expires_at: FUTURE,
    },
  ];

  const state = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      subscription_status: 'active', // stale status-only shortcut
      trial_ends_at: null,
      subscription_ends_at: FUTURE,
    },
    NOW,
    revokedEnts
  );

  assert.equal(state.hasActivePaidPlan, false);
  assert.equal(state.isAccessExpired, true);
  assert.equal(state.isRevoked, true);
  assert.equal(state.topBarBadgeLabel, 'Expired / Renew');
});

test('isRevocationPaymentStatus covers refunded, rejected, cancelled, and chargeback', () => {
  assert.equal(isRevocationPaymentStatus('refunded'), true);
  assert.equal(isRevocationPaymentStatus('rejected'), true);
  assert.equal(isRevocationPaymentStatus('cancelled'), true);
  assert.equal(isRevocationPaymentStatus('chargeback'), true);
  assert.equal(isRevocationPaymentStatus('approved'), false);
  assert.equal(isRevocationPaymentStatus('completed'), false);
  assert.equal(isRevocationPaymentStatus('pending'), false);
});

test('evaluatePaidAccessRecord denies revoked user_entitlements even if legacy enrollment row exists', () => {
  const decision = evaluatePaidAccessRecord({
    requiresPaidCourse: 'course-101',
    subscriptionTier: 'tier_2',
    nowMs: NOW,
    courseEntitlement: {
      entitlement_type: 'short_course',
      status: 'revoked',
      expires_at: null,
    },
    courseEnrollment: { id: 'legacy-enroll-1' },
  });

  assert.equal(decision.allowed, false);
  if (!decision.allowed) {
    assert.equal(decision.code, 'PAID_COURSE_REQUIRED');
  }
});

test('normalizeUserAccessState flips stale full RPC payloads to payments_only past expiry', () => {
  const state = normalizeUserAccessState(
    {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: PAST,
      active_short_course_ids: ['course-1'],
      entitlements: [
        {
          user_id: 'u1',
          entitlement_type: 'material',
          target_id: 'mat-99',
          status: 'active',
          expires_at: null,
        },
      ],
    },
    { nowMs: NOW }
  );

  assert.equal(state.access_mode, 'payments_only');
  assert.equal(state.subscription_status, 'expired');
  assert.deepEqual(state.active_short_course_ids, ['course-1']);
  assert.deepEqual(state.active_material_ids, ['mat-99']);
});

test('deriveUserAccessState keeps admins full and blocks expired non-admins', () => {
  const adminState = deriveUserAccessState({ role: 'admin', nowMs: NOW });
  assert.equal(adminState.access_mode, 'full');

  const expiredStudent = deriveUserAccessState({
    role: 'student',
    subscription_tier: 'tier_2',
    subscription_status: 'active',
    subscription_ends_at: PAST,
    nowMs: NOW,
  });
  assert.equal(expiredStudent.access_mode, 'payments_only');
  assert.equal(expiredStudent.subscription_status, 'expired');

  const missingExpiryStudent = deriveUserAccessState({
    role: 'student',
    subscription_tier: 'tier_2',
    subscription_status: 'active',
    subscription_ends_at: null,
    nowMs: NOW,
  });
  assert.equal(missingExpiryStudent.access_mode, 'payments_only');
});

test('hasSubscriptionTimestampExpired triggers payments_only lock when past expiry', () => {
  assert.equal(hasSubscriptionTimestampExpired('full', PAST, { nowMs: NOW }), true);
  assert.equal(hasSubscriptionTimestampExpired('full', FUTURE, { nowMs: NOW }), false);
  assert.equal(hasSubscriptionTimestampExpired('full', null, { nowMs: NOW }), true);
  assert.equal(hasSubscriptionTimestampExpired('full', PAST, { isAdmin: true, nowMs: NOW }), false);
});

test('computeSubscriptionState and deriveUserAccessState honor active profile dates when user_entitlements lacks subscription rows', () => {
  const shortCourseOnlyEnts: UserEntitlement[] = [
    {
      user_id: 'u2',
      entitlement_type: 'short_course',
      resource_id: 'course-99',
      status: 'active',
      expires_at: null,
    },
  ];

  const paidSubEmptyEnts = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      subscription_status: 'active',
      trial_ends_at: null,
      subscription_ends_at: FUTURE,
    },
    NOW,
    []
  );
  assert.equal(paidSubEmptyEnts.hasActivePaidPlan, true);
  assert.equal(paidSubEmptyEnts.isAccessExpired, false);

  const paidSubWithCourseEnt = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      subscription_status: 'active',
      trial_ends_at: null,
      subscription_ends_at: FUTURE,
    },
    NOW,
    shortCourseOnlyEnts
  );
  assert.equal(paidSubWithCourseEnt.hasActivePaidPlan, true);
  assert.equal(paidSubWithCourseEnt.isAccessExpired, false);

  const activeTrialState = deriveUserAccessState({
    role: 'student',
    subscription_tier: 'trial',
    subscription_status: 'trial',
    trial_ends_at: FUTURE,
    subscription_ends_at: null,
    entitlements: shortCourseOnlyEnts,
    nowMs: NOW,
  });
  assert.equal(activeTrialState.access_mode, 'full');
  assert.equal(activeTrialState.subscription_status, 'trial');
  assert.deepEqual(activeTrialState.active_short_course_ids, ['course-99']);
});

test('normalizeUserAccessState unwraps array payloads from get_user_access_state RPC', () => {
  const activeFromArray = normalizeUserAccessState(
    [
      {
        has_active_subscription: true,
        access_mode: 'full',
        subscription_expires_at: FUTURE,
        active_short_course_ids: ['sc-1'],
      },
    ],
    { nowMs: NOW }
  );
  assert.equal(activeFromArray.access_mode, 'full');
  assert.equal(activeFromArray.subscription_status, 'active');
  assert.equal(activeFromArray.subscription_expires_at, FUTURE);
  assert.deepEqual(activeFromArray.active_short_course_ids, ['sc-1']);

  const expiredFromArray = normalizeUserAccessState(
    [
      {
        has_active_subscription: false,
        access_mode: 'payments_only',
        subscription_expires_at: null,
        active_short_course_ids: [],
      },
    ],
    { nowMs: NOW }
  );
  assert.equal(expiredFromArray.access_mode, 'payments_only');
});

test('isPaidSubscriptionTier recognizes live and legacy paid tier names only', () => {
  for (const tier of ['tier_1', 'tier_2', 'tier_2_pro', 'monthly', 'student', 'lecturer', 'subscription', 'subscription_30', 'subscription:30d', 'quarterly', 'semester', 'annual', 'yearly']) {
    assert.equal(isPaidSubscriptionTier(tier), true, `expected ${tier} to be paid`);
  }
  for (const tier of ['trial', 'expired', 'none', '', null, undefined]) {
    assert.equal(isPaidSubscriptionTier(tier), false, `expected ${String(tier)} not to be paid`);
  }
});

test('expired trial entitlement row does not shadow a valid future subscription on profile or accessState', () => {
  const JAN_29_2027 = '2027-01-29T11:44:29.000Z';
  const DEC_30_2026 = Date.parse('2026-12-30T09:00:00.000Z');
  const expiredTrialEnts: UserEntitlement[] = [
    {
      user_id: 'u-stacked',
      entitlement_type: 'trial',
      resource_id: 'trial',
      status: 'expired',
      expires_at: '2026-12-20T00:00:00.000Z',
    },
  ];

  const derived = deriveUserAccessState({
    role: 'student',
    subscription_tier: 'subscription:30d',
    subscription_status: 'active',
    subscription_ends_at: JAN_29_2027,
    trial_ends_at: '2026-12-20T00:00:00.000Z',
    entitlements: expiredTrialEnts,
    nowMs: DEC_30_2026,
  });
  assert.equal(derived.access_mode, 'full');
  assert.equal(derived.subscription_status, 'active');
  assert.equal(derived.subscription_expires_at, JAN_29_2027);

  const uiState = computeSubscriptionState(
    {
      role: 'student',
      subscription_tier: 'trial',
      subscription_status: 'expired',
      trial_ends_at: '2026-12-20T00:00:00.000Z',
      subscription_ends_at: null,
    },
    DEC_30_2026,
    [],
    {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: JAN_29_2027,
    }
  );
  assert.equal(uiState.hasActivePaidPlan, true);
  assert.equal(uiState.isAccessExpired, false);
  assert.equal(uiState.topBarBadgeLabel, 'Subscribed · ZMW 30/mo');
  assert.ok(uiState.detailLabel.includes('29 Jan 2027'));

  // A genuine revoked subscription row still blocks access even if accessState is stale
  const revokedSubEnts: UserEntitlement[] = [
    {
      user_id: 'u-revoked',
      entitlement_type: 'subscription',
      resource_id: 'monthly',
      status: 'revoked',
      expires_at: JAN_29_2027,
    },
  ];
  const revokedUiState = computeSubscriptionState(
    {
      role: 'student',
      subscription_tier: 'tier_2',
      subscription_status: 'active',
      trial_ends_at: null,
      subscription_ends_at: JAN_29_2027,
    },
    DEC_30_2026,
    revokedSubEnts,
    {
      access_mode: 'full',
      subscription_status: 'active',
      subscription_expires_at: JAN_29_2027,
    }
  );
  assert.equal(revokedUiState.hasActivePaidPlan, false);
  assert.equal(revokedUiState.isRevoked, true);
  assert.equal(revokedUiState.isAccessExpired, true);
});

