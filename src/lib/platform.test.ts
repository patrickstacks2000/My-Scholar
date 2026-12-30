import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPlatformFromSignals } from './platform';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Mobile/15E148 Safari/604.1';
const IPHONE_WKWEBVIEW =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const ANDROID_WEBVIEW =
  'Mozilla/5.0 (Linux; Android 14; SM-A546B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36';
const DESKTOP_CHROME =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

function detect(overrides: Partial<Parameters<typeof detectPlatformFromSignals>[0]> = {}) {
  return detectPlatformFromSignals({
    capacitorNative: false,
    userAgent: DESKTOP_CHROME,
    referrer: '',
    iosDevice: false,
    ...overrides,
  });
}

test('Capacitor native builds map to their store platform', () => {
  assert.equal(detect({ capacitorNative: true, capacitorPlatform: 'android' }), 'android');
  assert.equal(detect({ capacitorNative: true, capacitorPlatform: 'ios' }), 'ios');
});

test('browsers stay on web checkout', () => {
  assert.equal(detect(), 'web');
  assert.equal(detect({ userAgent: IPHONE_SAFARI, iosDevice: true }), 'web');
  assert.equal(detect({ userAgent: IPHONE_CHROME, iosDevice: true }), 'web');
  assert.equal(detect({ userAgent: ANDROID_CHROME }), 'web');
});

test('Android TWA and WebView hosts map to android', () => {
  assert.equal(detect({ userAgent: ANDROID_WEBVIEW }), 'android');
  assert.equal(detect({ userAgent: ANDROID_CHROME, referrer: 'android-app://com.myscholar.app/' }), 'android');
});

test('iOS WKWebView hosts map to ios', () => {
  assert.equal(detect({ userAgent: IPHONE_WKWEBVIEW, iosDevice: true }), 'ios');
});
