import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileCheck2,
  History,
  Loader2,
  Play,
  RotateCcw,
  Search,
  Sparkles,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  fetchPracticeAttempts,
  fetchPracticeExams,
  fetchQuizlets,
  generatePracticeExam,
  generateQuizlet,
  markPracticeExamShortAnswers,
  savePracticeAttempt,
} from '../lib/supabase';
import {
  canUploadResources,
  getSavedCoursesForProfile,
  type Profile,
} from '../utils/academic';
import { MarkdownContent } from './MarkdownContent';

const UploadResourceModal = lazy(() =>
  import('./UploadResourceModal').then((m) => ({ default: m.UploadResourceModal }))
);
import { useAiCooldown } from '../utils/rateLimit';
import {
  buildExamMarkingReport,
  computePracticeExamMetrics,
  computeQuizletMetrics,
  countEssayWords,
  DEFAULT_PASS_PERCENTAGE,
  EXAM_DIFFICULTIES,
  EXAM_DURATION_PRESETS,
  extractExamReportFromAttempt,
  filterPracticeExams,
  filterQuizlets,
  formatTimerSeconds,
  getEssayWordTarget,
  getExamBlueprint,
  normalizeDurationPreset,
  normalizeExamDifficulty,
  normalizePracticeExamQuestions,
  normalizeQuizletQuestions,
  type ExamDifficulty,
  type ExamMarkingReport,
  type PracticeAttempt,
  type PracticeExam,
  type Quizlet,
} from '../utils/examFolder';
import {
  KUZIPA_AI_MICRO_NOTICE,
  PRACTICE_EXAM_MARKING_DISCLAIMER,
} from '../utils/legalDocs';

type ExamFolderSubTab = 'quizlets' | 'practice_exams' | 'attempts';

