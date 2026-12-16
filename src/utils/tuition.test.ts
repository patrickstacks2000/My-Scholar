import test from 'node:test';
import assert from 'node:assert/strict';
import type { Institution, Profile, Program } from './academic';
import {
  calculateSessionFeeZmw,
  filterLecturerDirectory,
  formatBookingStatusLabel,
  formatPayoutStatusLabel,
  formatSessionModeLabel,
  formatZmw,
  getSafeExternalHttpUrl,
  rankLecturersForStudent,
  summarizeCommissionLedger,
  validateLecturerCourseForm,
  validateLecturerRateForm,
  validateMeetingLocationInput,
  validateTuitionBookingForm,
  type CommissionLedgerEntry,
  type LecturerCourse,
} from './tuition';

const INSTITUTIONS: Institution[] = [
  { id: 'inst-unza', name: 'University of Zambia', short_code: 'UNZA' },
  { id: 'inst-cbu', name: 'Copperbelt University', short_code: 'CBU' },
];

const PROGRAMS: Program[] = [
  { id: 'prog-econ', institution_id: 'inst-unza', name: 'BA Economics' },
  { id: 'prog-cs', institution_id: 'inst-cbu', name: 'BSc Computer Science' },
];

const STUDENT: Profile = {
  id: 'stu-1',
  username: 'mwamba',
  role: 'student',
  onboarding_completed: true,
  full_name: 'Mwamba Chanda',
  correspondence_email: 'mwamba@unza.zm',
  phone_number: '+260977123456',
  institution_id: 'inst-unza',
  program_id: 'prog-econ',
  year_of_study: 2,
  subscription_tier: 'trial',
  qualifications: null,
};

test('rankLecturersForStudent filters to approved non-suspended lecturers and prioritizes matches', () => {
  const lecturers: Profile[] = [
    {
      id: 'lect-pending',
      username: 'pending.lect',
      role: 'lecturer',
      onboarding_completed: true,
      full_name: 'Pending Lecturer',
      correspondence_email: 'pending@unza.zm',
      phone_number: '+260966000000',
      institution_id: 'inst-unza',
      program_id: 'prog-econ',
      year_of_study: 4,
      subscription_tier: 'tier_1',
      qualifications: 'MSc Finance',
      lecturer_verified: false,
      verification_status: 'pending',
      is_suspended: false,
      session_duration_mins: 60,
      session_rate_zmw: 100,
    },
    {
      id: 'lect-suspended',
      username: 'suspended.lect',
      role: 'lecturer',
      onboarding_completed: true,
      full_name: 'Suspended Lecturer',
      correspondence_email: 'susp@unza.zm',
      phone_number: '+260966000001',
      institution_id: 'inst-unza',
      program_id: 'prog-econ',
      year_of_study: 4,
      subscription_tier: 'tier_1',
      qualifications: 'MSc Law',
      lecturer_verified: true,
      verification_status: 'approved',
      is_suspended: true,
      session_duration_mins: 60,
      session_rate_zmw: 100,
    },
    {
      id: 'lect-other',
      username: 'dr.phiri',
      role: 'lecturer',
      onboarding_completed: true,
      full_name: 'Dr. Phiri',
      correspondence_email: 'phiri@cbu.ac.zm',
      phone_number: '+260966111111',
      institution_id: null,
      institution_name: 'Self-Employed',
      is_self_employed: true,
      program_id: 'prog-cs',
      year_of_study: 4,
      subscription_tier: 'tier_1',
      qualifications: 'PhD Computer Science',
      years_of_experience: 8,
      lecturer_verified: true,
      verification_status: 'approved',
      is_suspended: false,
      session_duration_mins: 60,
      session_rate_zmw: 200,
    },
    {
      id: 'lect-match',
      username: 'prof.mulenga',
      role: 'lecturer',
      onboarding_completed: true,
      full_name: 'Prof. Mulenga',
      correspondence_email: 'mulenga@unza.zm',
      phone_number: '+260977222222',
      institution_id: 'inst-unza',
      institution_name: 'University of Zambia',
      is_self_employed: false,
      program_id: 'prog-econ',
      year_of_study: 3,
      subscription_tier: 'tier_2',
      qualifications: 'MSc Economics, UNZA',
      years_of_experience: 11,
      lecturer_verified: true,
      verification_status: 'approved',
      is_suspended: false,
      session_duration_mins: 60,
      session_rate_zmw: 150,
    },
  ];

  const courses: LecturerCourse[] = [
    {
      id: 'lc-1',
      lecturer_id: 'lect-match',
      course_code: 'EC201',
      course_title: 'Intermediate Macroeconomics',
      program_id: 'prog-econ',
      institution_id: 'inst-unza',
      created_at: null,
    },
    {
      id: 'lc-2',
      lecturer_id: 'lect-other',
      course_code: 'CS310',
      course_title: 'Operating Systems',
      program_id: 'prog-cs',
      institution_id: 'inst-cbu',
      created_at: null,
    },
  ];

  const ranked = rankLecturersForStudent({
    lecturers,
    courses,
    institutions: INSTITUTIONS,
    programs: PROGRAMS,
    studentProfile: STUDENT,
    preferredCourseCodes: ['EC201'],
  });

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].lecturer.id, 'lect-match');
  assert.equal(ranked[0].isTopMatch, true);
  assert.ok(ranked[0].matchReasons.includes('Same Degree Program'));
  assert.ok(ranked[0].matchReasons.includes('Same University'));
  assert.ok(ranked[0].matchReasons.some((r) => r.includes('EC201')));
  assert.equal(ranked[1].isTopMatch, false);
  assert.equal(ranked[1].institutionDisplay, 'Self-Employed');

  const filteredByRate = filterLecturerDirectory(ranked, {
    search: '',
    institutionId: 'all',
    courseCode: '',
    maxRateZmw: '160',
  });
  assert.equal(filteredByRate.length, 1);
  assert.equal(filteredByRate[0].lecturer.id, 'lect-match');

  const filteredSelfEmployed = filterLecturerDirectory(ranked, {
    search: '',
    institutionId: 'self-employed',
    courseCode: '',
    maxRateZmw: '',
  });
  assert.equal(filteredSelfEmployed.length, 1);
  assert.equal(filteredSelfEmployed[0].lecturer.id, 'lect-other');
});

