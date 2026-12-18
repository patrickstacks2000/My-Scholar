import test from 'node:test';
import assert from 'node:assert/strict';
import type { Profile } from './academic';
import type { ShortCourse, ShortCourseEnrollment } from './shortCourses';
import type { TuitionBooking } from './tuition';
import {
  buildAdminFinanceReport,
  filterAdminFinanceRows,
  formatFinanceStatusLabel,
  type AdminCommissionLedgerRow,
  type RawAdminFinancialTransaction,
} from './adminFinance';

const BASE_PROFILE_FIELDS = {
  correspondence_email: 'user@myscholar.zm',
  phone_number: '+260977000000',
  institution_id: 'inst-unza',
  program_id: 'prog-econ',
  year_of_study: 2,
  qualifications: null,
};

const PROFILES: Profile[] = [
  {
    ...BASE_PROFILE_FIELDS,
    id: 'stu-1',
    username: 'mwamba',
    role: 'student',
    onboarding_completed: true,
    full_name: 'Mwamba Chanda',
    subscription_tier: 'tier_2',
    subscription_ends_at: null,
    created_at: '2026-11-20T09:00:00Z',
  },
  {
    ...BASE_PROFILE_FIELDS,
    id: 'stu-2',
    username: 'chileshe',
    role: 'student',
    onboarding_completed: true,
    full_name: 'Chileshe Bwalya',
    subscription_tier: 'tier_1',
    subscription_ends_at: null,
    created_at: '2026-11-21T09:00:00Z',
  },
  {
    ...BASE_PROFILE_FIELDS,
    id: 'stu-expired',
    username: 'expired.stu',
    role: 'student',
    onboarding_completed: true,
    full_name: 'Expired User',
    subscription_tier: 'tier_2',
    subscription_ends_at: '2020-01-01T00:00:00Z',
    created_at: '2026-11-01T09:00:00Z',
  },
  {
    ...BASE_PROFILE_FIELDS,
    id: 'lec-1',
    username: 'dr.phiri',
    role: 'lecturer',
    onboarding_completed: true,
    full_name: 'Dr. Mwansa Phiri',
    subscription_tier: 'trial',
    qualifications: 'PhD Economics',
    created_at: '2026-11-18T09:00:00Z',
  },
];

