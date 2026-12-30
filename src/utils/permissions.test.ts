import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ANDROID_APP_ID,
  getAndroidPermissionSettingsPath,
  getAndroidPermissionSteps,
  getPermissionBlockedMessage,
  getPermissionStatusLabel,
  normalizePermissionStatus,
  readMicrophonePermissionStatus,
  requestNotificationAccess,
} from './permissions';

test('normalizePermissionStatus maps browser and notification values', () => {
  assert.equal(normalizePermissionStatus('granted'), 'granted');
  assert.equal(normalizePermissionStatus('denied'), 'denied');
  assert.equal(normalizePermissionStatus('prompt'), 'prompt');
  assert.equal(normalizePermissionStatus('default'), 'prompt');
  assert.equal(normalizePermissionStatus(undefined), 'unsupported');
  assert.equal(normalizePermissionStatus('weird'), 'unsupported');
});

test('status labels stay user friendly', () => {
  assert.equal(getPermissionStatusLabel('prompt'), 'Not requested yet');
  assert.equal(getPermissionStatusLabel('granted'), 'Allowed');
  assert.equal(getPermissionStatusLabel('denied'), 'Blocked');
  assert.equal(getPermissionStatusLabel('unsupported'), 'Not supported on this device');
});

test('Android settings guidance names the installed My Scholar app', () => {
  assert.equal(ANDROID_APP_ID, 'com.myscholar.app');

  const micPath = getAndroidPermissionSettingsPath('microphone');
  assert.match(micPath, /Apps/);
  assert.match(micPath, /My Scholar/);
  assert.match(micPath, /Microphone/);

  const notificationPath = getAndroidPermissionSettingsPath('notifications');
  assert.match(notificationPath, /Notifications/);

  const micSteps = getAndroidPermissionSteps('microphone');
  assert.ok(micSteps.length >= 3);
  assert.ok(micSteps.some((step) => /Permissions → Microphone/.test(step)));

  const notificationSteps = getAndroidPermissionSteps('notifications');
  assert.ok(notificationSteps.some((step) => /Allow notifications/.test(step)));
});

test('blocked messages point at Android Settings instead of a dead end', () => {
  assert.match(getPermissionBlockedMessage('microphone'), /Microphone access is blocked/);
  assert.match(getPermissionBlockedMessage('microphone'), /Permissions → Microphone/);
  assert.match(getPermissionBlockedMessage('notifications'), /Notifications are blocked/);
  assert.match(getPermissionBlockedMessage('notifications'), /Notifications → Allow notifications/);
});

test('microphone status reads as unsupported without media capture support', async () => {
  const status = await readMicrophonePermissionStatus();
  if (typeof navigator === 'undefined' || !navigator.mediaDevices) {
    assert.equal(status, 'unsupported');
  } else {
    assert.ok(['prompt', 'granted', 'denied', 'unsupported'].includes(status));
  }
});

test('notification requests outside a browser are unsupported', async () => {
  const status = await requestNotificationAccess();
  if (typeof window === 'undefined') {
    assert.equal(status, 'unsupported');
  } else {
    assert.ok(['prompt', 'granted', 'denied', 'unsupported'].includes(status));
  }
});
