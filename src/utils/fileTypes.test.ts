import test from 'node:test';
import assert from 'node:assert/strict';
import {
  derivePeerRelationshipStatus,
  filterDiscoverablePeerRows,
  formatStorageUploadError,
  isNonAdminDirectoryProfile,
  isRlsStorageError,
  isVideoUploadFile,
  normalizePeerDiscoveryQuery,
  normalizeStorageObjectPath,
  resolveBucketForHubType,
  resolveBucketForUpload,
  resolveUploadContentType,
} from './fileTypes.ts';

test('resolveUploadContentType maps .docx and .mp4 when browser omits MIME type', () => {
  assert.equal(
    resolveUploadContentType({ name: 'notes.docx', type: '' }),
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  );
  assert.equal(
    resolveUploadContentType({ name: 'lecture.MP4', type: 'application/octet-stream' }),
    'video/mp4'
  );
  assert.equal(
    resolveUploadContentType({ name: 'slides.pptx', type: null }),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  );
  assert.equal(
    resolveUploadContentType({ name: 'clip.webm', type: '' }),
    'video/webm'
  );
  assert.equal(
    resolveUploadContentType({ name: 'paper.pdf', type: 'application/pdf' }),
    'application/pdf'
  );
  assert.equal(
    resolveUploadContentType({ name: 'archive.bin', type: '' }),
    'application/octet-stream'
  );
});

test('formatStorageUploadError includes bucket name and error detail', () => {
  assert.equal(
    formatStorageUploadError('scholar-files', 'mime type not supported'),
    'Storage upload to "scholar-files" failed: mime type not supported'
  );
  assert.equal(
    formatStorageUploadError('social-hub-files', ''),
    'Storage upload to "social-hub-files" failed: Unknown storage error'
  );
});

test('isNonAdminDirectoryProfile excludes current user and admins, keeps students and lecturers', () => {
  assert.equal(isNonAdminDirectoryProfile({ id: 'me', role: 'student' }, 'me'), false);
  assert.equal(isNonAdminDirectoryProfile({ id: 'a1', role: 'admin' }, 'me'), false);
  assert.equal(isNonAdminDirectoryProfile({ id: 'a2', role: 'student', is_admin: true }, 'me'), false);
  assert.equal(isNonAdminDirectoryProfile({ id: 's1', role: 'student', is_admin: false }, 'me'), true);
  assert.equal(isNonAdminDirectoryProfile({ id: 'l1', role: 'lecturer' }, 'me'), true);
});

test('resolveBucketForHubType routes file uploads to scholar-files and video uploads to social-hub-files', () => {
  assert.equal(resolveBucketForHubType('file'), 'scholar-files');
  assert.equal(resolveBucketForHubType('video'), 'social-hub-files');
});

test('formatStorageUploadError includes bucket, path, contentType, and message when details are provided', () => {
  assert.equal(
    formatStorageUploadError('social-hub-files', 'bad mime', {
      path: 'videos/a.mp4',
      contentType: 'video/mp4',
    }),
    'Storage upload failed { bucket: "social-hub-files", path: "videos/a.mp4", contentType: "video/mp4", message: "bad mime" }'
  );
});

test('derivePeerRelationshipStatus returns none, pending_sent, pending_received, and accepted accurately', () => {
  const me = 'u-me';
  const target = 'u-peer';

  assert.equal(derivePeerRelationshipStatus([], me, target), 'none');
  assert.equal(
    derivePeerRelationshipStatus(
      [{ requester_id: me, recipient_id: target, status: 'declined' }],
      me,
      target
    ),
    'none'
  );
  assert.equal(
    derivePeerRelationshipStatus(
      [{ requester_id: me, recipient_id: target, status: 'pending' }],
      me,
      target
    ),
    'pending_sent'
  );
  assert.equal(
    derivePeerRelationshipStatus(
      [{ requester_id: target, recipient_id: me, status: 'pending' }],
      me,
      target
    ),
    'pending_received'
  );
  assert.equal(
    derivePeerRelationshipStatus(
      [{ requester_id: target, addressee_id: me, status: 'accepted' }],
      me,
      target
    ),
    'accepted'
  );
  assert.equal(
    derivePeerRelationshipStatus(
      [
        { requester_id: me, recipient_id: target, status: 'pending' },
        { requester_id: target, recipient_id: me, status: 'accepted' },
      ],
      me,
      target
    ),
    'accepted'
  );
  assert.equal(derivePeerRelationshipStatus([], me, me), 'none');
});

test('isRlsStorageError detects RLS violations and appends migration hint', () => {
  assert.equal(isRlsStorageError('new row violates row-level security policy'), true);
  assert.equal(isRlsStorageError('permission denied (42501)'), true);
  assert.equal(isRlsStorageError('mime type not supported'), false);

  const formatted = formatStorageUploadError(
    'scholar-files',
    'new row violates row-level security policy',
    { path: 'UNZA/CS101/file.pdf', contentType: 'application/pdf' }
  );
  assert.match(formatted, /scholar-files/);
  assert.match(formatted, /20261223010000_storage_buckets_and_rls\.sql/);
});

