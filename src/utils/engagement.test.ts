import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRealAnalyticsBoard } from './engagement';
import type { Profile, Resource } from './academic';

const MOCK_PROFILE: Profile = {
  id: 'usr-1',
  username: 'mwamba',
  role: 'student',
  onboarding_completed: true,
  full_name: 'Mwamba Chanda',
  correspondence_email: 'mwamba@unza.zm',
  phone_number: '+260977123456',
  institution_id: 'inst-unza',
  program_id: 'prog-econ',
  year_of_study: 2,
  enrolled_courses: [{ code: 'EC201', title: 'Macroeconomics' }],
  subscription_tier: 'tier_2',
  qualifications: null,
};

test('buildRealAnalyticsBoard returns zero synthetic counts when no database events exist', () => {
  const empty = buildRealAnalyticsBoard({
    profile: MOCK_PROFILE,
    resources: [],
    practiceAttempts: [],
    shortCourses: [],
    shortCourseEnrollments: [],
    weeklyTopics: [],
    examCountdowns: [],
    windowDays: 7,
    nowMs: Date.parse('2026-12-19T12:00:00Z'),
  });

  assert.equal(empty.dailySeries.length, 7);
  assert.equal(empty.hasActivityInWindow, false);
  assert.equal(empty.totalAttempts, 0);
  assert.equal(empty.averagePracticeScorePct, null);
  assert.equal(empty.shortCourseAvgProgressPct, null);
  assert.equal(empty.weeklyCompletedSessions, 0);
  assert.equal(empty.weeklyTargetSessions, 0);
  for (const point of empty.dailySeries) {
    assert.equal(point.practiceAttempts, 0);
    assert.equal(point.libraryAdditions, 0);
    assert.equal(point.courseEvents, 0);
    assert.equal(point.avgScorePct, null);
  }
});

test('buildRealAnalyticsBoard aggregates real practice attempts, resources, enrollments, weekly topics, and exam countdowns', () => {
  const nowMs = Date.parse('2026-12-19T12:00:00Z');
  const resources: Resource[] = [
    {
      id: 'res-1',
      title: 'Macroeconomics Past Paper',
      hub_type: 'file',
      category: 'past_paper',
      course_code: 'EC201',
      academic_year: 2025,
      media_url: 'https://example.com/file.pdf',
      thumbnail_url: null,
      duration_seconds: null,
      extracted_text: null,
      program_id: 'prog-econ',
      institution_id: 'inst-unza',
      submitted_by_user_id: 'usr-1',
      approval_status: 'approved',
      created_at: '2026-12-18T10:00:00Z',
    },
  ];

  const board = buildRealAnalyticsBoard({
    profile: MOCK_PROFILE,
    resources,
    practiceAttempts: [
      {
        id: 'att-1',
        user_id: 'usr-1',
        attempt_type: 'practice_exam',
        reference_id: 'ex-1',
        course_code: 'EC201',
        score_awarded: 16,
        max_score: 20,
        answers_json: {},
        ai_feedback_json: {},
        completed_at: '2026-12-19T08:00:00Z',
      },
      {
        id: 'att-2',
        user_id: 'usr-1',
        attempt_type: 'quizlet',
        reference_id: 'qz-1',
        course_code: 'EC201',
        score_awarded: 9,
        max_score: 10,
        answers_json: {},
        ai_feedback_json: {},
        completed_at: '2026-12-19T09:00:00Z',
      },
    ],
    shortCourses: [],
    shortCourseEnrollments: [],
    weeklyTopics: [
      {
        id: 'wt-1',
        user_id: 'usr-1',
        course_code: 'EC201',
        topic_title: 'IS-LM Policy',
        week_start_date: '2026-12-14',
        target_sessions: 4,
        completed_sessions: 3,
        is_completed: false,
      },
    ],
    examCountdowns: [
      {
        id: 'cd-1',
        user_id: 'usr-1',
        course_code: 'EC201',
        exam_title: 'EC201 Final Exam',
        exam_date: '2026-12-23T09:00:00Z',
        venue_or_notes: null,
      },
    ],
    windowDays: 14,
    nowMs,
  });

  assert.equal(board.dailySeries.length, 14);
  assert.equal(board.hasActivityInWindow, true);
  assert.equal(board.totalAttempts, 2);
  assert.equal(board.averagePracticeScorePct, 85); // (80 + 90) / 2
  assert.equal(board.weeklyCompletedSessions, 3);
  assert.equal(board.weeklyTargetSessions, 4);
  assert.equal(board.weeklyCompletionPct, 75);
  assert.equal(board.myContributionsCount, 1);
  assert.equal(board.approvedContributionsCount, 1);
  assert.equal(board.upcomingExamsCount, 1);
  assert.equal(board.nextExam?.countdown.course_code, 'EC201');
  assert.equal(board.courseBreakdown[0].courseCode, 'EC201');
  assert.equal(board.courseBreakdown[0].attemptCount, 2);
  assert.equal(board.courseBreakdown[0].avgScorePct, 85);
});
