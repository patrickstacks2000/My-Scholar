import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanAttachmentFileName,
  extractAttachment,
  parseLegacyAttachment,
  resolveAttachmentKind,
  stripLegacyAttachmentText,
} from './chatAttachments';

const STORAGE_URL =
  'https://vppnkktmckbnjehzpnbq.supabase.co/storage/v1/object/public/social-hub-files/user-1/1756400000000-ab12cd34-notes.pdf';

test('extractAttachment prefers structured attachment fields', () => {
  const attachment = extractAttachment({
    body: 'Here is the file',
    attachment_url: STORAGE_URL,
    attachment_name: 'notes.pdf',
    attachment_type: 'application/pdf',
    attachment_size: 2048,
  });

  assert.ok(attachment);
  assert.equal(attachment.url, STORAGE_URL);
  assert.equal(attachment.name, 'notes.pdf');
  assert.equal(attachment.kind, 'file');
  assert.equal(attachment.size, 2048);
  assert.equal(attachment.text, 'Here is the file');
});

test('extractAttachment parses legacy [Attachment: name] url bodies and strips them', () => {
  const attachment = extractAttachment({
    body: `Sharing my summary\n[Attachment: chapter 3.pdf] ${STORAGE_URL}`,
  });

  assert.ok(attachment);
  assert.equal(attachment.url, STORAGE_URL);
  assert.equal(attachment.name, 'chapter 3.pdf');
  assert.equal(attachment.text, 'Sharing my summary');
});

test('extractAttachment keeps body text when only a legacy tag exists', () => {
  const attachment = extractAttachment({
    body: `[Attachment: voice-note.m4a] ${STORAGE_URL}`,
  });

  assert.ok(attachment);
  assert.equal(attachment.kind, 'audio');
  assert.equal(attachment.text, '');
});

test('extractAttachment returns null for messages without an attachment', () => {
  assert.equal(extractAttachment({ body: 'just talking' }), null);
  assert.equal(extractAttachment({ body: '' }), null);
  assert.equal(extractAttachment(null), null);
});

test('extractAttachment ignores unsafe attachment urls', () => {
  assert.equal(extractAttachment({ body: 'x', attachment_url: 'javascript:alert(1)' }), null);
});

test('extractAttachment never leaves a raw storage url in the text', () => {
  const attachment = extractAttachment({
    body: `Look ${STORAGE_URL}`,
    attachment_url: STORAGE_URL,
    attachment_name: 'notes.pdf',
  });

  assert.ok(attachment);
  assert.equal(attachment.text, 'Look');
});

test('cleanAttachmentFileName decodes names and drops upload prefixes', () => {
  assert.equal(
    cleanAttachmentFileName('1756400000000-ab12cd34-my_notes.pdf', STORAGE_URL),
    'my_notes.pdf'
  );
  assert.equal(
    cleanAttachmentFileName('ab12cd34-12345678-9abc-def0-1234-567890abcdef-lecture%20slides.pdf'),
    'lecture slides.pdf'
  );
  assert.equal(cleanAttachmentFileName(null, STORAGE_URL), 'notes.pdf');
  assert.equal(cleanAttachmentFileName(''), 'Attachment');
});

test('resolveAttachmentKind classifies images, audio and documents', () => {
  assert.equal(resolveAttachmentKind('image/jpeg', 'photo.jpg'), 'image');
  assert.equal(resolveAttachmentKind(null, 'photo.PNG'), 'image');
  assert.equal(resolveAttachmentKind('image/heic', 'photo.heic'), 'file');
  assert.equal(resolveAttachmentKind('audio/mpeg', 'note.mp3'), 'audio');
  assert.equal(resolveAttachmentKind(null, 'note.m4a'), 'audio');
  assert.equal(resolveAttachmentKind('video/mp4', 'clip.mp4'), 'file');
  assert.equal(resolveAttachmentKind('application/pdf', 'notes.pdf'), 'file');
});

test('legacy helpers tolerate plain text bodies', () => {
  assert.equal(parseLegacyAttachment('hello there'), null);
  assert.equal(stripLegacyAttachmentText('hello there'), 'hello there');
  assert.equal(stripLegacyAttachmentText(''), '');
});
