import assert from 'node:assert/strict';
import test from 'node:test';
import {
  extractMissingResourceColumnName,
  getResourceCategoryFallbackCandidates,
  isMissingResourceColumnError,
  isResourceCategoryCheckError,
  isRlsResourceError,
  normalizeUuidOrNull,
  stripMissingColumnFromInsert,
} from './resourceInsertHelpers.ts';

test('normalizeUuidOrNull accepts valid UUIDs and coerces blank or non-UUID strings to null', () => {
  assert.equal(
    normalizeUuidOrNull('123e4567-e89b-12d3-a456-426614174000'),
    '123e4567-e89b-12d3-a456-426614174000'
  );
  assert.equal(normalizeUuidOrNull('  '), null);
  assert.equal(normalizeUuidOrNull('all'), null);
  assert.equal(normalizeUuidOrNull('undefined'), null);
  assert.equal(normalizeUuidOrNull(null), null);
});

test('isMissingResourceColumnError and extractMissingResourceColumnName handle PostgREST and Postgres errors', () => {
  const pgrstErr = {
    code: 'PGRST204',
    message: "Could not find the 'storage_bucket' column of 'resources' in the schema cache",
  };
  assert.equal(isMissingResourceColumnError(pgrstErr), true);
  assert.equal(extractMissingResourceColumnName(pgrstErr), 'storage_bucket');

  const pgRelErr = {
    code: '42703',
    message: 'column "reward_days" of relation "resources" does not exist',
  };
  assert.equal(isMissingResourceColumnError(pgRelErr), true);
  assert.equal(extractMissingResourceColumnName(pgRelErr), 'reward_days');

  const pgQualErr = {
    code: '42703',
    message: 'column resources.mime_type does not exist',
  };
  assert.equal(isMissingResourceColumnError(pgQualErr), true);
  assert.equal(extractMissingResourceColumnName(pgQualErr), 'mime_type');
});

test('stripMissingColumnFromInsert removes only the missing column from payloads and select list', () => {
  const result = stripMissingColumnFromInsert({
    payloads: [
      {
        title: 'Calculus Notes',
        storage_bucket: 'scholar-files',
        upload_mode: 'bundle',
        bundle_id: 'bundle_123',
      },
    ],
    selectColumns: ['id', 'title', 'storage_bucket', 'upload_mode', 'bundle_id'],
    missingColumn: 'storage_bucket',
  });

  assert.equal(result.changed, true);
  assert.deepEqual(result.payloads, [
    {
      title: 'Calculus Notes',
      upload_mode: 'bundle',
      bundle_id: 'bundle_123',
    },
  ]);
  assert.deepEqual(result.selectColumns, ['id', 'title', 'upload_mode', 'bundle_id']);
});

test('isRlsResourceError detects 42501 and RLS denial messages', () => {
  assert.equal(
    isRlsResourceError({
      code: '42501',
      message: 'new row violates row-level security policy for table "resources"',
    }),
    true
  );
  assert.equal(isRlsResourceError({ code: '23505', message: 'duplicate key' }), false);
});

test('isResourceCategoryCheckError detects 23514 category check failures and returns ordered fallbacks', () => {
  assert.equal(
    isResourceCategoryCheckError({
      code: '23514',
      message: 'new row for relation "resources" violates check constraint "resources_category_check"',
    }),
    true
  );
  assert.equal(
    isResourceCategoryCheckError({ code: '23514', message: 'violates resources_upload_mode_check' }),
    false
  );
  assert.deepEqual(getResourceCategoryFallbackCandidates('video', 'lecture_recording'), [
    'video_lesson',
    'lecture_note',
    'lecture_notes',
    'other_material',
    'past_paper',
  ]);
  assert.deepEqual(getResourceCategoryFallbackCandidates('file', 'textbook'), [
    'book',
    'lecture_note',
    'other_material',
    'past_paper',
  ]);
});

