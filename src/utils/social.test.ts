import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateSocialPostForm,
  validateStudyGroupForm,
  validateSocialAttachment,
  orderDmParticipants,
  validateDmMessageBody,
  sanitizePeerDisplayName,
  FRIEND_REQUEST_DM_REQUIRED_MESSAGE,
  canMessageDirectoryPeer,
  isDmPeerAllowed,
  isPeerGateError,
  formatDmSendError,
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

test('DM gating requires accepted peer status without lecturer bypass and translates P0001 cleanly', () => {
  assert.equal(canMessageDirectoryPeer('accepted', false), true);
  assert.equal(canMessageDirectoryPeer('accepted', true), false);
  assert.equal(canMessageDirectoryPeer('none', false), false);
  assert.equal(canMessageDirectoryPeer('pending_sent', false), false);
  assert.equal(canMessageDirectoryPeer('pending_received', false), false);

  assert.equal(
    isDmPeerAllowed({ peerStatus: 'accepted', threadIsPeer: false, isBlocked: false }),
    true
  );
  assert.equal(
    isDmPeerAllowed({ peerStatus: 'pending_sent', threadIsPeer: true, isBlocked: false }),
    false
  );
  assert.equal(
    isDmPeerAllowed({ peerStatus: 'none', threadIsPeer: undefined, isBlocked: false }),
    false
  );
  assert.equal(
    isDmPeerAllowed({ peerStatus: undefined, threadIsPeer: true, isBlocked: false }),
    true
  );
  assert.equal(
    isDmPeerAllowed({ peerStatus: undefined, threadIsPeer: false, isBlocked: false }),
    false
  );
  assert.equal(
    isDmPeerAllowed({ peerStatus: 'accepted', threadIsPeer: true, isBlocked: true }),
    false
  );

  assert.equal(isPeerGateError({ code: 'P0001', message: 'raw db exception' }), true);
  assert.equal(isPeerGateError({ code: 'NOT_PEERS', status: 403 }), true);
  assert.equal(isPeerGateError({ message: 'are_peers check failed' }), true);
  assert.equal(isPeerGateError({ code: '500', message: 'Network timeout' }), false);

  assert.equal(
    formatDmSendError({ code: 'P0001', message: 'Cannot send DM unless accepted peers' }),
    FRIEND_REQUEST_DM_REQUIRED_MESSAGE
  );
  assert.equal(formatDmSendError(new Error('Rate limit hit')), 'Rate limit hit');

  // Admin can message any registered user whether peers or not
  assert.equal(canMessageDirectoryPeer('none', false, true), true);
  assert.equal(canMessageDirectoryPeer('none', true, true), true);
  assert.equal(
    isDmPeerAllowed({ peerStatus: 'none', threadIsPeer: false, isBlocked: false, isAdmin: true }),
    true
  );

  // Regular users can reply/message when the other participant is an Admin (unless blocked)
  assert.equal(canMessageDirectoryPeer('none', false, false, 'admin'), true);
  assert.equal(canMessageDirectoryPeer('none', true, false, 'admin'), false);
  assert.equal(
    isDmPeerAllowed({
      peerStatus: 'none',
      threadIsPeer: false,
      isBlocked: false,
      isAdmin: false,
      peerRole: 'admin',
    }),
    true
  );
  assert.equal(
    isDmPeerAllowed({
      peerStatus: 'none',
      threadIsPeer: false,
      isBlocked: true,
      isAdmin: false,
      peerRole: 'admin',
    }),
    false
  );
});

