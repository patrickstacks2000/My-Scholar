import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_PAYMENT_METHODS,
  ALLOWED_PAYMENT_PLANS,
  extractMissingColumnFromPostgrestError,
  getPlansForAudience,
  getSubscriptionDurationDays,
  isExamUnlockPaymentRecord,
  isPaidMaterialPaymentRecord,
  isShortCoursePaymentRecord,
  isSubscriptionPaymentRecord,
  isTuitionPaymentRecord,
  isValidPaymentAmountZmw,
  MAX_PAYMENT_AMOUNT_ZMW,
  normalizePaymentMethod,
  normalizePaymentPlan,
  validatePaymentRecordInput,
} from './paymentConstraints';

test('normalizePaymentPlan maps legacy and out-of-constraint plans to live payments_plan_check literals', () => {
  assert.equal(normalizePaymentPlan('lecturer_monthly'), 'lecturer');
  assert.equal(normalizePaymentPlan('lecturer_annual'), 'annual');
  assert.equal(normalizePaymentPlan('tier_2'), 'subscription_30');
  assert.equal(normalizePaymentPlan('tier_2_pro'), 'subscription_30');
  assert.equal(normalizePaymentPlan('exam_unlock'), 'exam_pack');
  assert.equal(normalizePaymentPlan('general'), 'other');
  assert.equal(normalizePaymentPlan('short_course:abc-123'), 'short_course');
  assert.equal(normalizePaymentPlan('semester'), 'semester');

  for (const raw of ['lecturer_monthly', 'lecturer_annual', 'tier_2', 'unknown_xyz']) {
    assert.ok(ALLOWED_PAYMENT_PLANS.includes(normalizePaymentPlan(raw)));
  }
});

test('normalizePaymentMethod maps zamtel_money to zamtel_kwacha and validates allowed literals', () => {
  assert.equal(normalizePaymentMethod('zamtel_money'), 'zamtel_kwacha');
  assert.equal(normalizePaymentMethod('zamtel_kwacha'), 'zamtel_kwacha');
  assert.equal(normalizePaymentMethod('mtn_momo'), 'mtn_momo');
  assert.equal(normalizePaymentMethod('airtel_money'), 'airtel_money');
  assert.equal(normalizePaymentMethod('bank_transfer'), 'bank_transfer');
  assert.equal(normalizePaymentMethod('invalid_provider'), 'airtel_money');
  assert.ok(ALLOWED_PAYMENT_METHODS.includes(normalizePaymentMethod('zamtel_money')));
});

test('validatePaymentRecordInput enforces amount bounds and mandatory non-blank referenceCode', () => {
  assert.equal(isValidPaymentAmountZmw(0), false);
  assert.equal(isValidPaymentAmountZmw(-10), false);
  assert.equal(isValidPaymentAmountZmw(MAX_PAYMENT_AMOUNT_ZMW + 0.01), false);
  assert.equal(isValidPaymentAmountZmw(MAX_PAYMENT_AMOUNT_ZMW), true);
  assert.equal(isValidPaymentAmountZmw(30), true);

  assert.equal(
    validatePaymentRecordInput({ userId: 'u-1', amountZmw: 30, referenceCode: 'PP26.01' }),
    null
  );
  assert.notEqual(
    validatePaymentRecordInput({ userId: 'u-1', amountZmw: 30, referenceCode: '   ' }),
    null
  );
  assert.notEqual(
    validatePaymentRecordInput({ userId: 'u-1', amountZmw: 10001, referenceCode: 'PP26.01' }),
    null
  );
  assert.notEqual(
    validatePaymentRecordInput({ userId: '', amountZmw: 30, referenceCode: 'PP26.01' }),
    null
  );
});

test('getPlansForAudience filters student, lecturer, and shared plans correctly', () => {
  const lecturerPlans = getPlansForAudience('lecturer').map((p) => p.plan);
  assert.ok(lecturerPlans.includes('lecturer'));
  assert.ok(lecturerPlans.includes('annual'));
  assert.ok(!lecturerPlans.includes('student'));

  const studentPlans = getPlansForAudience('student').map((p) => p.plan);
  assert.ok(studentPlans.includes('student'));
  assert.ok(studentPlans.includes('semester'));
  assert.ok(!studentPlans.includes('lecturer'));

  assert.equal(getPlansForAudience('all').length, ALLOWED_PAYMENT_PLANS.length);
});

test('extractMissingColumnFromPostgrestError parses PGRST204 and 42703 messages', () => {
  assert.equal(
    extractMissingColumnFromPostgrestError({
      code: '42703',
      message: 'column payments.target_title does not exist',
    }),
    'target_title'
  );
  assert.equal(
    extractMissingColumnFromPostgrestError({
      code: 'PGRST204',
      message: "Could not find the 'payment_kind' column of 'payments' in the schema cache",
    }),
    'payment_kind'
  );
  assert.equal(
    extractMissingColumnFromPostgrestError({
      code: '23505',
      message: 'duplicate key value violates unique constraint',
    }),
    null
  );
});

test('getSubscriptionDurationDays maps annual, semester, quarterly, and monthly plans accurately', () => {
  assert.equal(getSubscriptionDurationDays('annual'), 365);
  assert.equal(getSubscriptionDurationDays('lecturer_annual'), 365);
  assert.equal(getSubscriptionDurationDays('semester'), 150);
  assert.equal(getSubscriptionDurationDays('quarterly'), 90);
  assert.equal(getSubscriptionDurationDays('monthly'), 30);
  assert.equal(getSubscriptionDurationDays('student'), 30);
  assert.equal(getSubscriptionDurationDays('lecturer'), 30);
  assert.equal(getSubscriptionDurationDays('subscription_30'), 30);
  assert.equal(getSubscriptionDurationDays('tier_2'), 30);
  assert.equal(getSubscriptionDurationDays('subscription:annual'), 365);
  assert.equal(getSubscriptionDurationDays('unknown'), 30);
});

test('payment classifiers recognize all live plan names and payment kinds cleanly', () => {
  for (const plan of ['student', 'lecturer', 'subscription', 'subscription_30', 'monthly', 'quarterly', 'semester', 'annual', 'tier_2']) {
    assert.equal(isSubscriptionPaymentRecord({ plan }), true, `expected ${plan} to be subscription`);
  }
  assert.equal(isSubscriptionPaymentRecord({ plan: 'short_course' }), false);
  assert.equal(isShortCoursePaymentRecord({ plan: 'short_course:abc' }), true);
  assert.equal(isShortCoursePaymentRecord({ paymentKind: 'short_course' }), true);
  assert.equal(isPaidMaterialPaymentRecord({ plan: 'past_paper' }), true);
  assert.equal(isPaidMaterialPaymentRecord({ plan: 'paid_material:res-1' }), true);
  assert.equal(isTuitionPaymentRecord({ plan: 'lecturer_tuition' }), true);
  assert.equal(isTuitionPaymentRecord({ plan: 'tuition_booking:b-1' }), true);
  assert.equal(isExamUnlockPaymentRecord({ plan: 'exam_pack' }), true);
});

