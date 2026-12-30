import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TYPED_CHECKOUT_OPTIONS,
  resolveTypedCheckoutPayload,
  validateCheckoutPreInsertGuard,
} from './paymentCheckout.ts';

const SAMPLE_UUID = '11111111-2222-4333-8444-555555555555';

test('TYPED_CHECKOUT_OPTIONS exposes exact 4 typed checkout targets', () => {
  assert.deepEqual(
    TYPED_CHECKOUT_OPTIONS.map((opt) => opt.id),
    ['subscription', 'course', 'short_course', 'paper']
  );
});

test('subscription checkout binds item_key subscription:30d with all target UUID columns null', () => {
  const result = resolveTypedCheckoutPayload({
    itemType: 'subscription',
    targetUuid: SAMPLE_UUID,
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.deepEqual(result.payload, {
    item_type: 'subscription',
    item_key: 'subscription:30d',
    course_id: null,
    short_course_id: null,
    paper_id: null,
    billing_mode: 'standard',
    periods: 1,
  });
});

test('course, short_course, and paper bind their exact UUID column and item_key', () => {
  const courseRes = resolveTypedCheckoutPayload({ itemType: 'course', targetUuid: SAMPLE_UUID });
  assert.equal(courseRes.ok, true);
  if (courseRes.ok) {
    assert.equal(courseRes.payload.item_key, `course:${SAMPLE_UUID}`);
    assert.equal(courseRes.payload.course_id, SAMPLE_UUID);
    assert.equal(courseRes.payload.short_course_id, null);
    assert.equal(courseRes.payload.paper_id, null);
  }

  const scRes = resolveTypedCheckoutPayload({ itemType: 'short_course', targetUuid: SAMPLE_UUID });
  assert.equal(scRes.ok, true);
  if (scRes.ok) {
    assert.equal(scRes.payload.item_key, `short_course:${SAMPLE_UUID}`);
    assert.equal(scRes.payload.short_course_id, SAMPLE_UUID);
    assert.equal(scRes.payload.course_id, null);
    assert.equal(scRes.payload.paper_id, null);
  }

  const paperRes = resolveTypedCheckoutPayload({ itemType: 'paper', targetUuid: SAMPLE_UUID });
  assert.equal(paperRes.ok, true);
  if (paperRes.ok) {
    assert.equal(paperRes.payload.item_key, `paper:${SAMPLE_UUID}`);
    assert.equal(paperRes.payload.paper_id, SAMPLE_UUID);
    assert.equal(paperRes.payload.course_id, null);
    assert.equal(paperRes.payload.short_course_id, null);
  }
});

test('pre-insert guard blocks missing UUID on non-subscription targets', () => {
  for (const itemType of ['course', 'short_course', 'paper'] as const) {
    const blocked = validateCheckoutPreInsertGuard({
      itemType,
      targetUuid: 'not-a-uuid',
      hasActiveEntitlement: false,
    });
    assert.equal(blocked.ok, false);
  }
});

test('pre-insert guard blocks duplicate active entitlement unless advance renewal is explicitly confirmed', () => {
  const blocked = validateCheckoutPreInsertGuard({
    itemType: 'subscription',
    billingMode: 'standard',
    advanceRenewalConfirmed: false,
    hasActiveEntitlement: true,
    activeExpiresAt: '2027-01-15T00:00:00.000Z',
  });
  assert.equal(blocked.ok, false);

  // Even billingMode: 'advance' without explicit confirmation stays standard and blocked
  const unconfirmedAdvance = validateCheckoutPreInsertGuard({
    itemType: 'subscription',
    billingMode: 'advance',
    advanceRenewalConfirmed: false,
    hasActiveEntitlement: true,
  });
  assert.equal(unconfirmedAdvance.ok, false);

  const explicitAdvance = validateCheckoutPreInsertGuard({
    itemType: 'subscription',
    billingMode: 'advance',
    advanceRenewalConfirmed: true,
    periods: 2,
    hasActiveEntitlement: true,
  });
  assert.equal(explicitAdvance.ok, true);
  if (explicitAdvance.ok) {
    assert.equal(explicitAdvance.payload.billing_mode, 'advance');
    assert.equal(explicitAdvance.payload.periods, 2);
  }
});
