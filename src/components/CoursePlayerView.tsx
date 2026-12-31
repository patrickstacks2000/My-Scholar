import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Clock3, Download, Lock, Send, Sparkles } from 'lucide-react';
import { askKuzipa as askKuzipaService, ensurePendingShortCourseEnrollment } from '../lib/supabase';
import { isStrictUuid } from '../utils/paymentCheckout';
import type { Profile } from '../utils/academic';
import {
  courseApi,
  CourseApiError,
  downloadProtectedWorkbookPdf,
  type StudioAssessment,
  type StudioQuestion,
} from '../utils/courseStudioApi';
import {
  estimateUnitReadMinutes,
  FINAL_EXAM_POLICY_BADGE,
  type ShortCourseSlide,
} from '../utils/shortCourses';
import { formatPendingVerificationReceipt } from '../utils/subscription';
import { hasRealWorkbookContent } from '../utils/workbookPdf';
import { GeneralPaymentRequestForm } from './GeneralPaymentRequestForm';
import { MarkdownContent } from './MarkdownContent';
import { SlideStructuredBlocks } from './SlideBlocks';

interface PlayerModule {
  id: string;
  title: string;
  content: string;
  summary: string;
  page_count: number | null;
  position: number;
  is_preview: boolean;
  locked: boolean;
  file_url: string | null;
  slides?: ShortCourseSlide[];
  worksheetOutline?: string;
}

interface PlayerCourse {
  id: string;
  title: string;
  slug: string;
  summary: string;
  category: string;
  institution_code: string;
  instructor_type: string;
  instructor_display_name: string;
  price_zmw: number;
  preview_slide_limit: number;
  is_published?: boolean;
  modules: PlayerModule[];
  assessments: StudioAssessment[];
  enrolled: boolean;
}

interface ActiveAttempt {
  id: string;
  started_at: string;
  assessment: StudioAssessment & { questions: StudioQuestion[] };
}

