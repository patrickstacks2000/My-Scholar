import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  FileText,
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
  ensurePendingShortCourseEnrollment,
  fetchMyShortCourseEnrollments,
  fetchShortCourses,
  generateShortCourseSlides,
  generateShortCourseUnitsBatch,
  markPracticeExamShortAnswers,
  savePracticeAttempt,
  subscribeToShortCourses,
  updateShortCourseModuleProgress,
} from '../lib/supabase';
import { isStrictUuid } from '../utils/paymentCheckout';
import {
  getSavedCoursesForProfile,
  resourceMatchesSavedCourses,
  type Profile,
} from '../utils/academic';
import {
  buildExamMarkingReport,
  type ShortAnswerAiFeedback,
} from '../utils/examFolder';
import {
  canCreateShortCourses,
  computeEnrollmentProgress,
  countCourseSlides,
  estimateUnitReadMinutes,
  filterShortCourses,
  FINAL_EXAM_POLICY_BADGE,
  formatDifficultyLabel,
  formatDurationLabel,
  getInstructorBadgeLabel,
  MAX_SHORT_COURSE_ZMW,
  MIN_SHORT_COURSE_ZMW,
  normalizeShortCourseModules,
  SHORT_COURSE_CATEGORIES,
  validateShortCourseForm,
  type ShortCourse,
  type ShortCourseDifficultyFilter,
  type ShortCourseDurationFilter,
  type ShortCourseEnrollment,
  type ShortCourseModule,
  type ShortCourseSlide,
  type ShortCourseSlideSectionType,
} from '../utils/shortCourses';
import { downloadProtectedWorkbookPdf } from '../utils/courseStudioApi';
import { hasRealWorkbookContent } from '../utils/workbookPdf';
import { CatalogAssessmentsPanel } from './CatalogAssessmentsPanel';
import { formatPendingVerificationReceipt, type CheckoutContext } from '../utils/subscription';
import { formatZmw } from '../utils/tuition';
import {
  KUZIPA_AI_MICRO_NOTICE,
  PRACTICE_EXAM_MARKING_DISCLAIMER,
} from '../utils/legalDocs';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';
import { MarkdownContent } from './MarkdownContent';
import { SlideStructuredBlocks } from './SlideBlocks';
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
  slides?: ShortCourseSlide[];
  worksheetOutline?: string;
}

const SLIDE_SECTION_LABELS: Record<ShortCourseSlideSectionType, string> = {
  objectives: 'Objectives & Prerequisites',
  concepts: 'Core Concepts',
  worked_example: 'Worked Example',
  edge_cases: 'Edge Cases & Pitfalls',
  checklist: 'Audit Checklist',
  exercise: 'Applied Exercise',
  summary: 'Module Synthesis',
};

