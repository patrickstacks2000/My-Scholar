import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SHORT_COURSE_ITEM_KEY,
  DEFAULT_SUBSCRIPTION_ITEM_KEY,
  LIVE_PRODUCTION_REF,
  assertNotProductionUrl,
  assertStagingEnvSafe,
  buildLoadFlowPlan,
  calculatePercentile,
  summarizeLoadMetrics,
} from './staging-load-test.ts';
import { sanitizeTelemetryPayload } from '../server/lib/notificationsHelper.ts';

test('staging load test refuses live production Supabase URL immediately', () => {
  assert.throws(
    () => assertNotProductionUrl(`https://${LIVE_PRODUCTION_REF}`),
    /SAFETY BLOCK/
  );
  assert.throws(
    () =>
      assertStagingEnvSafe({
        STAGING_SUPABASE_URL: 'https://staging-proj.supabase.co',
        EDGE_FUNCTION_URL: `https://${LIVE_PRODUCTION_REF}/functions/v1/send-payment-receipt`,
      }),
    /SAFETY BLOCK/
  );
  assert.doesNotThrow(() =>
    assertStagingEnvSafe({
      STAGING_SUPABASE_URL: 'https://staging-proj.supabase.co',
      EDGE_FUNCTION_URL: 'https://staging-proj.supabase.co/functions/v1/send-payment-receipt',
    })
  );
});

test('staging load plan covers 1000 flows with short_course and ZMW 30 subscription mix', () => {
  const plan = buildLoadFlowPlan(1000);
  assert.equal(plan.length, 1000);
  assert.equal(plan[0].itemKey, DEFAULT_SUBSCRIPTION_ITEM_KEY);
  assert.equal(plan[0].amountZmw, 30);
  assert.equal(plan[1].itemKey, DEFAULT_SHORT_COURSE_ITEM_KEY);
  assert.equal(plan[1].shortCourseId, 'a0ed7345-53c8-412a-a012-1522c6ceb05f');
});

test('calculatePercentile and summarizeLoadMetrics compute accurate p95 and gate counts', () => {
  const samples = Array.from({ length: 100 }, (_, i) => i + 1);
  assert.equal(calculatePercentile(samples, 50), 50);
  assert.equal(calculatePercentile(samples, 95), 95);

  const summary = summarizeLoadMetrics({
    latenciesMs: samples,
    totalFlows: 1000,
    succeededFlows: 1000,
    failedFlows: 0,
    duplicateReplayTotal: 50,
    duplicateReplayMatchedFlag: 50,
    duplicateEmailDeliveriesCount: 0,
    entitlementChecksTotal: 1000,
    entitlementChecksMatched: 1000,
    unauthorizedRequestsTotal: 3,
    unauthorizedRequestsRejected: 3,
    rlsChecksPassed: true,
  });

  assert.equal(summary.errorRatePct, 0);
  assert.equal(summary.duplicateEmailDeliveriesCount, 0);
  assert.equal(summary.entitlementGrantAccuracyPct, 100);
  assert.equal(summary.rlsChecksPassed, true);
});

test('sanitizeTelemetryPayload preserves payment_id and item_key correlation metadata while stripping real secret keys', () => {
  const sanitized = sanitizeTelemetryPayload({
    eventType: 'error',
    route: '/payments/checkout',
    message: 'Payment verification error',
    metadata: {
      payment_id: '550e8400-e29b-41d4-a716-446655440000',
      item_key: 'short_course:a0ed7345-53c8-412a-a012-1522c6ceb05f',
      api_key: 'should-be-dropped',
      secret: 'should-be-dropped',
    },
  });
  assert.ok(sanitized);
  assert.equal(sanitized.metadata.payment_id, '550e8400-e29b-41d4-a716-446655440000');
  assert.equal(
    sanitized.metadata.item_key,
    'short_course:a0ed7345-53c8-412a-a012-1522c6ceb05f'
  );
  assert.equal(sanitized.metadata.api_key, undefined);
  assert.equal(sanitized.metadata.secret, undefined);
});

test('public/.well-known/assetlinks.json binds com.myscholar.app with valid SHA-256 format', () => {
  const raw = fs.readFileSync(
    path.resolve(process.cwd(), 'public/.well-known/assetlinks.json'),
    'utf8'
  );
  const parsed = JSON.parse(raw) as Array<{
    relation: string[];
    target: { namespace: string; package_name: string; sha256_cert_fingerprints: string[] };
  }>;
  assert.ok(Array.isArray(parsed) && parsed.length >= 1);
  assert.equal(parsed[0].target.namespace, 'android_app');
  assert.equal(parsed[0].target.package_name, 'com.myscholar.app');
  assert.ok(
    /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/.test(parsed[0].target.sha256_cert_fingerprints[0])
  );
});
