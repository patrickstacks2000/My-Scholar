import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  GraduationCap,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  createLecturerShortCourse,
  enrollInShortCourse,
  fetchMyShortCourseEnrollments,
  fetchShortCourses,
  markPracticeExamShortAnswers,
  updateShortCourseModuleProgress,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import type { ShortAnswerAiFeedback } from '../utils/examFolder';
import {
  canCreateShortCourses,
  computeEnrollmentProgress,
  filterShortCourses,
  getInstructorBadgeLabel,
  MAX_SHORT_COURSE_ZMW,
  MIN_SHORT_COURSE_ZMW,
  normalizeShortCourseModules,
  SHORT_COURSE_CATEGORIES,
  validateShortCourseForm,
  type ShortCourse,
  type ShortCourseEnrollment,
  type ShortCourseModule,
} from '../utils/shortCourses';
import {
  PAYMENT_METHODS,
  validateMobileMoneyPayment,
  type PaymentMethodId,
} from '../utils/subscription';
import { formatZmw } from '../utils/tuition';
import {
  isRetryableAiError,
  sanitizeStudentFacingAiError,
} from '../utils/geminiRetry';

interface ShortCoursesViewProps {
  profile: Profile;
}

interface DraftModule {
  id: string;
  title: string;
  content: string;
  keyTakeaways: string;
  quizPrompt: string;
  quizRubric: string;
}

