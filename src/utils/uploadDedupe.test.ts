import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findDuplicateUploadMatch,
  normalizeCourseCodeForDedupe,
  normalizeFileNameForDedupe,
  normalizeUrlForDedupe,
} from './uploadDedupe';

test('upload deduplication normalizers standardize filenames, course codes, and URLs', () => {
  assert.equal(normalizeCourseCodeForDedupe(' ec 201 '), 'EC201');
  assert.equal(
    normalizeFileNameForDedupe('1760000000000_Macroeconomics Notes 2025.PDF'),
    'macroeconomics_notes_2025.pdf'
  );
  assert.equal(
    normalizeUrlForDedupe('https://www.unza.zm/papers/ec201/?b=2&a=1'),
    'https://unza.zm/papers/ec201?a=1&b=2'
  );
});

test('findDuplicateUploadMatch blocks duplicate URLs and duplicate file name + course code, while allowing rejected or distinct course uploads', () => {
  const existing = [
    {
      id: 'res-1',
      title: 'EC201 2025 Midterm Paper',
      course_code: 'EC201',
      approval_status: 'approved' as const,
      media_url: 'https://unza.zm/ec201_midterm.pdf',
      attachments_json: [
        {
          name: 'EC201 Midterm.pdf',
          url: 'https://storage.example/1730000000000_EC201_Midterm.pdf',
          type: 'application/pdf',
          size_bytes: 2048,
        },
      ],
    },
    {
      id: 'res-rejected',
      title: 'Old Rejected Upload',
      course_code: 'CS110',
      approval_status: 'rejected' as const,
      external_url: 'https://example.org/rejected.pdf',
      attachments_json: [],
    },
  ];

  // Duplicate external URL blocked
  const urlDup = findDuplicateUploadMatch(
    {
      courseCode: 'EC202',
      urls: ['https://www.unza.zm/ec201_midterm.pdf'],
    },
    existing
  );
  assert.equal(urlDup?.reason, 'duplicate_url');
  assert.equal(urlDup?.matchedResourceId, 'res-1');

  // Duplicate filename + course code blocked
  const fileDup = findDuplicateUploadMatch(
    {
      courseCode: 'ec 201',
      fileNames: ['EC201 Midterm.pdf'],
    },
    existing
  );
  assert.equal(fileDup?.reason, 'duplicate_file_course');

  // Same filename in a DIFFERENT course code is allowed
  const diffCourse = findDuplicateUploadMatch(
    {
      courseCode: 'EC305',
      fileNames: ['EC201 Midterm.pdf'],
    },
    existing
  );
  assert.equal(diffCourse, null);

  // Rejected item URL does not block fresh resubmission
  const rejectedResubmit = findDuplicateUploadMatch(
    {
      courseCode: 'CS110',
      urls: ['https://example.org/rejected.pdf'],
    },
    existing
  );
  assert.equal(rejectedResubmit, null);
});
