# iOS Capacitor & Xcode Setup Notes

My Scholar supports **iOS Safari / Home Screen PWA (iOS 16.4+)** and **Capacitor iOS WKWebView**. All web/PWA safe areas, keyboard handling (`@capacitor/keyboard` + `visualViewport` fallback), foreground auth refresh, Realtime reconnect, and HEIC/HEIF uploads are wired in the web codebase.

## 1. Capacitor 9 SwiftUI Hosting (`App.swift`)
If using Capacitor 9 SwiftUI hosting (`CapacitorView`), ensure SwiftUI does **not** double-pad or trap keyboard insets above the WebView:
```swift
CapacitorView(bridge: bridge)
    .ignoresSafeArea(.container)
```
For UIKit `CAPBridgeViewController`, verify `webView.scrollView.contentInsetAdjustmentBehavior = .never` if CSS `env(safe-area-inset-*)` handles insets (already applied across `AppShell`, `NotificationsDrawer`, and `SocialHubInbox`).

## 2. `Info.plist` Required Keys
Add human-readable descriptions so iOS does not terminate photo/file pickers:
- `NSCameraUsageDescription`: `"Take photos of receipts, notes, or assignments to upload to My Scholar."`
- `NSPhotoLibraryUsageDescription`: `"Select photos and screenshots to attach in messages and payment verification."`
- `UIBackgroundModes`: include `remote-notification` for push delivery.

## 3. Associated Domains (Universal Links) & Custom URL Scheme
To route OAuth callbacks, payment/receipt return URLs, and notification deep links (`/courses/<slug>`, `/courses?course=a0ed7345-53c8-412a-a012-1522c6ceb05f`, `/social`) straight back into the app:
1. Enable **Associated Domains** capability in Xcode and add:
   - `applinks:your-production-domain.com`
2. Host `https://your-production-domain.com/.well-known/apple-app-site-association` with your Team ID and Bundle ID.
3. Add a custom URL scheme (e.g., `myscholar://`) in **Info → URL Types** for fallback OAuth/payment redirects.
4. Register both redirect URLs in **Supabase Auth → URL Configuration → Redirect URLs**.

## 4. Push Notifications & Apple Developer Signing Checklist
Manual items required in Xcode / Apple Developer Portal:
- [ ] **Push Notifications** capability enabled for your App ID & Xcode target.
- [ ] **Background Modes → Remote notifications** enabled in Xcode Signing & Capabilities.
- [ ] **APNs Authentication Key (`.p8`)** generated in Apple Developer Portal (**Certificates, Identifiers & Profiles → Keys**) and uploaded to **Firebase Console → Project Settings → Cloud Messaging → Apple app configuration** (Team ID + Key ID).
- [ ] Add `GoogleService-Info.plist` to `ios/App/App/` in Xcode (ensure target membership is checked) if using FCM unified tokens on iOS.
- [ ] Set **Provisioning Profile & Signing Team** matching the App ID with Push Notifications + Associated Domains enabled.
- [ ] Test push on a **physical iPhone** (APNs remote notifications do not deliver reliably on Simulator without manual `.apns` payloads).
- [ ] Run `npm run build && npx cap sync ios` after every web change.

## 5. iOS Safari / Home Screen PWA Push
On iOS Safari (without the native app), Web Push requires **iOS 16.4+** and installing My Scholar via **Share → Add to Home Screen**. The app automatically detects non-installed iOS Safari and displays this guidance inside `NotificationsDrawer` and `NotificationSettingsCard`.
