import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSocialPostForm,
  validateStudyGroupForm,
  validateSocialAttachment,
  orderDmParticipants,
  validateDmMessageBody,
  sanitizePeerDisplayName,
} from './social';

test('validateSocialPostForm enforces valid body, URL security, and lecturer promo permissions', () => {
  // Student trying lecturer promo
  assert.notEqual(
    validateSocialPostForm({
      body: 'Check out my class',
      postType: 'lecturer_promo',
      userRole: 'student',
    }),
    null
  );

  // Verified lecturer publishing promo
  assert.equal(
    validateSocialPostForm({
      body: 'Advanced Econometrics Review Session',
      postType: 'lecturer_promo',
      userRole: 'lecturer',
      lecturerVerified: true,
      verificationStatus: 'approved',
    }),
    null
  );

  // Invalid shared URL
  assert.notEqual(
    validateSocialPostForm({
      body: 'Study notes link',
      postType: 'shared_link',
      sharedUrl: 'javascript:alert(1)',
      userRole: 'student',
    }),
    null
  );

  // Valid discussion post
  assert.equal(
    validateSocialPostForm({
      body: 'Can anyone explain Lagrange multipliers for EC201?',
      postType: 'discussion',
      userRole: 'student',
    }),
    null
  );
});

test('validateStudyGroupForm validates group name and description', () => {
  assert.notEqual(validateStudyGroupForm({ name: '', description: 'short' }), null);
  assert.equal(
    validateStudyGroupForm({
      name: 'UNZA Macro Squad',
      courseCode: 'EC201',
      description: 'Preparing for EC201 midterm exam together every Thursday.',
    }),
    null
  );
});

test('validateSocialAttachment enforces size and type limits', () => {
  const validFile = new File(['dummy content'], 'notes.pdf', { type: 'application/pdf' });
  assert.equal(validateSocialAttachment(validFile).ok, true);

  const oversizedFile = new File([new ArrayBuffer(11 * 1024 * 1024)], 'huge.pdf', {
    type: 'application/pdf',
  });
  const res = validateSocialAttachment(oversizedFile);
  assert.equal(res.ok, false);
  assert.match(res.error ?? '', /10 MB limit/);

  const invalidTypeFile = new File(['malicious'], 'script.exe', { type: 'application/x-msdownload' });
  const res2 = validateSocialAttachment(invalidTypeFile);
  assert.equal(res2.ok, false);
  assert.match(res2.error ?? '', /Unsupported file format/);
});

test('orderDmParticipants, validateDmMessageBody, and sanitizePeerDisplayName work correctly', () => {
  const [a, b] = orderDmParticipants('user-z', 'user-a');
  assert.equal(a, 'user-a');
  assert.equal(b, 'user-z');

  const [c, d] = orderDmParticipants('user-1', 'user-2');
  assert.equal(c, 'user-1');
  assert.equal(d, 'user-2');

  assert.equal(validateDmMessageBody('').valid, false);
  assert.equal(validateDmMessageBody('   ').valid, false);
  assert.equal(validateDmMessageBody('Hello, can we review EC201 questions?').valid, true);
  assert.equal(validateDmMessageBody('a'.repeat(2001)).valid, false);

  assert.equal(sanitizePeerDisplayName({ full_name: 'John Banda', username: 'jbanda' }), 'John Banda');
  assert.equal(sanitizePeerDisplayName({ full_name: null, username: 'mwila' }), 'mwila');
  assert.equal(sanitizePeerDisplayName(undefined), 'Scholar');
});

