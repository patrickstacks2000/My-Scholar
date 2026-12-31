import test from 'node:test';
import assert from 'node:assert/strict';
import { isTranslatableUiString } from './domTranslator';

test('isTranslatableUiString accepts natural UI phrases and rejects data tokens', () => {
  assert.equal(isTranslatableUiString('Open Practice Exam'), true);
  assert.equal(isTranslatableUiString('No upcoming exams scheduled yet.'), true);
  assert.equal(isTranslatableUiString('Filter by course code'), true);

  // Non-translatable tokens
  assert.equal(isTranslatableUiString(''), false);
  assert.equal(isTranslatableUiString('a'), false);
  assert.equal(isTranslatableUiString('12345'), false);
  assert.equal(isTranslatableUiString('CS101'), false);
  assert.equal(isTranslatableUiString('MAT 201'), false);
  assert.equal(isTranslatableUiString('student@example.com'), false);
  assert.equal(isTranslatableUiString('https://my-scholar.fly.dev'), false);
  assert.equal(isTranslatableUiString('lecture-notes.pdf'), false);
  assert.equal(isTranslatableUiString('00000000-0000-4000-8000-000000000001'), false);
  assert.equal(isTranslatableUiString('ZMW 30/mo'), true);
});
