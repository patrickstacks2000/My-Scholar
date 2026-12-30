import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildScheduledEmailHtml,
  convertCatLocalToUtcIso,
  escapeHtml,
  isValidEmailAddress,
} from './emailScheduler.ts';

test('escapeHtml neutralizes HTML injection characters', () => {
  const input = `<script>alert("xss")</script> & 'test'`;
  const escaped = escapeHtml(input);
  assert.equal(escaped.includes('<script>'), false);
  assert.equal(escaped.includes('&lt;script&gt;'), true);
  assert.equal(escaped.includes('&quot;xss&quot;'), true);
  assert.equal(escaped.includes('&#39;test&#39;'), true);
  assert.equal(escaped.includes('&amp;'), true);
});

test('convertCatLocalToUtcIso converts CAT (UTC+2) to UTC ISO correctly', () => {
  assert.equal(convertCatLocalToUtcIso('2027-01-15', '14:30'), '2027-01-15T12:30:00.000Z');
  assert.equal(convertCatLocalToUtcIso('2027-01-15', '01:00'), '2027-01-14T23:00:00.000Z');
  assert.equal(convertCatLocalToUtcIso('invalid', '12:00'), null);
  assert.equal(convertCatLocalToUtcIso('2027-01-15', '99'), null);
});

test('buildScheduledEmailHtml escapes subject, name, and body text', () => {
  const html = buildScheduledEmailHtml({
    subject: '<b>Urgent</b> Notice',
    bodyText: 'Line 1\n<img src=x onerror=alert(1)>',
    recipientName: 'Chanda & Co',
  });
  assert.equal(html.includes('<b>Urgent</b>'), false);
  assert.equal(html.includes('<img src=x'), false);
  assert.equal(html.includes('Chanda &amp; Co'), true);
  assert.equal(html.includes('Line 1<br />'), true);
  assert.equal(html.includes('myscholarsupport@axiomtech.run.place'), true);
});

test('isValidEmailAddress validates basic emails cleanly', () => {
  assert.equal(isValidEmailAddress('student@unza.zm'), true);
  assert.equal(isValidEmailAddress('bad-email'), false);
  assert.equal(isValidEmailAddress(''), false);
});
