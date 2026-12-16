import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSubscriptionState,
  getPlanOption,
  validateUpgradePaymentInput,
} from './subscription';

const NOW = Date.parse('2026-11-24T12:00:00Z');

test('computeSubscriptionState detects active trial with days and hours formatting', () => {
  const sixDaysLater = new Date(NOW + 6.4 * 86_400_000).toISOString();
  const active = computeSubscriptionState(
    {
      subscription_tier: 'trial',
      trial_ends_at: sixDaysLater,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(active.isTrialActive, true);
  assert.equal(active.hasActivePaidPlan, false);
  assert.equal(active.isAccessExpired, false);
  assert.equal(active.topBarBadgeLabel, '7-Day Trial: 6d left');

  const tenHoursLater = new Date(NOW + 10 * 3_600_000).toISOString();
  const urgent = computeSubscriptionState(
    {
      subscription_tier: 'trial',
      trial_ends_at: tenHoursLater,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(urgent.isTrialActive, true);
  assert.equal(urgent.topBarBadgeLabel, '7-Day Trial: 10h left');
});

test('computeSubscriptionState flags expired trial or missing trial_ends_at as expired', () => {
  const twoHoursAgo = new Date(NOW - 2 * 3_600_000).toISOString();
  const expired = computeSubscriptionState(
    {
      subscription_tier: 'trial',
      trial_ends_at: twoHoursAgo,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(expired.isTrialActive, false);
  assert.equal(expired.hasActivePaidPlan, false);
  assert.equal(expired.isAccessExpired, true);
  assert.equal(expired.topBarBadgeLabel, 'Trial Ended');

  const missingTrialEnd = computeSubscriptionState(
    {
      subscription_tier: 'trial',
      trial_ends_at: null,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(missingTrialEnd.isAccessExpired, true);
});

test('computeSubscriptionState handles active and expired Tier 1 and Tier 2 Pro plans', () => {
  const nextMonth = new Date(NOW + 30 * 86_400_000).toISOString();
  const lastWeek = new Date(NOW - 7 * 86_400_000).toISOString();

  const tier1 = computeSubscriptionState(
    {
      subscription_tier: 'tier_1',
      trial_ends_at: null,
      subscription_ends_at: nextMonth,
    },
    NOW
  );
  assert.equal(tier1.hasActivePaidPlan, true);
  assert.equal(tier1.isAccessExpired, false);
  assert.equal(tier1.topBarBadgeLabel, 'Tier 1 · ZMW 25/mo (Course-Aligned)');

  const tier2NoExpiry = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      trial_ends_at: null,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(tier2NoExpiry.hasActivePaidPlan, true);
  assert.equal(tier2NoExpiry.isAccessExpired, false);
  assert.equal(tier2NoExpiry.topBarBadgeLabel, 'Tier 2 Pro · ZMW 50/mo (Unlimited)');

  const tier1Expired = computeSubscriptionState(
    {
      subscription_tier: 'tier_1',
      trial_ends_at: null,
      subscription_ends_at: lastWeek,
    },
    NOW
  );
  assert.equal(tier1Expired.hasActivePaidPlan, false);
  assert.equal(tier1Expired.isAccessExpired, true);
  assert.equal(tier1Expired.topBarBadgeLabel, 'Trial Ended');

  const adminUnlimited = computeSubscriptionState(
    {
      role: 'admin',
      subscription_tier: 'trial',
      trial_ends_at: null,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(adminUnlimited.normalizedTier, 'tier_2');
  assert.equal(adminUnlimited.hasActivePaidPlan, true);
  assert.equal(adminUnlimited.isAccessExpired, false);
  assert.equal(adminUnlimited.topBarBadgeLabel, 'Tier 2 Pro · Admin Unlimited');
});

test('plan pricing and mobile money validation behave strictly', () => {
  assert.equal(getPlanOption('tier_1').priceZmw, 25);
  assert.equal(getPlanOption('tier_2').priceZmw, 50);

  assert.equal(
    validateUpgradePaymentInput({
      plan: 'tier_2',
      paymentMethod: 'mtn_momo',
      payerPhone: '+260966112233',
    }),
    null
  );
  assert.equal(
    validateUpgradePaymentInput({
      plan: 'tier_1',
      paymentMethod: 'airtel_money',
      payerPhone: '0977112233',
    }),
    null
  );
  assert.notEqual(
    validateUpgradePaymentInput({
      plan: 'tier_1',
      paymentMethod: 'zamtel_kwacha',
      payerPhone: '+260',
    }),
    null
  );
  assert.equal(
    validateUpgradePaymentInput({
      plan: 'tier_2',
      paymentMethod: 'card',
      payerPhone: '+260977123456',
    }),
    null
  );
});
