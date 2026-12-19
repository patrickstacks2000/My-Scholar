import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStarterSeedPayload,
  mergeWithStarterSeed,
  STARTER_PRACTICE_EXAMS,
  STARTER_QUIZLETS,
  STARTER_SHORT_COURSES,
} from './starterSeed';
import { normalizeShortCourseModules } from './shortCourses';

test('starter seed provides 3 quizlets, 2 practice exams, and 2 six-slide short courses', () => {
  const payload = buildStarterSeedPayload();
  assert.equal(payload.quizlets.length, 3);
  assert.equal(payload.practiceExams.length, 2);
  assert.equal(payload.shortCourses.length, 2);

  for (const course of STARTER_SHORT_COURSES) {
    const slides = normalizeShortCourseModules(course.modules_json);
    assert.equal(slides.length, 6);
    assert.ok(slides.every((s) => s.title && s.content && s.quizPrompt));
  }
});

test('mergeWithStarterSeed merges cleanly without duplicates when DB already holds starter IDs', () => {
  const dbRows = [
    { ...STARTER_QUIZLETS[0], title: 'Custom Edited Title From DB' },
    { id: 'custom-quiz-99', title: 'User Generated Quiz' },
  ];
  const merged = mergeWithStarterSeed(dbRows, STARTER_QUIZLETS);
  assert.equal(merged.length, 4);
  assert.equal(merged[0].title, 'Custom Edited Title From DB');
  assert.equal(
    merged.filter((item) => item.id === STARTER_QUIZLETS[0].id).length,
    1
  );

  const mergedExams = mergeWithStarterSeed([], STARTER_PRACTICE_EXAMS);
  assert.equal(mergedExams.length, 2);
});

test('starter seed quizlets and practice exams have neutral labels and consistent metrics', () => {
  const payload = buildStarterSeedPayload();
  const schoolPattern = /\b(unilagos|unilag|unza|cbu|unilus|zcas|mulungushi)\b/i;

  for (const quizlet of payload.quizlets) {
    assert.equal(schoolPattern.test(quizlet.title), false);
    assert.equal(schoolPattern.test(quizlet.topic ?? ''), false);
    assert.equal(schoolPattern.test(quizlet.course_code), false);
    assert.ok((quizlet.question_count ?? 0) > 0);
    assert.equal(quizlet.total_marks, quizlet.question_count);
    assert.equal(quizlet.pass_percentage, 50);
  }

  for (const exam of payload.practiceExams) {
    assert.equal(schoolPattern.test(exam.title), false);
    assert.equal(schoolPattern.test(exam.course_code), false);
    assert.ok((exam.question_count ?? 0) > 0);
    assert.ok((exam.total_marks ?? 0) > 0);
    assert.equal(exam.pass_percentage, 50);
    assert.ok((exam.duration_mins ?? 0) >= 10 && (exam.duration_mins ?? 0) <= 30);
  }
});

