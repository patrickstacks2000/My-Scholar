import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BarChart3,
  BookOpenCheck,
  CalendarDays,
  ExternalLink,
  FileText,
  Film,
  Layers,
  Link2,
  Lock,
  PlaySquare,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Upload,
} from 'lucide-react';
import {
  ADMIN_SESSION_PROFILE_ID,
  fetchDashboardResources,
  fetchExamCountdowns,
  fetchInstitutionsAndPrograms,
  fetchMyShortCourseEnrollments,
  fetchPracticeAttempts,
  fetchShortCourses,
  subscribeToShortCourses,
  fetchWeeklyStudyTopics,
} from '../lib/supabase';
import {
  canUploadResources,
  filterRealResourcesOnly,
  formatCategoryLabel,
  formatDurationSeconds,
  getSavedCoursesForProfile,
  isApprovedLecturer,
  type Institution,
  type Profile,
  type Program,
  type Resource,
} from '../utils/academic';
import {
  buildRealAnalyticsBoard,
  type AnalyticsWindowDays,
} from '../utils/engagement';
import {
  isExternalLinkStub,
  isLocallyUploadedResource,
  resourceMatchesUserProgramOrInstitution,
} from '../utils/fileHubSearch';
import type { PracticeAttempt } from '../utils/examFolder';
import type { ShortCourse, ShortCourseEnrollment } from '../utils/shortCourses';
import {
  getWeekStartIso,
  type ExamCountdown,
  type WeeklyStudyTopic,
} from '../utils/studyCalendar';
import { computeSubscriptionState } from '../utils/subscription';
import type { UserEntitlement } from '../utils/entitlements';
import type { WorkspaceSection } from './AppShell';
import { AdminDashboardSummaryCard } from './AdminDashboardSummaryCard';

const DashboardActivityChart = lazy(() => import('./DashboardActivityChart'));
const UploadResourceModal = lazy(() =>
  import('./UploadResourceModal').then((m) => ({ default: m.UploadResourceModal }))
);

interface DashboardViewProps {
  profile: Profile;
  adminToken?: string | null;
  entitlements?: ReadonlyArray<UserEntitlement> | null;
  onNavigate: (section: WorkspaceSection) => void;
}

