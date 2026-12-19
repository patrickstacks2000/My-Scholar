import {
  getSavedCoursesForProfile,
  resourceMatchesSavedCourses,
  type Profile,
  type Resource,
} from './academic';
import type { PracticeAttempt } from './examFolder';
import {
  computeEnrollmentProgress,
  type ShortCourse,
  type ShortCourseEnrollment,
} from './shortCourses';
import {
  computeExamCountdown,
  summarizeWeeklyTopics,
  type ExamCountdown,
  type ExamCountdownStatus,
  type WeeklyStudyTopic,
} from './studyCalendar';

export type AnalyticsWindowDays = 7 | 14 | 30;

export interface AnalyticsDayPoint {
  dateIso: string;
  dayLabel: string;
  practiceAttempts: number;
  quizletAttempts: number;
  mockExamAttempts: number;
  avgScorePct: number | null;
  libraryAdditions: number;
  courseEvents: number;
  libraryAndCourseEvents: number;
  totalActivity: number;
}

export interface CourseAnalyticsRow {
  courseCode: string;
  attemptCount: number;
  avgScorePct: number | null;
  resourceCount: number;
  shortCourseProgressPct: number | null;
}

export interface RealAnalyticsSummary {
  dailySeries: AnalyticsDayPoint[];
  hasActivityInWindow: boolean;
  totalAttempts: number;
  quizletAttemptCount: number;
  practiceExamAttemptCount: number;
  averagePracticeScorePct: number | null;
  latestAttemptScorePct: number | null;
  enrolledCoursesCount: number;
  completedCoursesCount: number;
  shortCourseAvgProgressPct: number | null;
  weeklyTopicsTotal: number;
  weeklyCompletedSessions: number;
  weeklyTargetSessions: number;
  weeklyCompletionPct: number;
  matchingCourseResourcesCount: number;
  myContributionsCount: number;
  approvedContributionsCount: number;
  upcomingExamsCount: number;
  nextExam: {
    countdown: ExamCountdown;
    status: ExamCountdownStatus;
  } | null;
  courseBreakdown: CourseAnalyticsRow[];
}

