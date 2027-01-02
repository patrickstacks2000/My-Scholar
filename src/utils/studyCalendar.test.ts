import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmailReminderHtml,
  buildEmailReminderSubject,
  computeExamCountdown,
  getWeekStartIso,
  shiftWeekIso,
  summarizeWeeklyTopics,
  validateExamCountdownForm,
  validateReminderForm,
  validateWeeklyTopicForm,
  type WeeklyStudyTopic,
} from './studyCalendar';

test('computeExamCountdown flags urgent exams (< 7 days) and past dates', () => {
  const nowMs = new Date('2026-11-24T08:00:00.000Z').getTime();

  const urgent = computeExamCountdown('2026-11-27T11:00:00.000Z', nowMs);
  assert.equal(urgent.daysLeft, 3);
  assert.equal(urgent.hoursLeft, 3);
  assert.equal(urgent.isUrgent, true);
  assert.equal(urgent.isPast, false);
  assert.equal(urgent.label, '3d 3h remaining');

  const future = computeExamCountdown('2026-12-10T08:00:00.000Z', nowMs);
  assert.equal(future.daysLeft, 16);
  assert.equal(future.isUrgent, false);

  const past = computeExamCountdown('2026-11-20T08:00:00.000Z', nowMs);
  assert.equal(past.isPast, true);
  assert.equal(past.isUrgent, false);

  const threeMins = computeExamCountdown('2026-11-24T08:03:15.000Z', nowMs);
  assert.equal(threeMins.hoursLeft, 0);
  assert.equal(threeMins.minutesLeft, 3);
  assert.equal(threeMins.secondsLeft, 15);
  assert.equal(threeMins.label, '3m 15s remaining');

  const subMin = computeExamCountdown('2026-11-24T08:00:42.000Z', nowMs);
  assert.equal(subMin.label, '42s remaining');

  const twoHours = computeExamCountdown('2026-11-24T10:15:00.000Z', nowMs);
  assert.equal(twoHours.label, '2h 15m remaining');
});

test('week navigation helpers return Monday ISO and shift by 7 days', () => {
  const wednesday = new Date(2026, 10, 25); // Nov 25, 2026 (Wed)
  const monday = getWeekStartIso(wednesday);
  assert.equal(monday, '2026-11-23');
  assert.equal(shiftWeekIso(monday, 1), '2026-11-30');
  assert.equal(shiftWeekIso(monday, -1), '2026-11-16');
});

test('summarizeWeeklyTopics computes session progress percentage accurately', () => {
  const topics: WeeklyStudyTopic[] = [
    {
      id: 't1',
      user_id: 'u1',
      course_code: 'EC201',
      topic_title: 'IS-LM Model',
      week_start_date: '2026-11-23',
      target_sessions: 4,
      completed_sessions: 4,
      is_completed: true,
    },
    {
      id: 't2',
      user_id: 'u1',
      course_code: 'CS110',
      topic_title: 'Graph Traversal',
      week_start_date: '2026-11-23',
      target_sessions: 4,
      completed_sessions: 2,
      is_completed: false,
    },
  ];

  const summary = summarizeWeeklyTopics(topics);
  assert.equal(summary.totalTopics, 2);
  assert.equal(summary.completedTopics, 1);
  assert.equal(summary.totalSessionsCompleted, 6);
  assert.equal(summary.totalSessionsTarget, 8);
  assert.equal(summary.percentComplete, 75);
});

test('buildEmailReminderHtml escapes user text safely and formats subject', () => {
  const subject = buildEmailReminderSubject('exam_countdown', 'EC201 Exam tomorrow at 09:00');
  assert.match(subject, /^My Scholar Exam Reminder · EC201 Exam tomorrow/);
  const html = buildEmailReminderHtml({
    subject,
    messageBody: 'Bring calculator <script>alert(1)</script>\nRoom B2',
    recipientName: 'Chanda & Sons',
  });
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('Chanda &amp; Sons'));
  assert.ok(html.includes('<br />Room B2'));
});

test('form validators reject missing fields and accept valid inputs', () => {
  assert.ok(validateExamCountdownForm({ courseCode: '', examTitle: 'Final', examDate: '2026-12-01T09:00' }));
  assert.equal(
    validateExamCountdownForm({ courseCode: 'EC201', examTitle: 'Final Exam', examDate: '2026-12-01T09:00' }),
    null
  );

  assert.ok(validateWeeklyTopicForm({ courseCode: 'CS110', topicTitle: 'Trees', targetSessions: 0 }));
  assert.equal(
    validateWeeklyTopicForm({ courseCode: 'CS110', topicTitle: 'Trees', targetSessions: 3 }),
    null
  );

  assert.ok(
    validateReminderForm({
      scheduledFor: '2026-11-26T08:00',
      messageBody: 'Revise EC201',
      channel: 'email',
      email: '',
    })
  );
  assert.equal(
    validateReminderForm({
      scheduledFor: '2026-11-26T08:00',
      messageBody: 'Revise EC201',
      channel: 'email',
      email: 'student@myscholar.app',
    }),
    null
  );
  assert.equal(
    validateReminderForm({
      scheduledFor: '2026-11-26T08:00',
      messageBody: 'Revise EC201',
      channel: 'in_app',
      email: '',
    }),
    null
  );
});