export function ShortCoursesView({ profile }: ShortCoursesViewProps) {
  const [courses, setCourses] = useState<ShortCourse[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [enrollments, setEnrollments] = useState<ShortCourseEnrollment[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [durationFilter, setDurationFilter] = useState<ShortCourseDurationFilter>('all');
  const [difficultyFilter, setDifficultyFilter] = useState<ShortCourseDifficultyFilter>('all');
  const [showRecommendedOnly, setShowRecommendedOnly] = useState(false);

  // Enrollment modal
  const [enrollTarget, setEnrollTarget] = useState<ShortCourse | null>(null);
  const [enrollContext, setEnrollContext] = useState<CheckoutContext | null>(null);

  // Classroom / Slide Deck view
  const [activeCourseId, setActiveCourseId] = useState<string | null>(null);
  const [activeModuleIndex, setActiveModuleIndex] = useState(0);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [showSpeakerNotes, setShowSpeakerNotes] = useState(false);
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
  const [generatingSlidesIdx, setGeneratingSlidesIdx] = useState<number | null>(null);
  const [batchDurationWeeks, setBatchDurationWeeks] = useState<number>(3);
  const [batchTargetUnits, setBatchTargetUnits] = useState<number>(6);
  const [batchSlidesPerUnit, setBatchSlidesPerUnit] = useState<number>(6);
  const [generatingBatch, setGeneratingBatch] = useState(false);
  const [batchProgressText, setBatchProgressText] = useState<string | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const allowCreate = canCreateShortCourses(profile);
  const savedCourses = useMemo(() => getSavedCoursesForProfile(profile), [profile]);
  const { isCoolingDown, cooldownSeconds, startCooldown } = useAiCooldown(3000);

  const loadData = useCallback(async (forceRefresh = false, silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setErrorMessage(null);
    try {
      const [courseRows, enrollmentRows] = await Promise.all([
        fetchShortCourses({ forceRefresh }),
        fetchMyShortCourseEnrollments(profile.id),
      ]);
      setCourses(courseRows);
      setTotalCount((courseRows as unknown as { count?: number }).count ?? courseRows.length);
      setEnrollments(enrollmentRows);
    } catch (err) {
      if (!silent) {
        setErrorMessage(
          err instanceof Error ? err.message : 'Unable to load Short Courses.'
        );
      }
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [profile.id]);

  useEffect(() => {
    void loadData();
    const unsubscribe = subscribeToShortCourses(() => {
      void loadData(true, true);
    });
    return () => {
      unsubscribe();
    };
  }, [loadData]);

  // Auto-unlock short course immediately when Realtime entitlement or enrollment arrives
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUnlock = (event: Event) => {
      const detail = (event as CustomEvent<{ entitlement_type?: string; target_id?: string }>).detail;
      if (event.type === 'myscholar:entitlement-unlocked') {
        if (String(detail?.entitlement_type ?? '').toLowerCase() !== 'short_course') {
          return;
        }
      }
      void fetchMyShortCourseEnrollments(profile.id)
        .then((nextRows) => {
          setEnrollments(nextRows);
          if (detail?.target_id && enrollTarget?.id === detail.target_id) {
            setEnrollTarget(null);
            setEnrollContext(null);
            setActiveCourseId(detail.target_id);
            setNoticeMessage('Payment verified! Your short course is now unlocked.');
          }
        })
        .catch(() => {
          // ignore transient reload failure
        });
    };
    window.addEventListener('myscholar:entitlement-unlocked', handleUnlock);
    window.addEventListener('myscholar:enrollment-updated', handleUnlock);
    return () => {
      window.removeEventListener('myscholar:entitlement-unlocked', handleUnlock);
      window.removeEventListener('myscholar:enrollment-updated', handleUnlock);
    };
  }, [profile.id, enrollTarget]);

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

  const filteredCourses = useMemo(() => {
    const base = filterShortCourses(
      courses,
      search,
      categoryFilter,
      durationFilter,
      difficultyFilter
    );
    if (!showRecommendedOnly || savedCourses.length === 0) return base;
    return base.filter((c) =>
      resourceMatchesSavedCourses(
        {
          course_code: c.track_code ?? '',
          title: c.title,
          category: c.category,
          extracted_text: c.summary ?? '',
        },
        savedCourses
      )
    );
  }, [courses, search, categoryFilter, durationFilter, difficultyFilter, showRecommendedOnly, savedCourses]);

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
    if (!course.id || !isStrictUuid(course.id) || course.is_published !== true) {
      setErrorMessage('This short course is not published in the database catalog and cannot be purchased.');
      return;
    }
    const baseContext: CheckoutContext = {
      payment_type: 'short_course',
      plan: 'short_course',
      course_id: course.id,
      enrollment_id: null,
      lecturer_id: course.lecturer_id ?? null,
      title: `Short Course Enrollment: ${course.title}`,
      amount_zmw: Number(course.price_zmw),
    };
    setEnrollTarget(course);
    setEnrollContext(baseContext);
    void ensurePendingShortCourseEnrollment({
      userId: profile.id,
      courseId: course.id,
      amountZmw: Number(course.price_zmw),
    })
      .then((pending) => {
        if (pending?.id) {
          setEnrollContext((current) =>
            current && current.course_id === course.id
              ? { ...current, enrollment_id: pending.id }
              : current
          );
        }
      })
      .catch((err) => {
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to prepare short course enrollment.'
        );
      });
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
    setActiveSlideIndex(0);
    setShowSpeakerNotes(false);
    setModuleAnswer('');
    setQuizFeedback(null);
    setQuizCheckError(null);
    setQuizSavedNotice(null);
    setSlideQuestion('');
    setSlideAnswer(null);
    setSlideAskError(null);
  };

  const handleDownloadWorkbook = async (
    course: ShortCourse,
    mod: ShortCourseModule,
    modIdx: number,
    _totalUnits: number
  ) => {
    if (downloadingPdf || !hasRealWorkbookContent(mod)) {
      return;
    }
    setErrorMessage(null);
    setDownloadingPdf(true);
    try {
      await downloadProtectedWorkbookPdf(course.id, modIdx);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Enroll in this course to download the full workbook.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadFullCourseWorkbook = async (
    course: ShortCourse,
    units: ShortCourseModule[]
  ) => {
    if (downloadingPdf || !units.some((u) => hasRealWorkbookContent(u))) {
      return;
    }
    setErrorMessage(null);
    setDownloadingPdf(true);
    try {
      await downloadProtectedWorkbookPdf(course.id);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Enroll in this course to download the full workbook.'
      );
    } finally {
      setDownloadingPdf(false);
    }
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
          ...(m.slides && m.slides.length > 0 ? { slides: m.slides } : {}),
          ...(m.worksheetOutline ? { worksheetOutline: m.worksheetOutline } : {}),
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

  const handleGenerateSlidesForDraftModule = async (modIdx: number) => {
    const targetMod = draftModules[modIdx];
    if (!targetMod || !newTitle.trim()) {
      setErrorMessage('Enter the Short Course Title before generating AI slides.');
      return;
    }
    setGeneratingSlidesIdx(modIdx);
    setErrorMessage(null);
    try {
      const result = await generateShortCourseSlides({
        title: newTitle.trim(),
        summary: newSummary.trim() || targetMod.title,
        moduleTitle: targetMod.title.trim() || `Unit ${modIdx + 1}`,
        durationWeeks: batchDurationWeeks,
        slidesPerUnit: batchSlidesPerUnit,
      });
      setDraftModules((prev) =>
        prev.map((m, i) =>
          i === modIdx
            ? {
                ...m,
                content:
                  m.content.trim() ||
                  result.slides
                    .slice(0, 3)
                    .map((s) => `${s.title}: ${s.body}`)
                    .join('\n\n'),
                slides: result.slides,
                worksheetOutline: result.worksheetOutline || m.worksheetOutline,
              }
            : m
        )
      );
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate slides right now.'
      );
    } finally {
      setGeneratingSlidesIdx(null);
    }
  };

  const handleGenerateFullCourseBatches = async () => {
    if (!newTitle.trim()) {
      setErrorMessage('Enter the Short Course Title before generating full-course units.');
      return;
    }
    setGeneratingBatch(true);
    setErrorMessage(null);
    setBatchProgressText(null);
    try {
      const collected: DraftModule[] = [];
      const customTitles = draftModules.map((m) => m.title.trim());
      let startIdx = 0;
      while (startIdx < batchTargetUnits) {
        const endNum = Math.min(batchTargetUnits, startIdx + 2);
        setBatchProgressText(
          `Generating Units ${startIdx + 1}–${endNum} of ${batchTargetUnits} (${batchSlidesPerUnit} slides each)…`
        );
        const batch = await generateShortCourseUnitsBatch({
          title: newTitle.trim(),
          summary: newSummary.trim() || newTitle.trim(),
          durationWeeks: batchDurationWeeks,
          totalUnits: batchTargetUnits,
          unitStartIndex: startIdx,
          unitBatchSize: 2,
          slidesPerUnit: batchSlidesPerUnit,
          unitTitles: customTitles,
        });
        batch.units.forEach((u) => {
          collected.push({
            id: u.id,
            title: u.title,
            content: u.content,
            keyTakeaways: u.keyTakeaways,
            quizPrompt: u.quizPrompt,
            quizRubric: u.quizRubric,
            slides: u.slides,
            worksheetOutline: u.worksheetOutline,
          });
        });
        if (batch.batchMeta.done || batch.batchMeta.nextUnitStartIndex === null) break;
        startIdx = batch.batchMeta.nextUnitStartIndex;
      }
      if (collected.length > 0) {
        setDraftModules(collected);
        const totalSlides = collected.reduce((sum, u) => sum + (u.slides?.length ?? 0), 0);
        setBatchProgressText(
          `Generated ${collected.length} full units (${totalSlides} structured slides). Review and publish when ready.`
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate full-course units right now.'
      );
      setBatchProgressText(null);
    } finally {
      setGeneratingBatch(false);
    }
  };

  // Strict entitlement rule: Monthly ZMW 30 subscription NEVER unlocks paid Short Courses.
  const hasFullActiveCourseAccess = Boolean(
    activeCourse &&
      (Boolean(activeEnrollment) ||
        profile.role === 'admin' ||
        (Boolean(activeCourse.lecturer_id) && activeCourse.lecturer_id === profile.id))
  );
  const currentMod = activeCourse ? activeModules[activeModuleIndex] ?? activeModules[0] ?? null : null;
  const currentModSlides = currentMod?.slides ?? [];
  const currentSlide =
    currentModSlides.length > 0
      ? currentModSlides[activeSlideIndex] ?? currentModSlides[0]
      : null;
  const isSlideLocked = Boolean(
    activeCourse &&
      !hasFullActiveCourseAccess &&
      (activeModuleIndex >= 1 || (currentModSlides.length > 0 && activeSlideIndex >= 2))
  );
  const isQuizLocked = !hasFullActiveCourseAccess;
  const isModDone = Boolean(
    currentMod && activeProgress && activeProgress.completedIds.includes(currentMod.id)
  );
  const slideProgressPct =
    currentModSlides.length > 0
      ? Math.round(((activeSlideIndex + 1) / currentModSlides.length) * 100)
      : activeModules.length > 0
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
              {activeCourse.track_code ? `${activeCourse.track_code}: ` : ''}
              {activeCourse.title}
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              {getInstructorBadgeLabel(activeCourse)} · {activeCourse.category || 'Short Course'}
              {activeCourse.difficulty ? ` · ${formatDifficultyLabel(activeCourse.difficulty)}` : ''}
              {activeCourse.duration_weeks ? ` · ${formatDurationLabel(activeCourse.duration_weeks)}` : ''}
              {!hasFullActiveCourseAccess && ' · Free Preview (Slides 1–2)'}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                {FINAL_EXAM_POLICY_BADGE}
              </span>
              {activeCourse.assessment_plan && (
                <span className="text-xs text-slate-500">
                  {activeCourse.assessment_plan}
                </span>
              )}
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg px-4 py-2.5 shrink-0 min-w-[210px] space-y-1.5">
            <div className="flex items-center justify-between gap-3 text-xs text-slate-600 tabular-nums">
              <span>
                {currentModSlides.length > 0
                  ? `Module ${activeModuleIndex + 1} · Slide ${activeSlideIndex + 1}/${currentModSlides.length}`
                  : `Module ${activeModules.length > 0 ? activeModuleIndex + 1 : 0} of ${activeModules.length}`}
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
                {activeProgress.completedCount}/{activeProgress.totalModules} modules marked done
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
          {/* Course Modules Outline */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-4 space-y-2 self-start">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-500 px-2 pb-1">
              Course Modules ({activeModules.length})
            </h2>
            {activeModules.map((mod, idx) => {
              const done = Boolean(activeEnrollment && activeProgress.completedIds.includes(mod.id));
              const selected = idx === activeModuleIndex;
              const locked = idx >= 1 && !hasFullActiveCourseAccess;
              const slideCount = mod.slides?.length ?? 0;
              const readMins = estimateUnitReadMinutes(mod);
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
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-slate-500 tabular-nums">
                      {slideCount > 0 && <span>{slideCount} slides ·</span>}
                      <span>~{readMins} min read</span>
                      {!hasFullActiveCourseAccess && idx === 0 && (
                        <span className="font-medium text-emerald-700">· Free Preview</span>
                      )}
                    </div>
                  </div>
                  {locked ? (
                    <Lock
                      className="h-4 w-4 text-amber-600 shrink-0 mt-0.5"
                      aria-label="Locked module"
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

          {/* Active Module Slide Deck & Quiz */}
          <div className="lg:col-span-8 space-y-5">
            {currentMod ? (
              <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-8 space-y-5">
                <div className="space-y-3 border-b border-slate-100 pb-5">
                  <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#1E3A5F] transition-all duration-300"
                      style={{ width: `${slideProgressPct}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500 tabular-nums">
                        Unit {activeModuleIndex + 1}
                        {currentModSlides.length > 0 &&
                          ` · Slide ${activeSlideIndex + 1} of ${currentModSlides.length}`}
                        {` · ~${estimateUnitReadMinutes(currentMod)} min read`}
                      </p>
                      <h2 className="mt-1 font-display text-xl sm:text-2xl font-semibold text-slate-900">
                        {currentMod.title}
                      </h2>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {!hasFullActiveCourseAccess ? (
                        <button
                          type="button"
                          disabled
                          title="Enroll in this course to download the full workbook"
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 py-2 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap"
                        >
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Enroll to Download</span>
                        </button>
                      ) : (
                        <>
                          {hasRealWorkbookContent(currentMod) && (
                            <button
                              type="button"
                              disabled={downloadingPdf}
                              onClick={() =>
                                void handleDownloadWorkbook(
                                  activeCourse,
                                  currentMod,
                                  activeModuleIndex,
                                  activeModules.length
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Download className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                              <span>{downloadingPdf ? 'Preparing PDF…' : 'Unit PDF Workbook'}</span>
                            </button>
                          )}

                          {activeModules.some((u) => hasRealWorkbookContent(u)) && (
                            <button
                              type="button"
                              disabled={downloadingPdf}
                              onClick={() =>
                                void handleDownloadFullCourseWorkbook(activeCourse, activeModules)
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F]/30 bg-[#1E3A5F]/5 px-3 py-2 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{downloadingPdf ? 'Preparing PDF…' : 'Full Course PDF'}</span>
                            </button>
                          )}
                        </>
                      )}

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
                          <span>{isModDone ? 'Completed' : 'Mark Unit Done'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {currentModSlides.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                    {currentModSlides.map((slideItem, sIdx) => {
                      const slideLockedItem =
                        !hasFullActiveCourseAccess && (activeModuleIndex >= 1 || sIdx >= 2);
                      const isCurrentSlide = sIdx === activeSlideIndex;
                      return (
                        <button
                          key={slideItem.id}
                          type="button"
                          onClick={() => setActiveSlideIndex(sIdx)}
                          title={slideItem.title}
                          className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-mono transition-colors shrink-0 ${
                            isCurrentSlide
                              ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white font-semibold'
                              : slideLockedItem
                                ? 'border-amber-200 bg-amber-50/70 text-amber-800 hover:border-amber-400'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#1E3A5F]'
                          }`}
                        >
                          <span>{sIdx + 1}</span>
                          {slideLockedItem && <Lock className="h-2.5 w-2.5" aria-hidden="true" />}
                        </button>
                      );
                    })}
                  </div>
                )}

                {isSlideLocked ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-6 text-center space-y-4">
                    <Lock className="h-7 w-7 text-amber-700 mx-auto" aria-hidden="true" />
                    <div className="space-y-1.5 max-w-md mx-auto">
                      <h3 className="font-display text-lg font-semibold text-slate-900">
                        Unlock Full Slide Deck &amp; Graded Assessments
                      </h3>
                      <p className="text-sm text-slate-700 leading-relaxed">
                        Module 1 Slides 1–2 are available as a free preview. Enroll in this short course for{' '}
                        <span className="font-semibold">{formatZmw(activeCourse.price_zmw)}</span>{' '}
                        to unlock all modules, worked examples, downloadable workbooks, and graded quizzes.
                        Monthly ZMW 30 subscriptions do not unlock paid short courses.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                      {activeCourse.id && isStrictUuid(activeCourse.id) && activeCourse.is_published === true ? (
                        <button
                          type="button"
                          onClick={() => handleOpenEnrollment(activeCourse)}
                          className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                        >
                          Enroll Now ({formatZmw(activeCourse.price_zmw)})
                        </button>
                      ) : (
                        <span className="rounded-lg bg-slate-100 px-4 py-2 text-xs text-slate-500">
                          Enrollment Unavailable
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          selectSlide(0);
                          setActiveSlideIndex(0);
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Back to Free Preview (Slide 1)
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    {currentSlide ? (
                      <div className="max-w-3xl mx-auto space-y-5">
                        <div className="space-y-1.5">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">
                            {SLIDE_SECTION_LABELS[currentSlide.sectionType] ?? 'Lesson Slide'}
                          </p>
                          <h3 className="font-display text-xl font-semibold text-slate-900 leading-snug">
                            {currentSlide.title}
                          </h3>
                        </div>

                        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#1E3A5F] bg-slate-50/45 p-5 sm:p-6 space-y-4">
                          <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">
                            Core Concept Breakdown
                          </p>
                          <MarkdownContent
                            text={currentSlide.body}
                            className="text-[15px] text-slate-800 leading-relaxed space-y-3"
                          />

                          {currentSlide.keyPoints.length > 0 && (
                            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                              <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                                Key Takeaways
                              </p>
                              <ul className="space-y-1.5 text-sm text-slate-800 list-disc pl-5 leading-relaxed">
                                {currentSlide.keyPoints.map((kp, kpIdx) => (
                                  <li key={kpIdx}>{kp}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>

                        <SlideStructuredBlocks slide={currentSlide} />

                        {activeSlideIndex === 0 &&
                          (currentMod.learningObjectives?.length || currentMod.prerequisites?.length) && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                              {currentMod.learningObjectives && currentMod.learningObjectives.length > 0 && (
                                <div className="rounded-xl border border-emerald-200 border-l-4 border-l-[#059669] bg-emerald-50/50 p-4 space-y-2">
                                  <p className="text-xs font-semibold uppercase tracking-wide text-emerald-900">
                                    Unit Learning Objectives
                                  </p>
                                  <ul className="space-y-1 text-xs sm:text-sm text-emerald-950 list-disc pl-4 leading-relaxed">
                                    {currentMod.learningObjectives.map((obj, oIdx) => (
                                      <li key={oIdx}>{obj}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {currentMod.prerequisites && currentMod.prerequisites.length > 0 && (
                                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                                    Prerequisites
                                  </p>
                                  <ul className="space-y-1 text-xs sm:text-sm text-slate-700 list-disc pl-4 leading-relaxed">
                                    {currentMod.prerequisites.map((pre, pIdx) => (
                                      <li key={pIdx}>{pre}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          )}

                        {currentSlide.speakerNotes && (
                          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                            <button
                              type="button"
                              aria-expanded={showSpeakerNotes}
                              onClick={() => setShowSpeakerNotes((prev) => !prev)}
                              className="w-full flex items-center justify-between gap-2 px-5 py-3.5 text-xs font-semibold uppercase tracking-wide text-slate-800 hover:bg-slate-50 transition-colors"
                            >
                              <span className="inline-flex items-center gap-2">
                                <FileText className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
                                <span>Lecturer Notes &amp; Exam Tips</span>
                              </span>
                              {showSpeakerNotes ? (
                                <ChevronUp className="h-4 w-4 text-slate-500" />
                              ) : (
                                <ChevronDown className="h-4 w-4 text-slate-500" />
                              )}
                            </button>
                            {showSpeakerNotes && (
                              <div className="px-5 pb-4 pt-2 text-sm text-slate-600 border-t border-slate-100 leading-relaxed">
                                {currentSlide.speakerNotes}
                              </div>
                            )}
                          </div>
                        )}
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
                      </>
                    )}

                    {/* Previous / Next Slide & Unit Controls */}
                    <div className="max-w-3xl mx-auto space-y-3 pt-3 border-t border-slate-100">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={activeSlideIndex <= 0 && activeModuleIndex <= 0}
                          onClick={() => {
                            if (currentModSlides.length > 0 && activeSlideIndex > 0) {
                              setActiveSlideIndex((prev) => prev - 1);
                            } else if (activeModuleIndex > 0) {
                              selectSlide(activeModuleIndex - 1);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                          <span>Prev Slide</span>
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
                          disabled={
                            (currentModSlides.length === 0 || activeSlideIndex >= currentModSlides.length - 1) &&
                            activeModuleIndex >= activeModules.length - 1
                          }
                          onClick={() => {
                            if (currentModSlides.length > 0 && activeSlideIndex < currentModSlides.length - 1) {
                              setActiveSlideIndex((prev) => prev + 1);
                            } else if (activeModuleIndex < activeModules.length - 1) {
                              selectSlide(activeModuleIndex + 1);
                            }
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <span>
                            {currentModSlides.length > 0 && activeSlideIndex < currentModSlides.length - 1
                              ? 'Next Slide'
                              : 'Next Unit'}
                          </span>
                          <ChevronRight className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-1">
                        <button
                          type="button"
                          disabled={activeModuleIndex <= 0}
                          onClick={() => selectSlide(activeModuleIndex - 1)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#1E3A5F] disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Previous Unit</span>
                        </button>
                        <button
                          type="button"
                          disabled={activeModuleIndex >= activeModules.length - 1}
                          onClick={() => selectSlide(activeModuleIndex + 1)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline disabled:opacity-35 disabled:cursor-not-allowed"
                        >
                          <span>Next Unit</span>
                          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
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
                                Graded course quizzes require verified enrollment in this short
                                course (the monthly ZMW 30 plan covers hubs and Kuzipa AI only).
                              </span>
                            </div>
                            {activeCourse.id && isStrictUuid(activeCourse.id) && activeCourse.is_published === true && (
                              <button
                                type="button"
                                onClick={() => handleOpenEnrollment(activeCourse)}
                                className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] whitespace-nowrap shrink-0"
                              >
                                Enroll ({formatZmw(activeCourse.price_zmw)})
                              </button>
                            )}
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

        {(activeCourse.track_code || (activeCourse.assessments_config && activeCourse.assessments_config.length > 0) || isStrictUuid(activeCourse.id)) && (
          <CatalogAssessmentsPanel
            courseId={activeCourse.id}
            trackCode={activeCourse.track_code}
            hasAccess={hasFullActiveCourseAccess}
            isAdmin={profile.role === 'admin'}
          />
        )}
      </div>
      ) : (
      <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">
              Short Courses
            </h1>
            {!loading && (
              <span className="inline-flex items-center rounded-full bg-[#1E3A5F]/10 px-2.5 py-0.5 text-xs font-semibold text-[#1E3A5F]">
                {totalCount} {totalCount === 1 ? 'course' : 'courses'}
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            Focused, course-scoped short courses taught by Kuzipa AI or verified lecturers (ZMW 45–149).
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
            onClick={() => void loadData(true)}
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
            onClick={() => void loadData(true)}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-5 relative">
          <Search
            className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search short courses"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by code (e.g., FIN-101), title, or category…"
            className="w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          />
        </div>
        <div className="sm:col-span-3">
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
        <div className="sm:col-span-2">
          <select
            aria-label="Filter short courses by duration"
            value={durationFilter}
            onChange={(e) => setDurationFilter(e.target.value as ShortCourseDurationFilter)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Durations</option>
            <option value="2_4_weeks">2–4 weeks</option>
            <option value="6_weeks">6 weeks</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <select
            aria-label="Filter short courses by difficulty"
            value={difficultyFilter}
            onChange={(e) => setDifficultyFilter(e.target.value as ShortCourseDifficultyFilter)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
          >
            <option value="all">All Levels</option>
            <option value="foundation">Foundation</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>
        </div>
      </div>

      {savedCourses.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-600">Personalize:</span>
          <button
            type="button"
            onClick={() => setShowRecommendedOnly(true)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              showRecommendedOnly
                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-[#1E3A5F]'
            }`}
          >
            Recommended for Your Courses ({savedCourses.map((c) => c.code).slice(0, 3).join(', ')})
          </button>
          <button
            type="button"
            onClick={() => setShowRecommendedOnly(false)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              !showRecommendedOnly
                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:border-[#1E3A5F]'
            }`}
          >
            All Courses
          </button>
        </div>
      )}

      {!loading && courses.length > 0 && (
        <div className="flex items-center justify-between text-xs text-slate-500 px-0.5">
          <span>
            Showing {filteredCourses.length} of {totalCount} published {totalCount === 1 ? 'course' : 'courses'}
          </span>
        </div>
      )}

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
              ? 'No short courses published yet'
              : 'No short courses match your search'}
          </p>
          <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
            {allowCreate
              ? 'Publish a lecturer-led short course using the Create Short Course button.'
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
                      {progress.totalModules} {progress.totalModules === 1 ? 'unit' : 'units'}
                      {(() => {
                        const slideTotal = countCourseSlides(course);
                        return slideTotal > 0 ? ` · ${slideTotal} slides` : '';
                      })()}
                    </span>
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      {course.track_code && (
                        <span className="font-mono font-semibold text-[#1E3A5F]">
                          {course.track_code}
                        </span>
                      )}
                      {course.difficulty && (
                        <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                          {formatDifficultyLabel(course.difficulty)}
                        </span>
                      )}
                      {course.duration_weeks && (
                        <span className="text-[11px] font-medium text-slate-600">
                          {formatDurationLabel(course.duration_weeks)}
                        </span>
                      )}
                      <span>{course.category || 'Academic Bootcamp'}</span>
                    </div>
                    <h2 className="mt-1.5 font-display text-lg font-semibold text-slate-900 leading-snug">
                      {course.title}
                    </h2>
                  </div>

                  <p className="text-sm text-slate-600 leading-relaxed line-clamp-3">
                    {course.summary}
                  </p>

                  <div className="space-y-1.5">
                    <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-900">
                      {FINAL_EXAM_POLICY_BADGE}
                    </span>
                    {course.assessment_plan && (
                      <p className="text-[11px] text-slate-500">
                        {course.assessment_plan}
                      </p>
                    )}
                  </div>

                  {progress.isEnrolled && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 flex items-center justify-between">
                      <span className="font-medium">
                        {progress.isCompleted
                          ? 'Completed (Certificate Eligible)'
                          : 'Enrolled'}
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

                  {progress.isEnrolled ||
                  profile.role === 'admin' ||
                  (Boolean(course.lecturer_id) && course.lecturer_id === profile.id) ? (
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
                      {course.id && isStrictUuid(course.id) && course.is_published === true ? (
                        <button
                          type="button"
                          onClick={() => handleOpenEnrollment(course)}
                          className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors whitespace-nowrap"
                        >
                          Enroll Now
                        </button>
                      ) : (
                        <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs text-slate-500">
                          Unavailable
                        </span>
                      )}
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
                onClick={() => {
                  setEnrollTarget(null);
                  setEnrollContext(null);
                }}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                <p className="font-semibold text-slate-900 text-sm">{enrollTarget.title}</p>
                <p className="mt-1 font-display text-xl font-semibold text-[#1E3A5F] tabular-nums">
                  {formatZmw(enrollTarget.price_zmw)}
                </p>
              </div>

              <GeneralPaymentRequestForm
                checkoutContext={
                  enrollContext ?? {
                    payment_type: 'short_course',
                    plan: 'short_course',
                    course_id: enrollTarget.id,
                    lecturer_id: enrollTarget.lecturer_id ?? null,
                    title: `Short Course Enrollment: ${enrollTarget.title}`,
                    amount_zmw: Number(enrollTarget.price_zmw),
                  }
                }
                defaultPhone={profile.phone_number}
                submitLabel={`Submit Payment (${formatZmw(enrollTarget.price_zmw)})`}
                idPrefix="enroll"
                onCancel={() => {
                  setEnrollTarget(null);
                  setEnrollContext(null);
                }}
                onSubmitted={(submitted) => {
                  setNoticeMessage(
                    formatPendingVerificationReceipt(
                      Number(submitted.amount_zmw),
                      submitted.payment_purpose || `Short Course Enrollment: ${enrollTarget.title}`,
                      submitted.reference_code ?? submitted.payment_reference
                    )
                  );
                }}
              />
            </div>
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
                    Price (ZMW 45–149, strictly under 150)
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

              <div className="rounded-lg border border-[#1E3A5F]/20 bg-[#1E3A5F]/5 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#1E3A5F]">
                      Multi-Unit Course Builder (Batched Generation)
                    </p>
                    <p className="text-[11px] text-slate-600">
                      Builds 6–10 units in batches of 2 units per call with 5–8 structured slides each.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingBatch}
                    onClick={handleGenerateFullCourseBatches}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                  >
                    {generatingBatch ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                        <span>Generating Batches…</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Generate {batchTargetUnits} Units</span>
                      </>
                    )}
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="text-[11px] font-medium text-slate-700 space-y-1">
                    <span>Duration</span>
                    <select
                      value={batchDurationWeeks}
                      onChange={(e) => {
                        const weeks = Number(e.target.value);
                        setBatchDurationWeeks(weeks);
                        setBatchTargetUnits(weeks >= 6 ? 8 : 6);
                      }}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      <option value={2}>2 weeks (6–8 units)</option>
                      <option value={3}>3 weeks (6–8 units)</option>
                      <option value={4}>4 weeks (6–8 units)</option>
                      <option value={6}>6 weeks (8–10 units)</option>
                    </select>
                  </label>
                  <label className="text-[11px] font-medium text-slate-700 space-y-1">
                    <span>Total Units</span>
                    <select
                      value={batchTargetUnits}
                      onChange={(e) => setBatchTargetUnits(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {(batchDurationWeeks >= 6 ? [8, 9, 10] : [6, 7, 8]).map((n) => (
                        <option key={n} value={n}>
                          {n} units
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-[11px] font-medium text-slate-700 space-y-1">
                    <span>Slides per Unit</span>
                    <select
                      value={batchSlidesPerUnit}
                      onChange={(e) => setBatchSlidesPerUnit(Number(e.target.value))}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {[5, 6, 7, 8].map((n) => (
                        <option key={n} value={n}>
                          {n} slides ({n * batchTargetUnits} total)
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {batchProgressText && (
                  <p className="text-xs font-medium text-[#1E3A5F]">{batchProgressText}</p>
                )}
              </div>

              <div className="space-y-3 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Course Units ({draftModules.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftModules((prev) => [
                        ...prev,
                        {
                          id: `mod-${prev.length + 1}`,
                          title: `Unit ${prev.length + 1}`,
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
                    <span>Add Unit</span>
                  </button>
                </div>

                {draftModules.map((mod, idx) => (
                  <div
                    key={mod.id}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Module {idx + 1}
                        {mod.slides && mod.slides.length > 0 && (
                          <span className="ml-2 text-emerald-700">
                            ({mod.slides.length} slides ready)
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={generatingSlidesIdx === idx}
                          onClick={() => handleGenerateSlidesForDraftModule(idx)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#1E3A5F]/30 bg-white px-2.5 py-1 text-[11px] font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/5 disabled:opacity-50"
                        >
                          {generatingSlidesIdx === idx ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              <span>Generating {batchSlidesPerUnit} Slides…</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-3 w-3" aria-hidden="true" />
                              <span>Generate {batchSlidesPerUnit} Slides</span>
                            </>
                          )}
                        </button>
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
