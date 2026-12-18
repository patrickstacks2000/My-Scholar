import test from 'node:test';
import assert from 'node:assert/strict';
import type { Profile } from './academic';
import {
  canCreateShortCourses,
  computeEnrollmentProgress,
  filterShortCourses,
  getInstructorBadgeLabel,
  normalizeShortCourseModules,
  validateShortCourseForm,
  type ShortCourse,
  type ShortCourseEnrollment,
} from './shortCourses';

const BASE_PROFILE: Profile = {
  id: 'u-1',
  username: 'lect',
  role: 'lecturer',
  onboarding_completed: true,
  full_name: 'Dr. Banda',
  correspondence_email: 'banda@unza.zm',
  phone_number: '+260977111222',
  institution_id: null,
  program_id: null,
  year_of_study: 4,
  subscription_tier: 'tier_1',
  qualifications: 'PhD Economics',
  lecturer_verified: true,
  verification_status: 'approved',
  is_suspended: false,
};

test('getInstructorBadgeLabel formats Kuzipa AI vs Lecturer-Led badges', () => {
  assert.equal(
    getInstructorBadgeLabel({ instructor_type: 'kuzipa', instructor_display_name: null }),
    'Taught by Kuzipa AI'
  );
  assert.equal(
    getInstructorBadgeLabel({ instructor_type: 'lecturer', instructor_display_name: 'Dr. Mulenga' }),
    'Lecturer-Led: Dr. Mulenga'
  );
});

test('canCreateShortCourses allows only approved non-suspended lecturers and admins', () => {
  assert.equal(canCreateShortCourses(BASE_PROFILE), true);
  assert.equal(canCreateShortCourses({ ...BASE_PROFILE, verification_status: 'pending' }), false);
  assert.equal(canCreateShortCourses({ ...BASE_PROFILE, lecturer_verified: false }), false);
  assert.equal(canCreateShortCourses({ ...BASE_PROFILE, is_suspended: true }), false);
  assert.equal(canCreateShortCourses({ ...BASE_PROFILE, role: 'student' }), false);
  assert.equal(
    canCreateShortCourses({ ...BASE_PROFILE, role: 'admin', lecturer_verified: false }),
    true
  );
});

test('validateShortCourseForm enforces a price strictly between ZMW 30 and 150', () => {
  assert.ok(
    validateShortCourseForm({
      title: 'EC201 Crash Course',
      summary: 'Master IS-LM and monetary policy fast.',
      category: 'Economics & Finance',
      priceZmw: '30',
      modules: [{ title: 'Module 1', content: 'Intro lesson text.' }],
    })?.includes('strictly between ZMW 30 and ZMW 150')
  );

  assert.ok(
    validateShortCourseForm({
      title: 'EC201 Crash Course',
      summary: 'Master IS-LM and monetary policy fast.',
      category: 'Economics & Finance',
      priceZmw: '150',
      modules: [{ title: 'Module 1', content: 'Intro lesson text.' }],
    })?.includes('strictly between ZMW 30 and ZMW 150')
  );

  assert.equal(
    validateShortCourseForm({
      title: 'EC201 Crash Course',
      summary: 'Master IS-LM and monetary policy fast.',
      category: 'Economics & Finance',
      priceZmw: '75',
      modules: [{ title: 'Module 1', content: 'Intro lesson text.' }],
    }),
    null
  );

  for (const priceZmw of ['30.01', '149.99']) {
    assert.equal(
      validateShortCourseForm({
        title: 'EC201 Crash Course',
        summary: 'Master IS-LM and monetary policy fast.',
        category: 'Economics & Finance',
        priceZmw,
        modules: [{ title: 'Module 1', content: 'Intro lesson text.' }],
      }),
      null
    );
  }
});

test('computeEnrollmentProgress tracks module completion and course filtering', () => {
  const course: ShortCourse = {
    id: 'sc-1',
    title: 'Econometrics Essentials',
    summary: 'OLS regression & diagnostics',
    category: 'Economics & Finance',
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI',
    lecturer_id: null,
    price_zmw: 50,
    modules_json: JSON.stringify([
      { id: 'm1', title: 'OLS Assumptions', content: 'Gauss-Markov theorem' },
      { id: 'm2', title: 'Heteroskedasticity', content: 'White test and robust SE' },
    ]),
  };

  assert.equal(normalizeShortCourseModules(course.modules_json).length, 2);

  const enrollment: ShortCourseEnrollment = {
    id: 'en-1',
    user_id: 'stu-1',
    course_id: 'sc-1',
    amount_paid_zmw: 50,
    completed_modules: ['m1'],
    completed_at: null,
    enrolled_at: '2026-11-24T08:00:00Z',
  };

  const progress = computeEnrollmentProgress(course, enrollment);
  assert.equal(progress.isEnrolled, true);
  assert.equal(progress.completedCount, 1);
  assert.equal(progress.totalModules, 2);
  assert.equal(progress.percentComplete, 50);
  assert.equal(progress.isCompleted, false);

  assert.equal(filterShortCourses([course], 'kuzipa', 'Economics & Finance').length, 1);
  assert.equal(filterShortCourses([course], '', 'Computer Science').length, 0);
});
