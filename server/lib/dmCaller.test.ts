import test from 'node:test';
import assert from 'node:assert/strict';
import { issueAdminToken, verifyAdminToken } from './adminToken.ts';
import { pickPreferredAdminProfile, SYNTHETIC_ADMIN_PROFILE_ID } from './dmCaller.ts';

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
  assert.equal(
    pickPreferredAdminProfile([activeAdmin, syntheticAdmin], 'Admin')?.id,
    SYNTHETIC_ADMIN_PROFILE_ID
  );

  assert.equal(pickPreferredAdminProfile([suspendedFirst, studentRow], 'admin'), null);
});