export function CoursePlayerView({
  slug,
  profile,
  paymentsOnly = false,
  activeShortCourseIds = [],
  onReturnToPayments,
}: {
  slug: string;
  profile: Profile;
  paymentsOnly?: boolean;
  activeShortCourseIds?: string[];
  onReturnToPayments?: () => void;
}) {
  const [course, setCourse] = useState<PlayerCourse | null>(null);
  const [pendingEnrollmentId, setPendingEnrollmentId] = useState<string | null>(null);
  const [activeModule, setActiveModule] = useState(0);
  const [activeSlideIndex, setActiveSlideIndex] = useState(0);
  const [showSpeakerNotes, setShowSpeakerNotes] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const [result, setResult] = useState<{ score: number; max_score: number; score_pct: number; passed: boolean; certificate_eligible?: boolean; locked?: boolean; needs_review: boolean } | null>(null);
  const [askQuestion, setAskQuestion] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const loadCourse = async () => {
    setLoading(true);
    setError('');
    try {
      const { course: found } = await courseApi<{ course: PlayerCourse }>(
        `/api/short-courses?slug=${encodeURIComponent(slug)}`,
      );
      if (
        paymentsOnly &&
        profile.role !== 'admin' &&
        !found.enrolled &&
        !activeShortCourseIds.includes(found.id)
      ) {
        onReturnToPayments?.();
        return;
      }
      setCourse(found);
      setActiveModule((current) => Math.min(current, Math.max(0, found.modules.length - 1)));
      if (!found.enrolled) {
        void ensurePendingShortCourseEnrollment({
          userId: profile.id,
          courseId: found.id,
          amountZmw: Number(found.price_zmw),
        }).then((pending) => {
          if (pending?.id) {
            setPendingEnrollmentId(pending.id);
          }
        });
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load course.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCourse();
  }, [slug, profile.id]);

  // Immediately unlock course when Realtime entitlement or enrollment updates arrive
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleUnlocked = (event: Event) => {
      const detail = (event as CustomEvent<{ entitlement_type?: string; target_id?: string }>).detail;
      if (event.type === 'myscholar:entitlement-unlocked') {
        if (String(detail?.entitlement_type ?? '').toLowerCase() !== 'short_course') return;
        if (detail?.target_id && course?.id && detail.target_id !== course.id) return;
      }
      void loadCourse();
      setNotice('Short course payment verified! All modules are now unlocked.');
    };
    window.addEventListener('myscholar:entitlement-unlocked', handleUnlocked);
    window.addEventListener('myscholar:enrollment-updated', handleUnlocked);
    return () => {
      window.removeEventListener('myscholar:entitlement-unlocked', handleUnlocked);
      window.removeEventListener('myscholar:enrollment-updated', handleUnlocked);
    };
  }, [course?.id, slug, profile.id]);

  const currentModule = course?.modules[activeModule] ?? null;
  const currentSlides = currentModule?.slides ?? [];
  const currentSlide =
    currentSlides.length > 0 ? currentSlides[activeSlideIndex] ?? currentSlides[0] : null;
  const locked = Boolean(currentModule?.locked && !course?.enrolled);
  const lessonContext = useMemo(() => (course?.modules ?? [])
    .filter((module) => !module.locked)
    .map((module) => `${module.title}\n${module.content || module.summary}`)
    .join('\n\n'), [course]);

  const canAccessDownloads = Boolean(course && (course.enrolled || profile.role === 'admin'));
  const currentUnitReadMins = currentModule
    ? estimateUnitReadMinutes({
        content: currentModule.content || currentModule.summary,
        slides: currentModule.slides,
      })
    : 0;
  const unitProgressPct =
    currentSlides.length > 0
      ? Math.round(((activeSlideIndex + 1) / currentSlides.length) * 100)
      : course && course.modules.length > 0
        ? Math.round(((activeModule + 1) / course.modules.length) * 100)
        : 0;

  const canExportUnitPdf = Boolean(
    canAccessDownloads &&
      course &&
      currentModule &&
      hasRealWorkbookContent({
        id: currentModule.id,
        title: currentModule.title,
        content: currentModule.content || currentModule.summary,
        slides: currentModule.slides,
        worksheetOutline: currentModule.worksheetOutline,
      })
  );

  const canExportFullCoursePdf = Boolean(
    canAccessDownloads &&
      course &&
      course.modules.some((m) =>
        hasRealWorkbookContent({
          id: m.id,
          title: m.title,
          content: m.content || m.summary,
          slides: m.slides,
          worksheetOutline: m.worksheetOutline,
        })
      )
  );

  const downloadWorkbook = async () => {
    if (!course || !currentModule || !canExportUnitPdf || downloadingPdf) return;
    setError('');
    setDownloadingPdf(true);
    try {
      await downloadProtectedWorkbookPdf(course.id, activeModule);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Enroll in this course to download the full workbook.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const downloadFullWorkbook = async () => {
    if (!course || !canExportFullCoursePdf || downloadingPdf) return;
    setError('');
    setDownloadingPdf(true);
    try {
      await downloadProtectedWorkbookPdf(course.id);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'Enroll in this course to download the full workbook.'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  const submitAnswers = async () => {
    if (!attempt || submissionLock.current) return;
    submissionLock.current = true;
    setSubmitting(true);
    setError('');
    try {
      const response = await courseApi<{ score: number; max_score: number; score_pct: number; passed: boolean; certificate_eligible?: boolean; locked?: boolean; needs_review: boolean }>(
        `/api/course-assessments/${attempt.assessment.id}/attempts/${attempt.id}/submit`,
        { method: 'POST', body: JSON.stringify({ answers }) },
      );
      setResult(response);
      setAttempt(null);
    } catch (reason) {
      submissionLock.current = false;
      if (reason instanceof CourseApiError && reason.code === 'FINAL_EXAM_LOCKED') {
        setAttempt(null);
      }
      setError(reason instanceof Error ? reason.message : 'Unable to submit assessment.');
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (!attempt || attempt.assessment.time_limit_seconds <= 0) return;
    const expiresAt = Date.parse(attempt.started_at) + attempt.assessment.time_limit_seconds * 1000;
    const updateTime = () => {
      const seconds = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setRemainingSeconds(seconds);
      if (seconds === 0) void submitAnswers();
    };
    updateTime();
    const timer = window.setInterval(updateTime, 1000);
    return () => window.clearInterval(timer);
  }, [attempt, answers]);

  const startAssessment = async (assessment: StudioAssessment) => {
    setError('');
    setResult(null);
    try {
      const response = await courseApi<{ attempt: ActiveAttempt; assessment: ActiveAttempt['assessment'] }>(
        `/api/course-assessments/${assessment.id}/start`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      setAttempt({ ...response.attempt, assessment: response.assessment });
      setAnswers({});
      submissionLock.current = false;
      setRemainingSeconds(response.assessment.time_limit_seconds);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to start assessment.');
    }
  };

  const askKuzipa = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!course || !askQuestion.trim() || asking) return;
    setAsking(true);
    setError('');
    try {
      const response = await askKuzipaService({
        mode: 'study_router',
        message: `Answer using only the supplied short-course lesson notes. If the notes do not contain the answer, say so.\n\nCourse: ${course.title}\nLesson notes:\n${lessonContext}\n\nStudent question: ${askQuestion.trim()}`,
        history: [],
        matchedResources: [],
      });
      setAskAnswer(response.reply);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Kuzipa is temporarily unavailable.');
    } finally {
      setAsking(false);
    }
  };

  if (loading) return <main className="mx-auto max-w-5xl p-8 text-slate-600">Loading course…</main>;
  if (error && !course) {
    return (
      <main className="mx-auto max-w-5xl p-8 space-y-4">
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadCourse()}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
        <a href="/courses" className="inline-block text-sm text-[#1E3A5F]">Back to short courses</a>
      </main>
    );
  }
  if (!course) return null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-5 sm:p-8">
      <a href="/courses" className="inline-flex items-center gap-2 text-sm text-[#1E3A5F]"><ArrowLeft className="h-4 w-4" />Short courses</a>
      <header className="rounded-xl border border-slate-200 bg-white p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">{course.institution_code} · {course.instructor_type === 'kuzipa' ? 'Kuzipa AI-taught' : course.instructor_display_name || 'Lecturer-led'}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-slate-900">{course.title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">{course.summary}</p>
        <span className="mt-3 inline-flex items-center rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
          {FINAL_EXAM_POLICY_BADGE}
        </span>
        {!course.enrolled && <p className="mt-3 text-sm font-medium text-slate-700">Preview available · Full course enrollment {`ZMW ${course.price_zmw}`} (excluded from ZMW 30 monthly subscription)</p>}
      </header>
      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadCourse()}
            className="font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {result && <div role="status" className={`rounded-lg border p-4 text-sm ${result.passed ? 'border-emerald-200 bg-emerald-50 text-emerald-950' : 'border-amber-200 bg-amber-50 text-amber-950'}`}>Score: {result.score}/{result.max_score} ({result.score_pct}%). {result.needs_review ? 'Short answers are awaiting lecturer review; this score is preliminary.' : result.passed ? (result.certificate_eligible ? 'Passed (≥ 75%). Certificate unlocked!' : 'Pass score achieved.') : (result.locked ? 'Final Exam locked after 1 attempt. Pass mark (75%) not achieved; contact an administrator for a reset.' : 'Pass score not achieved.')}</div>}

      <div className="grid gap-5 lg:grid-cols-[270px_1fr]">
        <nav className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 self-start" aria-label="Course units">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Course Units ({course.modules.length})</h2>
          {course.modules.map((module, index) => {
            const readMins = estimateUnitReadMinutes({
              content: module.content || module.summary,
              slides: module.slides,
            });
            return (
              <button
                type="button"
                key={module.id}
                onClick={() => {
                  setActiveModule(index);
                  setActiveSlideIndex(0);
                  setShowSpeakerNotes(false);
                }}
                className={`flex w-full items-start justify-between gap-2 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors ${
                  index === activeModule ? 'border-[#1E3A5F] bg-[#1E3A5F]/[0.05] text-slate-900 font-medium' : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="min-w-0 space-y-0.5">
                  <span className="line-clamp-2">{index + 1}. {module.title}</span>
                  <span className="block text-[11px] font-normal text-slate-500 tabular-nums">
                    {module.slides?.length ? `${module.slides.length} slides · ` : ''}~{readMins} min read
                  </span>
                </div>
                {module.locked && !course.enrolled && <Lock className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" aria-label="Locked" />}
              </button>
            );
          })}
          {!course.modules.length && <p className="text-sm text-slate-500">Units are being prepared.</p>}
        </nav>

        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-8 space-y-5">
            {currentModule && !locked ? <>
              <div className="space-y-3 border-b border-slate-100 pb-5">
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div className="h-full bg-[#1E3A5F] transition-all duration-300" style={{ width: `${unitProgressPct}%` }} />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-medium text-slate-500 tabular-nums">
                      Unit {activeModule + 1}
                      {currentSlides.length > 0 ? ` · Slide ${activeSlideIndex + 1} of ${currentSlides.length}` : ''}
                      {` · ~${currentUnitReadMins} min read`}
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-slate-900">{currentModule.title}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!canAccessDownloads ? (
                      <button
                        type="button"
                        disabled
                        title="Enroll in this course to download the full workbook"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500 cursor-not-allowed whitespace-nowrap"
                      >
                        <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Enroll to Download</span>
                      </button>
                    ) : (
                      <>
                        {canExportUnitPdf && (
                          <button type="button" disabled={downloadingPdf} onClick={() => void downloadWorkbook()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap">
                            <Download className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                            <span>{downloadingPdf ? 'Preparing PDF…' : 'Unit PDF Workbook'}</span>
                          </button>
                        )}
                        {canExportFullCoursePdf && (
                          <button type="button" disabled={downloadingPdf} onClick={() => void downloadFullWorkbook()} className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A5F]/30 bg-[#1E3A5F]/5 px-3 py-1.5 text-xs font-medium text-[#1E3A5F] hover:bg-[#1E3A5F]/10 disabled:opacity-50 whitespace-nowrap">
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{downloadingPdf ? 'Preparing PDF…' : 'Full Course PDF'}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
              {currentSlide ? (
                <div className="max-w-3xl mx-auto space-y-5">
                  <div className="flex gap-1.5 overflow-x-auto pb-1">
                    {currentSlides.map((s, sIdx) => (
                      <button key={s.id} type="button" onClick={() => setActiveSlideIndex(sIdx)} className={`rounded-md border px-2.5 py-1 text-xs font-mono tabular-nums ${sIdx === activeSlideIndex ? 'border-[#1E3A5F] bg-[#1E3A5F] text-white font-semibold' : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-[#1E3A5F]'}`}>
                        {sIdx + 1}
                      </button>
                    ))}
                  </div>
                  <h3 className="font-display text-xl font-semibold text-slate-900">{currentSlide.title}</h3>
                  <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#1E3A5F] bg-slate-50/45 p-5 sm:p-6 space-y-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">Core Concept Breakdown</p>
                    <MarkdownContent text={currentSlide.body} className="text-[15px] leading-relaxed text-slate-800 space-y-3" />
                    {currentSlide.keyPoints.length > 0 && (
                      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">Key Takeaways</p>
                        <ul className="space-y-1.5 text-sm text-slate-700 list-disc pl-5 leading-relaxed">
                          {currentSlide.keyPoints.map((kp, kpIdx) => <li key={kpIdx}>{kp}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                  <SlideStructuredBlocks slide={currentSlide} />
                  {currentSlide.speakerNotes && (
                    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                      <button type="button" onClick={() => setShowSpeakerNotes((p) => !p)} aria-expanded={showSpeakerNotes} className="w-full flex items-center justify-between px-5 py-3.5 text-xs font-semibold uppercase tracking-wide text-slate-800 hover:bg-slate-50">
                        <span>Lecturer Notes &amp; Exam Tips</span>
                        {showSpeakerNotes ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
                      </button>
                      {showSpeakerNotes && <div className="px-5 pb-4 pt-2 text-sm text-slate-600 border-t border-slate-100 leading-relaxed">{currentSlide.speakerNotes}</div>}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                    <button type="button" disabled={activeSlideIndex <= 0} onClick={() => setActiveSlideIndex((p) => Math.max(0, p - 1))} className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium disabled:opacity-40"><ChevronLeft className="h-3.5 w-3.5" />Prev Slide</button>
                    <button type="button" disabled={activeSlideIndex >= currentSlides.length - 1} onClick={() => setActiveSlideIndex((p) => Math.min(currentSlides.length - 1, p + 1))} className="inline-flex items-center gap-1 rounded-lg bg-[#1E3A5F] px-3 py-2 text-xs font-medium text-white disabled:opacity-40">Next Slide<ChevronRight className="h-3.5 w-3.5" /></button>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <button type="button" disabled={activeModule <= 0} onClick={() => { setActiveModule((m) => Math.max(0, m - 1)); setActiveSlideIndex(0); setShowSpeakerNotes(false); }} className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-[#1E3A5F] disabled:opacity-35">
                      <ChevronLeft className="h-3.5 w-3.5" />Previous Unit
                    </button>
                    <button type="button" disabled={activeModule >= course.modules.length - 1} onClick={() => { setActiveModule((m) => Math.min(course.modules.length - 1, m + 1)); setActiveSlideIndex(0); setShowSpeakerNotes(false); }} className="inline-flex items-center gap-1 text-xs font-medium text-[#1E3A5F] hover:underline disabled:opacity-35">
                      Next Unit<ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto">
                  <MarkdownContent text={currentModule.content || currentModule.summary || 'Lesson notes are not available yet.'} className="mt-4" />
                </div>
              )}
              {currentModule.file_url && <a href={currentModule.file_url} target="_blank" rel="noreferrer" className="mt-4 inline-block text-sm text-[#1E3A5F] underline">Open slide deck PDF{currentModule.page_count ? ` (${currentModule.page_count} pages)` : ''}</a>}
            </> : (
              <div className="py-8 text-center">
                <Lock className="mx-auto h-7 w-7 text-amber-700" />
                <h2 className="mt-3 text-lg font-semibold">This module is locked</h2>
                <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">Enroll for ZMW {course.price_zmw} to access the remaining course materials and assessments. Monthly ZMW 30 subscriptions do not unlock paid short courses.</p>
                <div className="mx-auto mt-5 max-w-lg text-left">
                  {isStrictUuid(course.id) && course.is_published === true ? (
                    <GeneralPaymentRequestForm
                      checkoutContext={{
                        payment_type: 'short_course',
                        plan: 'short_course',
                        course_id: course.id,
                        enrollment_id: pendingEnrollmentId,
                        title: `Short Course Enrollment: ${course.title}`,
                        amount_zmw: Number(course.price_zmw),
                      }}
                      defaultPhone={profile.phone_number}
                      submitLabel="Submit Payment for Verification"
                      idPrefix="player-enroll"
                      onSubmitted={(submitted) => {
                        setError('');
                        setNotice(
                          formatPendingVerificationReceipt(
                            Number(submitted.amount_zmw),
                            submitted.payment_purpose || `Short Course Enrollment: ${course.title}`,
                            submitted.reference_code ?? submitted.payment_reference
                          )
                        );
                      }}
                    />
                  ) : (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-600 text-center">
                      Checkout is unavailable because this course is not currently published in the live catalog.
                    </div>
                  )}
                </div>
                <button type="button" onClick={() => void loadCourse()} className="mt-4 text-xs text-[#1E3A5F] underline">Check enrollment status</button>
              </div>
            )}
          </section>

          {course.instructor_type === 'kuzipa' && !locked && <section className="space-y-3 rounded-xl border border-[#1E3A5F]/20 bg-white p-5">
            <div className="flex items-center gap-2"><Sparkles className="h-5 w-5 text-[#1E3A5F]" /><h2 className="font-semibold">Ask Kuzipa about this course</h2></div>
            <form onSubmit={askKuzipa} className="flex gap-2"><input value={askQuestion} onChange={(e) => setAskQuestion(e.target.value)} placeholder="Ask a question grounded in the lesson notes" className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button disabled={asking} className="rounded-lg bg-[#1E3A5F] px-3 text-white" aria-label="Send question"><Send className="h-4 w-4" /></button></form>
            {asking && <p className="text-xs text-slate-500">Kuzipa is reviewing the course notes…</p>}
            {askAnswer && <MarkdownContent text={askAnswer} className="rounded-lg bg-slate-50 p-3 text-sm" />}
          </section>}

          {course.enrolled && course.assessments.length > 0 && <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5">
            <h2 className="font-semibold text-slate-900">Quizzes, tests &amp; exams</h2>
            {!attempt && course.assessments.map((assessment) => <div key={assessment.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"><div><p className="text-sm font-medium">{assessment.title}</p><p className="text-xs capitalize text-slate-500">{assessment.assessment_type.replace('_', ' ')} · {assessment.time_limit_seconds ? `${Math.ceil(assessment.time_limit_seconds / 60)} min` : 'Untimed'} · max {assessment.max_attempts} attempts</p></div><button type="button" onClick={() => void startAssessment(assessment)} className="rounded-lg bg-[#1E3A5F] px-3 py-2 text-xs text-white">Start</button></div>)}
            {attempt && <div className="space-y-4">
              <div className="flex items-center justify-between"><h3 className="font-medium">{attempt.assessment.title}</h3>{attempt.assessment.time_limit_seconds > 0 && <span className="inline-flex items-center gap-1 text-sm tabular-nums"><Clock3 className="h-4 w-4" />{Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')}</span>}</div>
              {attempt.assessment.questions.map((question, index) => <fieldset key={question.id} className="space-y-2 rounded-lg bg-slate-50 p-3"><legend className="text-sm font-medium">{index + 1}. {question.prompt}</legend>
                {question.question_type === 'short_answer'
                  ? <textarea value={String(answers[question.id!] ?? '')} onChange={(e) => setAnswers((previous) => ({ ...previous, [question.id!]: e.target.value }))} rows={3} className="w-full rounded border border-slate-300 p-2 text-sm" />
                  : (question.options_json ?? (question.question_type === 'true_false' ? ['True', 'False'] : [])).map((option, optionIndex) => <label key={optionIndex} className="flex items-center gap-2 text-sm"><input type="radio" name={question.id} checked={answers[question.id!] === (question.question_type === 'true_false' ? optionIndex === 0 : optionIndex)} onChange={() => setAnswers((previous) => ({ ...previous, [question.id!]: question.question_type === 'true_false' ? optionIndex === 0 : optionIndex }))} />{String(option)}</label>)}
              </fieldset>)}
              <button type="button" disabled={submitting} onClick={() => void submitAnswers()} className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm text-white">Submit answers</button>
            </div>}
          </section>}
        </div>
      </div>
    </main>
  );
}
