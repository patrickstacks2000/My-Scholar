# Android Push Notifications Setup (FCM + Capacitor)

My Scholar uses `@capacitor/push-notifications` on Android (API 26+ notification channel `myscholar_default`, Android 13+ runtime permission prompt) backed by **FCM HTTP v1** in the `send-push-notification` Supabase Edge Function.

## 1. Add Firebase Config File
1. In the Firebase Console, register your Android app package name (matching `capacitor.config.ts`).
2. Download `google-services.json`.
3. Place it at:
   ```
   android/app/google-services.json
   ```

## 2. Configure Gradle
In `android/build.gradle` (project level), ensure the Google Services plugin classpath is present:
```gradle
dependencies {
    classpath 'com.google.gms:google-services:4.4.2'
}
```
In `android/app/build.gradle` (app level), apply the plugin at the bottom of the file:
```gradle
apply plugin: 'com.google.gms.google-services'
```

## 3. Configure `AndroidManifest.xml`
Inside `<application>` in `android/app/src/main/AndroidManifest.xml`:
```xml
<meta-data
    android:name="com.google.firebase.messaging.default_notification_channel_id"
    android:value="myscholar_default" />
```
Ensure the `POST_NOTIFICATIONS` permission is declared (required on Android 13+):
```xml
<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
```

## 4. Sync Capacitor & Rebuild
```bash
npm run build
npx cap sync android
```
Then open Android Studio (`npx cap open android`) and run on a physical device or emulator with Google Play Services.

## 5. Server / Edge Function Verification
- Verify `public.push_subscriptions` receives rows with `platform = 'android'`, `fcm_token`, `device_key`, `is_active = true`, and `last_seen_at`.
- Set `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, `FCM_PRIVATE_KEY`) and `PUSH_DISPATCH_SECRET` in Supabase Edge Function secrets.
