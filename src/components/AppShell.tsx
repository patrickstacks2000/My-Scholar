import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  CreditCard,
  Download,
  FileText,
  GraduationCap,
  Layers,
  LayoutDashboard,
  LogOut,
  Menu,
  PlaySquare,
  ShieldCheck,
  Sparkles,
  Upload,
  UserCheck,
  UserCircle,
  Users,
  X,
} from 'lucide-react';
import {
  canUploadResources,
  isApprovedLecturer,
  type Profile,
} from '../utils/academic';
import {
  computeSubscriptionState,
  type SubscriptionPlanId,
} from '../utils/subscription';
import {
  SUBSCRIPTION_EXPIRED_BANNER,
  type AccessMode,
  type UserAccessState,
  type UserEntitlement,
} from '../utils/entitlements';
import { dispatchOpenLegalDocument, type LegalDocId } from '../utils/legalDocs';
import { BrandLogo } from './BrandLogo';
import { InitialsAvatar } from './InitialsAvatar';
import { LegalFooterBar } from './LegalFooterBar';
import { NotificationsBellDrawer } from './NotificationsBellDrawer';
import { OfflineBanner } from './OfflineBanner';
import { usePWAInstall } from '../hooks/usePWAInstall';

export type WorkspaceSection =
  | 'dashboard'
  | 'social'
  | 'kuzipa'
  | 'files'
  | 'videos'
  | 'courses'
  | 'studio'
  | 'exams'
  | 'practice_exams'
  | 'calendar'
  | 'lecturers'
  | 'teaching'
  | 'upload'
  | 'payments'
  | 'lecturer_profile'
  | 'profile'
  | 'admin';

interface AppShellProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  profile: Profile;
  accessToken?: string | null;
  dmUnreadCount?: number;
  pushPromptReason?: string | null;
  onEnablePush?: () => void;
  onDismissPushPrompt?: () => void;
  onSignOut: () => void;
  onOpenUpgrade: (preferredPlan?: SubscriptionPlanId) => void;
  onOpenAdminPortal?: () => void;
  onOpenLegal?: (docId: LegalDocId) => void;
  onReplayTour?: () => void;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  accessState?: Pick<
    UserAccessState,
    'access_mode' | 'subscription_status' | 'subscription_expires_at'
  > | null;
  accessMode?: AccessMode;
  subscriptionBanner?: string | null;
  onDismissBanner?: () => void;
  onNavigateUrl?: (url: string) => void;
  children: React.ReactNode;
}

const SECTION_TITLES: Record<WorkspaceSection, string> = {
  dashboard: 'Dashboard',
  social: 'Social Hub',
  kuzipa: 'Kuzipa AI',
  files: 'File Hub',
  videos: 'Video Hub',
  courses: 'Short Courses',
  studio: 'Course Studio',
  exams: 'Exam Folder & Quizlets',
  practice_exams: 'Practice Exams',
  calendar: 'Study Calendar',
  lecturers: 'Lecturer Marketplace',
  teaching: 'Teaching & Ledger',
  upload: 'Upload Study Material',
  payments: 'Payments & Manual Verification',
  lecturer_profile: 'Lecturer Profile',
  profile: 'Academic Profile',
  admin: 'Admin Portal',
};

