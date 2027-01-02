import test from 'node:test';
import assert from 'node:assert/strict';
import type { Request } from 'express';
import {
  deriveAdminSessionSecret,
  issueAdminToken,
  verifyAdminToken,
} from './adminToken.ts';
import {
  extractAuthHeaderFromHttpRequest,
  pickPreferredAdminProfile,
  resolveCallerFromAuthHeader,
  SYNTHETIC_ADMIN_PROFILE_ID,
} from './dmCaller.ts';

test('deriveAdminSessionSecret is deterministic across restarts when env secrets are configured', () => {
  const envA = {
    ADMIN_PASSWORD: 'test-admin-password',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-key-123',
  };
  const envB = {
    ADMIN_PASSWORD: 'test-admin-password',
    SUPABASE_SERVICE_ROLE_KEY: 'srv-key-123',
  };
  assert.equal(deriveAdminSessionSecret(envA), deriveAdminSessionSecret(envB));
  assert.notEqual(deriveAdminSessionSecret(envA), deriveAdminSessionSecret({ ADMIN_PASSWORD: 'other' }));
  assert.equal(deriveAdminSessionSecret({ ADMIN_SESSION_SECRET: 'explicit-secret' }), 'explicit-secret');
});

test('issueAdminToken and verifyAdminToken verify valid HMAC bearer tokens and reject invalid ones', () => {
  const token = issueAdminToken('Admin');
  const verified = verifyAdminToken(`Bearer ${token}`);
  assert.equal(verified.valid, true);
  assert.equal(verified.username, 'Admin');

  assert.equal(verifyAdminToken(undefined).valid, false);
  assert.equal(verifyAdminToken('Bearer invalid.token').valid, false);
  assert.equal(verifyAdminToken(`Bearer ${token}x`).valid, false);
  // 3-part Supabase JWT shapes are never accepted as Admin Portal HMAC tokens
  assert.equal(verifyAdminToken('Bearer a.b.c').valid, false);
});

test('extractAuthHeaderFromHttpRequest reads Authorization header or auth cookies cleanly', () => {
  assert.equal(
    extractAuthHeaderFromHttpRequest({
      headers: { authorization: 'Bearer abc.def' },
    } as unknown as Request),
    'Bearer abc.def'
  );
  assert.equal(
    extractAuthHeaderFromHttpRequest({
      headers: { cookie: 'foo=bar; myscholar_admin_token=tok1.sig2' },
    } as unknown as Request),
    'Bearer tok1.sig2'
  );
  assert.equal(
    extractAuthHeaderFromHttpRequest({ headers: {} } as unknown as Request),
    undefined
  );
});

test('resolveCallerFromAuthHeader always returns valid admin identity for valid Admin Portal token', async () => {
  const token = issueAdminToken('Admin');
  const identity = await resolveCallerFromAuthHeader(`Bearer ${token}`);
  assert.ok(identity, 'Valid Admin Portal token must never return null');
  assert.equal(identity?.isAdmin, true);
  assert.equal(identity?.viaAdminPortal, true);
  assert.equal(identity?.role, 'admin');
  assert.ok(identity?.userId);
});

test('pickPreferredAdminProfile selects active non-suspended admin profiles deterministically', () => {
  const suspendedFirst = {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'admin',
    role: 'admin',
    is_suspended: true,
    created_at: '2026-01-01T00:00:00.000Z',
  };
  const activeAdmin = {
    id: '22222222-2222-4222-8222-222222222222',
    username: 'patrick_admin',
    role: 'admin',
    is_suspended: false,
    created_at: '2026-02-01T00:00:00.000Z',
  };
  const studentRow = {
    id: '33333333-3333-4333-8333-333333333333',
    username: 'student1',
    role: 'student',
    is_suspended: false,
    created_at: '2026-01-15T00:00:00.000Z',
  };

  assert.equal(
    pickPreferredAdminProfile([suspendedFirst, studentRow, activeAdmin], 'admin')?.id,
    activeAdmin.id
  );

  const syntheticAdmin = {
    id: SYNTHETIC_ADMIN_PROFILE_ID,
    username: 'Admin',
    role: 'admin',
    is_suspended: false,
    created_at: '2026-03-01T00:00:00.000Z',
  };
  // Real active admin profiles must take precedence over the synthetic fallback UUID
  assert.equal(
    pickPreferredAdminProfile([activeAdmin, syntheticAdmin], 'Admin')?.id,
    activeAdmin.id
  );
  // Synthetic fallback is still selected when no real active admin profile exists
  assert.equal(
    pickPreferredAdminProfile([suspendedFirst, studentRow, syntheticAdmin], 'Admin')?.id,
    SYNTHETIC_ADMIN_PROFILE_ID
  );

  assert.equal(pickPreferredAdminProfile([suspendedFirst, studentRow], 'admin'), null);
});