export function ShortCoursesView({ profile }: ShortCoursesViewProps) {
  const [courses, setCourses] = useState<ShortCourse[]>([]);
  const [enrollments, setEnrollments] = useState<ShortCourseEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Enrollment modal
  const [enrollTarget, setEnrollTarget] = useState<ShortCourse | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>('mtn_momo');
  const [payerPhone, setPayerPhone] = useState(profile.phone_number ?? '');
  const [enrolling, setEnrolling] = useState(false);

  // Classroom view
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [activeModuleIndex, setActiveModuleIndex] = useState(0);
  const [updatingProgress, setUpdatingProgress] = useState(false);
  const [moduleAnswer, setModuleAnswer] = useState('');
  const [checkingQuiz, setCheckingQuiz] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<ShortAnswerAiFeedback | null>(null);
  const [quizCheckError, setQuizCheckError] = useState<{
    message: string;
    isBusy: boolean;
  } | null>(null);

  // Create short course modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newCategory, setNewCategory] = useState<string>(SHORT_COURSE_CATEGORIES[0]);
  const [newPriceZmw, setNewPriceZmw] = useState('50');
  const [draftModules, setDraftModules] = useState<DraftModule[]>([
    {
      id: 'mod-1',
      title: 'Module 1: Core Foundations',
      content: '',
      keyTakeaways: '',
      quizPrompt: '',
      quizRubric: '',
    },
  ]);
  const [creatingCourse, setCreatingCourse] = useState(false);

  const allowCreate = canCreateShortCourses(profile);

  const loadData = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [courseRows, enrollmentRows] = await Promise.all([
        fetchShortCourses(),
        fetchMyShortCourseEnrollments(profile.id),
      ]);
      setCourses(courseRows);
      setEnrollments(enrollmentRows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Short Courses.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [profile.id]);

  const enrollmentByCourseId = useMemo(() => {
    return new Map(enrollments.map((e) => [e.course_id, e]));
  }, [enrollments]);

  const categories = useMemo(() => {
    const set = new Set<string>(SHORT_COURSE_CATEGORIES);
    courses.forEach((c) => {
      if (c.category?.trim()) set.add(c.category.trim());
    });
    return Array.from(set);
  }, [courses]);

  const filteredCourses = useMemo(
    () => filterShortCourses(courses, search, categoryFilter),
    [courses, search, categoryFilter]
  );

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === activeCourseId) ?? null,
    [courses, activeCourseId]
  );

  const activeModules = useMemo(
    () => (activeCourse ? normalizeShortCourseModules(activeCourse.modules_json) : []),
    [activeCourse]
  );

  const activeEnrollment = activeCourse
    ? enrollmentByCourseId.get(activeCourse.id)
    : undefined;

  const activeProgress = activeCourse
    ? computeEnrollmentProgress(activeCourse, activeEnrollment)
    : null;

  const handleOpenEnrollment = (course: ShortCourse) => {
    setErrorMessage(null);
    setNoticeMessage(null);
    setEnrollTarget(course);
  };

  const handleConfirmEnroll = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!enrollTarget) return;

    const phoneErr = validateMobileMoneyPayment(payerPhone, paymentMethod);
    if (phoneErr) {
      setErrorMessage(phoneErr);
      return;
    }

    setEnrolling(true);
    setErrorMessage(null);
    try {
      const created = await enrollInShortCourse({
        userId: profile.id,
        courseId: enrollTarget.id,
        amountPaidZmw: Number(enrollTarget.price_zmw),
      });
      setEnrollments((prev) => [created, ...prev]);
      const enrolledCourse = enrollTarget;
      setEnrollTarget(null);
      setActiveCourseId(enrolledCourse.id);
      setActiveModuleIndex(0);
      setQuizFeedback(null);
      setQuizCheckError(null);
      setModuleAnswer('');
      setNoticeMessage(
        `Enrolled in "${enrolledCourse.title}" (${formatZmw(enrolledCourse.price_zmw)}). Welcome to the classroom!`
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to complete enrollment.'
      );
    } finally {
      setEnrolling(false);
    }
  };

  const handleToggleModuleComplete = async (mod: ShortCourseModule) => {
    if (!activeCourse || !activeEnrollment || !activeProgress) return;
    const isCurrentlyComplete = activeProgress.completedIds.includes(mod.id);
    const nextIds = isCurrentlyComplete
      ? activeProgress.completedIds.filter((id) => id !== mod.id)
      : [...activeProgress.completedIds, mod.id];
    const isAllCompleted =
      activeModules.length > 0 && nextIds.length >= activeModules.length;

    setUpdatingProgress(true);
    setErrorMessage(null);
    try {
      const updated = await updateShortCourseModuleProgress({
        enrollmentId: activeEnrollment.id,
        completedModules: nextIds,
        isAllCompleted,
      });
      setEnrollments((prev) =>
        prev.map((e) => (e.id === updated.id ? updated : e))
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to update module progress.'
      );
    } finally {
      setUpdatingProgress(false);
    }
  };

  const handleCheckModuleQuiz = async (mod: ShortCourseModule) => {
    if (!activeCourse || !mod.quizPrompt) return;
    if (!moduleAnswer.trim()) {
      setQuizCheckError({
        message: 'Enter your answer before asking Kuzipa to check it.',
        isBusy: false,
      });
      return;
    }

    setCheckingQuiz(true);
    setErrorMessage(null);
    setQuizCheckError(null);
    try {
      const results = await markPracticeExamShortAnswers({
        examTitle: `${activeCourse.title} — ${mod.title}`,
        courseCode: activeCourse.category || 'SHORTCOURSE',
        items: [
          {
            questionId: mod.id,
            prompt: mod.quizPrompt,
            maxMarks: 5,
            rubricOrAnswer: mod.quizRubric || mod.keyTakeaways || mod.content,
            studentAnswer: moduleAnswer.trim(),
          },
        ],
      });
      setQuizFeedback(results[0] ?? null);
    } catch (err) {
      const isBusy = isRetryableAiError(err);
      const cleanMessage = sanitizeStudentFacingAiError(err, isBusy ? 503 : undefined);
      setQuizCheckError({
        message: cleanMessage,
        isBusy,
      });
    } finally {
      setCheckingQuiz(false);
    }
  };

  const handleCreateShortCourse = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    const validationErr = validateShortCourseForm({
      title: newTitle,
      summary: newSummary,
      category: newCategory,
      priceZmw: newPriceZmw,
      modules: draftModules,
    });
    if (validationErr) {
      setErrorMessage(validationErr);
      return;
    }

    setCreatingCourse(true);
    try {
      const cleanModules: ShortCourseModule[] = draftModules
        .filter((m) => m.title.trim() && m.content.trim())
        .map((m, idx) => ({
          id: m.id || `mod-${idx + 1}`,
          title: m.title.trim(),
          content: m.content.trim(),
          keyTakeaways: m.keyTakeaways.trim(),
          quizPrompt: m.quizPrompt.trim(),
          quizRubric: m.quizRubric.trim(),
        }));

      const created = await createLecturerShortCourse({
        lecturerId: profile.id,
        instructorDisplayName: profile.full_name || profile.username,
        instructorType: 'lecturer',
        title: newTitle,
        summary: newSummary,
        category: newCategory,
        priceZmw: Number(newPriceZmw),
        modules: cleanModules,
      });

      setCourses((prev) => [created, ...prev]);
      setCreateOpen(false);
      setNewTitle('');
      setNewSummary('');
      setNewPriceZmw('50');
      setDraftModules([
        {
          id: 'mod-1',
          title: 'Module 1: Core Foundations',
          content: '',
          keyTakeaways: '',
          quizPrompt: '',
          quizRubric: '',
        },
      ]);
      setNoticeMessage(`Published short course "${created.title}" (${formatZmw(created.price_zmw)}).`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to publish short course.'
      );
    } finally {
      setCreatingCourse(false);
    }
  };

  // Classroom View
  if (activeCourse && activeEnrollment && activeProgress) {
    const currentMod = activeModules[activeModuleIndex] ?? activeModules[0] ?? null;
    const isModDone = currentMod
      ? activeProgress.completedIds.includes(currentMod.id)
      : false;

    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <button
              type="button"
              onClick={() => {
                setActiveCourseId(null);
                setQuizFeedback(null);
                setQuizCheckError(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A5F] hover:underline mb-2"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Back to Short Courses</span>
            </button>
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              {activeCourse.title}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {getInstructorBadgeLabel(activeCourse)} · {activeCourse.category || 'Short Course'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 shrink-0">
            <p className="text-xs text-slate-500">Course Progress</p>
            <p className="font-display text-lg font-semibold text-slate-900 tabular-nums">
              {activeProgress.completedCount}/{activeProgress.totalModules} modules ·{' '}
              {activeProgress.percentComplete}%
            </p>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Module Outline */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-2 self-start">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 px-2 pb-1">
              Course Modules ({activeModules.length})
            </h2>
            {activeModules.map((mod, idx) => {
              const done = activeProgress.completedIds.includes(mod.id);
              const selected = idx === activeModuleIndex;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => {
                    setActiveModuleIndex(idx);
                    setModuleAnswer('');
                    setQuizFeedback(null);
                    setQuizCheckError(null);
                  }}
                  className={`w-full flex items-start justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                    selected
                      ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.05] text-slate-900 font-medium'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="line-clamp-2">{mod.title}</span>
                  {done && (
                    <CheckCircle2
                      className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
                      aria-label="Completed"
                    />
                  )}
                </button>
              );
            })}
          </aside>

          {/* Module Lesson & Quiz */}
          <div className="lg:col-span-8 space-y-5">
            {currentMod ? (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <h2 className="font-display text-xl font-semibold text-slate-900">
                    {currentMod.title}
                  </h2>

                  <button
                    type="button"
                    disabled={updatingProgress}
                    onClick={() => handleToggleModuleComplete(currentMod)}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                      isModDone
                        ? 'border border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                        : 'bg-[#1E3A5F] text-white hover:bg-[#162C49]'
                    }`}
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{isModDone ? 'Completed' : 'Mark Module Complete'}</span>
                  </button>
                </div>

                <div className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {currentMod.content}
                </div>

                {currentMod.keyTakeaways && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                    <p className="text-xs font-semibold text-slate-900 mb-1">
                      Key Exam &amp; Study Takeaways
                    </p>
                    <p className="text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
                      {currentMod.keyTakeaways}
                    </p>
                  </div>
                )}

                {currentMod.quizPrompt && (
                  <div className="border-t border-slate-200 pt-5 space-y-3">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        Module Check with Kuzipa
                      </h3>
                    </div>
                    <p className="text-sm text-slate-800">{currentMod.quizPrompt}</p>

                    <textarea
                      rows={3}
                      value={moduleAnswer}
                      onChange={(e) => setModuleAnswer(e.target.value)}
                      placeholder="Write your short answer to test your understanding…"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                    />

                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={checkingQuiz || !moduleAnswer.trim()}
                        onClick={() => handleCheckModuleQuiz(currentMod)}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                      >
                        {checkingQuiz ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                            <span>Checking with Kuzipa…</span>
                          </>
                        ) : (
                          <span>Ask Kuzipa to Check</span>
                        )}
                      </button>
                    </div>

                    {quizCheckError && (
                      <div
                        role="status"
                        className={`rounded-lg border p-4 text-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
                          quizCheckError.isBusy
                            ? 'border-amber-200 bg-amber-50 text-amber-950'
                            : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <AlertCircle
                            className={`h-4 w-4 shrink-0 mt-0.5 ${
                              quizCheckError.isBusy ? 'text-amber-600' : 'text-red-600'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="space-y-0.5">
                            <p className="font-medium">
                              {quizCheckError.isBusy
                                ? 'Kuzipa AI is temporarily busy'
                                : 'Unable to check your answer right now'}
                            </p>
                            <p
                              className={
                                quizCheckError.isBusy ? 'text-amber-900' : 'text-red-800'
                              }
                            >
                              {quizCheckError.message}
                            </p>
                          </div>
                        </div>

                        {moduleAnswer.trim() && (
                          <button
                            type="button"
                            disabled={checkingQuiz}
                            onClick={() => handleCheckModuleQuiz(currentMod)}
                            className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                              quizCheckError.isBusy
                                ? 'bg-amber-900 text-white hover:bg-amber-950'
                                : 'bg-red-800 text-white hover:bg-red-900'
                            }`}
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${checkingQuiz ? 'animate-spin' : ''}`}
                              aria-hidden="true"
                            />
                            <span>Try Again</span>
                          </button>
                        )}
                      </div>
                    )}

                    {quizFeedback && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm">
                        <p className="font-semibold text-slate-900 tabular-nums">
                          Score: {quizFeedback.awardedMarks} / {quizFeedback.maxMarks}
                        </p>
                        <p className="text-slate-700">
                          <span className="font-medium text-emerald-800">What you got right:</span>{' '}
                          {quizFeedback.whatWasRight}
                        </p>
                        <p className="text-slate-700">
                          <span className="font-medium text-amber-800">How to improve:</span>{' '}
                          {quizFeedback.missedMarksExplanation}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </section>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
                No modules published inside this course yet.
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
            Short Courses
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Focused, high-yield academic bootcamps taught by Kuzipa AI or verified lecturers (ZMW 25–100).
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto shrink-0">
          {allowCreate && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Create Short Course</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadData}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      {noticeMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950"
        >
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
            <span>{noticeMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setNoticeMessage(null)}
            className="p-1 text-emerald-800 hover:bg-emerald-100 rounded"
            aria-label="Dismiss notice"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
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
            onClick={loadData}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-8 relative">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search short courses"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, category, Kuzipa AI, or lecturer…"
            className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
        <div className="sm:col-span-4">
          <select
            aria-label="Filter short courses by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Course Cards */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
          {[1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-3"
            >
              <div className="h-4 w-36 bg-slate-100 rounded animate-pulse" />
              <div className="h-5 w-3/4 bg-slate-100 rounded animate-pulse" />
              <div className="h-12 w-full bg-slate-100 rounded animate-pulse" />
            </div>
          ))}
        </div>
      ) : filteredCourses.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-14 text-center">
          <GraduationCap className="h-8 w-8 text-slate-300 mx-auto mb-3" aria-hidden="true" />
          <p className="text-sm font-medium text-slate-900">
            {courses.length === 0
              ? 'No real materials uploaded yet'
              : 'No short courses match your search'}
          </p>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            {allowCreate
              ? 'Publish the first lecturer-led short course (ZMW 25–100) using the Create Short Course button.'
              : 'Check back soon for new Kuzipa AI and lecturer-led exam prep bootcamps.'}
          </p>
          {allowCreate && (
            <div className="mt-4">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49]"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Create Short Course</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredCourses.map((course) => {
            const enrollment = enrollmentByCourseId.get(course.id);
            const progress = computeEnrollmentProgress(course, enrollment);
            const isKuzipa = (course.instructor_type ?? '').toLowerCase() === 'kuzipa';
            const badgeLabel = getInstructorBadgeLabel(course);

            return (
              <article
                key={course.id}
                className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-5"
              >
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium ${
                        isKuzipa
                          ? 'border-[#1E3A5F]/25 bg-[#1E3A5F]/5 text-[#1E3A5F]'
                          : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      }`}
                    >
                      {isKuzipa ? (
                        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      ) : (
                        <BookOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      )}
                      <span>{badgeLabel}</span>
                    </span>

                    <span className="text-xs font-mono text-slate-500 tabular-nums">
                      {progress.totalModules} {progress.totalModules === 1 ? 'module' : 'modules'}
                    </span>
                  </div>

                  <div>
                    <p className="text-xs font-medium text-slate-500">
                      {course.category || 'Academic Bootcamp'}
                    </p>
                    <h2 className="mt-1 font-display text-lg font-semibold text-slate-900 leading-snug">
                      {course.title}
                    </h2>
                  </div>

                  <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                    {course.summary}
                  </p>

                  {progress.isEnrolled && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-center justify-between">
                      <span className="font-medium">
                        {progress.isCompleted ? 'Completed' : 'Enrolled'}
                      </span>
                      <span className="font-mono tabular-nums">
                        {progress.completedCount}/{progress.totalModules} ({progress.percentComplete}%)
                      </span>
                    </div>
                  )}
                </div>

                <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
                  <div>
                    <p className="font-display text-lg font-semibold text-slate-900 tabular-nums">
                      {formatZmw(course.price_zmw)}
                    </p>
                    <p className="text-xs text-slate-500">One-time access</p>
                  </div>

                  {progress.isEnrolled ? (
                    <button
                      type="button"
                      onClick={() => {
                        setActiveCourseId(course.id);
                        setActiveModuleIndex(0);
                        setQuizFeedback(null);
                        setQuizCheckError(null);
                        setModuleAnswer('');
                      }}
                      className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                    >
                      {progress.isCompleted ? 'Review Course' : 'Open Classroom'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleOpenEnrollment(course)}
                      className="rounded-lg border border-[#1E3A5F] bg-white px-4 py-2 text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F] hover:text-white transition-colors whitespace-nowrap"
                    >
                      Enroll Now
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Enrollment Payment Modal */}
      {enrollTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="enroll-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2
                  id="enroll-modal-title"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  Enroll in Short Course
                </h2>
                <p className="text-xs text-slate-500">{getInstructorBadgeLabel(enrollTarget)}</p>
              </div>
              <button
                type="button"
                aria-label="Close enrollment dialog"
                onClick={() => setEnrollTarget(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmEnroll} className="p-6 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="font-semibold text-slate-900 text-sm">{enrollTarget.title}</p>
                <p className="mt-1 font-display text-xl font-semibold text-[#1E3A5F] tabular-nums">
                  {formatZmw(enrollTarget.price_zmw)}
                </p>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-800 mb-1.5">
                  Payment Method
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {PAYMENT_METHODS.map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => setPaymentMethod(pm.id)}
                      className={`rounded-lg border px-3.5 py-2.5 text-left text-sm font-medium transition-colors ${
                        paymentMethod === pm.id
                          ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.05] text-slate-900'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="enroll-payer-phone"
                  className="block text-sm font-medium text-slate-800 mb-1.5"
                >
                  Mobile Money Number
                </label>
                <input
                  id="enroll-payer-phone"
                  type="tel"
                  value={payerPhone}
                  onChange={(e) => setPayerPhone(e.target.value)}
                  placeholder="e.g. 0977 123 456"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setEnrollTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={enrolling}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                >
                  {enrolling ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Enrolling…</span>
                    </>
                  ) : (
                    <span>Pay &amp; Enroll ({formatZmw(enrollTarget.price_zmw)})</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Lecturer Short Course Modal */}
      {createOpen && allowCreate && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-short-course-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/65"
        >
          <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
              <div>
                <h2
                  id="create-short-course-title"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  Create Lecturer Short Course
                </h2>
                <p className="text-xs text-slate-500">
                  Set price between ZMW {MIN_SHORT_COURSE_ZMW} and ZMW {MAX_SHORT_COURSE_ZMW}.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close course builder"
                onClick={() => setCreateOpen(false)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={handleCreateShortCourse}
              className="p-6 space-y-4 overflow-y-auto"
            >
              <div>
                <label
                  htmlFor="sc-title"
                  className="block text-sm font-medium text-slate-800 mb-1"
                >
                  Short Course Title
                </label>
                <input
                  id="sc-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="e.g. EC201 Exam Sprint: Consumer & Producer Theory"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div>
                <label
                  htmlFor="sc-summary"
                  className="block text-sm font-medium text-slate-800 mb-1"
                >
                  Summary
                </label>
                <textarea
                  id="sc-summary"
                  rows={2}
                  value={newSummary}
                  onChange={(e) => setNewSummary(e.target.value)}
                  placeholder="Concise overview of what learners master in this short course…"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="sc-category"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Category
                  </label>
                  <select
                    id="sc-category"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  >
                    {SHORT_COURSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="sc-price"
                    className="block text-sm font-medium text-slate-800 mb-1"
                  >
                    Price (ZMW 25–100)
                  </label>
                  <input
                    id="sc-price"
                    type="number"
                    min={MIN_SHORT_COURSE_ZMW}
                    max={MAX_SHORT_COURSE_ZMW}
                    step="5"
                    value={newPriceZmw}
                    onChange={(e) => setNewPriceZmw(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 tabular-nums focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                  />
                </div>
              </div>

              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Course Modules ({draftModules.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftModules((prev) => [
                        ...prev,
                        {
                          id: `mod-${prev.length + 1}`,
                          title: `Module ${prev.length + 1}`,
                          content: '',
                          keyTakeaways: '',
                          quizPrompt: '',
                          quizRubric: '',
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Add Module</span>
                  </button>
                </div>

                {draftModules.map((mod, idx) => (
                  <div
                    key={mod.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Module {idx + 1}
                      </span>
                      {draftModules.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftModules((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="p-1 text-slate-500 hover:text-red-700"
                          aria-label={`Remove module ${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <input
                      type="text"
                      value={mod.title}
                      onChange={(e) =>
                        setDraftModules((prev) =>
                          prev.map((m, i) => (i === idx ? { ...m, title: e.target.value } : m))
                        )
                      }
                      placeholder="Module title"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                    <textarea
                      rows={3}
                      value={mod.content}
                      onChange={(e) =>
                        setDraftModules((prev) =>
                          prev.map((m, i) => (i === idx ? { ...m, content: e.target.value } : m))
                        )
                      }
                      placeholder="Lesson notes and worked explanations…"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                    <input
                      type="text"
                      value={mod.keyTakeaways}
                      onChange={(e) =>
                        setDraftModules((prev) =>
                          prev.map((m, i) =>
                            i === idx ? { ...m, keyTakeaways: e.target.value } : m
                          )
                        )
                      }
                      placeholder="Key takeaways (optional)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                    />
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={mod.quizPrompt}
                        onChange={(e) =>
                          setDraftModules((prev) =>
                            prev.map((m, i) =>
                              i === idx ? { ...m, quizPrompt: e.target.value } : m
                            )
                          )
                        }
                        placeholder="Quick check question (optional)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                      />
                      <input
                        type="text"
                        value={mod.quizRubric}
                        onChange={(e) =>
                          setDraftModules((prev) =>
                            prev.map((m, i) =>
                              i === idx ? { ...m, quizRubric: e.target.value } : m
                            )
                          )
                        }
                        placeholder="Expected key points / rubric (optional)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCourse}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                >
                  {creatingCourse ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Publishing…</span>
                    </>
                  ) : (
                    <span>Publish Short Course</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
