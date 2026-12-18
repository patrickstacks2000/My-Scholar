import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canTriggerGuardedAction,
  DEFAULT_AI_COOLDOWN_MS,
  getCooldownRemainingMs,
} from './rateLimit';

test('getCooldownRemainingMs calculates remaining 3-second cooldown accurately', () => {
  assert.equal(DEFAULT_AI_COOLDOWN_MS, 3000);
  assert.equal(getCooldownRemainingMs(null, 3000, 10_000), 0);
  assert.equal(getCooldownRemainingMs(8_000, 3000, 9_500), 1500);
  assert.equal(getCooldownRemainingMs(8_000, 3000, 11_000), 0);
  assert.equal(getCooldownRemainingMs(8_000, 3000, 12_500), 0);
});

test('canTriggerGuardedAction blocks concurrent in-flight calls and calls within cooldown', () => {
  const blockedInFlight = canTriggerGuardedAction({
    inFlight: true,
    lastCompletedAtMs: null,
    cooldownMs: 3000,
    nowMs: 10_000,
  });
  assert.equal(blockedInFlight.allowed, false);

  const blockedCooldown = canTriggerGuardedAction({
    inFlight: false,
    lastCompletedAtMs: 9_000,
    cooldownMs: 3000,
    nowMs: 10_200,
  });
  assert.equal(blockedCooldown.allowed, false);
  assert.equal(blockedCooldown.remainingMs, 1800);
  assert.equal(blockedCooldown.remainingSeconds, 2);

  const allowed = canTriggerGuardedAction({
    inFlight: false,
    lastCompletedAtMs: 5_000,
    cooldownMs: 3000,
    nowMs: 8_500,
  });
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.remainingSeconds, 0);
});
