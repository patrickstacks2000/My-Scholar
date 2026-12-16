import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpenCheck,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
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
import { BrandMark } from './BrandMark';

export type WorkspaceSection =
  | 'dashboard'
  | 'social'
  | 'kuzipa'
  | 'files'
  | 'videos'
  | 'courses'
  | 'exams'
  | 'practice_exams'
  | 'calendar'
  | 'lecturers'
  | 'teaching'
  | 'upload'
  | 'profile'
  | 'admin';

interface AppShellProps {
  activeSection: WorkspaceSection;
  onSelectSection: (section: WorkspaceSection) => void;
  profile: Profile;
  onSignOut: () => void;
  onOpenUpgrade: (preferredPlan?: SubscriptionPlanId) => void;
  onOpenAdminPortal?: () => void;
  subscriptionBanner?: string | null;
  onDismissBanner?: () => void;
  children: React.ReactNode;
}

const SECTION_TITLES: Record<WorkspaceSection, string> = {
  dashboard: 'Dashboard',
  social: 'Social Hub',
  kuzipa: 'Kuzipa AI',
  files: 'File Hub',
  videos: 'Video Hub',
  courses: 'Short Courses',
  exams: 'Exam Folder & Quizlets',
  practice_exams: 'Practice Exams',
  calendar: 'Study Calendar',
  lecturers: 'Lecturer Marketplace',
  teaching: 'Teaching & Ledger',
  upload: 'Upload Study Material',
  profile: 'Academic Profile',
  admin: 'Admin Portal',
};

export function AppShell({
  activeSection,
  onSelectSection,
  profile,
  onSignOut,
  onOpenUpgrade,
  onOpenAdminPortal,
  subscriptionBanner,
  onDismissBanner,
  children,
}: AppShellProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const subState = computeSubscriptionState(profile);
  const allowUpload = canUploadResources(profile);
  const showTeachingTab = isApprovedLecturer(profile);
  const isAdmin = profile.role === 'admin';

  const navItems: Array<{
    id: WorkspaceSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'files', label: 'File Hub', icon: FileText },
    { id: 'videos', label: 'Video Hub', icon: PlaySquare },
    { id: 'kuzipa', label: 'Kuzipa AI', icon: Sparkles },
    { id: 'exams', label: 'Exam Folder & Quizlets', icon: BookOpenCheck },
    { id: 'practice_exams', label: 'Practice Exams', icon: ClipboardCheck },
    { id: 'calendar', label: 'Study Calendar', icon: CalendarDays },
    { id: 'courses', label: 'Short Courses', icon: Layers },
    { id: 'lecturers', label: 'Lecturer Marketplace', icon: GraduationCap },
    { id: 'social', label: 'Social Hub', icon: Users },
    ...(showTeachingTab
      ? [{ id: 'teaching' as const, label: 'Teaching & Ledger', icon: Briefcase }]
      : []),
    ...(allowUpload
      ? [{ id: 'upload' as const, label: 'Upload Resource', icon: Upload }]
      : []),
    { id: 'profile', label: 'Academic Profile', icon: UserCircle },
    ...(isAdmin
      ? [{ id: 'admin' as const, label: 'Admin Portal', icon: ShieldCheck }]
      : []),
  ];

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

  return (
    <div className="min-h-screen bg-[#F8F9FB] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-slate-200">
        <div className="flex items-center gap-2.5 px-6 py-5 border-b border-slate-200">
          <BrandMark className="size-8 shrink-0" />
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
            MyScholar
          </span>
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
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-2">
          <div className="mb-2 px-2">
            <p className="text-sm font-medium text-slate-900 truncate">
              {profile.full_name || profile.username}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 truncate">
              {roleLabel} · {subState.detailLabel}
            </p>
          </div>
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
          <aside className="relative z-10 flex h-full w-72 max-w-[85vw] flex-col bg-white border-r border-slate-200">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200">
              <div className="flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900">
                <BrandMark className="size-8 shrink-0" />
                <span>MyScholar</span>
              </div>
              <button
                type="button"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-slate-600 hover:bg-slate-100"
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
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 space-y-2">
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
      <div className="flex-1 flex flex-col min-w-0 lg:pl-64">
        <header className="sticky top-0 z-20 bg-white/95 backdrop-blur-xs border-b border-slate-200 px-5 sm:px-8 py-3.5">
          <div className="max-w-6xl mx-auto flex items-center justify-between gap-8">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                aria-label="Open navigation menu"
                onClick={() => setMobileMenuOpen(true)}
                className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
              >
                <Menu className="h-5 w-5" />
              </button>
              <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm min-w-0">
                <BrandMark alt="MyScholar" className="hidden size-6 shrink-0 min-[380px]:block sm:hidden" />
                <span className="text-slate-500 whitespace-nowrap hidden sm:inline">
                  MyScholar
                </span>
                <span className="text-slate-400 hidden sm:inline" aria-hidden="true">
                  /
                </span>
                <span className="font-display font-semibold text-slate-900 truncate">
                  {SECTION_TITLES[activeSection]}
                </span>
              </nav>
            </div>

            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              {subState.isTrialActive && (
                <>
                  <span
                    data-testid="subscription-status-badge"
                    className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-900 whitespace-nowrap shrink-0"
                  >
                    {subState.topBarBadgeLabel}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenUpgrade('tier_2')}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                  >
                    Upgrade
                  </button>
                </>
              )}

              {!subState.isTrialActive && subState.normalizedTier === 'tier_1' && (
                <>
                  <span
                    data-testid="subscription-status-badge"
                    className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 whitespace-nowrap shrink-0"
                  >
                    <span>Tier 1 · ZMW 25/mo</span>
                    <span className="hidden sm:inline">&nbsp;(Course-Aligned)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenUpgrade('tier_2')}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                  >
                    Upgrade to Pro
                  </button>
                </>
              )}

              {!subState.isTrialActive && subState.normalizedTier === 'tier_2' && (
                <span
                  data-testid="subscription-status-badge"
                  className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900 whitespace-nowrap shrink-0"
                >
                  {isAdmin ? (
                    <span>Tier 2 Pro · Admin Unlimited</span>
                  ) : (
                    <>
                      <span>Tier 2 Pro · ZMW 50/mo</span>
                      <span className="hidden sm:inline">&nbsp;(Unlimited)</span>
                    </>
                  )}
                </span>
              )}

              {subState.isAccessExpired && (
                <>
                  <span
                    data-testid="subscription-status-badge"
                    className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-800 whitespace-nowrap shrink-0"
                  >
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Trial Ended</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenUpgrade('tier_2')}
                    className="rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F]"
                  >
                    Select Plan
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
            </div>
          </div>
        </header>

        <main className="flex-1 px-5 sm:px-8 py-8">
          <div className="max-w-6xl mx-auto space-y-6">
            {subscriptionBanner && (
              <div
                role="status"
                className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2
                    className="h-4 w-4 text-emerald-600 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{subscriptionBanner}</span>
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
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
