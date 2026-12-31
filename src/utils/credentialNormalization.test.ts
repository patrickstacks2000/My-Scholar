import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatAuthProviderLabel,
  getAuthRedirectUrl,
  isValidE164Phone,
  mapAuthErrorToUserMessage,
  NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE,
  normalizeEmail,
  normalizePhoneToE164,
  validateNormalizedPhoneInput,
} from './credentialNormalization.ts';

describe('credentialNormalization', () => {
  it('normalizes emails with trim and lowercase', () => {
    assert.equal(normalizeEmail('  Mwamba.Chanda@UNZA.ZM  '), 'mwamba.chanda@unza.zm');
    assert.equal(normalizeEmail(''), '');
    assert.equal(normalizeEmail(null), '');
  });

  it('normalizes Zambian local numbers and international phones to E.164', () => {
    assert.equal(normalizePhoneToE164('0971234567'), '+260971234567');
    assert.equal(normalizePhoneToE164('077 123 4567'), '+260771234567');
    assert.equal(normalizePhoneToE164('095-123-4567'), '+260951234567');
    assert.equal(normalizePhoneToE164('971234567'), '+260971234567');
    assert.equal(normalizePhoneToE164('761234567'), '+260761234567');
    assert.equal(normalizePhoneToE164('260971234567'), '+260971234567');
    assert.equal(normalizePhoneToE164('+260 97 123 4567'), '+260971234567');
    assert.equal(normalizePhoneToE164('00260971234567'), '+260971234567');
    assert.equal(normalizePhoneToE164('+44 7700 900123'), '+447700900123');
    assert.equal(normalizePhoneToE164('0211234567'), '+260211234567');
    assert.equal(normalizePhoneToE164('123'), '');
    assert.equal(normalizePhoneToE164('abc'), '');
  });

  it('validates normalized E.164 phones properly', () => {
    assert.equal(isValidE164Phone('+260971234567'), true);
    assert.equal(isValidE164Phone('0971234567'), false);
    assert.equal(validateNormalizedPhoneInput('0971234567', { required: true }).normalized, '+260971234567');
    assert.equal(validateNormalizedPhoneInput('', { required: true }).valid, false);
    assert.equal(validateNormalizedPhoneInput('', { required: false }).valid, true);
    assert.equal(validateNormalizedPhoneInput('12345', { required: true }).valid, false);
  });

  it('returns consistent non-enumerating auth messages and redirect URLs', () => {
    assert.equal(
      mapAuthErrorToUserMessage('User already registered', 'signup'),
      NON_ENUMERATING_SIGNUP_COLLISION_MESSAGE
    );
    assert.equal(
      mapAuthErrorToUserMessage('Invalid login credentials', 'signin'),
      'Incorrect email/username or password. Double-check your details or reset your password.'
    );
    assert.equal(getAuthRedirectUrl('/reset-password'), 'https://my-scholar.fly.dev/reset-password');
    assert.equal(formatAuthProviderLabel('google'), 'Google');
    assert.equal(formatAuthProviderLabel('email'), 'Email & Password');
  });
});