export function DashboardView({
  profile,
  adminToken,
  entitlements,
  onNavigate,
}: DashboardViewProps) {
  const [resources, setResources] = useState<Resource[]>([]);
  const [allInstitutions, setAllInstitutions] = useState<Institution[]>([]);
  const [institution, setInstitution] = useState<Institution | null>(null);
  const [program, setProgram] = useState<Program | null>(null);
  const [practiceAttempts, setPracticeAttempts] = useState<PracticeAttempt[]>([]);
  const [shortCourses, setShortCourses] = useState<ShortCourse[]>([]);
  const [shortCourseTotalCount, setShortCourseTotalCount] = useState<number>(0);
  const [shortCourseEnrollments, setShortCourseEnrollments] = useState<ShortCourseEnrollment[]>([]);
  const [weeklyTopics, setWeeklyTopics] = useState<WeeklyStudyTopic[]>([]);
  const [examCountdowns, setExamCountdowns] = useState<ExamCountdown[]>([]);
  const [analyticsWindow, setAnalyticsWindow] = useState<AnalyticsWindowDays>(7);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [recentScope, setRecentScope] = useState<'all' | 'mine'>('all');

  const loadEpochRef = useRef(0);

  const loadDashboard = async (forceRefresh: boolean = false) => {
    const epoch = ++loadEpochRef.current;
    setLoading(true);
    setErrorMessage(null);
    try {
      const isRealUser = Boolean(profile.id && profile.id !== ADMIN_SESSION_PROFILE_ID);
      const currentWeekIso = getWeekStartIso();

      const [resourceRes, catalogRes] = await Promise.allSettled([
        fetchDashboardResources({ forceRefresh }),
        fetchInstitutionsAndPrograms({ forceRefresh }),
      ]);

      if (loadEpochRef.current !== epoch) return;

      if (resourceRes.status === 'fulfilled') {
        setResources(resourceRes.value);
      } else {
        throw resourceRes.reason;
      }

      const loadWarnings: string[] = [];

      if (catalogRes.status === 'fulfilled') {
        setAllInstitutions(catalogRes.value.institutions);
        setInstitution(
          catalogRes.value.institutions.find((inst) => inst.id === profile.institution_id) ?? null
        );
        setProgram(
          catalogRes.value.programs.find((prog) => prog.id === profile.program_id) ?? null
        );
      } else {
        loadWarnings.push(
          catalogRes.reason instanceof Error ? catalogRes.reason.message : 'Unable to load institutions.'
        );
      }

      setLoading(false);

      // Defer non-critical secondary analytics/calendar fetches until after first paint
      const runSecondaryFetches = () => {
        if (loadEpochRef.current !== epoch) return;
        void Promise.allSettled([
          isRealUser ? fetchPracticeAttempts(profile.id) : Promise.resolve([]),
          fetchShortCourses({ forceRefresh }),
          isRealUser ? fetchMyShortCourseEnrollments(profile.id) : Promise.resolve([]),
          isRealUser
            ? fetchWeeklyStudyTopics(profile.id, currentWeekIso)
            : Promise.resolve([]),
          isRealUser ? fetchExamCountdowns(profile.id) : Promise.resolve([]),
        ]).then(([attemptsRes, coursesRes, enrollmentsRes, weeklyRes, countdownsRes]) => {
          if (loadEpochRef.current !== epoch) return;
          const secondaryFailures: string[] = [...loadWarnings];

          if (attemptsRes.status === 'fulfilled') {
            setPracticeAttempts(attemptsRes.value);
          } else {
            setPracticeAttempts([]);
            secondaryFailures.push('practice attempts');
          }

          if (coursesRes.status === 'fulfilled') {
            const rows = coursesRes.value;
            setShortCourses(rows);
            setShortCourseTotalCount((rows as unknown as { count?: number }).count ?? rows.length);
          } else {
            setShortCourses([]);
            setShortCourseTotalCount(0);
            secondaryFailures.push('short courses');
          }

          if (enrollmentsRes.status === 'fulfilled') {
            setShortCourseEnrollments(enrollmentsRes.value);
          } else {
            setShortCourseEnrollments([]);
            secondaryFailures.push('enrollments');
          }

          if (weeklyRes.status === 'fulfilled') {
            setWeeklyTopics(weeklyRes.value);
          } else {
            setWeeklyTopics([]);
            secondaryFailures.push('weekly study topics');
          }

          if (countdownsRes.status === 'fulfilled') {
            setExamCountdowns(countdownsRes.value);
          } else {
            setExamCountdowns([]);
            secondaryFailures.push('exam countdowns');
          }

          if (secondaryFailures.length > 0) {
            setErrorMessage(
              `Some dashboard data could not be loaded (${secondaryFailures.join(', ')}).`
            );
          }
        });
      };

      if (!forceRefresh && typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          window.setTimeout(runSecondaryFetches, 0);
        });
      } else {
        runSecondaryFetches();
      }
    } catch (err) {
      if (loadEpochRef.current !== epoch) return;
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load dashboard data.'
      );
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard(false);
    return () => {
      loadEpochRef.current += 1;
    };
  }, [profile.id, profile.institution_id, profile.program_id]);

  useEffect(() => {
    const unsub = subscribeToShortCourses(() => {
      void fetchShortCourses({ forceRefresh: true })
        .then((rows) => {
          setShortCourses(rows);
          setShortCourseTotalCount((rows as unknown as { count?: number }).count ?? rows.length);
        })
        .catch(() => {});
    });
    return () => {
      unsub();
    };
  }, []);

  const savedCourses = useMemo(() => getSavedCoursesForProfile(profile), [profile]);

  const allApprovedResources = useMemo(() => {
    const nonDemo = filterRealResourcesOnly(resources);
    return nonDemo
      .filter((item) => !isExternalLinkStub(item))
      .sort((a, b) => {
        const localA = isLocallyUploadedResource(a) ? 1 : 0;
        const localB = isLocallyUploadedResource(b) ? 1 : 0;
        if (localB !== localA) return localB - localA;
        const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return dateB - dateA;
      });
  }, [resources]);

  const myCourseResources = useMemo(() => {
    if (profile.role === 'admin') return allApprovedResources;
    return allApprovedResources.filter((item) =>
      resourceMatchesUserProgramOrInstitution(item, allInstitutions, profile, savedCourses)
    );
  }, [allApprovedResources, allInstitutions, profile, savedCourses]);

  const fileResources = allApprovedResources.filter((r) => r.hub_type === 'file');
  const videoResources = allApprovedResources.filter((r) => r.hub_type === 'video');
  const myFileCount = myCourseResources.filter((r) => r.hub_type === 'file').length;
  const myVideoCount = myCourseResources.filter((r) => r.hub_type === 'video').length;
  const visibleRecentResources =
    recentScope === 'mine' ? myCourseResources : allApprovedResources;
  const realResources = allApprovedResources;
  const subState = computeSubscriptionState(profile, Date.now(), entitlements);

  const analytics = useMemo(
    () =>
      buildRealAnalyticsBoard({
        profile,
        resources: realResources,
        practiceAttempts,
        shortCourses,
        shortCourseEnrollments,
        weeklyTopics,
        examCountdowns,
        windowDays: analyticsWindow,
      }),
    [
      profile,
      realResources,
      practiceAttempts,
      shortCourses,
      shortCourseEnrollments,
      weeklyTopics,
      examCountdowns,
      analyticsWindow,
    ]
  );

  return (
    <div className="space-y-8">
      {/* Header Summary */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-6">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Welcome back, {profile.full_name || profile.username}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-slate-600">
            <span>
              {profile.is_self_employed
                ? 'Self-Employed'
                : profile.institution_name || (institution ? institution.name : 'University not set')}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {profile.program_name || (program ? program.name : profile.is_self_employed ? 'Independent' : 'Program not set')}
            </span>
            {profile.year_of_study && (
              <>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">Year {profile.year_of_study}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-medium text-slate-800">{subState.topBarBadgeLabel}</span>
          </div>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0 flex-wrap">
          {canUploadResources(profile) && (
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Upload Study Material</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {profile.role === 'admin' && (
        <AdminDashboardSummaryCard
          adminToken={adminToken ?? null}
          onOpenAdmin={() => onNavigate('admin')}
        />
      )}

      {profile.role === 'lecturer' && !isApprovedLecturer(profile) && (
        <section
          role="status"
          data-testid="lecturer-verification-pending-banner"
          className={`rounded-xl border p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 ${
            profile.lecturer_status === 'rejected'
              ? 'border-red-200 bg-red-50 text-red-950'
              : profile.lecturer_status === 'changes_requested'
                ? 'border-amber-300 bg-amber-50 text-amber-950'
                : 'border-amber-200 bg-amber-50/80 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="mt-0.5 shrink-0">
              {profile.lecturer_status === 'rejected' ? (
                <ShieldAlert className="h-5 w-5 text-red-600" aria-hidden="true" />
              ) : (
                <Lock className="h-5 w-5 text-amber-700" aria-hidden="true" />
              )}
            </div>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold">
                {profile.lecturer_status === 'pending_review'
                  ? 'Verification Pending — Publishing Locked Until Approved'
                  : profile.lecturer_status === 'changes_requested'
                    ? 'Changes Requested — Update Your Lecturer Profile'
                    : profile.lecturer_status === 'rejected'
                      ? 'Lecturer Application Not Approved'
                      : 'Complete Your Lecturer Profile to Unlock Verification'}
              </p>
              <p className="text-xs leading-relaxed opacity-90">
                {profile.lecturer_status === 'pending_review'
                  ? 'Your complete profile has been submitted for Admin review. You can view your dashboard and edit your profile anytime, but publishing paid tuition listings, courses, and receiving booking payouts remain locked until a human admin approves your account.'
                  : profile.lecturer_status === 'changes_requested'
                    ? profile.admin_note ||
                      'An administrator requested additional details on your Lecturer Profile before approval. Update the requested information and resubmit.'
                    : profile.lecturer_status === 'rejected'
                      ? profile.rejection_reason ||
                        'Please review your Lecturer Profile details and contact support if you believe this decision should be reconsidered.'
                      : 'Finish all required fields (100%) in your dedicated Lecturer Profile to submit for verification. Paid tuition listings and booking payouts stay locked until approved.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('lecturer_profile')}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
          >
            <span>Open Lecturer Profile</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </section>
      )}

      {errorMessage && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
        >
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadDashboard(true)}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Key Metrics & Hub Shortcuts */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">File Hub Materials</span>
              <FileText className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-3xl font-semibold text-slate-900 tabular-nums">
              {loading ? '—' : fileResources.length}
            </p>
            <p className="mt-1.5 text-sm text-slate-600">
              Course handouts, past papers, and reading guides.
              {!loading && profile.role !== 'admin' && myFileCount > 0 && (
                <span className="block mt-1 text-xs font-medium text-[#1E3A5F] tabular-nums">
                  {myFileCount} in your courses &amp; program
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('files')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open File Hub</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">Video Hub Lectures</span>
              <PlaySquare className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-3xl font-semibold text-slate-900 tabular-nums">
              {loading ? '—' : videoResources.length}
            </p>
            <p className="mt-1.5 text-sm text-slate-600">
              Recorded lectures, worked tutorials, and lab walkthroughs.
              {!loading && profile.role !== 'admin' && myVideoCount > 0 && (
                <span className="block mt-1 text-xs font-medium text-[#1E3A5F] tabular-nums">
                  {myVideoCount} in your courses &amp; program
                </span>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('videos')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open Video Hub</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-sm font-medium">Kuzipa AI Study Assistant</span>
              <Sparkles className="h-4 w-4 text-slate-400" aria-hidden="true" />
            </div>
            <p className="mt-3 font-display text-2xl font-semibold text-slate-900">
              {subState.detailLabel}
            </p>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              {subState.scopeDescription}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('kuzipa')}
            className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-[#1E3A5F] hover:text-[#162C49] whitespace-nowrap self-start"
          >
            <span>Open Kuzipa AI</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Real Study & Academic Analytics Board */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <BarChart3 className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-slate-900">
                Real Study &amp; Academic Analytics Board
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600">
              Live metrics computed from your saved practice exams, short course enrollments, weekly
              study plan, and hub resources.
            </p>
          </div>

          <div
            role="group"
            aria-label="Analytics time range"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start sm:self-auto"
          >
            {([7, 14, 30] as AnalyticsWindowDays[]).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setAnalyticsWindow(days)}
                aria-pressed={analyticsWindow === days}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  analyticsWindow === days
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {days} Days
              </button>
            ))}
          </div>
        </div>

        {/* 4 Live KPI Readouts */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200/80 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Practice Avg Score</span>
              <BookOpenCheck className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
              {loading
                ? '—'
                : analytics.averagePracticeScorePct !== null
                  ? `${analytics.averagePracticeScorePct}%`
                  : '—'}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              {analytics.totalAttempts === 0
                ? 'No practice attempts recorded yet'
                : `${analytics.totalAttempts} attempts (${analytics.quizletAttemptCount} quizlets · ${analytics.practiceExamAttemptCount} exams)`}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Short Course Progress</span>
              <Layers className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
              {loading
                ? '—'
                : analytics.shortCourseAvgProgressPct !== null
                  ? `${analytics.shortCourseAvgProgressPct}%`
                  : '0%'}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              {analytics.enrolledCoursesCount === 0
                ? `${shortCourseTotalCount} published ${shortCourseTotalCount === 1 ? 'course' : 'courses'} available`
                : `${analytics.enrolledCoursesCount} active · ${analytics.completedCoursesCount} completed (${shortCourseTotalCount} published)`}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Weekly Study Plan</span>
              <CalendarDays className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
              {loading
                ? '—'
                : `${analytics.weeklyCompletedSessions}/${analytics.weeklyTargetSessions}`}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              {analytics.weeklyTopicsTotal === 0
                ? 'No study sessions logged this week'
                : `${analytics.weeklyCompletionPct}% across ${analytics.weeklyTopicsTotal} weekly topics`}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-[#F8F9FB] p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Library &amp; Contributions</span>
              <Award className="h-4 w-4 text-emerald-700" aria-hidden="true" />
            </div>
            <p className="mt-2 font-display text-2xl font-semibold text-slate-900 tabular-nums">
              {loading ? '—' : analytics.matchingCourseResourcesCount}
            </p>
            <p className="mt-1 text-xs text-slate-600 tabular-nums">
              {analytics.myContributionsCount} your uploads ({analytics.approvedContributionsCount}{' '}
              approved) · {analytics.upcomingExamsCount} exams ahead
            </p>
          </div>
        </div>

        {/* Real Activity Chart */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Daily Recorded Activity ({analyticsWindow}-Day Window)
            </p>
            <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#1E3A5F]" aria-hidden="true" />
                <span>Assessments Completed</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-[#10B981]" aria-hidden="true" />
                <span>Library &amp; Course Events</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3.5 bg-[#D97706]" aria-hidden="true" />
                <span>Daily Avg Score (%)</span>
              </span>
            </div>
          </div>

          {!loading && !analytics.hasActivityInWindow ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-[#F8F9FB] px-6 py-10 text-center">
              <p className="text-sm font-medium text-slate-900">
                No recorded activity in the past {analyticsWindow} days
              </p>
              <p className="mt-1 text-xs text-slate-600 max-w-md mx-auto">
                Complete practice quizzes, enroll in short courses, or log weekly study sessions to
                populate your activity timeline.
              </p>
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onNavigate('practice_exams')}
                  className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] transition-colors"
                >
                  Take Practice Exam
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Log Study Plan
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('courses')}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  Browse Short Courses
                </button>
              </div>
            </div>
          ) : (
            <Suspense
              fallback={
                <div
                  className="h-72 w-full pt-2 rounded-xl bg-slate-50 border border-slate-100 animate-pulse"
                  aria-hidden="true"
                />
              }
            >
              <DashboardActivityChart dailySeries={analytics.dailySeries} />
            </Suspense>
          )}
        </div>

        {/* Course Breakdown & Next Exam Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 border-t border-slate-100 pt-5">
          <div className="lg:col-span-2 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Course Breakdown (Real Records)
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('profile')}
                className="text-xs font-medium text-[#1E3A5F] hover:underline"
              >
                Edit Saved Courses
              </button>
            </div>

            {analytics.courseBreakdown.length === 0 ? (
              <p className="text-xs text-slate-600 py-3">
                Add your courses in Profile or complete an assessment to track course-by-course
                performance here.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200/80">
                {analytics.courseBreakdown.map((row) => (
                  <div
                    key={row.courseCode}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                  >
                    <span className="font-mono font-semibold text-slate-900">
                      {row.courseCode}
                    </span>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-600 tabular-nums">
                      <span>{row.attemptCount} attempts</span>
                      <span>
                        Avg:{' '}
                        <strong className="text-slate-900">
                          {row.avgScorePct !== null ? `${row.avgScorePct}%` : '—'}
                        </strong>
                      </span>
                      <span>{row.resourceCount} files/videos</span>
                      {row.shortCourseProgressPct !== null && (
                        <span className="text-emerald-700 font-medium">
                          {row.shortCourseProgressPct}% course done
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-lg border border-slate-200/80 bg-[#F8F9FB] p-4 flex flex-col justify-between space-y-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Next Exam Countdown
              </p>
              {analytics.nextExam ? (
                <>
                  <p className="mt-2 text-sm font-semibold text-slate-900">
                    {analytics.nextExam.countdown.course_code} ·{' '}
                    {analytics.nextExam.countdown.exam_title}
                  </p>
                  <p
                    className={`mt-1 text-xs font-medium ${
                      analytics.nextExam.status.isUrgent ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                  >
                    {analytics.nextExam.status.label} ·{' '}
                    {new Date(analytics.nextExam.countdown.exam_date).toLocaleDateString()}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-xs text-slate-600">
                  No upcoming exams scheduled in Study Calendar yet.
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:text-[#162C49] self-start"
            >
              <span>Open Study Calendar</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* Recent Accessible Resources */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900">
              Recent Study Materials
            </h2>
            <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
              {loading
                ? 'Loading…'
                : `${visibleRecentResources.length} available · Uploaded files shown first`}
            </p>
          </div>

          <div
            role="group"
            aria-label="Recent materials scope"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              aria-pressed={recentScope === 'all'}
              onClick={() => setRecentScope('all')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                recentScope === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({allApprovedResources.length})
            </button>
            <button
              type="button"
              aria-pressed={recentScope === 'mine'}
              onClick={() => setRecentScope('mine')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                recentScope === 'mine'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              My Courses ({myCourseResources.length})
            </button>
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-slate-100">
            {[1, 2, 3].map((row) => (
              <div key={row} className="px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
                <div className="space-y-2 flex-1">
                  <div className="h-4 w-56 bg-slate-100 rounded animate-pulse" />
                  <div className="h-3 w-36 bg-slate-100 rounded animate-pulse" />
                </div>
                <div className="h-8 w-20 bg-slate-100 rounded animate-pulse" />
              </div>
            ))}
          </div>
        ) : visibleRecentResources.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-slate-900">
              {recentScope === 'mine'
                ? 'No materials matched your saved courses yet'
                : 'No study materials published yet'}
            </p>
            <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
              {recentScope === 'mine'
                ? 'Switch to All Materials above to browse the full library, or add courses in your Profile.'
                : 'Approved files and video lectures will appear here automatically as they are added.'}
            </p>
            {recentScope === 'mine' && allApprovedResources.length > 0 && (
              <button
                type="button"
                onClick={() => setRecentScope('all')}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49]"
              >
                Show All Materials
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {visibleRecentResources.slice(0, 6).map((item) => {
              const isLocalUpload = isLocallyUploadedResource(item);
              return (
              <div
                key={item.id}
                className="px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-slate-900 break-words sm:truncate">
                      {item.title}
                    </p>
                    {isLocalUpload ? (
                      <span className="inline-flex items-center gap-1 rounded border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[10px] font-medium text-sky-900 shrink-0">
                        {item.hub_type === 'video' ? (
                          <Film className="h-2.5 w-2.5" aria-hidden="true" />
                        ) : (
                          <FileText className="h-2.5 w-2.5" aria-hidden="true" />
                        )}
                        <span>{item.hub_type === 'video' ? 'Uploaded Video' : 'Uploaded File'}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 shrink-0">
                        <Link2 className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>External Link</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                    <span>{item.hub_type === 'video' ? 'Video Lecture' : 'Study File'}</span>
                    {item.course_code && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {item.course_code}
                        </span>
                      </>
                    )}
                    {item.category && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatCategoryLabel(item.category)}</span>
                      </>
                    )}
                    {item.academic_year && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">Year {item.academic_year}</span>
                      </>
                    )}
                    {item.hub_type === 'video' && item.duration_seconds ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDurationSeconds(item.duration_seconds)}
                        </span>
                      </>
                    ) : null}
                  </div>
                </div>

                <div className="shrink-0">
                  {item.hub_type === 'video' ? (
                    <button
                      type="button"
                      onClick={() => onNavigate('videos')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Open in Video Hub</span>
                    </button>
                  ) : item.media_url ? (
                    <a
                      href={item.media_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>Open File</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onNavigate('files')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <span>View in File Hub</span>
                    </button>
                  )}
                </div>
              </div>
              );
            })}
          </div>
        )}
      </section>

      {canUploadResources(profile) && uploadOpen && (
        <Suspense fallback={null}>
          <UploadResourceModal
            open={uploadOpen}
            profile={profile}
            onClose={() => setUploadOpen(false)}
            onUploaded={(created) => {
              setResources((prev) => [created, ...prev]);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