test('buildAdminFinanceReport aggregates streams, avoids double-counting, and tracks payout eligibility', () => {
  const adminTransactions: RawAdminFinancialTransaction[] = [
    {
      transaction_id: 'cl-1',
      source_type: 'tuition_booking',
      item_label: 'EC201 Tuition Session',
      payer_name: 'Mwamba Chanda',
      gross_amount_zmw: 200,
      tax_deducted_zmw: 14,
      app_commission_zmw: 60,
      app_net_earnings_zmw: 60,
      creator_payout_zmw: 126,
      status: 'ready_for_payout',
      created_at: '2026-11-22T10:00:00Z',
    },
    {
      transaction_id: 'enr-kuzipa-1',
      source_type: 'short_course',
      item_label: 'Exam Essay Speed Drilling',
      payer_name: 'Chileshe Bwalya',
      gross_amount_zmw: 40,
      tax_deducted_zmw: 0,
      app_commission_zmw: 0,
      app_net_earnings_zmw: 40,
      creator_payout_zmw: 0,
      status: 'completed',
      created_at: '2026-11-23T10:00:00Z',
    },
  ];

  const commissionLedger: AdminCommissionLedgerRow[] = [
    {
      id: 'cl-1',
      booking_id: 'book-1',
      lecturer_id: 'lec-1',
      gross_amount_zmw: 200,
      platform_commission_zmw: 60,
      tax_deducted_zmw: 14,
      lecturer_net_zmw: 126,
      payout_status: 'ready_for_payout',
      paid_out_at: null,
      created_at: '2026-11-22T10:00:00Z',
    },
  ];

  const bookings: TuitionBooking[] = [
    {
      id: 'book-1',
      student_id: 'stu-1',
      lecturer_id: 'lec-1',
      course_code: 'EC201',
      session_date: '2026-11-22T10:00:00Z',
      duration_mins: 60,
      gross_amount_zmw: 200,
      status: 'completed',
      created_at: '2026-11-22T10:00:00Z',
    },
  ];

  const shortCourses: ShortCourse[] = [
    {
      id: 'sc-kuzipa',
      title: 'Exam Essay Speed Drilling',
      summary: 'Summary',
      category: 'Study Skills',
      instructor_type: 'kuzipa',
      instructor_display_name: 'Kuzipa AI',
      lecturer_id: null,
      price_zmw: 40,
      modules_json: [],
      created_at: '2026-11-19T10:00:00Z',
    },
    {
      id: 'sc-lec',
      title: 'Econometrics Clinic',
      summary: 'Summary',
      category: 'Economics',
      instructor_type: 'lecturer',
      instructor_display_name: 'Dr. Mwansa Phiri',
      lecturer_id: 'lec-1',
      price_zmw: 100,
      modules_json: [],
      created_at: '2026-11-19T10:00:00Z',
    },
  ];

  const enrollments: ShortCourseEnrollment[] = [
    {
      id: 'enr-kuzipa-1',
      user_id: 'stu-2',
      course_id: 'sc-kuzipa',
      amount_paid_zmw: 40,
      completed_modules: [],
      completed_at: null,
      enrolled_at: '2026-11-23T10:00:00Z',
    },
    {
      id: 'enr-lec-2',
      user_id: 'stu-1',
      course_id: 'sc-lec',
      amount_paid_zmw: 100,
      lecturer_credit_zmw: 68,
      completed_modules: [],
      completed_at: null,
      enrolled_at: '2026-11-24T10:00:00Z',
    },
  ];

  const { rows, summary } = buildAdminFinanceReport({
    adminTransactions,
    commissionLedger,
    bookings,
    enrollments,
    shortCourses,
    profiles: PROFILES,
    nowMs: Date.parse('2026-11-24T12:00:00Z'),
  });

  // 1 tuition + 1 kuzipa short course + 1 fallback lecturer short course + 2 active subscriptions
  assert.equal(rows.length, 5);
  assert.equal(summary.totalGrossVolumeZmw, 400); // 200 + 40 + 100 + 30 + 30
  assert.equal(summary.totalCommissionsEarnedZmw, 90); // 60 (tuition) + 30 (lecturer course)
  assert.equal(summary.totalAppNetRevenueZmw, 190); // 60 + 40 + 30 + 30 + 30
  assert.equal(summary.totalCreatorPayoutsZmw, 194); // 126 + verified course credit

  assert.equal(summary.tuitionSessions.count, 1);
  assert.equal(summary.kuzipaShortCourses.appEarningsZmw, 40);
  assert.equal(summary.lecturerShortCourses.commissionZmw, 30);
  assert.equal(rows.find((row) => row.id === 'sc-enr-lec-2')?.creatorPayoutZmw, 68);
  assert.equal(summary.subscriptions.count, 2);
  assert.equal(summary.subscriptions.tier2Count, 2);
  assert.equal(summary.subscriptions.appEarningsZmw, 60);

  const tuitionRow = rows.find((r) => r.stream === 'tuition_session');
  assert.ok(tuitionRow);
  assert.equal(tuitionRow.canMarkPaidOut, true);
  assert.equal(tuitionRow.creatorName, 'Dr. Mwansa Phiri');
});

test('filterAdminFinanceRows filters by sourceGroup and search query cleanly', () => {
  const { rows } = buildAdminFinanceReport({
    adminTransactions: [],
    commissionLedger: [],
    bookings: [],
    enrollments: [],
    shortCourses: [],
    profiles: PROFILES,
    nowMs: Date.parse('2026-11-24T12:00:00Z'),
  });

  assert.equal(filterAdminFinanceRows(rows, 'subscriptions', '').length, 2);
  assert.equal(filterAdminFinanceRows(rows, 'tuition', '').length, 0);
  assert.equal(filterAdminFinanceRows(rows, 'all', 'chileshe').length, 1);
  assert.equal(formatFinanceStatusLabel('paid_out'), 'Paid Out');
});
