import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BREVO_API_ENDPOINT,
  BREVO_REPLY_TO,
  SUPPORT_CONTACT_EMAIL,
  dispatchBrevoTransactionalEmail,
  parseBrevoSender,
} from './brevoEmailService.ts';

test('BREVO_REPLY_TO points to Axiom Youth Foundation / My Scholar support email', () => {
  assert.equal(SUPPORT_CONTACT_EMAIL, 'myscholarsupport@axiomtech.run.place');
  assert.equal(BREVO_REPLY_TO.email, 'myscholarsupport@axiomtech.run.place');
  assert.equal(BREVO_REPLY_TO.name, 'Axiom Youth Foundation / My Scholar');
});

test('parseBrevoSender handles display-name angle format and plain email format', () => {
  assert.deepEqual(parseBrevoSender('My Scholar <noreply@myscholar.zm>'), {
    name: 'My Scholar',
    email: 'noreply@myscholar.zm',
  });
  assert.deepEqual(parseBrevoSender('billing@myscholar.zm', 'My Scholar Billing'), {
    name: 'My Scholar Billing',
    email: 'billing@myscholar.zm',
  });
});

test('dispatchBrevoTransactionalEmail rejects missing API key or invalid email safely', async () => {
  const prevKey = process.env.BREVO_API_KEY;
  try {
    process.env.BREVO_API_KEY = '';
    const noKeyRes = await dispatchBrevoTransactionalEmail({
      emailType: 'payment_receipt',
      dedupeKey: 'payment_receipt:test-1',
      toEmail: 'scholar@example.com',
      subject: 'Test',
      htmlContent: '<p>Test</p>',
      textContent: 'Test',
    });
    assert.equal(noKeyRes.attempted, false);
    assert.equal(noKeyRes.sent, false);

    process.env.BREVO_API_KEY = 'unit-test-placeholder-secret';
    const badEmailRes = await dispatchBrevoTransactionalEmail({
      emailType: 'payment_receipt',
      dedupeKey: 'payment_receipt:test-2',
      toEmail: 'invalid-email',
      subject: 'Test',
      htmlContent: '<p>Test</p>',
      textContent: 'Test',
    });
    assert.equal(badEmailRes.attempted, false);
    assert.equal(badEmailRes.error, 'missing_recipient_email');
  } finally {
    if (prevKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevKey;
  }
});

test('dispatchBrevoTransactionalEmail posts expected Brevo v3 payload with api-key header and replyTo', async () => {
  const prevKey = process.env.BREVO_API_KEY;
  const prevFrom = process.env.BREVO_FROM_EMAIL;
  try {
    process.env.BREVO_API_KEY = 'unit-test-placeholder-secret';
    process.env.BREVO_FROM_EMAIL = 'My Scholar <noreply@myscholar.test>';

    let capturedUrl = '';
    let capturedHeaders: Record<string, string> = {};
    let capturedBody: Record<string, unknown> = {};

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ messageId: '<msg-123@brevo.test>' }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const res = await dispatchBrevoTransactionalEmail(
      {
        emailType: 'payment_receipt',
        dedupeKey: 'payment_receipt:mock-uuid',
        toEmail: 'student@example.com',
        toName: 'Chanda',
        subject: 'Receipt',
        htmlContent: '<p>Receipt</p>',
        textContent: 'Receipt',
      },
      mockFetch
    );

    assert.equal(capturedUrl, BREVO_API_ENDPOINT);
    assert.equal(capturedHeaders['api-key'], 'unit-test-placeholder-secret');
    assert.deepEqual(capturedBody.replyTo, BREVO_REPLY_TO);
    assert.deepEqual(capturedBody.sender, { name: 'My Scholar', email: 'noreply@myscholar.test' });
    assert.equal(res.attempted, true);
    assert.equal(res.sent, true);
    assert.equal(res.providerMessageId, '<msg-123@brevo.test>');
  } finally {
    if (prevKey === undefined) delete process.env.BREVO_API_KEY;
    else process.env.BREVO_API_KEY = prevKey;
    if (prevFrom === undefined) delete process.env.BREVO_FROM_EMAIL;
    else process.env.BREVO_FROM_EMAIL = prevFrom;
  }
});
