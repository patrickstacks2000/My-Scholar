import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatPaymentTargetLabel,
  resolveCanonicalPaymentTarget,
} from './paymentRouting';
import { isShortCoursePaymentRecord } from './paymentConstraints';

const SAMPLE_UUID = '11111111-2222-4333-8444-555555555555';

test('resolveCanonicalPaymentTarget routes subscription, course, short_course, paper, paid_material, tuition, and exam_unlock accurately', () => {
  const sub = resolveCanonicalPaymentTarget({
    item_type: 'subscription',
    item_key: 'subscription:30d',
    payment_category: 'subscription',
  });
  assert.equal(sub.itemType, 'subscription');
  assert.equal(sub.itemKey, 'subscription:30d');
  assert.equal(sub.handlerRoute, 'subscription_access');
  assert.equal(sub.isValid, true);
  assert.equal(sub.requiresTargetId, false);

  const course = resolveCanonicalPaymentTarget({
    payment_category: 'course',
    course_id: SAMPLE_UUID,
  });
  assert.equal(course.itemType, 'course');
  assert.equal(course.itemKey, `course:${SAMPLE_UUID}`);
  assert.equal(course.handlerRoute, 'course_enrollment');
  assert.equal(course.isValid, true);

  const shortCourse = resolveCanonicalPaymentTarget({
    payment_category: 'short_course',
    short_course_id: SAMPLE_UUID,
  });
  assert.equal(shortCourse.itemType, 'short_course');
  assert.equal(shortCourse.itemKey, `short_course:${SAMPLE_UUID}`);
  assert.equal(shortCourse.handlerRoute, 'short_course_enrollment');
  assert.equal(shortCourse.isValid, true);

  const paper = resolveCanonicalPaymentTarget({
    payment_category: 'paper',
    paper_id: SAMPLE_UUID,
  });
  assert.equal(paper.itemType, 'paper');
  assert.equal(paper.itemKey, `paper:${SAMPLE_UUID}`);
  assert.equal(paper.handlerRoute, 'paper_unlock');
  assert.equal(paper.isValid, true);

  const material = resolveCanonicalPaymentTarget({
    payment_category: 'paid_material',
    resource_id: 'res-abc-123',
  });
  assert.equal(material.itemType, 'paid_material');
  assert.equal(material.itemKey, 'paid_material:res-abc-123');
  assert.equal(material.handlerRoute, 'material_unlock');
  assert.equal(material.isValid, true);

  const tuition = resolveCanonicalPaymentTarget({
    payment_category: 'tuition',
    metadata: { booking_id: 'book-999' },
  });
  assert.equal(tuition.itemType, 'tuition');
  assert.equal(tuition.itemKey, 'tuition:book-999');
  assert.equal(tuition.handlerRoute, 'tuition_booking');
  assert.equal(tuition.targetLabel, 'Lecturer Meeting / Tuition');
  assert.equal(tuition.isValid, true);

  const tuitionFromPlan = resolveCanonicalPaymentTarget({
    plan: 'tuition_booking:book-42:1700000000',
  });
  assert.equal(tuitionFromPlan.itemType, 'tuition');
  assert.equal(tuitionFromPlan.targetId, 'book-42');
  assert.equal(tuitionFromPlan.itemKey, 'tuition:book-42');

  const examUnlock = resolveCanonicalPaymentTarget({
    payment_category: 'exam_unlock',
    metadata: { exam_id: 'exam-fin-101' },
  });
  assert.equal(examUnlock.itemType, 'exam_unlock');
  assert.equal(examUnlock.itemKey, 'exam_unlock:exam-fin-101');
  assert.equal(examUnlock.handlerRoute, 'exam_pack_unlock');
  assert.equal(examUnlock.isValid, true);
});

test('resolveCanonicalPaymentTarget flags missing target IDs and ambiguous payments instead of defaulting to subscription', () => {
  for (const cat of ['course', 'short_course', 'paper', 'paid_material', 'tuition'] as const) {
    const resolved = resolveCanonicalPaymentTarget({ payment_category: cat });
    assert.equal(resolved.itemType, cat);
    assert.equal(resolved.requiresTargetId, true);
    assert.equal(resolved.isValid, false);
    assert.ok(resolved.validationError);
  }

  const ambiguous = resolveCanonicalPaymentTarget({
    id: 'pay-77',
    payment_category: 'general',
  });
  assert.equal(ambiguous.itemType, 'general');
  assert.equal(ambiguous.handlerRoute, 'manual_review');
  assert.equal(ambiguous.isValid, false);
  assert.equal(formatPaymentTargetLabel('tuition'), 'Lecturer Meeting / Tuition');
});

test('isShortCoursePaymentRecord does not collide with full course payments', () => {
  assert.equal(isShortCoursePaymentRecord({ plan: 'course' }), false);
  assert.equal(isShortCoursePaymentRecord({ plan: 'short_course' }), true);
  assert.equal(isShortCoursePaymentRecord({ plan: 'short_course:123' }), true);
});
