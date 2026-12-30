import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAuthAndDeepLinkUrl } from './deepLinkAuth.ts';
import { classifyPaymentReceiptState } from './subscription.ts';
import { isHeicOrHeifFile, resolveImageUploadContentType } from './imageUpload.ts';
import {
  buildPaymentReceiptSummary,
  isPaymentSettledForReceipt,
} from './paymentReceipt.ts';
import { AVATAR_ACCEPT_STRING } from '../components/avatar/types.ts';

test('parseAuthAndDeepLinkUrl routes PKCE magic-link ?code= away from ResetPasswordView', () => {
  const parsed = parseAuthAndDeepLinkUrl('https://myscholar.app/?code=abc-123-pkce&section=files');
  assert.equal(parsed.isPasswordRecovery, false);
  assert.equal(parsed.pkceCode, 'abc-123-pkce');
  assert.equal(parsed.targetSection, 'files');
  assert.equal(parsed.cleanPath, '/?section=files');
});

test('parseAuthAndDeepLinkUrl detects genuine recovery callbacks by path or type=recovery', () => {
  const byHash = parseAuthAndDeepLinkUrl('https://myscholar.app/#access_token=tok&type=recovery');
  assert.equal(byHash.isPasswordRecovery, true);
  assert.equal(byHash.authType, 'recovery');
  assert.equal(byHash.hasAuthHashToken, true);

  const byPath = parseAuthAndDeepLinkUrl('https://myscholar.app/reset-password?code=rec1');
  assert.equal(byPath.isPasswordRecovery, true);
  assert.equal(byPath.pkceCode, 'rec1');
  assert.equal(byPath.cleanPath, '/');
});

test('parseAuthAndDeepLinkUrl extracts payment return URL params cleanly', () => {
  const parsed = parseAuthAndDeepLinkUrl(
    'https://myscholar.app/payments?payment_status=verified&payment_ref=MS-ZMW30-991'
  );
  assert.equal(parsed.targetSection, 'payments');
  assert.equal(parsed.paymentReturnStatus, 'verified');
  assert.equal(parsed.paymentReturnRef, 'MS-ZMW30-991');
  assert.equal(parsed.cleanPath, '/payments');
});

test('classifyPaymentReceiptState handles pending, verified, expired, revoked, and audit notes', () => {
  const now = Date.parse('2026-12-28T12:00:00Z');

  const pending = classifyPaymentReceiptState({ status: 'pending', verification_status: 'pending_verification' }, now);
  assert.equal(pending.state, 'pending');

  const revoked = classifyPaymentReceiptState(
    {
      status: 'revoked',
      verification_status: 'revoked',
      admin_notes: 'Duplicate SMS reference',
    },
    now
  );
  assert.equal(revoked.state, 'revoked');
  assert.equal(revoked.auditNote, 'Duplicate SMS reference');

  const expiredByTimestamp = classifyPaymentReceiptState(
    {
      status: 'completed',
      verification_status: 'verified',
      expires_at: '2026-12-01T00:00:00Z',
    },
    now
  );
  assert.equal(expiredByTimestamp.state, 'expired');

  const expiredSubscriptionFallback = classifyPaymentReceiptState(
    {
      status: 'completed',
      verification_status: 'verified',
      payment_category: 'subscription',
      verified_at: '2026-11-01T00:00:00Z',
      expires_at: null,
    },
    now
  );
  assert.equal(expiredSubscriptionFallback.state, 'expired');

  const activeSub = classifyPaymentReceiptState(
    {
      status: 'completed',
      verification_status: 'verified',
      payment_category: 'subscription',
      expires_at: '2027-01-20T00:00:00Z',
      metadata: { admin_audit_note: 'Airtel Money SMS verified' },
    },
    now
  );
  assert.equal(activeSub.state, 'verified');
  assert.equal(activeSub.auditNote, 'Airtel Money SMS verified');

  const stackedSub = classifyPaymentReceiptState(
    {
      status: 'approved',
      verification_status: 'verified',
      payment_category: 'subscription',
      verified_at: '2026-11-01T00:00:00Z',
      entitlement_expires_at: '2027-01-15T00:00:00Z',
    },
    now
  );
  assert.equal(stackedSub.state, 'verified');
});

