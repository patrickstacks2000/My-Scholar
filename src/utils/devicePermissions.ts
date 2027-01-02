export type DevicePermissionKind = 'files' | 'microphone' | 'notifications';

export type DevicePermissionStatus = 'prompt' | 'granted' | 'denied' | 'unsupported';

export interface PermissionMeta {
  kind: DevicePermissionKind;
  title: string;
  description: string;
  privacyNote: string;
  allowLabel: string;
  deniedHelp: string;
}

export const PERMISSION_META: Record<DevicePermissionKind, PermissionMeta> = {
  files: {
    kind: 'files',
    title: 'Allow Access to Files & Photos',
    description:
      'MyScholar needs your permission to open your device file picker so you can attach study documents, assignments, or images.',
    privacyNote: 'Only the files you explicitly select are read or uploaded.',
    allowLabel: 'Allow File Access',
    deniedHelp:
      'File access was dismissed or blocked. Check your browser or device app settings to allow Photos/Media/Files, then tap Try Again.',
  },
  microphone: {
    kind: 'microphone',
    title: 'Allow Microphone Access',
    description:
      'MyScholar needs microphone permission so you can speak questions to Kuzipa AI and use live voice tutoring.',
    privacyNote: 'Your microphone is only active while you tap Speak or start a Live Voice session.',
    allowLabel: 'Allow Microphone',
    deniedHelp:
      'Microphone access is blocked. Open your browser site settings (lock/settings icon in the address bar) or device App Settings → Permissions → Microphone, switch it to Allow, then tap Try Again.',
  },
  notifications: {
    kind: 'notifications',
    title: 'Allow Study Notifications',
    description:
      'MyScholar uses notifications to alert you about upcoming exams, weekly study topics, direct messages, and course updates.',
    privacyNote: 'You can mute any notification category anytime in Profile → Notification Preferences.',
    allowLabel: 'Allow Notifications',
    deniedHelp:
      'Notifications are currently blocked in your browser or device settings. Open site settings or device App Settings → Notifications, set MyScholar to Allow, then tap Try Again.',
  },
};

function consentKey(kind: DevicePermissionKind): string {
  return `myscholar_perm_consent_${kind}`;
}

export function hasStoredPermissionConsent(kind: DevicePermissionKind): boolean {
  try {
    return window.localStorage.getItem(consentKey(kind)) === 'granted';
  } catch {
    return false;
  }
}

export function setStoredPermissionConsent(kind: DevicePermissionKind, status: 'granted' | 'denied'): void {
  try {
    window.localStorage.setItem(consentKey(kind), status);
  } catch {
    // ignore storage errors in private browsing
  }
}

export async function queryDevicePermissionState(
  kind: DevicePermissionKind
): Promise<DevicePermissionStatus> {
  if (typeof window === 'undefined') return 'unsupported';

  if (kind === 'notifications') {
    if (!('Notification' in window)) return 'unsupported';
    return window.Notification.permission as DevicePermissionStatus;
  }

  if (kind === 'microphone') {
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    try {
      if (navigator.permissions?.query) {
        const res = await navigator.permissions.query({
          name: 'microphone' as PermissionName,
        });
        if (res.state === 'granted' || res.state === 'denied' || res.state === 'prompt') {
          return res.state;
        }
      }
    } catch {
      // Safari/older browsers throw for microphone permission query
    }
    return hasStoredPermissionConsent('microphone') ? 'granted' : 'prompt';
  }

  return hasStoredPermissionConsent('files') ? 'granted' : 'prompt';
}

export async function requestDevicePermission(
  kind: DevicePermissionKind
): Promise<DevicePermissionStatus> {
  if (typeof window === 'undefined') return 'unsupported';

  if (kind === 'files') {
    setStoredPermissionConsent('files', 'granted');
    return 'granted';
  }

  if (kind === 'notifications') {
    if (!('Notification' in window)) return 'unsupported';
    try {
      const result = await window.Notification.requestPermission();
      if (result === 'granted') setStoredPermissionConsent('notifications', 'granted');
      if (result === 'denied') setStoredPermissionConsent('notifications', 'denied');
      return result as DevicePermissionStatus;
    } catch {
      return 'denied';
    }
  }

  if (kind === 'microphone') {
    if (!navigator.mediaDevices?.getUserMedia) return 'unsupported';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      setStoredPermissionConsent('microphone', 'granted');
      return 'granted';
    } catch {
      setStoredPermissionConsent('microphone', 'denied');
      return 'denied';
    }
  }

  return 'unsupported';
}
