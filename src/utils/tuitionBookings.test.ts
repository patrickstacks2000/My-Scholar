import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppHref,
  computeLecturerProfileCompletion,
  formatLecturerStatusLabel,
  normalizeAvailabilityText,
  normalizeLecturerVerificationStatus,
  toSafeText,
} from './lecturerOnboarding.ts';
import { isApprovedLecturer, type Profile } from './academic.ts';
import { buildAdminFinanceReport, formatFinanceStatusLabel } from './adminFinance.ts';
import { formatBookingStatusLabel } from './tuition.ts';

function makeLecturerProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: 'lect-1',
    username: 'dr_banda',
    full_name: 'Dr. Banda',
    role: 'lecturer',
    subscription_tier: 'trial',
    lecturer_verified: true,
    is_verified_lecturer: true,
    verification_status: 'approved',
    is_suspended: false,
    ...overrides,
  } as Profile;
}

test('toSafeText and normalizeAvailabilityText coerce objects, arrays, and [object Object] safely without throwing', () => {
  assert.equal(normalizeAvailabilityText({}), '');
  assert.equal(normalizeAvailabilityText([]), '');
  assert.equal(normalizeAvailabilityText('[object Object]'), '');
  assert.equal(normalizeAvailabilityText(null), '');
  assert.equal(normalizeAvailabilityText(undefined), '');
  assert.equal(
    normalizeAvailabilityText({ text: 'Mon-Fri 17:00-20:00 CAT' }),
    'Mon-Fri 17:00-20:00 CAT'
  );
  assert.equal(
    normalizeAvailabilityText('Weekends 09:00-15:00 CAT'),
    'Weekends 09:00-15:00 CAT'
  );
  assert.equal(toSafeText({ label: 'Econometrics' }), 'Econometrics');

  const completion = computeLecturerProfileCompletion({
    full_name: 'Dr. Mwansa Banda',
    qualifications: 'PhD',
    availability: {} as unknown as string,
  });
  assert.equal(completion.missingFields.includes('availability'), true);
  assert.equal(completion.missingFields.includes('qualifications'), false);
});

test('buildWhatsAppHref normalizes Zambian local numbers and encodes messages', () => {
  assert.equal(
    buildWhatsAppHref('0975431580'),
    'https://wa.me/260975431580'
  );
  assert.equal(
    buildWhatsAppHref('+260 97 543 1580', 'Hello Doctor'),
    'https://wa.me/260975431580?text=Hello%20Doctor'
  );
  assert.equal(buildWhatsAppHref('12345'), null);
  assert.equal(buildWhatsAppHref(''), null);
  assert.equal(buildWhatsAppHref(null), null);
});

test('suspended and revoked lecturer statuses normalize correctly and block approval', () => {
  assert.equal(normalizeLecturerVerificationStatus('suspended', true), 'suspended');
  assert.equal(normalizeLecturerVerificationStatus('revoked', false), 'suspended');
  assert.equal(formatLecturerStatusLabel('suspended'), 'Suspended');

  assert.equal(isApprovedLecturer(makeLecturerProfile()), true);
  assert.equal(isApprovedLecturer(makeLecturerProfile({ is_suspended: true })), false);
  assert.equal(
    isApprovedLecturer(makeLecturerProfile({ verification_status: 'suspended' })),
    false
  );
  assert.equal(
    isApprovedLecturer(makeLecturerProfile({ lecturer_verified: false, is_verified_lecturer: false })),
    false
  );
});

test('formatBookingStatusLabel formats tuition payment and decision states', () => {
  assert.equal(
    formatBookingStatusLabel('awaiting_payment_verification'),
    'Awaiting Verification'
  );
  assert.equal(
    formatBookingStatusLabel('paid_awaiting_lecturer'),
    'Payment Verified · Awaiting Lecturer'
  );
  assert.equal(formatBookingStatusLabel('declined'), 'Declined');
  assert.equal(formatFinanceStatusLabel('pending_verification'), 'Awaiting Verification');
  assert.equal(formatFinanceStatusLabel('verified'), 'Verified');
});

test('buildAdminFinanceReport includes ZMW Tuition payments cleanly without double counting settled or rejected items', () => {
  const { rows, summary } = buildAdminFinanceReport({
    adminTransactions: [],
    commissionLedger: [
      {
        id: 'cl-1',
        booking_id: 'b-settled',
        lecturer_id: 'lect-1',
        gross_amount_zmw: 200,
        platform_commission_zmw: 60,
        tax_deducted_zmw: 0,
        lecturer_net_zmw: 140,
        payout_status: 'ready_for_payout',
        created_at: '2026-12-19T10:00:00.000Z',
      },
    ],
    bookings: [
      {
        id: 'b-pending',
        student_id: 'stu-1',
        lecturer_id: 'lect-1',
        course_code: 'LAW201',
        session_date: '2026-12-22T12:00:00.000Z',
        duration_mins: 60,
        gross_amount_zmw: 150,
        status: 'awaiting_payment_verification',
        created_at: '2026-12-20T09:00:00.000Z',
      },
    ],
    enrollments: [],
    shortCourses: [],
    profiles: [
      makeLecturerProfile(),
      {
        id: 'stu-1',
        username: 'chanda',
        full_name: 'Chanda Mulenga',
        role: 'student',
        subscription_tier: 'trial',
      } as Profile,
    ],
    payments: [
      {
        id: 'pay-settled',
        user_id: 'stu-1',
        plan: 'tuition_booking:b-settled',
        payment_category: 'tuition',
        amount_zmw: 200,
        status: 'approved',
        verification_status: 'verified',
        created_at: '2026-12-19T09:00:00.000Z',
      },
      {
        id: 'pay-pending',
        user_id: 'stu-1',
        plan: 'tuition_booking:b-pending',
        payment_category: 'tuition',
        payment_purpose: 'Tuition Booking (LAW201) with Dr. Banda · 1 hr',
        reference_code: 'MP123456',
        amount_zmw: 150,
        status: 'pending',
        verification_status: 'pending_verification',
        created_at: '2026-12-20T09:05:00.000Z',
      },
      {
        id: 'pay-rejected',
        user_id: 'stu-1',
        plan: 'tuition_booking:b-rej',
        payment_category: 'tuition',
        amount_zmw: 100,
        status: 'rejected',
        verification_status: 'rejected',
        created_at: '2026-12-20T08:00:00.000Z',
      },
    ],
  });

  const tuitionRows = rows.filter((r) => r.sourceGroup === 'tuition');
  assert.equal(tuitionRows.length, 2); // settled ledger + pending payment (rejected & duplicate excluded)
  assert.equal(summary.tuitionSessions.grossZmw, 350);
  assert.equal(summary.subscriptions.count, 0);
  assert.equal(summary.kuzipaShortCourses.count, 0);

  const pendingRow = tuitionRows.find((r) => r.id === 'tpay-pay-pending');
  assert.ok(pendingRow);
  assert.equal(pendingRow.typeLabel, 'ZMW Tuition');
  assert.equal(pendingRow.status, 'pending_verification');
  assert.equal(pendingRow.appCommissionZmw, 0);
});