test('calculateSessionFeeZmw scales proportionally from lecturer default duration', () => {
  assert.equal(calculateSessionFeeZmw(150, 60, 60), 150);
  assert.equal(calculateSessionFeeZmw(150, 60, 90), 225);
  assert.equal(calculateSessionFeeZmw(150, 60, 30), 75);
  assert.equal(calculateSessionFeeZmw(200, 90, 90), 200);
});

test('summarizeCommissionLedger totals gross, 30% commission, tax, net, and payout buckets', () => {
  const entries: CommissionLedgerEntry[] = [
    {
      id: 'cl-1',
      booking_id: 'b-1',
      lecturer_id: 'lect-1',
      gross_amount_zmw: 200,
      platform_commission_zmw: 60,
      tax_deducted_zmw: 14,
      lecturer_net_zmw: 126,
      payout_status: 'held_in_escrow',
      created_at: null,
    },
    {
      id: 'cl-2',
      booking_id: 'b-2',
      lecturer_id: 'lect-1',
      gross_amount_zmw: 100,
      platform_commission_zmw: 30,
      tax_deducted_zmw: 7,
      lecturer_net_zmw: 63,
      payout_status: 'paid_out',
      created_at: null,
    },
  ];

  const summary = summarizeCommissionLedger(entries);
  assert.equal(summary.totalGrossZmw, 300);
  assert.equal(summary.totalPlatformCommissionZmw, 90);
  assert.equal(summary.totalTaxDeductedZmw, 21);
  assert.equal(summary.totalEarnedNetZmw, 189);
  assert.equal(summary.pendingOrReadyPayoutZmw, 126);
  assert.equal(summary.paidOutZmw, 63);
  assert.equal(summary.sessionCount, 2);
});

test('status formatting and Phase 2A form validators work cleanly', () => {
  assert.equal(formatZmw(150), 'ZMW 150.00');
  assert.equal(formatBookingStatusLabel('confirmed'), 'Confirmed');
  assert.equal(formatPayoutStatusLabel('ready_for_payout'), 'Ready for Payout');

  assert.equal(
    validateTuitionBookingForm({
      courseCode: 'EC201',
      sessionDateTime: '2026-12-01T14:00',
      durationMins: 60,
    }),
    null
  );
  assert.notEqual(
    validateTuitionBookingForm({
      courseCode: '',
      sessionDateTime: '2026-12-01T14:00',
      durationMins: 60,
    }),
    null
  );
  assert.equal(
    validateLecturerCourseForm({ courseCode: 'EC201', courseTitle: 'Macroeconomics' }),
    null
  );
  assert.equal(
    validateLecturerRateForm({
      qualifications: 'MSc Economics',
      sessionDurationMins: 60,
      sessionRateZmw: '180',
    }),
    null
  );
});

test('session mode formatting, URL safety, and meeting link validation behave strictly', () => {
  assert.equal(formatSessionModeLabel('online'), 'Online Session');
  assert.equal(formatSessionModeLabel('in_person'), 'In-Person Session');

  assert.equal(
    getSafeExternalHttpUrl('https://meet.google.com/abc-defg-hij'),
    'https://meet.google.com/abc-defg-hij'
  );
  assert.equal(getSafeExternalHttpUrl('UNZA Main Library Room 4'), null);
  assert.equal(getSafeExternalHttpUrl('javascript:alert(1)'), null);
  assert.equal(getSafeExternalHttpUrl('data:text/html,hi'), null);

  assert.equal(
    validateMeetingLocationInput('online', 'https://meet.google.com/abc-defg-hij'),
    null
  );
  assert.notEqual(validateMeetingLocationInput('online', 'javascript:alert(1)'), null);
  assert.equal(validateMeetingLocationInput('in_person', 'UNZA Humanities G12'), null);
});