function toDayIso(rawTimestamp: string | null | undefined): string | null {
  if (!rawTimestamp) return null;
  const ms = Date.parse(rawTimestamp);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

export function buildRealAnalyticsBoard(params: {
  profile: Profile;
  resources: Resource[];
  practiceAttempts: PracticeAttempt[];
  shortCourses: ShortCourse[];
  shortCourseEnrollments: ShortCourseEnrollment[];
  weeklyTopics: WeeklyStudyTopic[];
  examCountdowns: ExamCountdown[];
  windowDays?: AnalyticsWindowDays;
  nowMs?: number;
}): RealAnalyticsSummary {
  const {
    profile,
    resources,
    practiceAttempts,
    shortCourses,
    shortCourseEnrollments,
    weeklyTopics,
    examCountdowns,
    windowDays = 7,
    nowMs = Date.now(),
  } = params;

  const oneDayMs = 86_400_000;
  const courseMap = new Map(shortCourses.map((c) => [c.id, c]));

  // Map daily buckets strictly from actual persisted records
  const dayBuckets = new Map<
    string,
    {
      practiceAttempts: number;
      quizletAttempts: number;
      mockExamAttempts: number;
      scorePctSum: number;
      scoreCount: number;
      libraryAdditions: number;
      courseEvents: number;
    }
  >();

  for (let i = windowDays - 1; i >= 0; i--) {
    const dateIso = new Date(nowMs - i * oneDayMs).toISOString().slice(0, 10);
    dayBuckets.set(dateIso, {
      practiceAttempts: 0,
      quizletAttempts: 0,
      mockExamAttempts: 0,
      scorePctSum: 0,
      scoreCount: 0,
      libraryAdditions: 0,
      courseEvents: 0,
    });
  }

  let totalScorePctSum = 0;
  let validScoredCount = 0;
  let quizletAttemptCount = 0;
  let practiceExamAttemptCount = 0;
  let latestAttemptScorePct: number | null = null;
  let latestAttemptMs = -1;

  for (const attempt of practiceAttempts) {
    if (attempt.attempt_type === 'quizlet') quizletAttemptCount += 1;
    else practiceExamAttemptCount += 1;

    const pct =
      attempt.max_score > 0
        ? Math.round((attempt.score_awarded / attempt.max_score) * 100)
        : null;
    if (pct !== null && Number.isFinite(pct)) {
      totalScorePctSum += pct;
      validScoredCount += 1;

      const completedMs = Date.parse(attempt.completed_at);
      if (Number.isFinite(completedMs) && completedMs > latestAttemptMs) {
        latestAttemptMs = completedMs;
        latestAttemptScorePct = pct;
      }
    }

    const dayIso = toDayIso(attempt.completed_at);
    const bucket = dayIso ? dayBuckets.get(dayIso) : undefined;
    if (bucket) {
      bucket.practiceAttempts += 1;
      if (attempt.attempt_type === 'quizlet') bucket.quizletAttempts += 1;
      else bucket.mockExamAttempts += 1;
      if (pct !== null && Number.isFinite(pct)) {
        bucket.scorePctSum += pct;
        bucket.scoreCount += 1;
      }
    }
  }

  let myContributionsCount = 0;
  let approvedContributionsCount = 0;
  const savedCourses = getSavedCoursesForProfile(profile);
  const matchingCourseResourcesCount =
    savedCourses.length > 0
      ? resources.filter((r) => resourceMatchesSavedCourses(r, savedCourses)).length
      : resources.length;

  for (const res of resources) {
    const isMine =
      res.submitted_by_user_id === profile.id ||
      res.contributor_id === profile.id ||
      res.uploaded_by === profile.id;
    if (isMine) {
      myContributionsCount += 1;
      if (res.approval_status === 'approved' || !res.approval_status) {
        approvedContributionsCount += 1;
      }
    }

    const dayIso = toDayIso(res.created_at);
    const bucket = dayIso ? dayBuckets.get(dayIso) : undefined;
    if (bucket) {
      bucket.libraryAdditions += 1;
    }
  }

  let completedCoursesCount = 0;
  let progressSum = 0;
  let progressCount = 0;

  for (const enrollment of shortCourseEnrollments) {
    const course = courseMap.get(enrollment.course_id);
    if (course) {
      const progress = computeEnrollmentProgress(course, enrollment);
      progressSum += progress.percentComplete;
      progressCount += 1;
      if (progress.isCompleted) completedCoursesCount += 1;
    }

    const enrollIso = toDayIso(enrollment.enrolled_at);
    const enrollBucket = enrollIso ? dayBuckets.get(enrollIso) : undefined;
    if (enrollBucket) enrollBucket.courseEvents += 1;

    const completeIso = toDayIso(enrollment.completed_at);
    const completeBucket = completeIso ? dayBuckets.get(completeIso) : undefined;
    if (completeBucket) completeBucket.courseEvents += 1;
  }

  const dailySeries: AnalyticsDayPoint[] = [];
  let hasActivityInWindow = false;

  for (let i = windowDays - 1; i >= 0; i--) {
    const dateObj = new Date(nowMs - i * oneDayMs);
    const dateIso = dateObj.toISOString().slice(0, 10);
    const dayLabel =
      windowDays <= 7
        ? dateObj.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
        : dateObj.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const bucket = dayBuckets.get(dateIso)!;
    const totalActivity =
      bucket.practiceAttempts + bucket.libraryAdditions + bucket.courseEvents;
    if (totalActivity > 0) hasActivityInWindow = true;

    dailySeries.push({
      dateIso,
      dayLabel,
      practiceAttempts: bucket.practiceAttempts,
      quizletAttempts: bucket.quizletAttempts,
      mockExamAttempts: bucket.mockExamAttempts,
      avgScorePct:
        bucket.scoreCount > 0
          ? Math.round(bucket.scorePctSum / bucket.scoreCount)
          : null,
      libraryAdditions: bucket.libraryAdditions,
      courseEvents: bucket.courseEvents,
      libraryAndCourseEvents: bucket.libraryAdditions + bucket.courseEvents,
      totalActivity,
    });
  }

  const weeklySummary = summarizeWeeklyTopics(weeklyTopics);

  const upcomingCountdowns = examCountdowns
    .map((countdown) => ({
      countdown,
      status: computeExamCountdown(countdown.exam_date, nowMs),
    }))
    .filter((item) => !item.status.isPast)
    .sort(
      (a, b) =>
        new Date(a.countdown.exam_date).getTime() -
        new Date(b.countdown.exam_date).getTime()
    );

  // Build real course-level analytics breakdown across saved courses, attempts, resources & enrollments
  const courseStats = new Map<
    string,
    {
      attemptCount: number;
      scoreSum: number;
      scoreCount: number;
      resourceCount: number;
      shortCourseProgressPct: number | null;
    }
  >();

  const ensureCourseStat = (rawCode: string | null | undefined) => {
    const code = String(rawCode ?? '').trim().toUpperCase();
    if (!code) return null;
    if (!courseStats.has(code)) {
      courseStats.set(code, {
        attemptCount: 0,
        scoreSum: 0,
        scoreCount: 0,
        resourceCount: 0,
        shortCourseProgressPct: null,
      });
    }
    return courseStats.get(code)!;
  };

  for (const saved of savedCourses) {
    ensureCourseStat(saved.code);
  }
  for (const attempt of practiceAttempts) {
    const entry = ensureCourseStat(attempt.course_code);
    if (!entry) continue;
    entry.attemptCount += 1;
    if (attempt.max_score > 0) {
      entry.scoreSum += (attempt.score_awarded / attempt.max_score) * 100;
      entry.scoreCount += 1;
    }
  }
  for (const res of resources) {
    const entry = ensureCourseStat(res.course_code);
    if (!entry) continue;
    entry.resourceCount += 1;
  }
  for (const enrollment of shortCourseEnrollments) {
    const course = courseMap.get(enrollment.course_id);
    if (!course) continue;
    const entry = ensureCourseStat(course.track_code || course.course_number || course.title.slice(0, 12));
    if (!entry) continue;
    const prog = computeEnrollmentProgress(course, enrollment);
    entry.shortCourseProgressPct = prog.percentComplete;
  }

  const courseBreakdown: CourseAnalyticsRow[] = Array.from(courseStats.entries())
    .map(([courseCode, stats]) => ({
      courseCode,
      attemptCount: stats.attemptCount,
      avgScorePct:
        stats.scoreCount > 0 ? Math.round(stats.scoreSum / stats.scoreCount) : null,
      resourceCount: stats.resourceCount,
      shortCourseProgressPct: stats.shortCourseProgressPct,
    }))
    .sort((a, b) => {
      const scoreA = a.attemptCount * 10 + a.resourceCount + (a.shortCourseProgressPct !== null ? 5 : 0);
      const scoreB = b.attemptCount * 10 + b.resourceCount + (b.shortCourseProgressPct !== null ? 5 : 0);
      return scoreB - scoreA || a.courseCode.localeCompare(b.courseCode);
    })
    .slice(0, 5);

  return {
    dailySeries,
    hasActivityInWindow,
    totalAttempts: practiceAttempts.length,
    quizletAttemptCount,
    practiceExamAttemptCount,
    averagePracticeScorePct:
      validScoredCount > 0 ? Math.round(totalScorePctSum / validScoredCount) : null,
    latestAttemptScorePct,
    enrolledCoursesCount: shortCourseEnrollments.length,
    completedCoursesCount,
    shortCourseAvgProgressPct:
      progressCount > 0 ? Math.round(progressSum / progressCount) : null,
    weeklyTopicsTotal: weeklyTopics.length,
    weeklyCompletedSessions: weeklySummary.totalSessionsCompleted,
    weeklyTargetSessions: weeklySummary.totalSessionsTarget,
    weeklyCompletionPct: weeklySummary.percentComplete,
    matchingCourseResourcesCount,
    myContributionsCount,
    approvedContributionsCount,
    upcomingExamsCount: upcomingCountdowns.length,
    nextExam: upcomingCountdowns[0] ?? null,
    courseBreakdown,
  };
}
