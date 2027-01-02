import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppShell, type WorkspaceSection } from './components/AppShell';
import { AuthView } from './components/AuthView';
import { LocaleProvider } from './contexts/LocaleContext';
import {
  FirstTimeTourModal,
  isForcedTourPreview,
  setTourDismissedLocally,
  shouldAutoOpenTour,
} from './components/FirstTimeTourModal';

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
) {
  return lazy(async () => {
    try {
      return await factory();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isChunkError =
        /failed to fetch dynamically imported module|importing a module script failed|loading chunk/i.test(
          msg
        );
      if (isChunkError) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        try {
          return await factory();
        } catch (retryErr) {
          if (typeof window !== 'undefined') {
            const key = 'myscholar:chunk_reload_once';
            if (!window.sessionStorage.getItem(key)) {
              window.sessionStorage.setItem(key, '1');
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          }
          throw retryErr;
        }
      }
      throw err;
    }
  });
}

const AccountStatusLockout = lazyWithRetry(() =>
  import('./components/AccountStatusLockout').then((m) => ({ default: m.AccountStatusLockout }))
);
const AdminPortalModal = lazyWithRetry(() =>
  import('./components/AdminPortalModal').then((m) => ({ default: m.AdminPortalModal }))
);
const AdminPortalView = lazyWithRetry(() =>
  import('./components/AdminPortalView').then((m) => ({ default: m.AdminPortalView }))
);
const CoursePlayerView = lazyWithRetry(() =>
  import('./components/CoursePlayerView').then((m) => ({ default: m.CoursePlayerView }))
);
const DashboardView = lazyWithRetry(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const EmailVerificationScreen = lazyWithRetry(() =>
  import('./components/EmailVerificationScreen').then((m) => ({
    default: m.EmailVerificationScreen,
  }))
);
const ExamFolderView = lazyWithRetry(() =>
  import('./components/ExamFolderView').then((m) => ({ default: m.ExamFolderView }))
);
const FileHubView = lazyWithRetry(() =>
  import('./components/FileHubView').then((m) => ({ default: m.FileHubView }))
);
const KuzipaView = lazyWithRetry(() =>
  import('./components/KuzipaView').then((m) => ({ default: m.KuzipaView }))
);
const LecturerCourseStudio = lazyWithRetry(() =>
  import('./components/LecturerCourseStudio').then((m) => ({ default: m.LecturerCourseStudio }))
);
const LecturerHubView = lazyWithRetry(() =>
  import('./components/LecturerHubView').then((m) => ({ default: m.LecturerHubView }))
);
const LecturerProfileView = lazyWithRetry(() =>
  import('./components/LecturerProfileView').then((m) => ({ default: m.LecturerProfileView }))
);
const LegalDocumentModal = lazyWithRetry(() =>
  import('./components/LegalDocumentView').then((m) => ({ default: m.LegalDocumentModal }))
);
const LegalDocumentPage = lazyWithRetry(() =>
  import('./components/LegalDocumentView').then((m) => ({ default: m.LegalDocumentPage }))
);
const OnboardingWizard = lazyWithRetry(() =>
  import('./components/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const PaymentsView = lazyWithRetry(() =>
  import('./components/PaymentsView').then((m) => ({ default: m.PaymentsView }))
);
const ProfileView = lazyWithRetry(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const ResearchHubView = lazyWithRetry(() =>
  import('./components/ResearchHubView').then((m) => ({ default: m.ResearchHubView }))
);
const ResetPasswordView = lazyWithRetry(() =>
  import('./components/ResetPasswordView').then((m) => ({ default: m.ResetPasswordView }))
);
const ShortCoursesView = lazyWithRetry(() =>
  import('./components/ShortCoursesView').then((m) => ({ default: m.ShortCoursesView }))
);
const SocialHubView = lazyWithRetry(() =>
  import('./components/SocialHubView').then((m) => ({ default: m.SocialHubView }))
);
const StudyCalendarView = lazyWithRetry(() =>
  import('./components/StudyCalendarView').then((m) => ({ default: m.StudyCalendarView }))
);
const TeachingLedgerView = lazyWithRetry(() =>
  import('./components/TeachingLedgerView').then((m) => ({ default: m.TeachingLedgerView }))
);
const UpgradePaywallModal = lazyWithRetry(() =>
  import('./components/UpgradePaywallModal').then((m) => ({ default: m.UpgradePaywallModal }))
);
const UploadResourceView = lazyWithRetry(() =>
  import('./components/UploadResourceView').then((m) => ({ default: m.UploadResourceView }))
);
const VideoHubView = lazyWithRetry(() =>
  import('./components/VideoHubView').then((m) => ({ default: m.VideoHubView }))
);
import {
  ADMIN_SESSION_PROFILE_ID,
  createAdminSessionProfile,
  ensureCompactSession,
  fetchOrCreateProfile,
  isQueryableUserUuid,
  persistTourDismissed,
  setActiveAdminToken,
  signOutUser,
  supabase,
  syncCachedSessionToken,
} from './lib/supabase';
import { useAccessState } from './hooks/useAccessState';
import { usePeerConnectionsStore } from './stores/usePeerConnectionsStore';
import { sanitizeHttpErrorMessage } from './utils/resilientFetch';
import {
  canUploadResources,
  isAccountSuspended,
  isApprovedLecturer,
  type Profile,
} from './utils/academic';
import type { UserEntitlement } from './utils/entitlements';
import {
  computeSubscriptionState,
  formatPaymentSubmittedBanner,
  getPlanOption,
  type SubscriptionPlanId,
} from './utils/subscription';
import {
  getLegalDocPath,
  parseLegalDocFromPathname,
  type LegalDocId,
} from './utils/legalDocs';
import {
  normalizeDeepLinkSection,
  parseAuthAndDeepLinkUrl,
} from './utils/deepLinkAuth';
import { setTelemetryAccessTokenGetter } from './utils/telemetry';
import {
  dismissPushPrompt,
  getMeaningfulPushEventName,
  getNotificationPermissionState,
  isPushNotificationSupported,
  isPushPromptDismissed,
  notifyMeaningfulActionForPush,
  registerNativePushListeners,
  subscribeBrowserToPush,
} from './lib/pushNotifications';
import {
  APP_RESUME_EVENT,
  DEEP_LINK_EVENT,
  registerNativeLifecycleHandlers,
} from './lib/nativeLifecycle';

const ADMIN_TOKEN_STORAGE_KEY = 'myscholar_admin_token';

function normalizeProfileForSession(p: Profile): Profile {
  if (p.role === 'admin') {
    return {
      ...p,
      subscription_tier: 'tier_2',
      onboarding_completed: true,
    };
  }
  return p;
}

function SectionSuspenseFallback() {
  return (
    <div className="min-h-[260px] flex flex-col items-center justify-center p-6">
      <Loader2 className="h-5 w-5 animate-spin text-[#1E3A5F]" aria-hidden="true" />
      <p className="mt-2.5 text-xs text-slate-500">Loading workspace…</p>
    </div>
  );
}

export default function App() {
  const [initializing, setInitializing] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [userEntitlements, setUserEntitlements] = useState<UserEntitlement[] | null>(null);
  const [section, setSection] = useState<WorkspaceSection>(() =>
    typeof window === 'undefined'
      ? 'dashboard'
      : window.location.pathname.startsWith('/lecturer/courses')
        ? 'studio'
        : /^\/courses\/[^/]+\/?$/.test(window.location.pathname)
          ? 'courses'
          : 'dashboard'
  );
  const [courseRoute, setCourseRoute] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const match = window.location.pathname.match(/^\/courses\/([^/]+)\/?$/);
    return match ? decodeURIComponent(match[1]) : null;
  });
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeDefaultPlan, setUpgradeDefaultPlan] = useState<SubscriptionPlanId>('tier_2');
  const [subscriptionBanner, setSubscriptionBanner] = useState<string | null>(null);

  const [adminPortalOpen, setAdminPortalOpen] = useState(false);
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [passwordRecoveryMode, setPasswordRecoveryMode] = useState(false);
  const [recoveryEmail, setRecoveryEmail] = useState<string | null>(null);
  const [unverifiedEmail, setUnverifiedEmail] = useState<string | null>(null);
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);
  const [activeLegalRoute, setActiveLegalRoute] = useState<LegalDocId | null>(() =>
    typeof window !== 'undefined' ? parseLegalDocFromPathname(window.location.pathname) : null
  );
  const [legalModalDoc, setLegalModalDoc] = useState<LegalDocId | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
  const [sessionAccessToken, setSessionAccessToken] = useState<string | null>(null);
  const [dmUnreadCount, setDmUnreadCount] = useState<number>(0);
  const [pushPromptReason, setPushPromptReason] = useState<string | null>(null);
  const tourCheckedForUserRef = useRef<string | null>(null);
  const tourDismissedSessionRef = useRef<Set<string>>(new Set());
  const tourPreviewOpenedRef = useRef(false);
  const profileRef = useRef<Profile | null>(null);
  profileRef.current = profile;

  const navigateToLegalRoute = (docId: LegalDocId) => {
    setLegalModalDoc(null);
    setActiveLegalRoute(docId);
    if (typeof window !== 'undefined') {
      const nextPath = getLegalDocPath(docId);
      if (window.location.pathname !== nextPath) {
        window.history.pushState({ legalDoc: docId }, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const exitLegalRoute = () => {
    setActiveLegalRoute(null);
    if (typeof window !== 'undefined') {
      if (parseLegalDocFromPathname(window.location.pathname)) {
        window.history.pushState(null, '', '/');
      }
    }
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setActiveLegalRoute(parseLegalDocFromPathname(window.location.pathname));
      const courseMatch = window.location.pathname.match(/^\/courses\/([^/]+)\/?$/);
      setCourseRoute(courseMatch ? decodeURIComponent(courseMatch[1]) : null);
      if (window.location.pathname === '/payments' || window.location.pathname === '/payments/') {
        setSection('payments');
      } else if (window.location.pathname.startsWith('/lecturer/courses')) {
        setSection('studio');
      } else if (courseMatch) {
        setSection('courses');
      }
    };
    const handleOpenLegalEvent = (event: Event) => {
      const custom = event as CustomEvent<LegalDocId>;
      if (custom.detail) {
        setLegalModalDoc(custom.detail);
      }
    };
    window.addEventListener('popstate', handlePopState);
    window.addEventListener('myscholar:open-legal', handleOpenLegalEvent);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener('myscholar:open-legal', handleOpenLegalEvent);
    };
  }, []);

  const applyAdminToken = (token: string | null) => {
    setAdminToken(token);
    setActiveAdminToken(token);
    if (typeof window !== 'undefined') {
      if (token) {
        window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, token);
      } else {
        window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
      }
    }
  };

  useEffect(() => {
    setTelemetryAccessTokenGetter(async () => {
      try {
        const { data } = await supabase.auth.getSession();
        return data.session?.access_token ?? null;
      } catch {
        return null;
      }
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePushNav = (event: Event) => {
      const custom = event as CustomEvent<{ section?: string }>;
      const target = normalizeDeepLinkSection(custom.detail?.section);
      if (target) {
        setCourseRoute(null);
        setSection(target);
      }
    };
    const handleDmUnreadUpdated = (event: Event) => {
      const custom = event as CustomEvent<{ totalUnread?: number }>;
      if (typeof custom.detail?.totalUnread === 'number' && Number.isFinite(custom.detail.totalUnread)) {
        setDmUnreadCount(Math.max(0, Math.trunc(custom.detail.totalUnread)));
      }
    };
    const handleMeaningfulPushAction = (event: Event) => {
      const custom = event as CustomEvent<{ reason?: string }>;
      if (
        isPushNotificationSupported() &&
        getNotificationPermissionState() === 'default' &&
        !isPushPromptDismissed()
      ) {
        setPushPromptReason(custom.detail?.reason || 'your payment & study updates');
      }
    };

    window.addEventListener('myscholar:push-navigate', handlePushNav);
    window.addEventListener('myscholar:dm-unread-updated', handleDmUnreadUpdated);
    window.addEventListener(getMeaningfulPushEventName(), handleMeaningfulPushAction);
    return () => {
      window.removeEventListener('myscholar:push-navigate', handlePushNav);
      window.removeEventListener('myscholar:dm-unread-updated', handleDmUnreadUpdated);
      window.removeEventListener(getMeaningfulPushEventName(), handleMeaningfulPushAction);
    };
  }, []);

  useEffect(() => {
    let mounted = true;
    let isRecoveryUrl = false;
    let pendingPkceCode: string | null = null;
    let pendingTokenHash: string | null = null;
    let pendingOtpType: string | null = null;
    let parsedDeepLink: ReturnType<typeof parseAuthAndDeepLinkUrl> | null = null;

    if (typeof window !== 'undefined') {
      parsedDeepLink = parseAuthAndDeepLinkUrl(window.location.href);

      if (parsedDeepLink.isPasswordRecovery) {
        isRecoveryUrl = true;
        setPasswordRecoveryMode(true);
      } else if (parsedDeepLink.pkceCode) {
        pendingPkceCode = parsedDeepLink.pkceCode;
      } else if (parsedDeepLink.tokenHash && parsedDeepLink.authType) {
        pendingTokenHash = parsedDeepLink.tokenHash;
        pendingOtpType = parsedDeepLink.authType;
      }

      const hasExplicitSectionParam = window.location.search.includes('section=');
      if (
        parsedDeepLink.targetSection &&
        (parsedDeepLink.targetSection !== 'payments' ||
          hasExplicitSectionParam ||
          parsedDeepLink.paymentReturnStatus ||
          parsedDeepLink.paymentReturnRef)
      ) {
        setSection(parsedDeepLink.targetSection);
      }
      if (parsedDeepLink.courseSlug) {
        setCourseRoute(parsedDeepLink.courseSlug);
      }
      if (parsedDeepLink.paymentReturnStatus || parsedDeepLink.paymentReturnRef) {
        const refPart = parsedDeepLink.paymentReturnRef
          ? ` (Ref: ${parsedDeepLink.paymentReturnRef})`
          : '';
        const statusLower = (parsedDeepLink.paymentReturnStatus || '').toLowerCase();
        if (statusLower === 'cancelled' || statusLower === 'failed') {
          setSubscriptionBanner(
            `Payment checkout was ${statusLower}${refPart}. You can submit or retry verification below.`
          );
        } else {
          setSubscriptionBanner(
            `Returned from payment${refPart}. Your receipt status is displayed in Payments below.`
          );
        }
        window.history.replaceState(null, '', parsedDeepLink.cleanPath);
      } else if (parsedDeepLink.authError) {
        setAuthRedirectError(parsedDeepLink.authError);
        window.history.replaceState(null, '', parsedDeepLink.cleanPath);
      }
    }

    let deferredProfileTimer: number | null = null;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      syncCachedSessionToken(session);
      setSessionAccessToken(session?.access_token ?? null);

      if (event === 'PASSWORD_RECOVERY') {
        isRecoveryUrl = true;
        setPasswordRecoveryMode(true);
        setRecoveryEmail(session?.user?.email ?? null);
        return;
      }
      if (event === 'SIGNED_OUT' || !session?.user) {
        const storedAdmin =
          typeof window !== 'undefined'
            ? window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)
            : null;
        if (storedAdmin) {
          return;
        }
        setProfile(null);
        setUnverifiedEmail(null);
        setSessionAccessToken(null);
        setDmUnreadCount(0);
        setPushPromptReason(null);
        setSection('dashboard');
        setUpgradeModalOpen(false);
        setSubscriptionBanner(null);
        if (!isRecoveryUrl) {
          setPasswordRecoveryMode(false);
          setRecoveryEmail(null);
        }
        return;
      }
      if (session?.user) {
        if (session.user.email && !session.user.email_confirmed_at) {
          setUnverifiedEmail(session.user.email);
        } else {
          setUnverifiedEmail(null);
        }
      }
      if (event === 'SIGNED_IN' && session?.user && !isRecoveryUrl) {
        // Defer outside Supabase's Web Lock callback to prevent navigator.locks deadlock
        const signedInSession = session;
        const userId = signedInSession.user.id;
        const userEmail = signedInSession.user.email ?? null;
        if (deferredProfileTimer !== null) {
          window.clearTimeout(deferredProfileTimer);
        }
        deferredProfileTimer = window.setTimeout(() => {
          deferredProfileTimer = null;
          if (!mounted || profileRef.current?.id === userId) return;
          const fallbackName = userEmail?.split('@')[0] ?? 'scholar';
          void ensureCompactSession(signedInSession)
            .then((compacted) => {
              if (!mounted || profileRef.current?.id === userId) return null;
              const userMetadata = compacted?.user?.user_metadata ?? signedInSession.user.user_metadata;
              return fetchOrCreateProfile(userId, fallbackName, {
                email: userEmail,
                userMetadata,
              });
            })
            .then((loadedProfile) => {
              if (!mounted || !loadedProfile) return;
              setProfile((current) =>
                current && current.id === userId ? current : normalizeProfileForSession(loadedProfile)
              );
            })
            .catch(() => {
              // Handled by bootstrapSession or explicit sign-in call
            });
        }, 0);
      }
    });

    const bootstrapSession = async () => {
      try {
        const result = await Promise.race([
          (async () => {
            if (pendingPkceCode) {
              const { error: exchangeErr } = await supabase.auth.exchangeCodeForSession(pendingPkceCode);
              if (exchangeErr && mounted) {
                setAuthRedirectError(
                  sanitizeHttpErrorMessage(exchangeErr.message, 'Sign-in link expired or invalid.')
                );
              }
              if (typeof window !== 'undefined' && parsedDeepLink) {
                window.history.replaceState(null, '', parsedDeepLink.cleanPath);
              }
            } else if (pendingTokenHash && pendingOtpType) {
              const allowedOtpTypes = new Set([
                'signup',
                'invite',
                'magiclink',
                'recovery',
                'email_change',
                'email',
              ]);
              const otpType = allowedOtpTypes.has(pendingOtpType) ? pendingOtpType : 'signup';
              const { error: otpErr } = await supabase.auth.verifyOtp({
                token_hash: pendingTokenHash,
                type: otpType as 'signup' | 'invite' | 'magiclink' | 'recovery' | 'email_change' | 'email',
              });
              if (otpErr && mounted) {
                setAuthRedirectError(
                  sanitizeHttpErrorMessage(otpErr.message, 'Verification link expired or invalid.')
                );
              } else if (otpType === 'recovery' && mounted) {
                isRecoveryUrl = true;
                setPasswordRecoveryMode(true);
              }
              if (typeof window !== 'undefined' && parsedDeepLink) {
                window.history.replaceState(null, '', parsedDeepLink.cleanPath);
              }
            } else if (
              typeof window !== 'undefined' &&
              parsedDeepLink?.hasAuthHashToken &&
              !isRecoveryUrl
            ) {
              // Let Supabase process hash tokens cleanly, then strip token fragment once settled
              window.setTimeout(() => {
                if (parsedDeepLink) {
                  window.history.replaceState(null, '', parsedDeepLink.cleanPath);
                }
              }, 350);
            } else if (
              typeof window !== 'undefined' &&
              parsedDeepLink?.isAuthCallback &&
              !isRecoveryUrl
            ) {
              window.history.replaceState(null, '', parsedDeepLink.cleanPath);
            }

            const {
              data: { session },
              error,
            } = await supabase.auth.getSession();

            if (error) {
              throw new Error(error.message);
            }

            const compactedSession = await ensureCompactSession(session);
            const activeSession = compactedSession ?? session;

            if (activeSession?.user && mounted) {
              setSessionAccessToken(activeSession.access_token ?? null);
              setRecoveryEmail(activeSession.user.email ?? null);
              if (activeSession.user.email && !activeSession.user.email_confirmed_at) {
                setUnverifiedEmail(activeSession.user.email);
              } else {
                setUnverifiedEmail(null);
              }
              const fallbackName = activeSession.user.email?.split('@')[0] ?? 'scholar';
              const loadedProfile = await fetchOrCreateProfile(activeSession.user.id, fallbackName, {
                email: activeSession.user.email ?? null,
                userMetadata: activeSession.user.user_metadata,
              });
              if (mounted) {
                setProfile(normalizeProfileForSession(loadedProfile));
              }
            } else if (mounted && typeof window !== 'undefined') {
              const storedAdminToken = window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
              if (storedAdminToken) {
                setUnverifiedEmail(null);
                setAdminToken(storedAdminToken);
                setActiveAdminToken(storedAdminToken);
                setProfile(createAdminSessionProfile('Admin'));
              }
            }
          })(),
          new Promise<never>((_, reject) =>
            window.setTimeout(
              () =>
                reject(
                  new Error(
                    'Loading your account timed out. Please check your connection and try again.'
                  )
                ),
              14_000
            )
          ),
        ]);
        void result;
      } catch (err) {
        if (mounted) {
          const raw = err instanceof Error ? err.message : 'Unable to restore session.';
          setSessionError(sanitizeHttpErrorMessage(raw, 'Unable to restore session.'));
        }
      } finally {
        if (mounted) {
          setInitializing(false);
        }
      }
    };

    void bootstrapSession();

    const refreshActiveSession = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const { data } = await supabase.auth.getSession();
        const expiresAt = data.session?.expires_at ?? 0;
        if (!data.session) return;
        // Refresh proactively if within 10 minutes of expiry or returning from background
        if (!expiresAt || expiresAt * 1000 - Date.now() < 10 * 60_000) {
          const refreshed = await supabase.auth.refreshSession();
          if (refreshed.data.session && mounted) {
            setSessionAccessToken(refreshed.data.session.access_token ?? null);
          }
        }
      } catch {
        // Silent background refresh
      }
    };

    const onVisibilityOrOnline = () => {
      if (document.visibilityState === 'visible') {
        void refreshActiveSession();
      }
    };
    window.addEventListener('online', onVisibilityOrOnline);
    document.addEventListener('visibilitychange', onVisibilityOrOnline);
    const refreshInterval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshActiveSession();
      }
    }, 10 * 60_000);

    return () => {
      mounted = false;
      if (deferredProfileTimer !== null) {
        window.clearTimeout(deferredProfileTimer);
      }
      window.removeEventListener('online', onVisibilityOrOnline);
      document.removeEventListener('visibilitychange', onVisibilityOrOnline);
      window.clearInterval(refreshInterval);
      subscription.unsubscribe();
    };
  }, []);

  const access = useAccessState(profile, {
    onProfileRefreshed: (updated) => setProfile(normalizeProfileForSession(updated)),
    onSubscriptionExpired: () => {
      setUpgradeModalOpen(false);
    },
    onUnlocked: (evt) => {
      setSubscriptionBanner(evt.label);
      if (evt.type === 'subscription') {
        setUpgradeModalOpen(false);
      }
    },
  });

  // Sync userEntitlements mirror for downstream props
  useEffect(() => {
    setUserEntitlements(access.entitlements);
  }, [access.entitlements]);

  // Bind live peer connections store to the active authenticated user ID
  useEffect(() => {
    const activeUserId =
      profile?.id && isQueryableUserUuid(profile.id) ? profile.id : null;
    if (!activeUserId) {
      void usePeerConnectionsStore.getState().bindUser(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void usePeerConnectionsStore.getState().bindUser(activeUserId);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [profile?.id]);

  // Reconcile access/payments & peer Realtime connections on iOS/Android foreground resume + native push listeners
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleDeepLinkUrl = (rawUrl: string) => {
      const parsed = parseAuthAndDeepLinkUrl(rawUrl);
      if (parsed.pkceCode) {
        void supabase.auth.exchangeCodeForSession(parsed.pkceCode).catch(() => undefined);
      }
      if (parsed.courseSlug) {
        setCourseRoute(parsed.courseSlug);
        setSection('courses');
      } else if (parsed.targetSection) {
        setCourseRoute(null);
        setSection(parsed.targetSection);
      }
      if (parsed.paymentReturnStatus || parsed.paymentReturnRef) {
        const refPart = parsed.paymentReturnRef ? ` (Ref: ${parsed.paymentReturnRef})` : '';
        setSubscriptionBanner(
          `Returned from payment${refPart}. Refreshing verification status…`
        );
        void access.refresh();
        window.dispatchEvent(new CustomEvent('myscholar:payment-updated'));
      }
      // Support ?course=<uuid_or_slug> query param directly
      try {
        const u = new URL(rawUrl, window.location.origin);
        const courseParam = u.searchParams.get('course');
        if (courseParam && u.pathname.startsWith('/courses')) {
          setCourseRoute(null);
          setSection('courses');
        }
      } catch {
        // Ignore malformed deep link
      }
    };

    const cleanupLifecycle = registerNativeLifecycleHandlers({
      onResume: () => {
        if (profileRef.current?.id) {
          void access.refresh();
          const uid = profileRef.current.id;
          if (isQueryableUserUuid(uid)) {
            void usePeerConnectionsStore.getState().bindUser(uid);
          }
          window.dispatchEvent(new CustomEvent('myscholar:payment-updated'));
        }
      },
      onDeepLink: handleDeepLinkUrl,
    });

    const handleDeepLinkEvent = (event: Event) => {
      const custom = event as CustomEvent<{ url?: string }>;
      if (custom.detail?.url) {
        handleDeepLinkUrl(custom.detail.url);
      }
    };

    const handleResumeEvent = () => {
      void supabase.auth.getSession().then(({ data }) => {
        if (data.session?.access_token) {
          setSessionAccessToken(data.session.access_token);
        }
      });
    };

    window.addEventListener(DEEP_LINK_EVENT, handleDeepLinkEvent);
    window.addEventListener(APP_RESUME_EVENT, handleResumeEvent);

    void registerNativePushListeners({
      getAccessToken: async () => {
        const { data } = await supabase.auth.getSession();
        return data.session?.access_token ?? null;
      },
      onForegroundNotification: (title, body) => {
        setSubscriptionBanner(`${title}: ${body}`);
      },
    });

    return () => {
      cleanupLifecycle();
      window.removeEventListener(DEEP_LINK_EVENT, handleDeepLinkEvent);
      window.removeEventListener(APP_RESUME_EVENT, handleResumeEvent);
    };
  }, []);

  useEffect(() => {
    return () => {
      usePeerConnectionsStore.getState().stopRealtime();
    };
  }, []);

  // Poll DM unread count cleanly for global sidebar badge when signed in
  useEffect(() => {
    const dmToken =
      profile?.id === ADMIN_SESSION_PROFILE_ID
        ? adminToken || sessionAccessToken
        : sessionAccessToken || adminToken;
    const canPollDms =
      Boolean(dmToken) &&
      Boolean(profile) &&
      (isQueryableUserUuid(profile?.id) || profile?.id === ADMIN_SESSION_PROFILE_ID) &&
      !unverifiedEmail;
    if (!canPollDms) {
      setDmUnreadCount(0);
      return;
    }
    let active = true;
    const syncUnreadCount = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      try {
        const res = await fetch('/api/social/dm/threads', {
          headers: { Authorization: `Bearer ${dmToken}` },
        });
        if (!res.ok || !active) return;
        const payload = (await res.json()) as { totalUnread?: number };
        if (active && typeof payload.totalUnread === 'number') {
          setDmUnreadCount(Math.max(0, Math.trunc(payload.totalUnread)));
        }
      } catch {
        // Ignore silent badge sync failure
      }
    };
    void syncUnreadCount();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncUnreadCount();
      }
    }, 60_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [sessionAccessToken, adminToken, profile?.id, unverifiedEmail]);

  // Trigger idempotent welcome onboarding email once per user (enforced server-side via email_deliveries)
  useEffect(() => {
    if (!sessionAccessToken || !profile || !isQueryableUserUuid(profile.id)) return;
    if (unverifiedEmail) return;
    if (profile.role === 'admin' || !profile.onboarding_completed) return;
    const storageKey = `myscholar_welcome_${profile.id}`;
    try {
      if (typeof window !== 'undefined' && window.sessionStorage.getItem(storageKey)) {
        return;
      }
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(storageKey, '1');
      }
    } catch {
      // Ignore storage errors
    }
    void fetch('/api/auth/welcome-onboarding', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${sessionAccessToken}`,
      },
    }).catch(() => undefined);
  }, [sessionAccessToken, profile?.id, profile?.role, profile?.onboarding_completed, unverifiedEmail]);

  // If a prior session left /payments in the URL bar without an active payment return query,
  // normalize back to / so the landing experience starts cleanly on Dashboard.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (
      (window.location.pathname === '/payments' || window.location.pathname === '/payments/') &&
      section === 'dashboard'
    ) {
      window.history.replaceState(null, '', '/');
    }
  }, [section]);

  useEffect(() => {
    if (!profile) {
      tourCheckedForUserRef.current = null;
      setTourOpen(false);
      return;
    }

    const canEnterWorkspace =
      !isAccountSuspended(profile) &&
      (profile.onboarding_completed || profile.role === 'admin');

    if (!canEnterWorkspace) return;

    const subState = computeSubscriptionState(
      profile,
      Date.now(),
      userEntitlements,
      access.accessState
    );
    const paywallBlocked = profile.role !== 'admin' && subState.isAccessExpired;
    if (paywallBlocked) return;

    if (profile.startup_tour_dismissed_at || profile.tour_dismissed === true) {
      setTourDismissedLocally(profile.id);
      tourDismissedSessionRef.current.add(profile.id);
    }

    if (tourDismissedSessionRef.current.has(profile.id)) return;
    if (tourCheckedForUserRef.current === profile.id) return;
    tourCheckedForUserRef.current = profile.id;

    if (isForcedTourPreview()) {
      if (!tourPreviewOpenedRef.current) {
        tourPreviewOpenedRef.current = true;
        setTourOpen(true);
      }
      return;
    }

    if (
      shouldAutoOpenTour({
        userId: profile.id,
        startupTourDismissedAt: profile.startup_tour_dismissed_at,
        legacyTourDismissed: profile.tour_dismissed,
        dismissedInSession: tourDismissedSessionRef.current.has(profile.id),
      })
    ) {
      setTourOpen(true);
    }
  }, [profile, userEntitlements]);

  const handleSignOut = async () => {
    try {
      await signOutUser();
    } catch {
      // Clear local session state even if network sign-out fails
    } finally {
      applyAdminToken(null);
      setProfile(null);
      setUnverifiedEmail(null);
      setUserEntitlements(null);
      setSection('dashboard');
      if (typeof window !== 'undefined' && window.location.pathname === '/payments') {
        window.history.replaceState(null, '', '/');
      }
      setUpgradeModalOpen(false);
      setSubscriptionBanner(null);
      setAdminPortalOpen(false);
      setTourOpen(false);
      tourCheckedForUserRef.current = null;
      tourDismissedSessionRef.current.clear();
      tourPreviewOpenedRef.current = false;
    }
  };

  const renderLegalModal = () =>
    legalModalDoc ? (
      <Suspense fallback={null}>
        <LegalDocumentModal
          docId={legalModalDoc}
          onSelectDoc={(docId) => setLegalModalDoc(docId)}
          onOpenStandaloneRoute={(docId) => navigateToLegalRoute(docId)}
          onClose={() => setLegalModalDoc(null)}
        />
      </Suspense>
    ) : null;

  const renderAdminSignInModal = () =>
    adminPortalOpen ? (
      <Suspense fallback={null}>
        <AdminPortalModal
          open={adminPortalOpen}
          adminToken={adminToken}
          onAdminAuthenticated={(token) => {
            applyAdminToken(token);
            setAuthRedirectError(null);
            setAdminPortalOpen(false);
            setSubscriptionBanner(null);
            setProfile((current) =>
              current && current.id !== ADMIN_SESSION_PROFILE_ID && current.role === 'admin'
                ? normalizeProfileForSession(current)
                : createAdminSessionProfile('Admin')
            );
            setSection('admin');
          }}
          onAdminSignedOut={() => applyAdminToken(null)}
          onClose={() => setAdminPortalOpen(false)}
        />
      </Suspense>
    ) : null;

  if (activeLegalRoute) {
    return (
      <>
        <Suspense fallback={<SectionSuspenseFallback />}>
          <LegalDocumentPage
            docId={activeLegalRoute}
            onSelectDoc={(docId) => navigateToLegalRoute(docId)}
            onBackToApp={exitLegalRoute}
          />
        </Suspense>
        {renderLegalModal()}
      </>
    );
  }

  const isPasswordRecoveryRoute =
    passwordRecoveryMode ||
    (typeof window !== 'undefined' &&
      parseAuthAndDeepLinkUrl(window.location.href).isPasswordRecovery);

  if (isPasswordRecoveryRoute) {
    return (
      <>
        <Suspense fallback={<SectionSuspenseFallback />}>
          <ResetPasswordView
            userEmail={recoveryEmail}
            onOpenLegal={(docId) => setLegalModalDoc(docId)}
            onComplete={async () => {
              if (typeof window !== 'undefined') {
                window.history.replaceState(null, '', '/');
              }
              const {
                data: { session },
              } = await supabase.auth.getSession();
              if (session?.user) {
                const fallbackName = session.user.email?.split('@')[0] ?? 'scholar';
                const loadedProfile = await fetchOrCreateProfile(session.user.id, fallbackName, {
                  email: session.user.email ?? null,
                  userMetadata: session.user.user_metadata,
                });
                setProfile(normalizeProfileForSession(loadedProfile));
              }
              setPasswordRecoveryMode(false);
              setRecoveryEmail(null);
            }}
            onCancelToSignIn={async () => {
              if (typeof window !== 'undefined') {
                window.history.replaceState(null, '', '/');
              }
              await handleSignOut();
              setPasswordRecoveryMode(false);
              setRecoveryEmail(null);
            }}
          />
        </Suspense>
        {renderLegalModal()}
      </>
    );
  }

  if (initializing) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] flex flex-col items-center justify-center p-6">
        <Loader2 className="h-6 w-6 animate-spin text-[#1E3A5F]" aria-hidden="true" />
        <p className="mt-3 text-sm text-slate-600">Loading MyScholar…</p>
      </div>
    );
  }

  if (sessionError && !profile) {
    return (
      <div className="min-h-screen bg-[#F8F9FB] flex flex-col items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 text-center">
          <h1 className="font-display text-lg font-semibold text-slate-900">
            Session check failed
          </h1>
          <p className="mt-2 text-sm text-slate-600">{sessionError}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (typeof window !== 'undefined') {
                  window.location.reload();
                }
              }}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => {
                setSessionError(null);
                setProfile(null);
                void signOutUser().catch(() => undefined);
              }}
              className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
            >
              Return to Sign In
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <LocaleProvider>
        <AuthView
          onAuthenticated={(loadedProfile) => {
            setAuthRedirectError(null);
            setProfile(normalizeProfileForSession(loadedProfile));
            setSection('dashboard');
            if (typeof window !== 'undefined' && window.location.pathname === '/payments') {
              window.history.replaceState(null, '', '/');
            }
            setSubscriptionBanner(null);
          }}
          onAdminAuthenticated={(token) => {
            setAuthRedirectError(null);
            applyAdminToken(token);
            setAdminPortalOpen(false);
            setProfile(createAdminSessionProfile('Admin'));
            setSection('dashboard');
            if (typeof window !== 'undefined' && window.location.pathname === '/payments') {
              window.history.replaceState(null, '', '/');
            }
            setSubscriptionBanner(null);
          }}
          onOpenAdminPortal={() => setAdminPortalOpen(true)}
          onOpenLegal={(docId) => setLegalModalDoc(docId)}
          initialError={authRedirectError}
        />
        {renderAdminSignInModal()}
        {renderLegalModal()}
      </LocaleProvider>
    );
  }

  if (isAccountSuspended(profile)) {
    return (
      <LocaleProvider userId={profile.id} profileLocale={profile.preferred_locale}>
        <Suspense fallback={<SectionSuspenseFallback />}>
          <AccountStatusLockout
            profile={profile}
            mode="suspended"
            onProfileRefreshed={(updated) => setProfile(normalizeProfileForSession(updated))}
            onSignOut={handleSignOut}
            onOpenAdminPortal={() => setAdminPortalOpen(true)}
            onOpenLegal={(docId) => setLegalModalDoc(docId)}
          />
        </Suspense>
        {renderAdminSignInModal()}
        {renderLegalModal()}
      </LocaleProvider>
    );
  }

  if (unverifiedEmail && profile.id !== ADMIN_SESSION_PROFILE_ID) {
    return (
      <LocaleProvider userId={profile.id} profileLocale={profile.preferred_locale}>
        <Suspense fallback={<SectionSuspenseFallback />}>
          <EmailVerificationScreen
            email={unverifiedEmail}
            title="Verify your email to continue"
            backLabel="Sign Out"
            onOpenLegal={(docId) => setLegalModalDoc(docId)}
            onCheckVerified={async () => {
              const { data } = await supabase.auth.refreshSession();
              if (data.session?.user?.email_confirmed_at) return true;
              const userRes = await supabase.auth.getUser();
              return Boolean(userRes.data.user?.email_confirmed_at);
            }}
            onVerified={async () => {
              setUnverifiedEmail(null);
              const {
                data: { session },
              } = await supabase.auth.getSession();
              if (session?.user) {
                setSessionAccessToken(session.access_token ?? null);
                const fallbackName = session.user.email?.split('@')[0] ?? 'scholar';
                const loadedProfile = await fetchOrCreateProfile(session.user.id, fallbackName, {
                  email: session.user.email ?? null,
                  userMetadata: session.user.user_metadata,
                });
                setProfile(normalizeProfileForSession(loadedProfile));
              }
            }}
            onBackToSignIn={handleSignOut}
          />
        </Suspense>
        {renderAdminSignInModal()}
        {renderLegalModal()}
      </LocaleProvider>
    );
  }

  if (!profile.onboarding_completed && profile.role !== 'admin') {
    return (
      <LocaleProvider userId={profile.id} profileLocale={profile.preferred_locale}>
        <Suspense fallback={<SectionSuspenseFallback />}>
          <OnboardingWizard
            profile={profile}
            onCompleted={(updatedProfile) => {
              const normalized = normalizeProfileForSession(updatedProfile);
              setProfile(normalized);
              setSection(
                normalized.role === 'lecturer' && !isApprovedLecturer(normalized)
                  ? 'lecturer_profile'
                  : 'dashboard'
              );
            }}
            onSignedOut={() => {
              setProfile(null);
              setSection('dashboard');
            }}
            onOpenLegal={(docId) => setLegalModalDoc(docId)}
          />
        </Suspense>
        {renderAdminSignInModal()}
        {renderLegalModal()}
      </LocaleProvider>
    );
  }

  const subscriptionState = computeSubscriptionState(
    profile,
    Date.now(),
    userEntitlements,
    access.accessState
  );
  const isPaymentsOnly =
    profile.role !== 'admin' &&
    (access.accessMode === 'payments_only' || subscriptionState.isAccessExpired);

  const effectiveSection: WorkspaceSection =
    (section === 'upload' && !canUploadResources(profile)) ||
    (section === 'teaching' && !isApprovedLecturer(profile)) ||
    (section === 'studio' && !isApprovedLecturer(profile)) ||
    (section === 'lecturer_profile' && profile.role !== 'lecturer') ||
    (section === 'admin' && profile.role !== 'admin')
      ? 'dashboard'
      : section;

  const isPaywallOpen = upgradeModalOpen;

  const handleOpenUpgrade = (preferredPlan: SubscriptionPlanId = 'tier_2') => {
    setUpgradeDefaultPlan(preferredPlan);
    setUpgradeModalOpen(true);
  };

  const handlePaymentSubmitted = (paymentReference: string) => {
    setSubscriptionBanner(formatPaymentSubmittedBanner(paymentReference));
    setUpgradeModalOpen(false);
    notifyMeaningfulActionForPush('payment verification status');
  };

  const handleUpgraded = (
    updatedProfile: Profile,
    planId: SubscriptionPlanId,
    nextEntitlements?: UserEntitlement[] | null
  ) => {
    const planOption = getPlanOption(planId);
    setProfile(normalizeProfileForSession(updatedProfile));
    if (nextEntitlements !== undefined) {
      setUserEntitlements(nextEntitlements);
    }
    setUpgradeModalOpen(false);
    setSubscriptionBanner(
      `Subscription activated! ${planOption.name} (${planOption.billingLabel}) is now active for 30 days.`
    );
  };

  return (
    <LocaleProvider
      userId={profile.id}
      profileLocale={profile.preferred_locale}
      onLocaleSynced={(syncedLocale) => {
        setProfile((current) =>
          current ? { ...current, preferred_locale: syncedLocale } : current
        );
      }}
    >
      <AppShell
        activeSection={effectiveSection}
        onSelectSection={(nextSection) => {
          setCourseRoute(null);
          setSection(nextSection);
        }}
        profile={profile}
        accessToken={sessionAccessToken}
        dmUnreadCount={dmUnreadCount}
        pushPromptReason={pushPromptReason}
        onEnablePush={async () => {
          const result = await subscribeBrowserToPush({ accessToken: sessionAccessToken });
          setPushPromptReason(null);
          if (result.ok) {
            setSubscriptionBanner(result.message);
          } else {
            setSubscriptionBanner(result.message);
          }
        }}
        onDismissPushPrompt={() => {
          dismissPushPrompt();
          setPushPromptReason(null);
        }}
        onSignOut={handleSignOut}
        onOpenUpgrade={handleOpenUpgrade}
        onOpenAdminPortal={() => setAdminPortalOpen(true)}
        onOpenLegal={(docId) => setLegalModalDoc(docId)}
        onReplayTour={() => setTourOpen(true)}
        entitlements={userEntitlements}
        accessState={access.accessState}
        accessMode={isPaymentsOnly ? 'payments_only' : 'full'}
        subscriptionBanner={subscriptionBanner}
        onDismissBanner={() => setSubscriptionBanner(null)}
        onNavigateUrl={(rawUrl) => {
          const clean = (rawUrl || '').trim();
          if (!clean) return;
          if (/^https?:\/\//i.test(clean)) {
            try {
              const parsed = new URL(clean);
              if (parsed.origin === window.location.origin) {
                const pathPart = `${parsed.pathname}${parsed.search}`;
                if (pathPart.startsWith('/courses/') && pathPart.length > 9) {
                  setCourseRoute(parsed.pathname.replace('/courses/', '').replace(/\/+$/, ''));
                  return;
                }
                const seg = parsed.pathname.replace(/^\/+/, '').split('/')[0] as WorkspaceSection;
                if (seg) {
                  setCourseRoute(null);
                  setSection(seg);
                  return;
                }
              }
            } catch {
              // Ignore invalid URL
            }
            return;
          }
          if (clean.startsWith('/courses/') && !clean.startsWith('/courses?')) {
            const slug = clean.replace('/courses/', '').split(/[?#]/)[0].trim();
            if (slug) {
              setCourseRoute(slug);
              return;
            }
          }
          const pathOnly = clean.split(/[?#]/)[0].replace(/^\/+/, '').trim() as WorkspaceSection;
          if (pathOnly) {
            setCourseRoute(null);
            setSection(pathOnly);
          }
        }}
      >
        <Suspense fallback={<SectionSuspenseFallback />}>
          {courseRoute ? (
            <CoursePlayerView
              slug={courseRoute}
              profile={profile}
              paymentsOnly={isPaymentsOnly}
              activeShortCourseIds={access.activeShortCourseIds}
              onReturnToPayments={() => {
                setCourseRoute(null);
                setSection('payments');
                if (typeof window !== 'undefined') {
                  window.history.replaceState({ section: 'payments' }, '', '/payments');
                }
              }}
            />
          ) : effectiveSection === 'studio' && isApprovedLecturer(profile) ? (
            <LecturerCourseStudio profile={profile} />
          ) : effectiveSection === 'dashboard' && (
            <DashboardView
              profile={profile}
              adminToken={adminToken}
              entitlements={userEntitlements}
              onNavigate={setSection}
            />
          )}
          {effectiveSection === 'social' && <SocialHubView profile={profile} />}
          {effectiveSection === 'kuzipa' && (
            <KuzipaView profile={profile} entitlements={userEntitlements} />
          )}
          {effectiveSection === 'files' && (
            <FileHubView
              profile={profile}
              adminToken={adminToken}
              activeMaterialIds={access.activeMaterialIds}
            />
          )}
          {effectiveSection === 'videos' && <VideoHubView profile={profile} adminToken={adminToken} />}
          {!courseRoute && effectiveSection === 'courses' && <ShortCoursesView profile={profile} />}
          {effectiveSection === 'exams' && (
            <ExamFolderView profile={profile} initialTab="quizlets" />
          )}
          {effectiveSection === 'practice_exams' && (
            <ExamFolderView profile={profile} initialTab="practice_exams" />
          )}
          {(effectiveSection === 'calendar' || effectiveSection === 'reminders') && (
            <StudyCalendarView
              profile={profile}
              initialTab={effectiveSection === 'reminders' ? 'reminders' : 'all'}
              onProfileUpdated={(updated) => setProfile(normalizeProfileForSession(updated))}
              onNavigate={setSection}
            />
          )}
          {effectiveSection === 'research' && <ResearchHubView profile={profile} />}
          {effectiveSection === 'lecturers' && <LecturerHubView profile={profile} />}
          {effectiveSection === 'teaching' && isApprovedLecturer(profile) && (
            <TeachingLedgerView
              profile={profile}
              onProfileUpdated={(updated) => setProfile(normalizeProfileForSession(updated))}
            />
          )}
          {effectiveSection === 'upload' && canUploadResources(profile) && (
            <UploadResourceView
              profile={profile}
              onNavigate={setSection}
              onUploaded={(created) => {
                setSection(created.hub_type === 'video' ? 'videos' : 'files');
              }}
            />
          )}
          {effectiveSection === 'payments' && (
            <PaymentsView
              profile={profile}
              entitlements={userEntitlements}
              accessState={access.accessState}
              onEntitlementsRefreshed={(nextEnts) => {
                setUserEntitlements(nextEnts);
                void access.refresh();
              }}
              onProfileRefreshed={(updated) => setProfile(normalizeProfileForSession(updated))}
            />
          )}
          {effectiveSection === 'lecturer_profile' && profile.role === 'lecturer' && (
            <LecturerProfileView
              profile={profile}
              onProfileUpdated={(updated) => setProfile(normalizeProfileForSession(updated))}
            />
          )}
          {effectiveSection === 'profile' && (
            <ProfileView
              profile={profile}
              entitlements={userEntitlements}
              onProfileUpdated={(updated) => setProfile(normalizeProfileForSession(updated))}
              onAccountDeleted={handleSignOut}
              onReplayTour={() => setTourOpen(true)}
            />
          )}
          {effectiveSection === 'admin' && profile.role === 'admin' && (
            <AdminPortalView
              profile={profile}
              adminToken={adminToken}
              onAdminAuthenticated={(token) => applyAdminToken(token)}
              onProfileMutated={(updated) => {
                setProfile((current) =>
                  current && current.id === updated.id
                    ? normalizeProfileForSession({ ...current, ...updated })
                    : current
                );
              }}
            />
          )}
        </Suspense>
      </AppShell>

      {isPaywallOpen && (
        <Suspense fallback={null}>
          <UpgradePaywallModal
            open={isPaywallOpen}
            forced={false}
            profile={profile}
            entitlements={userEntitlements}
            defaultPlan={upgradeDefaultPlan}
            onClose={() => {
              setUpgradeModalOpen(false);
            }}
            onPaymentSubmitted={handlePaymentSubmitted}
            onUpgraded={handleUpgraded}
            onSignOut={handleSignOut}
          />
        </Suspense>
      )}

      <FirstTimeTourModal
        userId={profile.id}
        role={profile.role === 'lecturer' ? 'lecturer' : 'student'}
        isOpen={tourOpen && !isPaywallOpen && !isPaymentsOnly}
        onClose={() => setTourOpen(false)}
        onNavigate={(tabKey) => {
          setCourseRoute(null);
          setSection(tabKey as WorkspaceSection);
        }}
        onPersistDismiss={() => {
          const dismissedAt = new Date().toISOString();
          setTourDismissedLocally(profile.id);
          tourDismissedSessionRef.current.add(profile.id);
          setProfile((current) =>
            current
              ? {
                  ...current,
                  startup_tour_dismissed_at:
                    current.startup_tour_dismissed_at || dismissedAt,
                  tour_dismissed: true,
                }
              : current
          );
          if (!profile.startup_tour_dismissed_at) {
            void persistTourDismissed(profile.id, dismissedAt);
          }
        }}
      />

      {renderAdminSignInModal()}
      {renderLegalModal()}
    </LocaleProvider>
  );
}