test('resolveUploadContentType normalizes canonical video extensions even when browser supplies non-canonical MIME types', () => {
  assert.equal(
    resolveUploadContentType({ name: 'lecture.mp4', type: 'video/x-mp4' }),
    'video/mp4'
  );
  assert.equal(
    resolveUploadContentType({ name: 'demo.webm', type: 'audio/webm' }),
    'video/webm'
  );
  assert.equal(
    resolveUploadContentType({ name: 'clip.MOV', type: 'video/mov' }),
    'video/quicktime'
  );
  assert.equal(
    resolveUploadContentType({ name: 'rec.m4v', type: 'application/octet-stream' }),
    'video/x-m4v'
  );
});

test('isVideoUploadFile and resolveBucketForUpload hard-route video files to social-hub-files', () => {
  assert.equal(isVideoUploadFile({ name: 'lesson.mp4', type: '' }), true);
  assert.equal(isVideoUploadFile({ name: 'lesson.webm', type: 'audio/webm' }), true);
  assert.equal(isVideoUploadFile({ name: 'lesson.mov', type: 'video/mov' }), true);
  assert.equal(isVideoUploadFile({ name: 'clip.bin', type: 'video/mp4' }), true);
  assert.equal(isVideoUploadFile({ name: 'notes.docx', type: '' }), false);

  assert.equal(resolveBucketForUpload('file', { name: 'lesson.mp4', type: 'video/mp4' }), 'social-hub-files');
  assert.equal(resolveBucketForUpload('file', { name: 'lesson.webm', type: '' }), 'social-hub-files');
  assert.equal(resolveBucketForUpload('file', { name: 'lesson.mov', type: 'video/mov' }), 'social-hub-files');
  assert.equal(resolveBucketForUpload('video', { name: 'lesson.mp4', type: '' }), 'social-hub-files');
  assert.equal(resolveBucketForUpload('file', { name: 'notes.pdf', type: 'application/pdf' }), 'scholar-files');
});

test('formatStorageUploadError includes statusCode when provided for 415 InvalidMimeType diagnostics', () => {
  assert.equal(
    formatStorageUploadError('social-hub-files', 'InvalidMimeType', {
      path: 'videos/lecture.mov',
      contentType: 'video/quicktime',
      statusCode: 415,
    }),
    'Storage upload failed { bucket: "social-hub-files", path: "videos/lecture.mov", contentType: "video/quicktime", statusCode: 415, message: "InvalidMimeType" }'
  );
});

test('normalizeStorageObjectPath collapses repeated slashes and strips leading/trailing slashes', () => {
  assert.equal(
    normalizeStorageObjectPath('OTHER//1798000000_video.mp4'),
    'OTHER/1798000000_video.mp4'
  );
  assert.equal(
    normalizeStorageObjectPath('/videos///OTHER\\clip.mp4/'),
    'videos/OTHER/clip.mp4'
  );
});

test('formatStorageUploadError includes project and error code alongside bucket, path, contentType, statusCode, and message', () => {
  assert.equal(
    formatStorageUploadError('social-hub-files', 'mime type video/mp4 is not supported', {
      project: 'vppnkktmckbnjehzpnbq.supabase.co',
      path: 'videos/OTHER/1798_demo.mp4',
      contentType: 'video/mp4',
      statusCode: 415,
      error: 'InvalidMimeType',
    }),
    'Storage upload failed { bucket: "social-hub-files", project: "vppnkktmckbnjehzpnbq.supabase.co", path: "videos/OTHER/1798_demo.mp4", contentType: "video/mp4", statusCode: 415, error: "InvalidMimeType", message: "mime type video/mp4 is not supported" }'
  );
});

test('normalizePeerDiscoveryQuery strips leading @ and whitespace', () => {
  assert.equal(normalizePeerDiscoveryQuery('  @@Alice  '), 'alice');
  assert.equal(normalizePeerDiscoveryQuery(''), '');
});

test('filterDiscoverablePeerRows keeps all non-admin users including null role and excludes connected or pending ids', () => {
  const rows = [
    { id: 'me', role: 'student', username: 'me', full_name: 'Current User' },
    { id: 'admin-1', role: 'admin', username: 'admin', full_name: 'Site Admin' },
    { id: 'admin-2', role: 'student', is_admin: true, username: 'mod', full_name: 'Hidden Admin' },
    { id: 'peer-1', role: 'student', username: 'accepted_peer', full_name: 'Accepted Peer' },
    { id: 'inc-1', role: 'student', username: 'incoming_user', full_name: 'Incoming Request' },
    { id: 'sent-1', role: 'student', username: 'sent_user', full_name: 'Sent Request' },
    { id: 'null-role', role: null, username: 'new_scholar', full_name: 'Chanda Mulenga', institution_name: 'UNZA' },
    { id: 'lect-1', role: 'lecturer', username: 'dr_banda', full_name: 'Dr. Banda', program_name: 'Computer Science' },
  ];
  const excluded = new Set(['peer-1', 'inc-1', 'sent-1']);

  assert.deepEqual(
    filterDiscoverablePeerRows(rows, 'me', excluded).map((r) => r.id),
    ['null-role', 'lect-1']
  );
  assert.deepEqual(
    filterDiscoverablePeerRows(rows, 'me', excluded, '@dr_banda').map((r) => r.id),
    ['lect-1']
  );
  assert.deepEqual(
    filterDiscoverablePeerRows(rows, 'me', excluded, 'unza').map((r) => r.id),
    ['null-role']
  );
  assert.deepEqual(
    filterDiscoverablePeerRows(rows, 'me', excluded, 'computer').map((r) => r.id),
    ['lect-1']
  );
});


