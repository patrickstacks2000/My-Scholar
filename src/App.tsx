import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { AppShell, type WorkspaceSection } from './components/AppShell';
import { AuthView } from './components/AuthView';
import {
  FirstTimeTourModal,
  isForcedTourPreview,
  setTourDismissedLocally,
  shouldAutoOpenTour,
} from './components/FirstTimeTourModal';

const AccountStatusLockout = lazy(() =>
  import('./components/AccountStatusLockout').then((m) => ({ default: m.AccountStatusLockout }))
);
const AdminPortalModal = lazy(() =>
  import('./components/AdminPortalModal').then((m) => ({ default: m.AdminPortalModal }))
);
const AdminPortalView = lazy(() =>
  import('./components/AdminPortalView').then((m) => ({ default: m.AdminPortalView }))
);
const CoursePlayerView = lazy(() =>
  import('./components/CoursePlayerView').then((m) => ({ default: m.CoursePlayerView }))
);
const DashboardView = lazy(() =>
  import('./components/DashboardView').then((m) => ({ default: m.DashboardView }))
);
const ExamFolderView = lazy(() =>
  import('./components/ExamFolderView').then((m) => ({ default: m.ExamFolderView }))
);
const FileHubView = lazy(() =>
  import('./components/FileHubView').then((m) => ({ default: m.FileHubView }))
);
const KuzipaView = lazy(() =>
  import('./components/KuzipaView').then((m) => ({ default: m.KuzipaView }))
);
const LecturerCourseStudio = lazy(() =>
  import('./components/LecturerCourseStudio').then((m) => ({ default: m.LecturerCourseStudio }))
);
const LecturerHubView = lazy(() =>
  import('./components/LecturerHubView').then((m) => ({ default: m.LecturerHubView }))
);
const LecturerProfileView = lazy(() =>
  import('./components/LecturerProfileView').then((m) => ({ default: m.LecturerProfileView }))
);
const LegalDocumentModal = lazy(() =>
  import('./components/LegalDocumentView').then((m) => ({ default: m.LegalDocumentModal }))
);
const LegalDocumentPage = lazy(() =>
  import('./components/LegalDocumentView').then((m) => ({ default: m.LegalDocumentPage }))
);
const OnboardingWizard = lazy(() =>
  import('./components/OnboardingWizard').then((m) => ({ default: m.OnboardingWizard }))
);
const PaymentsView = lazy(() =>
  import('./components/PaymentsView').then((m) => ({ default: m.PaymentsView }))
);
const ProfileView = lazy(() =>
  import('./components/ProfileView').then((m) => ({ default: m.ProfileView }))
);
const ResetPasswordView = lazy(() =>
  import('./components/ResetPasswordView').then((m) => ({ default: m.ResetPasswordView }))
);
const ShortCoursesView = lazy(() =>
  import('./components/ShortCoursesView').then((m) => ({ default: m.ShortCoursesView }))
);
const SocialHubView = lazy(() =>
  import('./components/SocialHubView').then((m) => ({ default: m.SocialHubView }))
);
const StudyCalendarView = lazy(() =>
  import('./components/StudyCalendarView').then((m) => ({ default: m.StudyCalendarView }))
);
const TeachingLedgerView = lazy(() =>
  import('./components/TeachingLedgerView').then((m) => ({ default: m.TeachingLedgerView }))
);
const UpgradePaywallModal = lazy(() =>
  import('./components/UpgradePaywallModal').then((m) => ({ default: m.UpgradePaywallModal }))
);
const UploadResourceView = lazy(() =>
  import('./components/UploadResourceView').then((m) => ({ default: m.UploadResourceView }))
);
const VideoHubView = lazy(() =>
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
      : window.location.pathname === '/payments' || window.location.pathname === '/payments/'
        ? 'payments'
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
  const [authRedirectError, setAuthRedirectError] = useState<string | null>(null);
  const [activeLegalRoute, setActiveLegalRoute] = useState<LegalDocId | null>(() =>
    typeof window !== 'undefined' ? parseLegalDocFromPathname(window.location.pathname) : null
  );
  const [legalModalDoc, setLegalModalDoc] = useState<LegalDocId | null>(null);
  const [tourOpen, setTourOpen] = useState(false);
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
    let mounted = true;
    let isRecoveryUrl = false;

    if (typeof window !== 'undefined') {
      const pathname = window.location.pathname;
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const searchParams = new URLSearchParams(window.location.search);
      const linkType = hashParams.get('type') || searchParams.get('type');
      const hasRecoveryHash =
        hashParams.get('type') === 'recovery' ||
        window.location.hash.includes('access_token') ||
        window.location.hash.includes('type=recovery');
      const hasCode = searchParams.has('code');
      const linkErrorDesc =
        hashParams.get('error_description') || searchParams.get('error_description');

      if (
        pathname.startsWith('/reset-password') ||
        linkType === 'recovery' ||
        hasRecoveryHash ||
        hasCode
      ) {
        isRecoveryUrl = true;
        setPasswordRecoveryMode(true);
      }
      if (linkErrorDesc) {
        setAuthRedirectError(linkErrorDesc.replace(/\+/g, ' '));
        window.history.replaceState(null, '', window.location.pathname);
      }
    }

    let deferredProfileTimer: number | null = null;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      syncCachedSessionToken(session);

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
        setSection('dashboard');
        setUpgradeModalOpen(false);
        setSubscriptionBanner(null);
        if (!isRecoveryUrl) {
          setPasswordRecoveryMode(false);
          setRecoveryEmail(null);
        }
        return;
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
              setRecoveryEmail(activeSession.user.email ?? null);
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

    return () => {
      mounted = false;
      if (deferredProfileTimer !== null) {
        window.clearTimeout(deferredProfileTimer);
      }
      subscription.unsubscribe();
    };
  }, []);

  const access = useAccessState(profile, {
    onProfileRefreshed: (updated) => setProfile(normalizeProfileForSession(updated)),
    onSubscriptionExpired: () => {
      setCourseRoute(null);
      setSection('payments');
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

  useEffect(() => {
    return () => {
      usePeerConnectionsStore.getState().stopRealtime();
    };
  }, []);

  // Enforce payments_only routing: keep user on /payments unless viewing an already-purchased short course
  useEffect(() => {
    if (!profile || profile.role === 'admin') return;
    if (isAccountSuspended(profile) || !profile.onboarding_completed) return;
    if (access.accessMode !== 'payments_only') return;

    const viewingCourse = Boolean(courseRoute);
    if (viewingCourse) {
      // CoursePlayerView itself verifies whether this course is unlocked in activeShortCourseIds
      return;
    }

    if (section !== 'payments') {
      setSection('payments');
    }
    if (typeof window !== 'undefined' && window.location.pathname !== '/payments') {
      window.history.replaceState({ section: 'payments' }, '', '/payments');
    }
  }, [profile, access.accessMode, section, courseRoute]);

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

    const subState = computeSubscriptionState(profile, Date.now(), userEntitlements);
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
      setUserEntitlements(null);
      setSection('dashboard');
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
      (window.location.pathname.startsWith('/reset-password') ||
        window.location.search.includes('code=') ||
        window.location.hash.includes('type=recovery')));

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
      <>
        <AuthView
          onAuthenticated={(loadedProfile) => {
            setAuthRedirectError(null);
            setProfile(normalizeProfileForSession(loadedProfile));
            setSection('dashboard');
            setSubscriptionBanner(null);
          }}
          onAdminAuthenticated={(token) => {
            setAuthRedirectError(null);
            applyAdminToken(token);
            setAdminPortalOpen(false);
            setProfile(createAdminSessionProfile('Admin'));
            setSection('dashboard');
            setSubscriptionBanner(null);
          }}
          onOpenAdminPortal={() => setAdminPortalOpen(true)}
          onOpenLegal={(docId) => setLegalModalDoc(docId)}
          initialError={authRedirectError}
        />
        {renderAdminSignInModal()}
        {renderLegalModal()}
      </>
    );
  }

  if (isAccountSuspended(profile)) {
    return (
      <>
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
      </>
    );
  }

  if (!profile.onboarding_completed && profile.role !== 'admin') {
    return (
      <>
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
      </>
    );
  }

  const subscriptionState = computeSubscriptionState(profile, Date.now(), userEntitlements);
  const isPaymentsOnly =
    profile.role !== 'admin' &&
    (access.accessMode === 'payments_only' || subscriptionState.isAccessExpired);

  const effectiveSection: WorkspaceSection = isPaymentsOnly
    ? 'payments'
    : (section === 'upload' && !canUploadResources(profile)) ||
        (section === 'teaching' && !isApprovedLecturer(profile)) ||
        (section === 'studio' && !isApprovedLecturer(profile)) ||
        (section === 'lecturer_profile' && profile.role !== 'lecturer') ||
        (section === 'admin' && profile.role !== 'admin')
      ? 'dashboard'
      : section;

  const isPaywallOpen = upgradeModalOpen;

  const handleOpenUpgrade = (preferredPlan: SubscriptionPlanId = 'tier_2') => {
    if (isPaymentsOnly) {
      setCourseRoute(null);
      setSection('payments');
      if (typeof window !== 'undefined' && window.location.pathname !== '/payments') {
        window.history.pushState({ section: 'payments' }, '', '/payments');
      }
      return;
    }
    setUpgradeDefaultPlan(preferredPlan);
    setUpgradeModalOpen(true);
  };

  const handlePaymentSubmitted = (paymentReference: string) => {
    setSubscriptionBanner(formatPaymentSubmittedBanner(paymentReference));
    setUpgradeModalOpen(false);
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
    <>
      <AppShell
        activeSection={effectiveSection}
        onSelectSection={(nextSection) => {
          if (isPaymentsOnly && nextSection !== 'payments') {
            setCourseRoute(null);
            setSection('payments');
            return;
          }
          setCourseRoute(null);
          setSection(nextSection);
        }}
        profile={profile}
        onSignOut={handleSignOut}
        onOpenUpgrade={handleOpenUpgrade}
        onOpenAdminPortal={() => setAdminPortalOpen(true)}
        onOpenLegal={(docId) => setLegalModalDoc(docId)}
        onReplayTour={() => setTourOpen(true)}
        entitlements={userEntitlements}
        accessMode={isPaymentsOnly ? 'payments_only' : 'full'}
        subscriptionBanner={subscriptionBanner}
        onDismissBanner={() => setSubscriptionBanner(null)}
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
              entitlements={userEntitlements}
              onNavigate={setSection}
            />
          )}
          {effectiveSection === 'social' && <SocialHubView profile={profile} />}
          {effectiveSection === 'kuzipa' && (
            <KuzipaView profile={profile} entitlements={userEntitlements} />
          )}
          {effectiveSection === 'files' && <FileHubView profile={profile} />}
          {effectiveSection === 'videos' && <VideoHubView profile={profile} />}
          {!courseRoute && effectiveSection === 'courses' && <ShortCoursesView profile={profile} />}
          {effectiveSection === 'exams' && (
            <ExamFolderView profile={profile} initialTab="quizlets" />
          )}
          {effectiveSection === 'practice_exams' && (
            <ExamFolderView profile={profile} initialTab="practice_exams" />
          )}
          {effectiveSection === 'calendar' && (
            <StudyCalendarView
              profile={profile}
              onProfileUpdated={(updated) => setProfile(normalizeProfileForSession(updated))}
              onNavigate={setSection}
            />
          )}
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
          if (!profile.startup_tour_dismissed_at || profile.tour_dismissed !== true) {
            void persistTourDismissed(profile.id, dismissedAt);
          }
        }}
      />

      {renderAdminSignInModal()}
      {renderLegalModal()}
    </>
  );
}
