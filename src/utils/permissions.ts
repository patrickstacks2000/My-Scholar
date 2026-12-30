/**
 * Contextual permission helpers for microphone, notifications and storage-adjacent actions.
 *
 * Nothing here is called during app startup: every request is triggered by an explicit
 * user gesture, so web and the Android TWA (`com.myscholar.app`) never show a blocking
 * permission dialog on launch.
 */

export type AppPermissionStatus = 'prompt' | 'granted' | 'denied' | 'unsupported';

export type PermissionKind = 'microphone' | 'notifications';

export const ANDROID_APP_ID = 'com.myscholar.app';
export const ANDROID_APP_NAME = 'My Scholar';

/** Normalizes a browser `PermissionState` / `NotificationPermission` value. */
export function normalizePermissionStatus(value: unknown): AppPermissionStatus {
  if (value === 'granted') return 'granted';
  if (value === 'denied') return 'denied';
  if (value === 'prompt' || value === 'default') return 'prompt';
  return 'unsupported';
}

export function getPermissionStatusLabel(status: AppPermissionStatus): string {
  switch (status) {
    case 'granted':
      return 'Allowed';
    case 'denied':
      return 'Blocked';
    case 'unsupported':
      return 'Not supported on this device';
    default:
      return 'Not requested yet';
  }
}

/** Android Settings path for an installed My Scholar app. */
export function getAndroidPermissionSettingsPath(kind: PermissionKind): string {
  if (kind === 'microphone') {
    return 'Settings → Apps → My Scholar → Permissions → Microphone → Allow';
  }
  return 'Settings → Apps → My Scholar → Notifications → Allow notifications';
}

export function getAndroidPermissionSteps(kind: PermissionKind): string[] {
  if (kind === 'microphone') {
    return [
      'Open Settings on your Android phone.',
      'Tap Apps (or App management) → My Scholar.',
      'Tap Permissions → Microphone.',
      'Choose Allow, then return to My Scholar and start Live Voice again.',
    ];
  }
  return [
    'Open Settings on your Android phone.',
    'Tap Apps (or App management) → My Scholar.',
    'Tap Notifications and turn on Allow notifications.',
    'Return to My Scholar and enable push alerts in Settings → Notification Preferences.',
  ];
}

/** Friendly, actionable message shown after a user blocks a permission. */
export function getPermissionBlockedMessage(kind: PermissionKind): string {
  if (kind === 'microphone') {
    return `Microphone access is blocked. To allow it, open ${getAndroidPermissionSettingsPath(
      'microphone'
    )}, then try again.`;
  }
  return `Notifications are blocked. To allow them, open ${getAndroidPermissionSettingsPath(
    'notifications'
  )}, then try again.`;
}

/** Reads the current microphone permission without triggering a browser prompt. */
export async function readMicrophonePermissionStatus(): Promise<AppPermissionStatus> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return 'unsupported';
  }

  try {
    const permissions = navigator.permissions;
    if (!permissions || typeof permissions.query !== 'function') return 'prompt';
    const result = await permissions.query({ name: 'microphone' } as PermissionDescriptor);
    return normalizePermissionStatus(result.state);
  } catch {
    // Firefox/Safari do not expose the microphone permission query — treat as prompt.
    return 'prompt';
  }
}

export interface MicrophoneAccessResult {
  status: AppPermissionStatus;
  stream: MediaStream | null;
  error: string | null;
}

/**
 * Triggers the browser/device microphone prompt. Call only from a user gesture
 * (the mic or "Start Live Voice" button).
 */
export async function requestMicrophoneAccess(): Promise<MicrophoneAccessResult> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      status: 'unsupported',
      stream: null,
      error: 'Microphone capture is not available in this browser.',
    };
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    return { status: 'granted', stream, error: null };
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const message = err instanceof Error ? err.message : 'Microphone access unavailable.';
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return { status: 'unsupported', stream: null, error: 'No microphone was found on this device.' };
    }
    return { status: 'denied', stream: null, error: message };
  }
}

/** Triggers the notification prompt. Call only from an explicit user toggle. */
export async function requestNotificationAccess(): Promise<AppPermissionStatus> {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  try {
    const result = await Notification.requestPermission();
    return normalizePermissionStatus(result);
  } catch {
    return 'denied';
  }
}
