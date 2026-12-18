import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  GraduationCap,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  askKuzipa,
  createLecturerShortCourse,
  fetchMyShortCourseEnrollments,
  fetchShortCourses,
  markPracticeExamShortAnswers,
  savePracticeAttempt,
  submitManualCheckoutPayment,
  updateShortCourseModuleProgress,
} from '../lib/supabase';
import type { Profile } from '../utils/academic';
import {
  buildExamMarkingReport,
  type ShortAnswerAiFeedback,
} from '../utils/examFolder';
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
  computeSubscriptionState,
  ENABLED_PAYMENT_METHODS,
  formatPaymentSubmittedBanner,
  normalizeZambianPhoneInput,
  validateCheckoutPaymentInput,
  type PaymentMethodId,
} from '../utils/subscription';
import { formatZmw } from '../utils/tuition';
import {
  KUZIPA_AI_MICRO_NOTICE,
  PRACTICE_EXAM_MARKING_DISCLAIMER,
} from '../utils/legalDocs';
import { MobileMoneyCheckoutSection } from './MobileMoneyCheckoutSection';
import { MarkdownContent } from './MarkdownContent';
import { useAiCooldown } from '../utils/rateLimit';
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
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodId>(
    ENABLED_PAYMENT_METHODS[0]?.id ?? 'airtel_money'
  );
  const [payerPhone, setPayerPhone] = useState(
    normalizeZambianPhoneInput(profile.phone_number)
  );
  const [paymentReference, setPaymentReference] = useState('');
  const [enrollError, setEnrollError] = useState<string | null>(null);
  const [enrolling, setEnrolling] = useState(false);

  // Classroom / Slide Deck view
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [activeModuleIndex, setActiveModuleIndex] = useState(0);
  const [updatingProgress, setUpdatingProgress] = useState(false);
  const [moduleAnswer, setModuleAnswer] = useState('');
  const [checkingQuiz, setCheckingQuiz] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<ShortAnswerAiFeedback | null>(null);
  const [quizSavedNotice, setQuizSavedNotice] = useState<string | null>(null);
  const [quizCheckError, setQuizCheckError] = useState<{
    message: string;
    isBusy: boolean;
  } | null>(null);

  // Ask Kuzipa About This Slide state
  const [slideAskOpen, setSlideAskOpen] = useState(false);
  const [slideQuestion, setSlideQuestion] = useState('');
  const [slideAnswer, setSlideAnswer] = useState<string | null>(null);
  const [askingSlideKuzipa, setAskingSlideKuzipa] = useState(false);
  const [slideAskError, setSlideAskError] = useState<string | null>(null);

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
  const subState = computeSubscriptionState(profile);
  const { isCoolingDown, cooldownSeconds, startCooldown } = useAiCooldown(3000);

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
    setEnrollError(null);
    setNoticeMessage(null);
    setPaymentMethod(ENABLED_PAYMENT_METHODS[0]?.id ?? 'airtel_money');
    setPayerPhone(normalizeZambianPhoneInput(profile.phone_number));
    setPaymentReference('');
    setEnrollTarget(course);
  };

  const handleConfirmEnroll = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!enrollTarget) return;

    const validationErr = validateCheckoutPaymentInput({
      paymentMethod,
      payerPhone,
      paymentReference,
    });
    if (validationErr) {
      setEnrollError(validationErr);
      return;
    }

    setEnrolling(true);
    setEnrollError(null);
    try {
      const submitted = await submitManualCheckoutPayment({
        userId: profile.id,
        plan: `short_course:${enrollTarget.id}`,
        amountZmw: Number(enrollTarget.price_zmw),
        paymentMethod,
        payerPhone,
        paymentReference,
      });
      setEnrollTarget(null);
      setPaymentReference('');
      setNoticeMessage(formatPaymentSubmittedBanner(submitted.paymentReference));
    } catch (err) {
      setEnrollError(
        err instanceof Error
          ? err.message
          : 'Unable to submit payment. Please check your reference and try again.'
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

  const selectSlide = (nextIndex: number) => {
    setActiveModuleIndex(nextIndex);
    setModuleAnswer('');
    setQuizFeedback(null);
    setQuizCheckError(null);
    setQuizSavedNotice(null);
    setSlideQuestion('');
    setSlideAnswer(null);
    setSlideAskError(null);
  };

  const openSlideDeck = (course: ShortCourse, initialSlideIndex = 0) => {
    setActiveCourseId(course.id);
    selectSlide(initialSlideIndex);
    setSlideAskOpen(false);
  };

  const openCourse = (course: ShortCourse) => {
    if (course.slug && normalizeShortCourseModules(course.modules_json).length === 0) {
      window.location.assign(`/courses/${encodeURIComponent(course.slug)}`);
      return;
    }
    openSlideDeck(course, 0);
  };

  useEffect(() => {
    if (!activeCourse || activeModules.length === 0) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const activeEl = document.activeElement as HTMLElement | null;
      const tagName = (activeEl?.tagName ?? '').toUpperCase();
      if (
        tagName === 'INPUT' ||
        tagName === 'TEXTAREA' ||
        tagName === 'SELECT' ||
        activeEl?.isContentEditable
      ) {
        return;
      }

      if (event.key === 'ArrowLeft' && activeModuleIndex > 0) {
        event.preventDefault();
        selectSlide(activeModuleIndex - 1);
      } else if (
        event.key === 'ArrowRight' &&
        activeModuleIndex < activeModules.length - 1
      ) {
        event.preventDefault();
        selectSlide(activeModuleIndex + 1);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeCourse, activeModules.length, activeModuleIndex]);

  const handleCheckModuleQuiz = async (mod: ShortCourseModule) => {
    if (!activeCourse || !mod.quizPrompt || checkingQuiz || isCoolingDown) return;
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
    setQuizSavedNotice(null);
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
      const feedback = results[0] ?? null;
      setQuizFeedback(feedback);

      if (feedback) {
        try {
          const report = buildExamMarkingReport({
            questions: [
              {
                id: mod.id,
                type: 'short_answer',
                prompt: mod.quizPrompt,
                options: [],
                correct_index: null,
                explanation: '',
                max_marks: feedback.maxMarks || 5,
                rubric_or_answer: mod.quizRubric || mod.keyTakeaways || '',
              },
            ],
            mcqSelections: {},
            shortAnswers: { [mod.id]: moduleAnswer.trim() },
            shortAnswerFeedbacks: [feedback],
          });

          await savePracticeAttempt({
            userId: profile.id,
            attemptType: 'practice_exam',
            referenceId: activeCourse.id,
            courseCode: (activeCourse.category || 'SHORTCOURSE').trim().toUpperCase(),
            scoreAwarded: feedback.awardedMarks,
            maxScore: feedback.maxMarks || 5,
            answersJson: {
              shortCourseTitle: activeCourse.title,
              slideTitle: mod.title,
              shortAnswers: { [mod.id]: moduleAnswer.trim() },
            },
            aiFeedbackJson: {
              ...report,
              title: `${activeCourse.title} — ${mod.title}`,
            },
          });
          setQuizSavedNotice('Saved score to My Past Attempts.');
        } catch {
          // Non-fatal: keep feedback visible even if history save fails
        }
      }
    } catch (err) {
      const isBusy = isRetryableAiError(err);
      const cleanMessage = sanitizeStudentFacingAiError(err, isBusy ? 503 : undefined);
      setQuizCheckError({
        message: cleanMessage,
        isBusy,
      });
    } finally {
      setCheckingQuiz(false);
      startCooldown();
    }
  };

  const handleAskKuzipaAboutSlide = async (event: React.FormEvent, mod: ShortCourseModule) => {
    event.preventDefault();
    if (!activeCourse || askingSlideKuzipa || isCoolingDown) return;
    const trimmedQuestion = slideQuestion.trim();
    if (!trimmedQuestion) return;

    setAskingSlideKuzipa(true);
    setSlideAskError(null);
    try {
      const response = await askKuzipa({
        mode: 'study_router',
        message: `Short Course Slide Context:\nCourse: ${activeCourse.title} (${activeCourse.category || 'Academic'})\nSlide: ${mod.title}\nNotes:\n${mod.content}\n\nStudent question about this slide: ${trimmedQuestion}`,
        history: [],
        matchedResources: [],
      });
      setSlideAnswer(response.reply);
    } catch (err) {
      const isBusy = isRetryableAiError(err);
      setSlideAskError(sanitizeStudentFacingAiError(err, isBusy ? 503 : undefined));
    } finally {
      setAskingSlideKuzipa(false);
      startCooldown();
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

  const hasFullActiveCourseAccess = Boolean(
    activeCourse &&
      (Boolean(activeEnrollment) || subState.hasActivePaidPlan || profile.role === 'admin')
  );
  const currentMod = activeCourse ? activeModules[activeModuleIndex] ?? activeModules[0] ?? null : null;
  const isSlideLocked = Boolean(activeCourse && activeModuleIndex >= 2 && !hasFullActiveCourseAccess);
  const isQuizLocked = !hasFullActiveCourseAccess;
  const isModDone = Boolean(
    currentMod && activeProgress && activeProgress.completedIds.includes(currentMod.id)
  );
  const slideProgressPct =
    activeModules.length > 0
      ? Math.round(((activeModuleIndex + 1) / activeModules.length) * 100)
      : 0;

  return (
    <>
      {activeCourse && activeProgress ? (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
          <div>
            <button
              type="button"
              onClick={() => {
                setActiveCourseId(null);
                setQuizFeedback(null);
                setQuizCheckError(null);
                setQuizSavedNotice(null);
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
              {!hasFullActiveCourseAccess && ' · Free Preview (Slides 1–2)'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 shrink-0 min-w-[200px] space-y-1.5">
            <div className="flex items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
              <span>
                Slide {activeModules.length > 0 ? activeModuleIndex + 1 : 0} of {activeModules.length}
              </span>
              <span className="font-semibold text-slate-900">{slideProgressPct}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-[#1E3A5F] transition-all"
                style={{ width: `${slideProgressPct}%` }}
              />
            </div>
            {activeEnrollment && (
              <p className="text-[11px] text-slate-500 tabular-nums">
                {activeProgress.completedCount}/{activeProgress.totalModules} slides marked done
              </p>
            )}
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
          {/* Slide Deck Outline */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-2 self-start">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 px-2 pb-1">
              Slide Deck ({activeModules.length} slides)
            </h2>
            {activeModules.map((mod, idx) => {
              const done = Boolean(activeEnrollment && activeProgress.completedIds.includes(mod.id));
              const selected = idx === activeModuleIndex;
              const locked = idx >= 2 && !hasFullActiveCourseAccess;
              return (
                <button
                  key={mod.id}
                  type="button"
                  onClick={() => selectSlide(idx)}
                  className={`w-full flex items-start justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                    selected
                      ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.05] text-slate-900 font-medium'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <span className="line-clamp-2">{mod.title}</span>
                    {!hasFullActiveCourseAccess && idx < 2 && (
                      <span className="block text-[11px] font-medium text-emerald-700">
                        Free Preview
                      </span>
                    )}
                  </div>
                  {locked ? (
                    <Lock
                      className="h-4 w-4 text-amber-600 shrink-0 mt-0.5"
                      aria-label="Locked slide"
                    />
                  ) : done ? (
                    <CheckCircle2
                      className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5"
                      aria-label="Completed"
                    />
                  ) : null}
                </button>
              );
            })}
          </aside>

          {/* Active Slide & Quiz */}
          <div className="lg:col-span-8 space-y-5">
            {currentMod ? (
              <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <p className="text-xs font-mono text-slate-500">
                      SLIDE {activeModuleIndex + 1} / {activeModules.length}
                    </p>
                    <h2 className="font-display text-xl font-semibold text-slate-900">
                      {currentMod.title}
                    </h2>
                  </div>

                  {activeEnrollment && !isSlideLocked && (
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
                      <span>{isModDone ? 'Completed' : 'Mark Slide Done'}</span>
                    </button>
                  )}
                </div>

                {isSlideLocked ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 text-center space-y-4">
                    <Lock className="h-7 w-7 text-amber-700 mx-auto" aria-hidden="true" />
                    <div className="space-y-1.5 max-w-md mx-auto">
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        Unlock Slide {activeModuleIndex + 1} &amp; Course Quiz
                      </h3>
                      <p className="text-sm text-slate-700 leading-relaxed">
                        Slides 1–2 are unlocked as a free preview. Enroll in this short course for{' '}
                        <span className="font-semibold">{formatZmw(activeCourse.price_zmw)}</span>{' '}
                        or activate the ZMW 30/month Unlimited Subscription to unlock all slides and
                        Kuzipa-graded quizzes.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => handleOpenEnrollment(activeCourse)}
                        className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                      >
                        Enroll Now ({formatZmw(activeCourse.price_zmw)})
                      </button>
                      <button
                        type="button"
                        onClick={() => selectSlide(0)}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Back to Free Preview (Slide 1)
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <MarkdownContent text={currentMod.content} />

                    {currentMod.keyTakeaways && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-1.5">
                        <p className="text-xs font-semibold text-slate-900">
                          Key Exam &amp; Study Takeaways
                        </p>
                        <MarkdownContent
                          text={currentMod.keyTakeaways}
                          className="text-sm text-slate-700"
                        />
                      </div>
                    )}

                    {/* Previous / Next Slide Controls */}
                    <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        disabled={activeModuleIndex <= 0}
                        onClick={() => selectSlide(Math.max(0, activeModuleIndex - 1))}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                        <span>Previous Slide</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSlideAskOpen((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F]/30 bg-[#1E3A5F]/5 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 whitespace-nowrap"
                      >
                        <MessageSquare className="h-4 w-4" aria-hidden="true" />
                        <span>Ask Kuzipa About This Slide</span>
                      </button>

                      <button
                        type="button"
                        disabled={activeModuleIndex >= activeModules.length - 1}
                        onClick={() =>
                          selectSlide(Math.min(activeModules.length - 1, activeModuleIndex + 1))
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                      >
                        <span>Next Slide</span>
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Inline Ask Kuzipa About This Slide Panel */}
                    {slideAskOpen && (
                      <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Sparkles className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                            <h3 className="text-sm font-semibold text-slate-900">
                              Ask Kuzipa About Slide {activeModuleIndex + 1}
                            </h3>
                          </div>
                          <button
                            type="button"
                            onClick={() => setSlideAskOpen(false)}
                            aria-label="Close slide question box"
                            className="p-1 text-slate-500 hover:text-slate-900 rounded"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <form
                          onSubmit={(e) => handleAskKuzipaAboutSlide(e, currentMod)}
                          className="flex flex-col sm:flex-row gap-2"
                        >
                          <input
                            type="text"
                            value={slideQuestion}
                            onChange={(e) => setSlideQuestion(e.target.value)}
                            placeholder={`Ask anything about "${currentMod.title}"…`}
                            className="flex-1 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                          />
                          <button
                            type="submit"
                            disabled={askingSlideKuzipa || isCoolingDown || !slideQuestion.trim()}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                          >
                            {askingSlideKuzipa ? (
                              <>
                                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                <span>Asking…</span>
                              </>
                            ) : (
                              <>
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>
                                  {isCoolingDown ? `Wait ${cooldownSeconds}s` : 'Ask Kuzipa'}
                                </span>
                              </>
                            )}
                          </button>
                        </form>

                        {slideAskError && (
                          <p role="alert" className="text-xs text-red-700">
                            {slideAskError}
                          </p>
                        )}

                        {slideAnswer && (
                          <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                            <MarkdownContent text={slideAnswer} />
                          </div>
                        )}
                      </div>
                    )}

                    {/* End-of-Slide / End-of-Course Quiz */}
                    {currentMod.quizPrompt && (
                      <div className="border-t border-slate-200 pt-5 space-y-3">
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                          <h3 className="font-display text-base font-semibold text-slate-900">
                            {activeModuleIndex === activeModules.length - 1
                              ? 'End-of-Course Quiz with Kuzipa'
                              : 'Slide Check with Kuzipa'}
                          </h3>
                        </div>

                        {isQuizLocked ? (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                            <div className="flex items-start gap-2.5 text-sm text-amber-950">
                              <Lock className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                              <span>
                                Graded course quizzes require enrollment in this short course or an
                                active ZMW 30/month Unlimited Subscription.
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleOpenEnrollment(activeCourse)}
                              className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
                            >
                              Enroll ({formatZmw(activeCourse.price_zmw)})
                            </button>
                          </div>
                        ) : (
                          <>
                            <MarkdownContent
                              text={currentMod.quizPrompt}
                              className="text-sm text-slate-800"
                            />

                            <textarea
                              rows={3}
                              value={moduleAnswer}
                              onChange={(e) => setModuleAnswer(e.target.value)}
                              placeholder="Write your short answer to test your understanding…"
                              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                            />

                            <p className="text-xs text-slate-500 leading-relaxed">
                              {PRACTICE_EXAM_MARKING_DISCLAIMER}
                            </p>

                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={checkingQuiz || isCoolingDown || !moduleAnswer.trim()}
                                onClick={() => handleCheckModuleQuiz(currentMod)}
                                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60 whitespace-nowrap"
                              >
                                {checkingQuiz ? (
                                  <>
                                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                                    <span>Checking with Kuzipa…</span>
                                  </>
                                ) : (
                                  <span>
                                    {isCoolingDown
                                      ? `Wait ${cooldownSeconds}s`
                                      : 'Ask Kuzipa to Check'}
                                  </span>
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
                                    disabled={checkingQuiz || isCoolingDown}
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
                                    <span>
                                      {isCoolingDown ? `Wait ${cooldownSeconds}s` : 'Try Again'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            )}

                            {quizFeedback && (
                              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5 text-sm">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="font-semibold text-slate-900 tabular-nums">
                                    Score: {quizFeedback.awardedMarks} / {quizFeedback.maxMarks}
                                  </p>
                                  {quizSavedNotice && (
                                    <span className="text-xs font-medium text-emerald-700">
                                      {quizSavedNotice}
                                    </span>
                                  )}
                                </div>
                                <div className="space-y-1">
                                  <p className="font-medium text-emerald-800 text-xs uppercase tracking-wide">
                                    What you got right
                                  </p>
                                  <MarkdownContent
                                    text={quizFeedback.whatWasRight}
                                    className="text-sm text-slate-700"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <p className="font-medium text-amber-800 text-xs uppercase tracking-wide">
                                    How to improve
                                  </p>
                                  <MarkdownContent
                                    text={quizFeedback.missedMarksExplanation}
                                    className="text-sm text-slate-700"
                                  />
                                </div>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </>
                )}

                <p className="pt-3 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                  {KUZIPA_AI_MICRO_NOTICE}
                </p>
              </section>
            ) : (
              <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-600">
                No slides published inside this course yet.
              </div>
            )}
          </div>
        </div>
      </div>
      ) : (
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

                <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-display text-lg font-semibold text-slate-900 tabular-nums">
                      {formatZmw(course.price_zmw)}
                    </p>
                    <p className="text-xs text-slate-500">One-time access</p>
                  </div>

                  {progress.isEnrolled || subState.hasActivePaidPlan || profile.role === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => openCourse(course)}
                      className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                    >
                      {progress.isCompleted ? 'Review Slide Deck' : 'Open Slide Deck'}
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openCourse(course)}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
                      >
                        Preview Free (Slides 1–2)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleOpenEnrollment(course)}
                        className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                      >
                        Enroll Now
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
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
          <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto bg-white border border-slate-200 rounded-xl">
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
                disabled={enrolling}
                onClick={() => setEnrollTarget(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleConfirmEnroll} noValidate className="p-6 space-y-4">
              {enrollError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-800"
                >
                  <AlertCircle
                    className="h-4 w-4 shrink-0 mt-0.5 text-red-600"
                    aria-hidden="true"
                  />
                  <span>{enrollError}</span>
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="font-semibold text-slate-900 text-sm">{enrollTarget.title}</p>
                <p className="mt-1 font-display text-xl font-semibold text-[#1E3A5F] tabular-nums">
                  {formatZmw(enrollTarget.price_zmw)}
                </p>
              </div>

              <MobileMoneyCheckoutSection
                amountZmw={Number(enrollTarget.price_zmw)}
                purposeLabel={enrollTarget.title}
                paymentMethod={paymentMethod}
                onSelectMethod={(next) => {
                  setPaymentMethod(next);
                  setEnrollError(null);
                }}
                payerPhone={payerPhone}
                onChangePhone={setPayerPhone}
                paymentReference={paymentReference}
                onChangeReference={setPaymentReference}
                idPrefix="enroll"
                disabled={enrolling}
                compactColumns
              />

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
                <button
                  type="button"
                  disabled={enrolling}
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
                      <span>Submitting Payment…</span>
                    </>
                  ) : (
                    <span>Submit Payment ({formatZmw(enrollTarget.price_zmw)})</span>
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
                  Set a price strictly between ZMW {MIN_SHORT_COURSE_ZMW} and ZMW {MAX_SHORT_COURSE_ZMW}.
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
                    min="30.01"
                    max="149.99"
                    step="0.01"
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
    </>
  );
}