interface ExamFolderViewProps {
  profile: Profile;
  initialTab?: ExamFolderSubTab;
}

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function ExamFolderView({ profile, initialTab }: ExamFolderViewProps) {
  const [subTab, setSubTab] = useState<ExamFolderSubTab>(initialTab ?? 'quizlets');

  useEffect(() => {
    if (initialTab) {
      setSubTab(initialTab);
    }
  }, [initialTab]);
  const [quizlets, setQuizlets] = useState<Quizlet[]>([]);
  const [practiceExams, setPracticeExams] = useState<PracticeExam[]>([]);
  const [attempts, setAttempts] = useState<PracticeAttempt[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [courseFilter, setCourseFilter] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);

  const [activeQuizlet, setActiveQuizlet] = useState<Quizlet | null>(null);
  const [quizIndex, setQuizIndex] = useState(0);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizFinished, setQuizFinished] = useState(false);
  const [savingQuiz, setSavingQuiz] = useState(false);
  const [quizSaveError, setQuizSaveError] = useState<string | null>(null);

  const [activeExam, setActiveExam] = useState<PracticeExam | null>(null);
  const [mcqSelections, setMcqSelections] = useState<Record<string, number>>({});
  const [shortAnswers, setShortAnswers] = useState<Record<string, string>>({});
  const [timerRunning, setTimerRunning] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const [markingExam, setMarkingExam] = useState(false);
  const [examError, setExamError] = useState<string | null>(null);
  const [examReport, setExamReport] = useState<ExamMarkingReport | null>(null);

  const [expandedAttemptId, setExpandedAttemptId] = useState<string | null>(null);
  const [generatingQuizlet, setGeneratingQuizlet] = useState(false);
  const [quizletNotice, setQuizletNotice] = useState<string | null>(null);
  const [generatingExam, setGeneratingExam] = useState(false);
  const [examNotice, setExamNotice] = useState<string | null>(null);
  const [selectedExamDuration, setSelectedExamDuration] = useState<number>(45);
  const [customDurationInput, setCustomDurationInput] = useState<string>('');
  const [selectedExamDifficulty, setSelectedExamDifficulty] = useState<ExamDifficulty>('medium');
  const [expandedEssays, setExpandedEssays] = useState<Record<string, boolean>>({});
  const [draftRestored, setDraftRestored] = useState(false);

  const selectedExamBlueprint = useMemo(
    () => getExamBlueprint(selectedExamDuration, selectedExamDifficulty),
    [selectedExamDuration, selectedExamDifficulty]
  );

  const draftStorageKey = activeExam
    ? `myscholar_exam_draft_${profile.id}_${activeExam.id}`
    : null;

  const { isCoolingDown, cooldownSeconds, startCooldown } = useAiCooldown(3000);
  const cleanCustomQuery = (searchQuery || courseFilter).trim();
  const hasCustomQuery = cleanCustomQuery.length > 0;

  const handleGenerateQuizlet = async (topicQuery?: string) => {
    if (generatingQuizlet || isCoolingDown) return;
    const rawTopic = (
      topicQuery ||
      searchQuery ||
      courseFilter ||
      'Core Course Revision'
    ).trim();
    const targetTopic =
      rawTopic.toLowerCase() === 'topic' ? 'Core Course Revision' : rawTopic;
    const targetCourse = (courseFilter || 'GENERAL')
      .trim()
      .toUpperCase();

    setGeneratingQuizlet(true);
    setQuizletNotice(null);
    setErrorMessage(null);

    try {
      const created = await generateQuizlet({
        topic: targetTopic,
        courseCode: targetCourse,
        programName: profile.program_name || undefined,
      });
      setQuizlets((prev) => [created, ...prev.filter((q) => q.id !== created.id)]);
      setQuizletNotice(`Successfully generated "${created.title}"!`);
      startQuizlet(created);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to generate quizlet right now. Please try again.'
      );
    } finally {
      setGeneratingQuizlet(false);
      startCooldown();
    }
  };

  const handleGeneratePracticeExam = async (topicQuery?: string) => {
    if (generatingExam || isCoolingDown) return;
    const rawTopic = (
      topicQuery ||
      searchQuery ||
      courseFilter ||
      'Core Course Mock Exam'
    ).trim();
    const targetTopic =
      rawTopic.toLowerCase() === 'topic' ? 'Core Course Mock Exam' : rawTopic;
    const targetCourse = (courseFilter || 'GENERAL')
      .trim()
      .toUpperCase();

    setGeneratingExam(true);
    setExamNotice(null);
    setErrorMessage(null);

    try {
      const created = await generatePracticeExam({
        topic: targetTopic,
        courseCode: targetCourse,
        programName: profile.program_name || undefined,
        durationMins: selectedExamDuration,
        difficulty: selectedExamDifficulty,
      });
      setPracticeExams((prev) => [created, ...prev.filter((e) => e.id !== created.id)]);
      setExamNotice(
        `Generated ${selectedExamDifficulty} ${created.duration_mins ?? selectedExamDuration}-min practice exam "${created.title}"!`
      );
      openPracticeExam(created);
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to generate a practice exam right now. Please try again.'
      );
    } finally {
      setGeneratingExam(false);
      startCooldown();
    }
  };

  const loadExamFolderData = async () => {
    setLoading(true);
    setErrorMessage(null);
    try {
      const [quizRows, examRows, attemptRows] = await Promise.all([
        fetchQuizlets(),
        fetchPracticeExams(),
        fetchPracticeAttempts(profile.id),
      ]);
      setQuizlets(quizRows);
      setPracticeExams(examRows);
      setAttempts(attemptRows);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : 'Unable to load Exam Folder resources.'
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadExamFolderData();
  }, [profile.id]);

  useEffect(() => {
    if (!timerRunning || secondsLeft === null || secondsLeft <= 0) {
      if (secondsLeft === 0 && timerRunning) {
        setTimerRunning(false);
      }
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [timerRunning, secondsLeft]);

  const visibleQuizlets = quizlets;
  const visibleExams = practiceExams;
  const allowUpload = canUploadResources(profile);
  const savedCourses = useMemo(() => getSavedCoursesForProfile(profile), [profile]);

  const availableCourses = useMemo(() => {
    const codes = new Set<string>();
    savedCourses.forEach((c) => codes.add(c.code.toUpperCase()));
    visibleQuizlets.forEach((q) => q.course_code && codes.add(q.course_code.toUpperCase()));
    visibleExams.forEach((e) => e.course_code && codes.add(e.course_code.toUpperCase()));
    return Array.from(codes).sort();
  }, [savedCourses, visibleQuizlets, visibleExams]);

  const filteredQuizlets = useMemo(
    () => filterQuizlets(visibleQuizlets, searchQuery, courseFilter),
    [visibleQuizlets, searchQuery, courseFilter]
  );

  const filteredExams = useMemo(
    () => filterPracticeExams(visibleExams, searchQuery, courseFilter),
    [visibleExams, searchQuery, courseFilter]
  );

  const activeQuizQuestions = useMemo(
    () => (activeQuizlet ? normalizeQuizletQuestions(activeQuizlet.questions_json) : []),
    [activeQuizlet]
  );

  const activeQuizMetrics = useMemo(
    () =>
      activeQuizlet
        ? computeQuizletMetrics(activeQuizQuestions, activeQuizlet.duration_mins)
        : null,
    [activeQuizlet, activeQuizQuestions]
  );

  const activeExamQuestions = useMemo(
    () => (activeExam ? normalizePracticeExamQuestions(activeExam.questions_json) : []),
    [activeExam]
  );

  const activeExamMcqs = useMemo(
    () => activeExamQuestions.filter((q) => q.type === 'mcq'),
    [activeExamQuestions]
  );

  const activeExamEssays = useMemo(
    () => activeExamQuestions.filter((q) => q.type === 'short_answer'),
    [activeExamQuestions]
  );

  const answeredMcqCount = useMemo(
    () => activeExamMcqs.filter((q) => mcqSelections[q.id] !== undefined).length,
    [activeExamMcqs, mcqSelections]
  );

  const answeredEssayCount = useMemo(
    () => activeExamEssays.filter((q) => (shortAnswers[q.id] ?? '').trim().length > 0).length,
    [activeExamEssays, shortAnswers]
  );

  const activeExamMetrics = useMemo(
    () =>
      activeExam
        ? computePracticeExamMetrics(
            activeExamQuestions,
            activeExam.duration_mins,
            activeExam.difficulty
          )
        : null,
    [activeExam, activeExamQuestions]
  );

  // Auto-save active exam draft to localStorage so refreshes never wipe answers
  useEffect(() => {
    if (!draftStorageKey || examReport) return;
    const hasData =
      Object.keys(mcqSelections).length > 0 ||
      Object.values(shortAnswers).some((val) => val.length > 0);
    if (!hasData) return;
    try {
      window.localStorage.setItem(
        draftStorageKey,
        JSON.stringify({
          mcqSelections,
          shortAnswers,
          savedAt: new Date().toISOString(),
        })
      );
    } catch {
      // Ignore quota / privacy-mode storage errors
    }
  }, [draftStorageKey, examReport, mcqSelections, shortAnswers]);

  const startQuizlet = (quizlet: Quizlet) => {
    setActiveQuizlet(quizlet);
    setQuizIndex(0);
    setQuizAnswers({});
    setQuizFinished(false);
    setQuizSaveError(null);
  };

  const handleSelectQuizOption = (questionId: string, optionIndex: number) => {
    if (quizAnswers[questionId] !== undefined) return;
    setQuizAnswers((prev) => ({ ...prev, [questionId]: optionIndex }));
  };

  const quizScoreTally = useMemo(() => {
    let correct = 0;
    for (const q of activeQuizQuestions) {
      if (quizAnswers[q.id] === q.correct_index) {
        correct += 1;
      }
    }
    return correct;
  }, [activeQuizQuestions, quizAnswers]);

  const handleFinishQuizlet = async () => {
    if (!activeQuizlet) return;
    setQuizFinished(true);
    setSavingQuiz(true);
    setQuizSaveError(null);

    try {
      const saved = await savePracticeAttempt({
        userId: profile.id,
        attemptType: 'quizlet',
        referenceId: activeQuizlet.id,
        courseCode: activeQuizlet.course_code,
        scoreAwarded: quizScoreTally,
        maxScore: activeQuizQuestions.length,
        answersJson: quizAnswers,
        aiFeedbackJson: {
          title: activeQuizlet.title,
          topic: activeQuizlet.topic,
        },
      });
      setAttempts((prev) => [saved, ...prev]);
    } catch (err) {
      setQuizSaveError(
        err instanceof Error ? err.message : 'Quizlet completed, but failed to save attempt.'
      );
    } finally {
      setSavingQuiz(false);
    }
  };

  const openPracticeExam = (exam: PracticeExam) => {
    const normalizedQuestions = normalizePracticeExamQuestions(exam.questions_json);
    const metrics = computePracticeExamMetrics(
      normalizedQuestions,
      exam.duration_mins,
      exam.difficulty
    );
    const key = `myscholar_exam_draft_${profile.id}_${exam.id}`;
    let restoredMcqs: Record<string, number> = {};
    let restoredShorts: Record<string, string> = {};
    let didRestore = false;

    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          mcqSelections?: Record<string, number>;
          shortAnswers?: Record<string, string>;
        };
        if (parsed && typeof parsed === 'object') {
          if (parsed.mcqSelections && typeof parsed.mcqSelections === 'object') {
            restoredMcqs = parsed.mcqSelections;
          }
          if (parsed.shortAnswers && typeof parsed.shortAnswers === 'object') {
            restoredShorts = parsed.shortAnswers;
          }
          didRestore =
            Object.keys(restoredMcqs).length > 0 ||
            Object.values(restoredShorts).some((v) => String(v ?? '').trim().length > 0);
        }
      }
    } catch {
      // Ignore corrupted draft
    }

    setActiveExam(exam);
    setMcqSelections(restoredMcqs);
    setShortAnswers(restoredShorts);
    setDraftRestored(didRestore);
    setExpandedEssays({});
    setExamReport(null);
    setExamError(null);
    setTimerRunning(false);
    setSecondsLeft(metrics.durationMins * 60);
  };

  const handleResetExamDraft = () => {
    if (draftStorageKey) {
      try {
        window.localStorage.removeItem(draftStorageKey);
      } catch {
        // Ignore storage errors
      }
    }
    setMcqSelections({});
    setShortAnswers({});
    setDraftRestored(false);
  };

  const handleSubmitExamForMarking = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!activeExam || activeExamQuestions.length === 0 || markingExam || isCoolingDown) return;

    setMarkingExam(true);
    setExamError(null);
    setTimerRunning(false);

    try {
      const shortAnswerItems = activeExamQuestions
        .filter((q) => q.type === 'short_answer')
        .map((q) => ({
          questionId: q.id,
          prompt: q.prompt,
          maxMarks: q.max_marks,
          rubricOrAnswer: q.rubric_or_answer,
          studentAnswer: shortAnswers[q.id] ?? '',
        }));

      const shortAnswerFeedbacks =
        shortAnswerItems.length > 0
          ? await markPracticeExamShortAnswers({
              examTitle: activeExam.title,
              courseCode: activeExam.course_code,
              items: shortAnswerItems,
            })
          : [];

      const report = buildExamMarkingReport({
        questions: activeExamQuestions,
        mcqSelections,
        shortAnswers,
        shortAnswerFeedbacks,
      });

      setExamReport(report);
      if (draftStorageKey) {
        try {
          window.localStorage.removeItem(draftStorageKey);
        } catch {
          // Ignore storage errors
        }
      }
      setDraftRestored(false);

      try {
        const saved = await savePracticeAttempt({
          userId: profile.id,
          attemptType: 'practice_exam',
          referenceId: activeExam.id,
          courseCode: activeExam.course_code,
          scoreAwarded: report.totalScore,
          maxScore: report.maxScore,
          answersJson: {
            mcqSelections,
            shortAnswers,
          },
          aiFeedbackJson: {
            ...report,
            title: activeExam.title,
          },
        });
        setAttempts((prev) => [saved, ...prev]);
      } catch (saveErr) {
        setExamError(
          saveErr instanceof Error
            ? `Marked cleanly, though saving to Past Attempts failed: ${saveErr.message}`
            : 'Marked cleanly, though saving to Past Attempts failed.'
        );
      }
    } catch (err) {
      setExamError(
        err instanceof Error ? err.message : 'Unable to grade practice exam right now.'
      );
    } finally {
      setMarkingExam(false);
      startCooldown();
    }
  };

  const quizletTitleById = useMemo(
    () => new Map(quizlets.map((q) => [q.id, q.title])),
    [quizlets]
  );
  const examTitleById = useMemo(
    () => new Map(practiceExams.map((e) => [e.id, e.title])),
    [practiceExams]
  );

  return (
    <div className="space-y-6">
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Exam Folder
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Run quick course quizlets, sit timed mock exams with Kuzipa AI marking, and review past attempts.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Exam Folder sections"
          className="inline-flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-1 self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'quizlets'}
            onClick={() => setSubTab('quizlets')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'quizlets'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Quizlets (Quick Drills)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'practice_exams'}
            onClick={() => setSubTab('practice_exams')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'practice_exams'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Practice Exams &amp; AI Marking</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'attempts'}
            onClick={() => setSubTab('attempts')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              subTab === 'attempts'
                ? 'bg-[#1E3A5F] text-white'
                : 'text-slate-700 hover:bg-slate-100'
            }`}
          >
            <History className="h-3.5 w-3.5" aria-hidden="true" />
            <span>My Past Attempts ({attempts.length})</span>
          </button>
        </div>
      </section>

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
            onClick={loadExamFolderData}
            className="font-medium underline hover:no-underline whitespace-nowrap shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {subTab !== 'attempts' && !activeQuizlet && !activeExam && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <label htmlFor="exam-folder-search" className="sr-only">
                Search quizlets or practice exams
              </label>
              <input
                id="exam-folder-search"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by course code, topic, or exam title…"
                className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              />
            </div>
            <div className="sm:w-52">
              <label htmlFor="exam-folder-course-filter" className="sr-only">
                Filter by course code
              </label>
              <select
                id="exam-folder-course-filter"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
              >
                <option value="">All Courses</option>
                {availableCourses.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {savedCourses.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
              <span className="text-xs font-medium text-slate-600 mr-1">Your Courses:</span>
              <button
                type="button"
                onClick={() => setCourseFilter('')}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                  !courseFilter
                    ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#1E3A5F]'
                }`}
              >
                All Courses
              </button>
              {savedCourses.map((c) => {
                const active = courseFilter.toUpperCase() === c.code.toUpperCase();
                return (
                  <button
                    key={c.code}
                    type="button"
                    onClick={() => setCourseFilter(active ? '' : c.code)}
                    className={`rounded-md border px-2.5 py-1 text-xs font-mono font-medium transition-colors ${
                      active
                        ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-[#1E3A5F]'
                    }`}
                    title={c.title}
                  >
                    {c.code}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center justify-between text-xs text-slate-600">
            <span className="tabular-nums">
              {subTab === 'quizlets'
                ? `${filteredQuizlets.length} ${filteredQuizlets.length === 1 ? 'quizlet' : 'quizlets'}`
                : `${filteredExams.length} ${filteredExams.length === 1 ? 'practice exam' : 'practice exams'}`}
            </span>
          </div>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 flex items-center justify-center gap-3 text-sm text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin text-[#1E3A5F]" aria-hidden="true" />
          <span>Loading Exam Folder…</span>
        </div>
      ) : (
        <>
          {subTab === 'quizlets' && !activeQuizlet && (
            <section className="space-y-4">
              {quizletNotice && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>{quizletNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQuizletNotice(null)}
                    className="text-xs font-semibold text-emerald-800 hover:underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <div className="flex items-center justify-between gap-3">
                <h2 className="text-sm font-semibold text-slate-800">
                  Quick Drills &amp; Quizlets
                </h2>
                <button
                  type="button"
                  disabled={generatingQuizlet || isCoolingDown}
                  onClick={() => handleGenerateQuizlet(cleanCustomQuery)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {generatingQuizlet ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Generating Quizlet…</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {isCoolingDown
                          ? `Wait ${cooldownSeconds}s`
                          : hasCustomQuery
                            ? `Generate Quizlet for "${cleanCustomQuery}"`
                            : 'Generate Quizlet'}
                      </span>
                    </>
                  )}
                </button>
              </div>

              {filteredQuizlets.length === 0 && !generatingQuizlet ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
                  <BookOpen className="h-8 w-8 text-slate-300 mx-auto mb-1" aria-hidden="true" />
                  <p className="text-sm font-semibold text-slate-900">
                    {visibleQuizlets.length === 0
                      ? 'No quizlets added yet'
                      : 'No quizlets match this search'}
                  </p>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    {!hasCustomQuery
                      ? 'Generate a quick drill set instantly using AI for your course.'
                      : `No quizlets found for "${cleanCustomQuery}". Click below to generate an AI quizlet for this exact topic.`}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
                    <button
                      type="button"
                      disabled={generatingQuizlet || isCoolingDown}
                      onClick={() => handleGenerateQuizlet(cleanCustomQuery)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                    >
                      {generatingQuizlet ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>
                            {hasCustomQuery
                              ? `Generating Quizlet for "${cleanCustomQuery}"…`
                              : 'Generating Quizlet…'}
                          </span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {isCoolingDown
                              ? `Wait ${cooldownSeconds}s`
                              : hasCustomQuery
                                ? `Generate Quizlet for "${cleanCustomQuery}"`
                                : 'Generate Quizlet'}
                          </span>
                        </>
                      )}
                    </button>
                    {hasCustomQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setCourseFilter('');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Clear Filters
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {generatingQuizlet && (
                    <article
                      aria-busy="true"
                      aria-label="Generating Quizlet"
                      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4 animate-pulse"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="h-5 w-16 rounded bg-slate-200" />
                          <div className="h-4 w-20 rounded bg-slate-100" />
                        </div>
                        <div className="h-5 w-3/4 rounded bg-slate-200" />
                        <div className="h-4 w-full rounded bg-slate-100" />
                      </div>
                      <div className="h-9 w-full rounded-lg bg-slate-200" />
                    </article>
                  )}
                  {filteredQuizlets.map((quizlet) => {
                    const questions = normalizeQuizletQuestions(quizlet.questions_json);
                    const metrics = computeQuizletMetrics(questions, quizlet.duration_mins);
                    return (
                      <article
                        key={quizlet.id}
                        className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-800">
                              {quizlet.course_code}
                            </span>
                            <span className="text-xs text-slate-500 tabular-nums">
                              {metrics.questionCount} {metrics.questionCount === 1 ? 'Q' : 'Qs'} · {metrics.durationMins} mins · {metrics.passPercentage}% pass
                            </span>
                          </div>
                          <h2 className="mt-3 font-display text-base font-semibold text-slate-900">
                            {quizlet.title}
                          </h2>
                          {quizlet.topic && (
                            <p className="mt-1 text-sm text-slate-600">{quizlet.topic}</p>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={questions.length === 0}
                          onClick={() => startQuizlet(quizlet)}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <Play className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Start Quizlet</span>
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
              <p className="text-xs text-slate-500 leading-relaxed">
                {KUZIPA_AI_MICRO_NOTICE}
              </p>
            </section>
          )}

          {subTab === 'quizlets' && activeQuizlet && (
            <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <button
                    type="button"
                    onClick={() => setActiveQuizlet(null)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-2"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Quizlets</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-800">
                      {activeQuizlet.course_code}
                    </span>
                    <h2 className="font-display text-lg font-semibold text-slate-900">
                      {activeQuizlet.title}
                    </h2>
                  </div>
                </div>
                <div className="flex flex-col sm:items-end gap-0.5 text-sm font-medium text-slate-800 tabular-nums shrink-0">
                  <span>
                    Score: {quizScoreTally} / {activeQuizQuestions.length}
                  </span>
                  {activeQuizMetrics && (
                    <span className="text-xs font-normal text-slate-500">
                      Est. {activeQuizMetrics.durationMins} mins · Pass mark {activeQuizMetrics.passPercentage}%
                    </span>
                  )}
                </div>
              </div>

              {quizFinished ? (
                <div className="space-y-5">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-6">
                    <div className="flex items-center gap-2 text-emerald-900">
                      <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" aria-hidden="true" />
                      <h3 className="font-display text-lg font-semibold">Quizlet Completed</h3>
                    </div>
                    <p className="mt-2 text-2xl font-display font-semibold text-slate-900 tabular-nums">
                      {quizScoreTally} / {activeQuizQuestions.length} (
                      {activeQuizQuestions.length > 0
                        ? Math.round((quizScoreTally / activeQuizQuestions.length) * 100)
                        : 0}
                      %)
                    </p>
                    <p className="mt-0.5 text-xs font-medium text-slate-600 tabular-nums">
                      {activeQuizQuestions.length > 0 &&
                      Math.round((quizScoreTally / activeQuizQuestions.length) * 100) >= DEFAULT_PASS_PERCENTAGE
                        ? `Passed (${DEFAULT_PASS_PERCENTAGE}% pass mark)`
                        : `Below pass mark (${DEFAULT_PASS_PERCENTAGE}% required)`}
                    </p>
                    <p className="mt-1 text-sm text-slate-700">
                      {savingQuiz
                        ? 'Saving attempt to your study history…'
                        : quizSaveError || 'Saved to My Past Attempts.'}
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => startQuizlet(activeQuizlet)}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RotateCcw className="h-4 w-4" aria-hidden="true" />
                      <span>Retry Quizlet</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setActiveQuizlet(null);
                        setSubTab('attempts');
                      }}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                    >
                      <span>View Past Attempts</span>
                    </button>
                  </div>
                </div>
              ) : (
                activeQuizQuestions[quizIndex] && (
                  <div className="space-y-5">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                        <span>
                          Question {quizIndex + 1} of {activeQuizQuestions.length}
                        </span>
                        <span>
                          {Math.round(((quizIndex + 1) / activeQuizQuestions.length) * 100)}%
                        </span>
                      </div>
                      <div className="h-2 w-full rounded-md bg-slate-100 overflow-hidden">
                        <div
                          className="h-full bg-[#1E3A5F] transition-all"
                          style={{
                            width: `${((quizIndex + 1) / activeQuizQuestions.length) * 100}%`,
                          }}
                        />
                      </div>
                    </div>

                    {(() => {
                      const current = activeQuizQuestions[quizIndex];
                      const selectedIdx = quizAnswers[current.id];
                      const answered = selectedIdx !== undefined;
                      const isCorrect = selectedIdx === current.correct_index;

                      return (
                        <div className="space-y-4">
                          <h3 className="text-base sm:text-lg font-medium text-slate-900 leading-snug">
                            {current.prompt}
                          </h3>

                          <div className="space-y-2.5">
                            {current.options.map((optionText, optIdx) => {
                              const isChosen = selectedIdx === optIdx;
                              const isRightOpt = current.correct_index === optIdx;
                              let btnClasses =
                                'border-slate-200 bg-white text-slate-800 hover:bg-slate-50';
                              if (answered) {
                                if (isRightOpt) {
                                  btnClasses =
                                    'border-emerald-300 bg-emerald-50 text-emerald-950 font-medium';
                                } else if (isChosen) {
                                  btnClasses = 'border-red-300 bg-red-50 text-red-900';
                                } else {
                                  btnClasses = 'border-slate-200 bg-slate-50 text-slate-500';
                                }
                              }

                              return (
                                <button
                                  key={`${current.id}-opt-${optIdx}`}
                                  type="button"
                                  disabled={answered}
                                  onClick={() => handleSelectQuizOption(current.id, optIdx)}
                                  className={`w-full text-left flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm transition-colors ${btnClasses}`}
                                >
                                  <span className="flex items-center gap-3 min-w-0">
                                    <span className="font-mono text-xs font-semibold text-slate-500 shrink-0">
                                      {OPTION_LETTERS[optIdx] ?? optIdx + 1}.
                                    </span>
                                    <span>{optionText}</span>
                                  </span>
                                  {answered && isRightOpt && (
                                    <CheckCircle2
                                      className="h-4 w-4 text-emerald-600 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                  {answered && isChosen && !isRightOpt && (
                                    <XCircle
                                      className="h-4 w-4 text-red-600 shrink-0"
                                      aria-hidden="true"
                                    />
                                  )}
                                </button>
                              );
                            })}
                          </div>

                          {answered && (
                            <div
                              role="status"
                              className={`rounded-lg border p-4 text-sm ${
                                isCorrect
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
                                  : 'border-amber-200 bg-amber-50 text-amber-950'
                              }`}
                            >
                              <p className="font-semibold">
                                {isCorrect ? 'Correct answer!' : 'Not quite — review the key point:'}
                              </p>
                              {current.explanation && (
                                <p className="mt-1 leading-relaxed">{current.explanation}</p>
                              )}
                            </div>
                          )}

                          <div className="pt-2 flex justify-end">
                            {quizIndex < activeQuizQuestions.length - 1 ? (
                              <button
                                type="button"
                                disabled={!answered}
                                onClick={() => setQuizIndex((prev) => prev + 1)}
                                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                              >
                                <span>Next Question</span>
                                <ArrowRight className="h-4 w-4" aria-hidden="true" />
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={!answered || savingQuiz}
                                onClick={handleFinishQuizlet}
                                className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50 whitespace-nowrap"
                              >
                                <span>Finish &amp; Save Score</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )
              )}
              <p className="pt-2 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                {KUZIPA_AI_MICRO_NOTICE}
              </p>
            </section>
          )}

          {subTab === 'practice_exams' && !activeExam && (
            <section className="space-y-4">
              {examNotice && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
                >
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                    <span>{examNotice}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExamNotice(null)}
                    className="text-xs font-semibold text-emerald-800 hover:underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Timed Practice Exams &amp; Kuzipa Marking
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                      Paper format: {selectedExamBlueprint.durationMins} min ·{' '}
                      {selectedExamBlueprint.difficultyLabel} · Sec A: {selectedExamBlueprint.mcqCount} MCQs (
                      {selectedExamBlueprint.mcqTotalMarks}m) + Sec B: {selectedExamBlueprint.shortAnswerCount} essays/cases (
                      {selectedExamBlueprint.shortAnswerTotalMarks}m, 10–15m each) ={' '}
                      <strong className="font-semibold text-slate-900">
                        {selectedExamBlueprint.totalMarks} marks
                      </strong>
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingExam || isCoolingDown}
                    onClick={() => handleGeneratePracticeExam(cleanCustomQuery)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs sm:text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {generatingExam ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Generating {selectedExamDuration}-min Exam…</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {isCoolingDown
                            ? `Wait ${cooldownSeconds}s`
                            : hasCustomQuery
                              ? `Generate Mock Exam for "${cleanCustomQuery}"`
                              : 'Generate Mock Exam'}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1.5">
                      Exam Duration (Preset or Custom 15–240 min)
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Mock exam duration">
                      {EXAM_DURATION_PRESETS.map((mins) => {
                        const active = selectedExamDuration === mins && customDurationInput === '';
                        return (
                          <button
                            key={mins}
                            type="button"
                            onClick={() => {
                              setSelectedExamDuration(mins);
                              setCustomDurationInput('');
                            }}
                            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium tabular-nums transition-colors ${
                              active
                                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {mins}m
                          </button>
                        );
                      })}
                      <input
                        type="number"
                        min={15}
                        max={240}
                        step={5}
                        aria-label="Custom exam duration in minutes"
                        value={customDurationInput}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomDurationInput(val);
                          const parsed = Number(val);
                          if (Number.isFinite(parsed) && parsed >= 15) {
                            setSelectedExamDuration(normalizeDurationPreset(parsed));
                          }
                        }}
                        placeholder="Custom"
                        className="w-20 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 tabular-nums placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-slate-700 mb-1.5">
                      Difficulty Level
                    </span>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Mock exam difficulty">
                      {EXAM_DIFFICULTIES.map((level) => {
                        const active = selectedExamDifficulty === level;
                        const label =
                          level === 'easy' ? 'Easy' : level === 'hard' ? 'Hard' : 'Medium';
                        return (
                          <button
                            key={level}
                            type="button"
                            onClick={() => setSelectedExamDifficulty(level)}
                            className={`rounded-lg border px-3.5 py-1.5 text-xs font-medium transition-colors ${
                              active
                                ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white'
                                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>

              {filteredExams.length === 0 && !generatingExam ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
                  <FileCheck2 className="h-8 w-8 text-slate-300 mx-auto mb-1" aria-hidden="true" />
                  <p className="text-sm font-semibold text-slate-900">
                    {visibleExams.length === 0
                      ? 'No practice exams published yet'
                      : 'No practice exams match this filter'}
                  </p>
                  <p className="text-sm text-slate-600 max-w-md mx-auto">
                    {hasCustomQuery
                      ? `No practice exams found for "${cleanCustomQuery}". Generate an instant mock paper with Kuzipa AI marking below.`
                      : 'Generate a structured mock exam tailored to your course or upload a past paper.'}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={generatingExam || isCoolingDown}
                      onClick={() => handleGeneratePracticeExam(cleanCustomQuery)}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                    >
                      {generatingExam ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>Generating Practice Exam…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {isCoolingDown
                              ? `Wait ${cooldownSeconds}s`
                              : hasCustomQuery
                                ? `Generate Practice Exam for "${cleanCustomQuery}"`
                                : 'Generate Practice Exam'}
                          </span>
                        </>
                      )}
                    </button>
                    {allowUpload && (
                      <button
                        type="button"
                        onClick={() => setUploadOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      >
                        <Upload className="h-4 w-4" aria-hidden="true" />
                        <span>Upload Material</span>
                      </button>
                    )}
                    {hasCustomQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setCourseFilter('');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Clear Filters
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                  {generatingExam && (
                    <article
                      aria-busy="true"
                      aria-label="Generating Practice Exam"
                      className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-4 animate-pulse"
                    >
                      <div className="space-y-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="h-5 w-16 rounded bg-slate-200" />
                          <div className="h-4 w-28 rounded bg-slate-100" />
                        </div>
                        <div className="h-6 w-3/4 rounded bg-slate-200" />
                        <div className="h-4 w-2/3 rounded bg-slate-100" />
                      </div>
                      <div className="h-9 w-full rounded-lg bg-slate-200" />
                    </article>
                  )}
                  {filteredExams.map((exam) => {
                    const questions = normalizePracticeExamQuestions(exam.questions_json);
                    const metrics = computePracticeExamMetrics(
                      questions,
                      exam.duration_mins,
                      exam.difficulty
                    );
                    const difficultyLabel =
                      metrics.difficulty === 'easy'
                        ? 'Easy'
                        : metrics.difficulty === 'hard'
                          ? 'Hard'
                          : 'Medium';
                    const breakdownParts = [
                      metrics.mcqCount > 0 ? `Sec A: ${metrics.mcqCount} MCQ` : '',
                      metrics.shortAnswerCount > 0 ? `Sec B: ${metrics.shortAnswerCount} Essay` : '',
                    ].filter(Boolean);
                    return (
                      <article
                        key={exam.id}
                        className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-800">
                                {exam.course_code}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${
                                  metrics.difficulty === 'hard'
                                    ? 'border-red-200 bg-red-50 text-red-800'
                                    : metrics.difficulty === 'easy'
                                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                      : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                {difficultyLabel}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 text-xs text-slate-500 tabular-nums">
                              {exam.academic_year && <span>{exam.academic_year}</span>}
                              <span>{metrics.durationMins} mins</span>
                              <span>{metrics.totalMarks} marks</span>
                            </div>
                          </div>

                          <h2 className="mt-3 font-display text-lg font-semibold text-slate-900">
                            {exam.title}
                          </h2>
                          <p className="mt-1.5 text-sm text-slate-600 tabular-nums">
                            {metrics.questionCount} {metrics.questionCount === 1 ? 'question' : 'questions'}
                            {breakdownParts.length > 0 ? ` (${breakdownParts.join(' + ')})` : ''} · {metrics.passPercentage}% pass
                          </p>
                        </div>

                        <button
                          type="button"
                          disabled={questions.length === 0}
                          onClick={() => openPracticeExam(exam)}
                          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-50 whitespace-nowrap"
                        >
                          <FileCheck2 className="h-4 w-4" aria-hidden="true" />
                          <span>Open Practice Exam</span>
                        </button>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {subTab === 'practice_exams' && activeExam && (
            <section className="space-y-6">
              <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveExam(null);
                      setTimerRunning(false);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 mb-2"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Back to Practice Exams</span>
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-mono font-medium text-slate-800">
                      {activeExam.course_code}
                    </span>
                    <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700 capitalize">
                      {normalizeExamDifficulty(activeExam.difficulty)}
                    </span>
                    <h2 className="font-display text-xl font-semibold text-slate-900">
                      {activeExam.title}
                    </h2>
                  </div>
                  <p className="mt-1 text-xs text-slate-500 tabular-nums">
                    {activeExamMetrics ? `${activeExamMetrics.durationMins} mins · ` : ''}
                    Total marks: {activeExamMetrics?.totalMarks ?? 0}
                    {activeExamMetrics ? ` · Pass ${activeExamMetrics.passPercentage}%` : ''}
                    {activeExam.academic_year ? ` · ${activeExam.academic_year}` : ''}
                  </p>
                  {activeExamMetrics && !examReport && (
                    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700">
                        <strong className="font-semibold text-slate-900">Section A (MCQ):</strong>
                        {answeredMcqCount}/{activeExamMcqs.length} answered · {activeExamMetrics.mcqMaxMarks}m
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-slate-700">
                        <strong className="font-semibold text-slate-900">Section B (Essays):</strong>
                        {answeredEssayCount}/{activeExamEssays.length} started · {activeExamMetrics.shortAnswerMaxMarks}m
                      </span>
                      {(draftRestored || answeredMcqCount > 0 || answeredEssayCount > 0) && (
                        <button
                          type="button"
                          onClick={handleResetExamDraft}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 font-medium text-slate-600 hover:text-red-700 hover:border-red-200 transition-colors"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>{draftRestored ? 'Draft restored · Reset' : 'Auto-saved · Reset'}</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {secondsLeft !== null && !examReport && (
                  <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 shrink-0">
                    <Clock className="h-4 w-4 text-slate-600" aria-hidden="true" />
                    <span
                      data-testid="exam-countdown-timer"
                      className={`font-mono text-sm font-semibold tabular-nums ${
                        secondsLeft <= 60 ? 'text-red-700' : 'text-slate-900'
                      }`}
                    >
                      {formatTimerSeconds(secondsLeft)}
                    </span>
                    <button
                      type="button"
                      onClick={() => setTimerRunning((prev) => !prev)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                    >
                      {timerRunning ? 'Pause Timer' : 'Start Timer'}
                    </button>
                  </div>
                )}
              </div>

              {examError && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800"
                >
                  <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                  <span>{examError}</span>
                </div>
              )}

              {examReport ? (
                <div className="space-y-5" data-testid="exam-marking-report">
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-200 pb-5">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                          Kuzipa Marking Report
                        </p>
                        <h3 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-slate-900 tabular-nums">
                          {examReport.totalScore} / {examReport.maxScore} marks (
                          {examReport.percentage}%)
                        </h3>
                        <p className="mt-1 text-xs font-medium text-slate-600 tabular-nums">
                          {examReport.percentage >= DEFAULT_PASS_PERCENTAGE
                            ? `Passed (${DEFAULT_PASS_PERCENTAGE}% pass mark)`
                            : `Below pass mark (${DEFAULT_PASS_PERCENTAGE}% required)`}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-3 text-sm tabular-nums">
                        {examReport.mcqMaxScore > 0 && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2">
                            <span className="text-slate-500">MCQ: </span>
                            <span className="font-semibold text-slate-900">
                              {examReport.mcqScore} / {examReport.mcqMaxScore}
                            </span>
                          </div>
                        )}
                        {examReport.shortAnswerMaxScore > 0 && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2">
                            <span className="text-slate-500">Short Answer: </span>
                            <span className="font-semibold text-slate-900">
                              {examReport.shortAnswerScore} / {examReport.shortAnswerMaxScore}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="mt-5 space-y-4">
                      {examReport.questionResults.map((res, idx) => (
                        <article
                          key={res.questionId}
                          className="rounded-lg border border-slate-200 p-4 space-y-3"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1 space-y-1">
                              <span className="text-xs font-mono font-semibold text-slate-500">
                                Q{idx + 1}
                              </span>
                              <MarkdownContent
                                text={res.prompt}
                                className="text-sm font-semibold text-slate-900"
                              />
                            </div>
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-mono font-semibold text-slate-900 tabular-nums shrink-0">
                              {res.awardedMarks} / {res.maxMarks}
                            </span>
                          </div>

                          <p className="text-xs text-slate-600">
                            <span className="font-medium text-slate-800">Your answer: </span>
                            {res.studentAnswerText}
                          </p>

                          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-1">
                              <p className="font-semibold text-emerald-900">What Was Right</p>
                              <MarkdownContent
                                text={res.whatWasRight}
                                className="text-xs text-emerald-950"
                              />
                            </div>
                            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                              <p className="font-semibold text-amber-900">Missed Marks</p>
                              <MarkdownContent
                                text={res.missedMarksExplanation}
                                className="text-xs text-amber-950"
                              />
                            </div>
                            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                              <p className="font-semibold text-slate-900">Model Key Points</p>
                              <MarkdownContent
                                text={res.modelKeyPointSummary}
                                className="text-xs text-slate-700"
                              />
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>

                    <div className="mt-6 flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => openPracticeExam(activeExam)}
                        className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        <span>Retake Exam</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveExam(null);
                          setSubTab('attempts');
                        }}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] whitespace-nowrap"
                      >
                        <span>View in My Past Attempts</span>
                      </button>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitExamForMarking} className="space-y-6">
                  {activeExamMcqs.length > 0 && (
                    <div className="space-y-4">
                      <div className="border-l-4 border-[#1E3A5F] pl-3.5">
                        <h3 className="font-display text-base font-semibold text-slate-900">
                          Section A — Multiple-Choice Questions
                        </h3>
                        <p className="text-xs text-slate-600 tabular-nums">
                          {answeredMcqCount} of {activeExamMcqs.length} answered · Auto-graded instantly ·{' '}
                          {activeExamMetrics?.mcqMaxMarks ?? 0} marks total
                        </p>
                      </div>

                      {activeExamMcqs.map((question, idx) => (
                        <div
                          key={question.id}
                          className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
                        >
                          <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0 flex-1 space-y-1">
                              <span className="text-xs font-mono font-semibold text-slate-500">
                                SECTION A · Q{idx + 1}
                              </span>
                              <MarkdownContent
                                text={question.prompt}
                                className="text-base font-medium text-slate-900"
                              />
                            </div>
                            <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-mono font-medium text-slate-700 tabular-nums shrink-0">
                              {question.max_marks} {question.max_marks === 1 ? 'mark' : 'marks'}
                            </span>
                          </div>

                          <div className="space-y-2">
                            {question.options.map((optText, optIdx) => {
                              const selected = mcqSelections[question.id] === optIdx;
                              return (
                                <button
                                  key={`${question.id}-opt-${optIdx}`}
                                  type="button"
                                  onClick={() =>
                                    setMcqSelections((prev) => ({ ...prev, [question.id]: optIdx }))
                                  }
                                  aria-pressed={selected}
                                  className={`w-full text-left flex items-center gap-3 rounded-lg border px-4 py-2.5 text-sm transition-colors ${
                                    selected
                                      ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-slate-900 font-medium'
                                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <span className="font-mono text-xs font-semibold text-slate-500">
                                    {OPTION_LETTERS[optIdx] ?? optIdx + 1}.
                                  </span>
                                  <span>{optText}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {activeExamEssays.length > 0 && (
                    <div className="space-y-4">
                      <div className="border-l-4 border-amber-500 pl-3.5">
                        <h3 className="font-display text-base font-semibold text-slate-900">
                          Section B — Structured Essays &amp; Case Studies
                        </h3>
                        <p className="text-xs text-slate-600 tabular-nums">
                          {answeredEssayCount} of {activeExamEssays.length} started · Rubric-aligned AI marking ·{' '}
                          {activeExamMetrics?.shortAnswerMaxMarks ?? 0} marks total · Drafts auto-save locally
                        </p>
                      </div>

                      {activeExamEssays.map((question, idx) => {
                        const answerText = shortAnswers[question.id] ?? '';
                        const wordCount = countEssayWords(answerText);
                        const wordTarget = getEssayWordTarget(question.max_marks);
                        const isExpanded = Boolean(expandedEssays[question.id]);
                        const meetsMinTarget = wordCount >= wordTarget.min;

                        return (
                          <div
                            key={question.id}
                            className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4"
                          >
                            <div className="flex items-start justify-between gap-4">
                              <div className="min-w-0 flex-1 space-y-1.5">
                                <span className="text-xs font-mono font-semibold text-amber-800">
                                  SECTION B · QUESTION {idx + 1}
                                </span>
                                <MarkdownContent
                                  text={question.prompt}
                                  className="text-sm sm:text-base font-medium text-slate-900 leading-relaxed whitespace-pre-line"
                                />
                              </div>
                              <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-mono font-semibold text-amber-900 tabular-nums shrink-0">
                                {question.max_marks} {question.max_marks === 1 ? 'mark' : 'marks'}
                              </span>
                            </div>

                            <div className="space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <label
                                  htmlFor={`exam-short-${question.id}`}
                                  className="font-medium text-slate-700"
                                >
                                  Your Extended Response — label sub-parts (a), (b), (c)
                                </label>
                                <div className="flex items-center gap-3 tabular-nums">
                                  <span
                                    className={
                                      meetsMinTarget
                                        ? 'font-medium text-emerald-700'
                                        : 'text-slate-500'
                                    }
                                  >
                                    {wordCount} words · Target: {wordTarget.label}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedEssays((prev) => ({
                                        ...prev,
                                        [question.id]: !isExpanded,
                                      }))
                                    }
                                    className="font-medium text-[#1E3A5F] hover:underline"
                                  >
                                    {isExpanded ? 'Compact' : 'Expand'}
                                  </button>
                                </div>
                              </div>
                              <textarea
                                id={`exam-short-${question.id}`}
                                rows={isExpanded ? 14 : question.max_marks >= 10 ? 7 : 4}
                                value={answerText}
                                onChange={(e) =>
                                  setShortAnswers((prev) => ({
                                    ...prev,
                                    [question.id]: e.target.value,
                                  }))
                                }
                                placeholder="Structure your answer clearly by sub-part: (a) ... (b) ... (c) ... Include definitions, calculations, and real examples."
                                className="w-full resize-y rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-[#1E3A5F] focus:outline-none focus:ring-2 focus:ring-[#1E3A5F]/20"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="rounded-lg border border-amber-200 bg-amber-50/75 px-3.5 py-2.5 text-xs text-amber-950 leading-relaxed">
                    {PRACTICE_EXAM_MARKING_DISCLAIMER}
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={markingExam || isCoolingDown}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#162C49] transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {markingExam ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                          <span>AI is marking your exam…</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          <span>
                            {isCoolingDown
                              ? `Wait ${cooldownSeconds}s`
                              : 'Submit for AI Marking'}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </section>
          )}

          {subTab === 'attempts' && (
            <section className="space-y-4">
              {attempts.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
                  <p className="text-sm font-semibold text-slate-900">No practice attempts yet</p>
                  <p className="mt-1 text-sm text-slate-600 max-w-md mx-auto">
                    Complete a Quizlet drill or submit a Practice Exam for Kuzipa marking to track
                    your progress here.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {attempts.map((attempt) => {
                    const report = extractExamReportFromAttempt(attempt);
                    const displayScore = report ? report.totalScore : attempt.score_awarded;
                    const displayMax = report ? report.maxScore : attempt.max_score;
                    const pct =
                      displayMax > 0
                        ? Math.round((displayScore / displayMax) * 100)
                        : 0;
                    const isExpanded = expandedAttemptId === attempt.id;
                    const storedMetaTitle =
                      attempt.ai_feedback_json &&
                      typeof attempt.ai_feedback_json === 'object' &&
                      'title' in attempt.ai_feedback_json
                        ? String((attempt.ai_feedback_json as { title?: unknown }).title ?? '').trim()
                        : '';
                    const title =
                      attempt.attempt_type === 'quizlet'
                        ? (attempt.reference_id && quizletTitleById.get(attempt.reference_id)) ||
                          storedMetaTitle ||
                          'Quizlet Drill'
                        : (attempt.reference_id && examTitleById.get(attempt.reference_id)) ||
                          storedMetaTitle ||
                          'Practice Exam';

                    return (
                      <article
                        key={attempt.id}
                        className="bg-white border border-slate-200 rounded-xl p-5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs font-medium text-slate-700">
                                {attempt.attempt_type === 'quizlet' ? 'Quizlet' : 'Practice Exam'}
                              </span>
                              {attempt.course_code && (
                                <span className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-mono text-slate-800">
                                  {attempt.course_code}
                                </span>
                              )}
                            </div>
                            <h3 className="mt-2 font-display text-base font-semibold text-slate-900">
                              {title}
                            </h3>
                            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                              Completed {new Date(attempt.completed_at).toLocaleString()}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <div className="text-right tabular-nums">
                              <p className="font-display text-lg font-semibold text-slate-900">
                                {displayScore} / {displayMax}
                              </p>
                              <p className="text-xs text-slate-500">
                                {pct}% · {pct >= DEFAULT_PASS_PERCENTAGE ? 'Pass' : 'Review'}
                              </p>
                            </div>
                            {report && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedAttemptId(isExpanded ? null : attempt.id)
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <span>{isExpanded ? 'Hide Feedback' : 'View AI Feedback'}</span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && report && (
                          <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
                            {report.questionResults.map((qRes, idx) => (
                              <div
                                key={`${attempt.id}-q-${qRes.questionId}-${idx}`}
                                className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-2"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0 flex-1 space-y-0.5">
                                    <span className="font-mono text-[11px] text-slate-500">
                                      Q{idx + 1}
                                    </span>
                                    <MarkdownContent
                                      text={qRes.prompt}
                                      className="text-xs font-semibold text-slate-900"
                                    />
                                  </div>
                                  <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                                    {qRes.awardedMarks} / {qRes.maxMarks}
                                  </span>
                                </div>
                                <div className="space-y-0.5">
                                  <span className="font-medium text-emerald-900">Right:</span>
                                  <MarkdownContent
                                    text={qRes.whatWasRight}
                                    className="text-xs text-slate-700"
                                  />
                                </div>
                                <div className="space-y-0.5">
                                  <span className="font-medium text-amber-900">Missed:</span>
                                  <MarkdownContent
                                    text={qRes.missedMarksExplanation}
                                    className="text-xs text-slate-700"
                                  />
                                </div>
                                <div className="space-y-0.5">
                                  <span className="font-medium text-slate-900">Key Points:</span>
                                  <MarkdownContent
                                    text={qRes.modelKeyPointSummary}
                                    className="text-xs text-slate-700"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </>
      )}

      {allowUpload && uploadOpen && (
        <Suspense fallback={null}>
          <UploadResourceModal
            open={uploadOpen}
            profile={profile}
            initialHubType="file"
            onClose={() => setUploadOpen(false)}
            onUploaded={() => {
              setUploadOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
