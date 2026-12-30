import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildStarterSeedPayload,
  mergeWithStarterSeed,
  STARTER_PRACTICE_EXAMS,
  STARTER_QUIZLETS,
  STARTER_SHORT_COURSES,
} from './starterSeed';

test('starterSeed contains no hardcoded mock quizlets, exams, or short courses', () => {
  const payload = buildStarterSeedPayload();
  assert.equal(STARTER_QUIZLETS.length, 0);
  assert.equal(STARTER_PRACTICE_EXAMS.length, 0);
  assert.equal(STARTER_SHORT_COURSES.length, 0);
  assert.equal(payload.quizlets.length, 0);
  assert.equal(payload.practiceExams.length, 0);
  assert.equal(payload.shortCourses.length, 0);
});

test('mergeWithStarterSeed deduplicates rows by id and preserves live DB rows', () => {
  const dbRows = [
    { id: 'live-1', title: 'Live Database Quiz' },
    { id: 'live-2', title: 'User Generated Quiz' },
  ];
  const merged = mergeWithStarterSeed(dbRows, STARTER_QUIZLETS);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'Live Database Quiz');

  const mergedWithExtras = mergeWithStarterSeed(dbRows, [
    { id: 'live-1', title: 'Duplicate Ignored' },
    { id: 'extra-3', title: 'Secondary Row' },
  ]);
  assert.equal(mergedWithExtras.length, 3);
  assert.equal(mergedWithExtras[0].title, 'Live Database Quiz');
});