test('imageUpload helpers detect HEIC/HEIF and resolve fallback MIME types', () => {
  assert.equal(isHeicOrHeifFile({ name: 'IMG_2041.HEIC', type: '' }), true);
  assert.equal(isHeicOrHeifFile({ name: 'scan.heif', type: 'image/heif' }), true);
  assert.equal(isHeicOrHeifFile({ name: 'avatar.jpg', type: 'image/jpeg' }), false);

  assert.equal(
    resolveImageUploadContentType({ name: 'IMG_2041.HEIC', type: 'application/octet-stream' }),
    'image/heic'
  );
  assert.equal(resolveImageUploadContentType({ name: 'id_scan.heif', type: '' }), 'image/heif');
  assert.match(AVATAR_ACCEPT_STRING, /\.heic/i);
  assert.match(AVATAR_ACCEPT_STRING, /\.heif/i);
});

test('paymentReceipt allows receipt emission only on settled payments and never on pending/revoked', () => {
  assert.equal(
    isPaymentSettledForReceipt({ status: 'pending', verification_status: 'pending_verification' }),
    false
  );
  assert.equal(
    isPaymentSettledForReceipt({ status: 'rejected', verification_status: 'rejected' }),
    false
  );
  assert.equal(
    isPaymentSettledForReceipt({ status: 'refunded', verification_status: 'verified' }),
    false
  );
  assert.equal(
    isPaymentSettledForReceipt({ status: 'approved', verification_status: 'verified' }),
    true
  );
  assert.equal(
    isPaymentSettledForReceipt({ status: 'completed', verification_status: 'verified' }),
    true
  );
});

test('buildPaymentReceiptSummary renders 30 days / stacked expiry and item IDs accurately', () => {
  const stackedReceipt = buildPaymentReceiptSummary({
    id: 'pay-sub-1',
    item_type: 'subscription',
    item_key: 'monthly',
    amount_zmw: 30,
    payment_reference: 'AIRTEL-SUB-001',
    status: 'approved',
    verification_status: 'verified',
    verified_at: '2026-12-28T08:00:00Z',
    entitlement_expires_at: '2027-02-11T08:00:00Z',
    receipt_sent_at: '2026-12-28T08:00:05Z',
    receipt_provider_id: 're_abc123',
  });
  assert.equal(stackedReceipt.isSettled, true);
  assert.equal(stackedReceipt.isStackedExpiry, true);
  assert.equal(stackedReceipt.isReceiptSent, true);
  assert.match(stackedReceipt.accessSummary, /30 days added/);
  assert.match(stackedReceipt.accessSummary, /stacked expiry/);

  const courseReceipt = buildPaymentReceiptSummary({
    id: 'pay-course-1',
    item_type: 'short_course',
    item_key: 'sc-zambia-tax-101',
    amount_zmw: 150,
    payment_reference: 'AIRTEL-SC-778',
    status: 'completed',
    verification_status: 'verified',
  });
  assert.equal(courseReceipt.itemType, 'short_course');
  assert.equal(courseReceipt.itemKey, 'sc-zambia-tax-101');
  assert.match(courseReceipt.accessSummary, /Short Course ID: sc-zambia-tax-101/);
  assert.ok(
    courseReceipt.summaryRows.some(
      (r) => r.label === 'Purchased Item ID' && r.value === 'sc-zambia-tax-101'
    )
  );

  const paperReceipt = buildPaymentReceiptSummary({
    id: 'pay-paper-1',
    payment_category: 'paid_material',
    resource_id: 'paper-cpa-2025-dec',
    amount_zmw: 25,
    reference_code: 'AIRTEL-PAP-902',
    status: 'approved',
    verification_status: 'verified',
  });
  assert.equal(paperReceipt.itemType, 'paid_material');
  assert.equal(paperReceipt.itemKey, 'paper-cpa-2025-dec');
  assert.match(paperReceipt.accessSummary, /Paper \/ Material ID: paper-cpa-2025-dec/);
});

