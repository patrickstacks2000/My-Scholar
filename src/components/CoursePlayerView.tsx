import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Clock3, Lock, Send, Sparkles } from 'lucide-react';
import { askKuzipa as askKuzipaService, submitManualCheckoutPayment } from '../lib/supabase';
import type { Profile } from '../utils/academic';
import { courseApi, type StudioAssessment, type StudioQuestion } from '../utils/courseStudioApi';
import { ENABLED_PAYMENT_METHODS, normalizeZambianPhoneInput, validateCheckoutPaymentInput } from '../utils/subscription';
import { MarkdownContent } from './MarkdownContent';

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
  modules: PlayerModule[];
  assessments: StudioAssessment[];
  enrolled: boolean;
}

interface ActiveAttempt {
  id: string;
  started_at: string;
  assessment: StudioAssessment & { questions: StudioQuestion[] };
}

export function CoursePlayerView({ slug, profile }: { slug: string; profile: Profile }) {
  const [course, setCourse] = useState<PlayerCourse | null>(null);
  const [activeModule, setActiveModule] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const submissionLock = useRef(false);
  const [result, setResult] = useState<{ score: number; max_score: number; score_pct: number; passed: boolean; needs_review: boolean } | null>(null);
  const [askQuestion, setAskQuestion] = useState('');
  const [askAnswer, setAskAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState(ENABLED_PAYMENT_METHODS[0]?.id ?? 'airtel_money');
  const [payerPhone, setPayerPhone] = useState(normalizeZambianPhoneInput(profile.phone_number));
  const [paymentReference, setPaymentReference] = useState('');

  const loadCourse = async () => {
    setLoading(true);
    setError('');
    try {
      const { course: found } = await courseApi<{ course: PlayerCourse }>(
        `/api/short-courses?slug=${encodeURIComponent(slug)}`,
      );
      setCourse(found);
      setActiveModule((current) => Math.min(current, Math.max(0, found.modules.length - 1)));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to load course.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCourse();
  }, [slug, profile.id]);

  const currentModule = course?.modules[activeModule] ?? null;
  const locked = Boolean(currentModule?.locked && !course?.enrolled);
  const lessonContext = useMemo(() => (course?.modules ?? [])
    .filter((module) => !module.locked)
    .map((module) => `${module.title}\n${module.content || module.summary}`)
    .join('\n\n'), [course]);

  const submitAnswers = async () => {
    if (!attempt || submissionLock.current) return;
    submissionLock.current = true;
    setSubmitting(true);
    setError('');
    try {
      const response = await courseApi<{ score: number; max_score: number; score_pct: number; passed: boolean; needs_review: boolean }>(
        `/api/course-assessments/${attempt.assessment.id}/attempts/${attempt.id}/submit`,
        { method: 'POST', body: JSON.stringify({ answers }) },
      );
      setResult(response);
      setAttempt(null);
    } catch (reason) {
      submissionLock.current = false;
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

  const submitEnrollmentRequest = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!course) return;
    const validation = validateCheckoutPaymentInput({ paymentMethod, payerPhone, paymentReference });
    if (validation) {
      setError(validation);
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      const submitted = await submitManualCheckoutPayment({
        userId: profile.id,
        plan: `short_course:${course.id}`,
        amountZmw: course.price_zmw,
        paymentMethod,
        payerPhone,
        paymentReference,
      });
      setPaymentReference('');
      setNotice(`Payment reference ${submitted.paymentReference} submitted for verification. Enrollment unlocks after approval.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to submit payment.');
    } finally {
      setSubmitting(false);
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
  if (error && !course) return <main className="mx-auto max-w-5xl p-8"><p role="alert" className="rounded-lg bg-red-50 p-4 text-red-800">{error}</p><a href="/courses" className="mt-4 inline-block text-sm text-[#1E3A5F]">Back to short courses</a></main>;
  if (!course) return null;

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-5 sm:p-8">
      <a href="/courses" className="inline-flex items-center gap-2 text-sm text-[#1E3A5F]"><ArrowLeft className="h-4 w-4" />Short courses</a>
      <header className="rounded-xl border border-slate-200 bg-white p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-wide text-[#1E3A5F]">{course.institution_code} · {course.instructor_type === 'kuzipa' ? 'Kuzipa AI-taught' : course.instructor_display_name || 'Lecturer-led'}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold text-slate-900">{course.title}</h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-600">{course.summary}</p>
        {!course.enrolled && <p className="mt-3 text-sm font-medium text-slate-700">Preview available · Full course enrollment {`ZMW ${course.price_zmw}`}</p>}
      </header>
      {error && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
      {result && <div role="status" className="rounded-lg border border-slate-200 bg-white p-4 text-sm">Score: {result.score}/{result.max_score} ({result.score_pct}%). {result.needs_review ? 'Short answers are awaiting lecturer review; this score is preliminary.' : result.passed ? 'Pass score achieved.' : 'Pass score not achieved.'}</div>}

      <div className="grid gap-5 lg:grid-cols-[270px_1fr]">
        <nav className="space-y-2 rounded-xl border border-slate-200 bg-white p-4" aria-label="Course modules">
          <h2 className="mb-2 text-sm font-semibold">Course modules</h2>
          {course.modules.map((module, index) => (
            <button type="button" key={module.id} onClick={() => setActiveModule(index)} className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-sm ${index === activeModule ? 'border-[#1E3A5F] bg-blue-50' : 'border-slate-200'}`}>
              <span>{index + 1}. {module.title}</span>
              {module.locked && !course.enrolled && <Lock className="h-4 w-4 shrink-0 text-amber-700" aria-label="Locked" />}
            </button>
          ))}
          {!course.modules.length && <p className="text-sm text-slate-500">Modules are being prepared.</p>}
        </nav>

        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-7">
            {currentModule && !locked ? <>
              <p className="text-xs uppercase tracking-wide text-slate-500">Module {activeModule + 1} of {course.modules.length}</p>
              <h2 className="mt-1 text-xl font-semibold text-slate-900">{currentModule.title}</h2>
              <MarkdownContent text={currentModule.content || currentModule.summary || 'Lesson notes are not available yet.'} className="mt-4" />
              {currentModule.file_url && <a href={currentModule.file_url} target="_blank" rel="noreferrer" className="mt-4 inline-block text-sm text-[#1E3A5F] underline">Open slide deck PDF{currentModule.page_count ? ` (${currentModule.page_count} pages)` : ''}</a>}
            </> : (
              <div className="py-8 text-center">
                <Lock className="mx-auto h-7 w-7 text-amber-700" />
                <h2 className="mt-3 text-lg font-semibold">This module is locked</h2>
                <p className="mx-auto mt-2 max-w-lg text-sm text-slate-600">Enroll for ZMW {course.price_zmw} to access the remaining course materials and assessments.</p>
                <form onSubmit={submitEnrollmentRequest} className="mx-auto mt-5 grid max-w-md gap-3 text-left">
                  <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value as typeof paymentMethod)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm">{ENABLED_PAYMENT_METHODS.map((method) => <option key={method.id} value={method.id}>{method.label}</option>)}</select>
                  <input required value={payerPhone} onChange={(e) => setPayerPhone(e.target.value)} placeholder="Mobile money number" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <input required value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} placeholder="Payment reference" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                  <button disabled={submitting} className="rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white">Submit payment for verification</button>
                </form>
                <button type="button" onClick={() => void loadCourse()} className="mt-3 text-xs text-[#1E3A5F] underline">Check enrollment status</button>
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
