import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSubscriptionState,
  DISABLED_PAYMENT_METHODS_NOTE,
  ENABLED_PAYMENT_METHODS,
  formatPaymentSubmittedBanner,
  getPlanOption,
  PAYMENT_METHODS,
  validateCheckoutPaymentInput,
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

test('computeSubscriptionState handles active and expired ZMW 30/mo subscription plans', () => {
  const nextMonth = new Date(NOW + 30 * 86_400_000).toISOString();
  const lastWeek = new Date(NOW - 7 * 86_400_000).toISOString();

  const legacyTier1 = computeSubscriptionState(
    {
      subscription_tier: 'tier_1',
      trial_ends_at: null,
      subscription_ends_at: nextMonth,
    },
    NOW
  );
  assert.equal(legacyTier1.hasActivePaidPlan, true);
  assert.equal(legacyTier1.isAccessExpired, false);
  assert.equal(legacyTier1.normalizedTier, 'tier_2');
  assert.equal(legacyTier1.topBarBadgeLabel, 'Subscribed · ZMW 30/mo');

  const monthlyNoExpiry = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      trial_ends_at: null,
      subscription_ends_at: null,
    },
    NOW
  );
  assert.equal(monthlyNoExpiry.hasActivePaidPlan, true);
  assert.equal(monthlyNoExpiry.isAccessExpired, false);
  assert.equal(monthlyNoExpiry.topBarBadgeLabel, 'Subscribed · ZMW 30/mo');

  const monthlyExpired = computeSubscriptionState(
    {
      subscription_tier: 'tier_2',
      trial_ends_at: null,
      subscription_ends_at: lastWeek,
    },
    NOW
  );
  assert.equal(monthlyExpired.hasActivePaidPlan, false);
  assert.equal(monthlyExpired.isAccessExpired, true);
  assert.equal(monthlyExpired.topBarBadgeLabel, 'Trial Ended');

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
  assert.equal(adminUnlimited.topBarBadgeLabel, 'Admin · Unlimited');
});

test('PAYMENT_METHODS exposes Airtel Money Send Money only and marks MTN/Zamtel coming soon', () => {
  assert.equal(PAYMENT_METHODS.airtel_money.enabled, true);
  assert.equal(PAYMENT_METHODS.airtel_money.label, 'Airtel Money');
  assert.equal(PAYMENT_METHODS.airtel_money.method, 'Send Money');
  assert.equal(PAYMENT_METHODS.airtel_money.number, '0975431580');
  assert.equal(PAYMENT_METHODS.airtel_money.accountName, 'Patrick Mukomena');

  assert.equal(PAYMENT_METHODS.mtn_momo.enabled, false);
  assert.equal(PAYMENT_METHODS.mtn_momo.label, 'MTN MoMo (Coming Soon)');
  assert.equal(PAYMENT_METHODS.zamtel_money.enabled, false);
  assert.equal(PAYMENT_METHODS.zamtel_money.label, 'Zamtel Kwacha (Coming Soon)');

  assert.equal(ENABLED_PAYMENT_METHODS.length, 1);
  assert.equal(ENABLED_PAYMENT_METHODS[0].id, 'airtel_money');
  assert.equal(DISABLED_PAYMENT_METHODS_NOTE, 'MTN MoMo & Zamtel Kwacha coming soon');

  assert.equal(
    formatPaymentSubmittedBanner('PP261218.0914.A12345'),
    'Payment submitted (Ref: PP261218.0914.A12345). Access activates once verified. Need help? WhatsApp +260975431580.'
  );
});

test('plan pricing and Airtel Money validation require enabled provider, valid phone, and transaction reference', () => {
  assert.equal(getPlanOption('tier_2').priceZmw, 30);

  assert.equal(
    validateUpgradePaymentInput({
      plan: 'tier_2',
      paymentMethod: 'airtel_money',
      payerPhone: '0977112233',
      paymentReference: 'MP261218.1200.Z98765',
    }),
    null
  );
  assert.notEqual(
    validateUpgradePaymentInput({
      plan: 'tier_2',
      paymentMethod: 'airtel_money',
      payerPhone: '0977112233',
      paymentReference: '',
    }),
    null
  );
  assert.notEqual(
    validateUpgradePaymentInput({
      plan: 'tier_2',
      paymentMethod: 'mtn_momo',
      payerPhone: '+260966112233',
      paymentReference: 'MOMO1234',
    }),
    null
  );
  assert.notEqual(
    validateCheckoutPaymentInput({
      paymentMethod: 'zamtel_money',
      payerPhone: '+260955112233',
      paymentReference: 'ZAM1234',
    }),
    null
  );
  assert.notEqual(
    validateCheckoutPaymentInput({
      paymentMethod: 'airtel_money',
      payerPhone: '+260',
      paymentReference: 'AIR12345',
    }),
    null
  );
});
