import assert from 'node:assert/strict';
import test from 'node:test';
import {
  redactTelemetrySecrets,
  sanitizePushSubscriptionInput,
  sanitizeTelemetryPayload,
} from './notificationsHelper.ts';
import { parseBrevoSender } from './paymentReceiptService.ts';

test('redactTelemetrySecrets strips Bearer tokens, JWTs, and API key prefixes', () => {
  const dirty =
    'Authorization: Bearer abcdef.12345_token and jwt eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.signature123 and AIzaSyA1234567890abcd';
  const cleaned = redactTelemetrySecrets(dirty);
  assert.equal(cleaned.includes('abcdef.12345_token'), false);
  assert.equal(cleaned.includes('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'), false);
  assert.equal(cleaned.includes('AIzaSyA1234567890abcd'), false);
  assert.match(cleaned, /Bearer \[REDACTED\]/);
  assert.match(cleaned, /\[REDACTED_JWT\]/);
  assert.match(cleaned, /\[REDACTED_KEY\]/);
});

test('sanitizeTelemetryPayload accepts valid events and ignores secret metadata keys', () => {
  const bad = sanitizeTelemetryPayload({ eventType: 'unknown_kind' });
  assert.equal(bad, null);

  const valid = sanitizeTelemetryPayload({
    eventType: 'latency',
    route: '/api/files',
    message: 'Bearer secret123 timed out',
    latencyMs: 2450.4,
    statusCode: 504,
    metadata: {
      hub: 'file',
      authorization: 'Bearer should_drop',
      accessToken: 'drop_me',
    },
  });
  assert.ok(valid);
  assert.equal(valid.eventType, 'latency');
  assert.equal(valid.latencyMs, 2450);
  assert.equal(valid.statusCode, 504);
  assert.equal(valid.metadata.hub, 'file');
  assert.equal('authorization' in valid.metadata, false);
  assert.equal('accessToken' in valid.metadata, false);
});

test('sanitizePushSubscriptionInput validates HTTPS Web Push endpoints and FCM tokens', () => {
  const httpRejected = sanitizePushSubscriptionInput({
    subscription: { endpoint: 'http://insecure.example/push' },
  });
  assert.equal(httpRejected, null);

  const webPush = sanitizePushSubscriptionInput({
    subscription: {
      endpoint: 'https://fcm.googleapis.com/fcm/send/sample-sub',
      keys: { p256dh: 'p256-key', auth: 'auth-key' },
    },
    platform: 'twa',
  });
  assert.ok(webPush);
  assert.equal(webPush.platform, 'twa');
  assert.equal(webPush.p256dh, 'p256-key');
  assert.equal(webPush.auth, 'auth-key');

  const fcmOnly = sanitizePushSubscriptionInput({
    fcmToken: 'android-fcm-device-token-123',
    platform: 'android',
  });
  assert.ok(fcmOnly);
  assert.equal(fcmOnly.endpoint, 'fcm://android-fcm-device-token-123');
  assert.equal(fcmOnly.fcmToken, 'android-fcm-device-token-123');
});

test('parseBrevoSender handles plain emails and Display Name <email> headers', () => {
  assert.deepEqual(parseBrevoSender('receipts@myscholar.app', 'My Scholar'), {
    name: 'My Scholar',
    email: 'receipts@myscholar.app',
  });
  assert.deepEqual(parseBrevoSender('My Scholar Receipts <billing@myscholar.app>', 'Fallback'), {
    name: 'My Scholar Receipts',
    email: 'billing@myscholar.app',
  });
});