export function AppShell({
  activeSection,
  onSelectSection,
  profile,
  accessToken,
  dmUnreadCount = 0,
  pushPromptReason,
  onEnablePush,
  onDismissPushPrompt,
  onSignOut,
  onOpenUpgrade,
  onOpenAdminPortal,
  onOpenLegal,
  onReplayTour,
  entitlements,
  accessState,
  accessMode,
  subscriptionBanner,
  onDismissBanner,
  onNavigateUrl,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const { isInstallable, isInstalled, install } = usePWAInstall();
  const subState = computeSubscriptionState(profile, Date.now(), entitlements, accessState);
  const allowUpload = canUploadResources(profile);
  const showTeachingTab = isApprovedLecturer(profile);
  const isLecturerRole = profile.role === 'lecturer';
  const isUnverifiedLecturer = isLecturerRole && !showTeachingTab;
  const isAdmin = profile.role === 'admin';
  const isPaymentsOnly = !isAdmin && (accessMode === 'payments_only' || subState.isAccessExpired);
  const openLegal = (docId: LegalDocId) => {
    if (onOpenLegal) {
      onOpenLegal(docId);
    } else {
      dispatchOpenLegalDocument(docId);
    }
  };

  const fullNavItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeDot?: boolean;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'social', label: 'Social Hub', icon: Users },
    { id: 'lecturers', label: 'Lecturer Marketplace', icon: GraduationCap },
    { id: 'files', label: 'File Hub', icon: FileText },
    { id: 'videos', label: 'Video Hub', icon: PlaySquare },
    { id: 'kuzipa', label: 'Kuzipa AI', icon: Sparkles },
    { id: 'exams', label: 'Exam Folder & Quizlets', icon: BookOpenCheck },
    { id: 'practice_exams', label: 'Practice Exams', icon: ClipboardCheck },
    { id: 'calendar', label: 'Study Calendar', icon: CalendarDays },
    { id: 'courses', label: 'Short Courses', icon: Layers },
    ...(showTeachingTab
      ? [{ id: 'studio' as const, label: 'Course Studio', icon: BookOpenCheck }]
      : []),
    ...(showTeachingTab
      ? [{ id: 'teaching' as const, label: 'Teaching & Ledger', icon: Briefcase }]
      : []),
    ...(allowUpload
      ? [{ id: 'upload' as const, label: 'Upload Resource', icon: Upload }]
      : []),
    { id: 'payments', label: 'Payments & Receipts', icon: CreditCard },
    ...(isLecturerRole
      ? [
          {
            id: 'lecturer_profile' as const,
            label: 'Lecturer Profile',
            icon: UserCheck,
            badgeDot: isUnverifiedLecturer,
          },
        ]
      : []),
    { id: 'profile', label: 'Academic Profile', icon: UserCircle },
    ...(isAdmin
      ? [{ id: 'admin' as const, label: 'Admin Portal', icon: ShieldCheck }]
      : []),
  ];

  const navItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeDot?: boolean;
  }> = fullNavItems;

  const handleNavClick = (section: WorkspaceSection) => {
    if (section === 'admin' && !isAdmin && onOpenAdminPortal) {
      onOpenAdminPortal();
      setMobileMenuOpen(false);
      return;
    }
    onSelectSection(section);
    setMobileMenuOpen(false);
  };

  const roleLabel =
    profile.role === 'admin'
      ? 'Admin'
      : profile.role === 'lecturer'
      ? 'Lecturer'
      : 'Student';

  const isKuzipaMobileFull = activeSection === 'kuzipa';

  return (
    <div
      className={`bg-[#F8F9FB] flex w-full max-w-full overflow-x-hidden ${
        isKuzipaMobileFull
          ? 'h-[100dvh] overflow-hidden lg:h-auto lg:min-h-[100dvh] lg:overflow-visible'
          : 'min-h-[100dvh]'
      }`}
    >
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200 pt-safe pb-safe pl-safe">
        <div className="px-5 py-4 border-b border-slate-200">
          <BrandLogo size="sm" />
        </div>

        <nav aria-label="Primary navigation" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] ${
                  isActive
                    ? 'bg-[#1E3A5F] text-white'
                    : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
                {item.id === 'social' && dmUnreadCount > 0 && (
                  <span
                    className={`ml-auto min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center tabular-nums shrink-0 ${
                      isActive ? 'bg-white text-[#1E3A5F]' : 'bg-red-600 text-white'
                    }`}
                    aria-label={`${dmUnreadCount} unread direct messages`}
                  >
                    {dmUnreadCount > 99 ? '99+' : dmUnreadCount}
                  </span>
                )}
                {item.badgeDot && (
                  <span
                    className="ml-auto h-2 w-2 rounded-full bg-amber-500 shrink-0"
                    title="Verification pending"
                    aria-label="Verification pending"
                  />
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2">
          <div className="mb-3 flex items-center gap-3 px-2">
            <InitialsAvatar
              name={profile.full_name || profile.username}
              id={profile.id}
              size="md"
            />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium text-slate-900">
                {profile.full_name || profile.username}
              </p>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                {roleLabel} · {subState.detailLabel}
              </p>
            </div>
          </div>
          {isInstallable && !isInstalled && (
            <button
              type="button"
              onClick={() => void install()}
              className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-3 py-2 text-sm font-semibold text-white hover:bg-[#162C49] transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Install App</span>
            </button>
          )}
          {onReplayTour && (
            <button
              type="button"
              onClick={onReplayTour}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
            >
              <Compass className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
              <span>Replay Tour</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
          >
            <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            aria-hidden="true"
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-950/40"
          />
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-white border-r border-slate-200 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <BrandLogo size="sm" />
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav aria-label="Mobile navigation" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#1E3A5F] text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.id === 'social' && dmUnreadCount > 0 && (
                      <span
                        className={`ml-auto min-w-[20px] h-5 px-1.5 rounded-full text-[11px] font-semibold flex items-center justify-center tabular-nums shrink-0 ${
                          isActive ? 'bg-white text-[#1E3A5F]' : 'bg-red-600 text-white'
                        }`}
                        aria-label={`${dmUnreadCount} unread direct messages`}
                      >
                        {dmUnreadCount > 99 ? '99+' : dmUnreadCount}
                      </span>
                    )}
                    {item.badgeDot && (
                      <span
                        className="ml-auto h-2 w-2 rounded-full bg-amber-500 shrink-0"
                        title="Verification pending"
                        aria-label="Verification pending"
                      />
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="space-y-3 border-t border-slate-200 p-4">
              <div className="flex items-center gap-3 px-2">
                <InitialsAvatar
                  name={profile.full_name || profile.username}
                  id={profile.id}
                  size="md"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900">
                    {profile.full_name || profile.username}
                  </p>
                  <p className="truncate text-xs text-slate-500">{roleLabel}</p>
                </div>
              </div>
              {isInstallable && !isInstalled && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    void install();
                  }}
                  className="w-full flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-3 py-2 text-sm font-semibold text-white hover:bg-[#162C49]"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Install App</span>
                </button>
              )}
              {onReplayTour && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onReplayTour();
                  }}
                  className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Compass className="h-4 w-4 shrink-0 text-[#1E3A5F]" aria-hidden="true" />
                  <span>Replay Tour</span>
                </button>
              )}
              <button
                type="button"
                onClick={onSignOut}
                className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div
        className={`flex-1 flex flex-col min-w-0 lg:pl-64 ${
          isKuzipaMobileFull ? 'h-[100dvh] overflow-hidden lg:h-auto lg:overflow-visible' : ''
        }`}
      >
        <OfflineBanner
          onOpenOfflineLibrary={() => handleNavClick('files')}
        />
        <header className="shrink-0 sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-slate-200 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2 sm:py-3.5 pl-[max(0.625rem,env(safe-area-inset-left))] pr-[max(0.625rem,env(safe-area-inset-right))] sm:px-8">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-1.5 sm:gap-6 min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden min-h-[44px] min-w-[44px] shrink-0 inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                <Menu className="h-5 w-5" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 whitespace-nowrap hidden sm:inline">
                  MyScholar
                </span>
                <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-display font-semibold text-slate-900 truncate text-[13px] sm:text-sm">
                  {SECTION_TITLES[activeSection]}
                </span>
              </nav>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
              {subState.isTrialActive && (
                <>
                  <span
                    data-testid="subscription-status-badge"
                    className="hidden xs:inline-flex sm:inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium text-amber-900 whitespace-nowrap shrink-0 max-w-[110px] sm:max-w-none truncate"
                  >
                    {subState.topBarBadgeLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenUpgrade('tier_2')}
                    className="rounded-lg bg-[#1E3A5F] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                  >
                    <span className="sm:hidden">Subscribe</span>
                    <span className="hidden sm:inline">Subscribe · ZMW 30/mo</span>
                  </button>
                </>
              )}

              {!subState.isTrialActive && subState.normalizedTier === 'tier_2' && (
                <span
                  data-testid="subscription-status-badge"
                  title={subState.detailLabel}
                  className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium text-emerald-900 whitespace-nowrap shrink-0"
                >
                  {isAdmin ? (
                    <>
                      <span className="sm:hidden">Admin</span>
                      <span className="hidden sm:inline">Admin · Unlimited</span>
                    </>
                  ) : (
                    <>
                      <span className="sm:hidden">Active</span>
                      <span className="hidden sm:inline">Subscribed · ZMW 30/mo</span>
                    </>
                  )}
                </span>
              )}

              {subState.isAccessExpired && (
                <>
                  <span
                    data-testid="subscription-status-badge"
                    className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-red-50 px-2 sm:px-2.5 py-1 sm:py-1.5 text-[11px] sm:text-xs font-medium text-red-800 whitespace-nowrap shrink-0 max-w-[104px] sm:max-w-none truncate"
                  >
                    <AlertCircle className="h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0" aria-hidden="true" />
                    <span className="sm:hidden">Expired</span>
                    <span className="hidden sm:inline">{subState.topBarBadgeLabel}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenUpgrade('tier_2')}
                    className="rounded-lg bg-[#1E3A5F] px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                  >
                    <span className="sm:hidden">{subState.hasExpiredSubscription ? 'Renew' : 'Pay'}</span>
                    <span className="hidden sm:inline">
                      {subState.hasExpiredSubscription ? 'Renew · ZMW 30/mo' : 'Subscribe · ZMW 30/mo'}
                    </span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() =>
                  handleNavClick(activeSection === 'files' ? 'videos' : 'files')
                }
                className="hidden md:inline-flex rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                {activeSection === 'files' ? 'Browse Video Hub' : 'Browse File Hub'}
              </button>

              <NotificationsBellDrawer
                userId={profile.id}
                accessToken={accessToken ?? null}
                onNavigateSection={(sec) => handleNavClick(sec as WorkspaceSection)}
                onNavigateUrl={onNavigateUrl}
              />

              <button
                type="button"
                onClick={onSignOut}
                title="One-tap sign out"
                aria-label="Sign out"
                className="inline-flex min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-0 sm:h-auto sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white sm:px-2.5 sm:py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <main
          className={
            isKuzipaMobileFull
              ? 'flex-1 min-h-0 flex flex-col overflow-hidden p-0 lg:px-8 lg:py-8 lg:overflow-visible'
              : 'flex-1 px-4 sm:px-8 py-6 sm:py-8'
          }
        >
          <div
            className={
              isKuzipaMobileFull
                ? 'flex-1 min-h-0 flex flex-col w-full lg:max-w-6xl lg:mx-auto lg:space-y-6 overflow-hidden lg:overflow-visible'
                : 'max-w-6xl mx-auto space-y-6'
            }
          >
            {isPaymentsOnly && (
              <div
                role="alert"
                data-testid="payments-only-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm font-medium text-amber-950"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertCircle
                    className="h-4 w-4 text-amber-700 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{SUBSCRIPTION_EXPIRED_BANNER}</span>
                </div>
                {activeSection !== 'payments' && (
                  <button
                    type="button"
                    onClick={() => handleNavClick('payments')}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
                  >
                    Go to Payments
                  </button>
                )}
              </div>
            )}
            {subscriptionBanner && (
              <div
                role="status"
                className={`flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs sm:text-sm text-emerald-950 shrink-0 ${
                  isKuzipaMobileFull ? 'mx-3 mt-2 lg:mx-0 lg:mt-0' : ''
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2
                    className="h-4 w-4 text-emerald-600 shrink-0"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 break-words">{subscriptionBanner}</span>
                </div>
                {onDismissBanner && (
                  <button
                    type="button"
                    aria-label="Dismiss subscription notice"
                    onClick={onDismissBanner}
                    className="p-1 rounded-md text-emerald-800 hover:bg-emerald-100 shrink-0"
                  >
                    <X className="h-4 w-4" />
                  </button>
                )}
              </div>
            )}
            {pushPromptReason && onEnablePush && (
              <div
                role="region"
                aria-label="Notification alert preference"
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs sm:text-sm text-slate-800 shrink-0"
              >
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900">Get instant alerts for {pushPromptReason}</p>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Enable push alerts so you are notified immediately when payment receipts or study updates finish.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {onDismissPushPrompt && (
                    <button
                      type="button"
                      onClick={onDismissPushPrompt}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Not now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onEnablePush}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49]"
                  >
                    Enable Alerts
                  </button>
                </div>
              </div>
            )}
            {children}
          </div>
        </main>

        <div className={isKuzipaMobileFull ? 'hidden lg:block' : 'pb-[env(safe-area-inset-bottom)] px-safe'}>
          <LegalFooterBar onOpenLegal={openLegal} />
        </div>
      </div>
    </div>
  );
}
