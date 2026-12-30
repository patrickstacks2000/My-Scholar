# Store Submission Pre-Flight Audit — My Scholar

Branch: `legal-compliance-pages` · Audit date: 2026-12-30
Scope: identifiers & deep links, build/code hygiene, safety & legal parity, Base44 compatibility.
Legend: **Pass** = verified in this branch · **Needs-Check** = verified in code, but a manual or
external step is still required · **Fail** = a defect that blocks submission.

| # | Check | Result | Evidence / path |
|---|---|---|---|
| 1 | Android `applicationId` = `com.myscholar.app` | Needs-Check | Declared in `server.ts` (`/.well-known/assetlinks.json` default statement) and `public/.well-known/assetlinks.json`, but no Android project is committed (`android/` holds only `PUSH_SETUP.md`). Confirm in Play Console / the local Gradle module before uploading. |
| 2 | iOS bundle ID consistency | Needs-Check | No `ios/` project in the repo. `IOS_CAPACITOR_NOTES.md` documents the required Xcode steps (Associated Domains, URL scheme, push capability) but the bundle ID itself is not verifiable here. |
| 3 | Digital Asset Links served and consistent | Pass | `public/.well-known/assetlinks.json` + `GET /.well-known/assetlinks.json` in `server.ts` (package `com.myscholar.app`, SHA-256 fingerprint, env overrides `ASSETLINKS_PACKAGE_NAME` / `ASSETLINKS_SHA256_FINGERPRINTS`). Verify the fingerprint equals the **Play App Signing** certificate. |
| 4 | Supabase Auth redirect / callback URLs | Needs-Check | `src/lib/supabase.ts:773` hardcodes `redirectTo: 'https://my-scholar.fly.dev/reset-password'`; no `myscholar://` fallback. Add the web URL and the app URL scheme to Supabase → Authentication → URL Configuration. |
| 5 | iOS Universal Links (`apple-app-site-association`) | Needs-Check | `public/.well-known/` contains only `assetlinks.json`. Add an AASA file with Team ID + bundle ID, or rely on the custom URL scheme. |
| 6 | Debug panels / hidden admin UI | Pass | No debug panel or client-only admin gate. Admin APIs verify an HMAC admin token server-side (`verifyAdminToken`, `server.ts:487`); the synthetic admin profile in `src/App.tsx` is presentation only. |
| 7 | Auth bypasses | Pass | No bypass found. `isForcedTourPreview` (`src/components/FirstTimeTourModal.tsx:111`) only re-opens the onboarding tour (`?tour=1`); `SocialHubInbox` notes admin actions are verified server-side. |
| 8 | Staging / test URLs or localhost in shipped code | Pass | No `localhost`, staging or test-mode endpoints in `src/` or `server/`. Only business-course prose mentions "staging". |
| 9 | `[Supabase Config]` fallback warning | Needs-Check | `src/lib/supabase.ts:132-142` warns when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are missing and falls back to the live project endpoint. Inject both variables in the production build so the warning never fires. |
| 10 | Hardcoded course counts (`25`, `3`) | Pass | No hardcoded catalog counts. Catalog comes from `short_courses` via `fetchShortCourses` / `mergeCatalogShortCourses` (`src/lib/supabase.ts:4017`) and the server route `server/routes/short-courses.ts`. |
| 11 | `short_courses` checkout limited to published rows | Pass | Checkout catalog now filters `.eq('is_published', true)` and requires a strict UUID (`fetchTypedCheckoutTargets`, `src/lib/supabase.ts:2785`). |
| 12 | Realtime sync for entitlements / payments | Pass | `subscribeToAccessState` opens `postgres_changes` channels on `user_entitlements` and `payments` (`src/lib/supabase.ts:6343-6400`). |
| 13 | Platform-gated checkout + Restore Purchases | Pass | `src/lib/platform.ts` (detector), `src/components/StoreNativeCheckoutPanel.tsx` (store panel + Restore Purchases), gate in `src/components/GeneralPaymentRequestForm.tsx`, server rejection `NATIVE_IAP_REQUIRED` in `server.ts`. |
| 14 | Native store billing implementation | Needs-Check | No IAP plugin in `package.json` (no Google Play Billing / StoreKit package). The panel talks to `window.MyScholarStoreBilling`; that bridge must be supplied by the native project before submission. |
| 15 | DM report / block | Pass | `src/components/DirectInboxView.tsx` (Report + Block modals, blocked banner) backed by `blockDmUser` / `unblockDmUser` and `server/lib/dmHelpers.ts`. |
| 16 | Visible upload limits aligned with validation | Pass | `src/components/ResourceUploadForm.tsx` shows formats, 20 MB per file, 10 files per upload (new `MAX_STUDY_FILES_PER_UPLOAD` in `src/utils/academic.ts`) and 50 MB for video; enforced by `validateStudyMaterialFile` / `validateVideoUploadFile` and the 50 MB server cap in `server.ts`. |
| 17 | Footer + Settings legal URLs and support contact | Pass | `src/components/LegalFooterBar.tsx`, `src/components/ProfileView.tsx` (Legal & Policies card), all six public routes carry `myscholarsupport@axiomtech.run.place` and `+260975431580`. |
| 18 | Base44 runtime compatibility | Needs-Check | The app is an Express server (`server.ts`) serving Vite dev middleware; HMR is not proxied, so edits need a full preview reload. Compose runs from `/app` with `node:22-slim`; no Base44 SDK adapter is involved. Confirm production env vars before Fly/Netlify deploys. |

## Public routes verified (unauthenticated)

`/privacy`, `/terms`, `/billing-refunds`, `/copyright-takedown`, `/lecturer-terms`,
`/delete-account` — each returns 200, renders its document (no auth shell) and shows the
support email and phone. Legacy paths `/billing-and-refunds`, `/refund-policy` and
`/copyright` still resolve.
