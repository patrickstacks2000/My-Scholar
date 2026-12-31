import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Loader2,
  Lock,
  RotateCcw,
  ShieldAlert,
} from 'lucide-react';
import {
  CourseApiError,
  adminResetFinalExam,
  fetchCourseAssessments,
  startCourseAssessment,
  submitCourseAssessment,
  type CatalogAssessmentSummary,
  type CourseAssessmentsResponse,
  type GradedSubmissionResponse,
} from '../utils/courseStudioApi';
import { FINAL_EXAM_POLICY_BADGE } from '../utils/shortCourses';

interface CatalogAssessmentsPanelProps {
  courseId: string;
  trackCode?: string;
  hasAccess: boolean;
  isAdmin: boolean;
  onFinalExamStateChange?: (state: CourseAssessmentsResponse['final_exam_state']) => void;
}

export function CatalogAssessmentsPanel({
  courseId,
  trackCode,
  hasAccess,
  isAdmin,
  onFinalExamStateChange,
}: CatalogAssessmentsPanelProps) {
  const [data, setData] = useState<CourseAssessmentsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [activeAssessment, setActiveAssessment] = useState<CatalogAssessmentSummary | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | boolean>>({});
  const [remainingSeconds, setRemainingSeconds] = useState(0);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<GradedSubmissionResponse | null>(null);
  const [confirmFinalId, setConfirmFinalId] = useState<string | null>(null);

  const [resetUserId, setResetUserId] = useState('');
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  const loadAssessments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetchCourseAssessments(courseId);
      setData(response);
      onFinalExamStateChange?.(response.final_exam_state);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load course assessments.');
    } finally {
      setLoading(false);
    }
  }, [courseId, onFinalExamStateChange]);

  useEffect(() => {
    void loadAssessments();
  }, [loadAssessments]);

  const handleSubmit = useCallback(async () => {
    if (!activeAssessment || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const graded = await submitCourseAssessment(courseId, activeAssessment.id, answers);
      setResult(graded);
      setActiveAssessment(null);
      setStartedAtMs(null);
      await loadAssessments();
    } catch (err) {
      if (err instanceof CourseApiError && err.code === 'FINAL_EXAM_LOCKED') {
        setActiveAssessment(null);
        await loadAssessments();
      }
      setError(err instanceof Error ? err.message : 'Unable to submit assessment.');
    } finally {
      setSubmitting(false);
    }
  }, [activeAssessment, answers, courseId, loadAssessments, submitting]);

  useEffect(() => {
    if (!activeAssessment || !startedAtMs || activeAssessment.time_limit_seconds <= 0) return;
    const endMs = startedAtMs + activeAssessment.time_limit_seconds * 1000;
    const tick = () => {
      const left = Math.max(0, Math.ceil((endMs - Date.now()) / 1000));
      setRemainingSeconds(left);
      if (left === 0 && !submitting) {
        void handleSubmit();
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeAssessment, startedAtMs, submitting, handleSubmit]);

  const handleStart = async (assessment: CatalogAssessmentSummary) => {
    if (assessment.assessment_type === 'final_exam' && confirmFinalId !== assessment.id) {
      setConfirmFinalId(assessment.id);
      return;
    }
    setBusyId(assessment.id);
    setConfirmFinalId(null);
    setError(null);
    setResult(null);
    try {
      const started = await startCourseAssessment(courseId, assessment.id);
      setActiveAssessment(started.assessment);
      setAnswers({});
      setStartedAtMs(Date.parse(started.started_at) || Date.now());
      setRemainingSeconds(started.assessment.time_limit_seconds);
    } catch (err) {
      if (err instanceof CourseApiError && err.code === 'FINAL_EXAM_LOCKED') {
        await loadAssessments();
      }
      setError(err instanceof Error ? err.message : 'Unable to start assessment.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAdminReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetUserId.trim()) return;
    setResetNotice(null);
    setError(null);
    try {
      await adminResetFinalExam(courseId, resetUserId.trim());
      setResetNotice(`Reset Final Exam lock for student ${resetUserId.trim()}.`);
      setResetUserId('');
      await loadAssessments();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reset Final Exam lock.');
    }
  };

  const finalState = data?.final_exam_state;
  const moduleQuizzes = (data?.assessments ?? []).filter((a) => a.assessment_type === 'module_quiz');
  const gradedCheckpoints = (data?.assessments ?? []).filter(
    (a) => a.assessment_type === 'checkpoint' || a.assessment_type === 'midterm' || a.assessment_type === 'capstone'
  );
  const finalExams = (data?.assessments ?? []).filter((a) => a.assessment_type === 'final_exam');
  const canTake = Boolean(data?.enrolled || hasAccess);

  if (!loading && data && data.assessments.length === 0) {
    return null;
  }

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="h-5 w-5 text-[#1E3A5F]" aria-hidden="true" />
            <span>Assessments &amp; Final Exam{trackCode ? ` (${trackCode})` : ''}</span>
          </h2>
          <p className="mt-1 text-xs text-slate-600">
            Practice module quizzes anytime, complete graded checkpoints, and pass the locked Final Exam to unlock certificate eligibility.
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{FINAL_EXAM_POLICY_BADGE}</span>
        </span>
      </div>

      {finalState && (
        <div
          className={`rounded-xl border p-4 flex flex-wrap items-center justify-between gap-3 text-sm ${
            finalState.passed
              ? 'border-emerald-200 bg-emerald-50 text-emerald-950'
              : finalState.locked
              ? 'border-red-200 bg-red-50 text-red-950'
              : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="space-y-0.5">
            <p className="font-semibold flex items-center gap-2">
              {finalState.passed ? (
                <Award className="h-4 w-4 text-emerald-700" aria-hidden="true" />
              ) : finalState.locked ? (
                <Lock className="h-4 w-4 text-red-700" aria-hidden="true" />
              ) : (
                <ClipboardCheck className="h-4 w-4 text-[#1E3A5F]" aria-hidden="true" />
              )}
              <span>
                {finalState.passed
                  ? `Final Exam Passed (${finalState.score_pct}%) — Certificate Eligible`
                  : finalState.locked
                  ? `FINAL_EXAM_LOCKED — Attempt Used (${finalState.score_pct ?? 0}%, Pass Mark 75%)`
                  : 'Final Exam Ready (1 attempt available • 75% pass mark required)'}
              </span>
            </p>
            <p className="text-xs opacity-85">
              Attempts used: {finalState.attempts_used}/{finalState.max_attempts} · Certificate issued strictly when Final Exam score ≥ 75%.
            </p>
          </div>
          {finalState.certificate_eligible && (
            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-700 px-2.5 py-1 text-xs font-medium text-white">
              <Award className="h-3.5 w-3.5" aria-hidden="true" />
              Certificate Eligible
            </span>
          )}
        </div>
      )}

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-800">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadAssessments()}
            className="text-xs font-semibold underline hover:no-underline shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {result && (
        <div
          role="status"
          className={`rounded-xl border p-4 space-y-3 text-sm ${
            result.passed
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
              : 'border-amber-200 bg-amber-50/70 text-amber-950'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">
              Result: {result.score_points}/{result.max_points} pts ({result.score_pct}%) —{' '}
              {result.passed ? 'Passed' : `Did not meet ${result.pass_mark_percent}% pass mark`}
            </p>
            {result.assessment_type === 'final_exam' && (
              <span className="text-xs font-semibold">
                {result.certificate_eligible
                  ? 'Certificate unlocked'
                  : 'Attempt locked — contact admin for reset'}
              </span>
            )}
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
            {result.feedback.map((item, idx) => (
              <div key={item.question_id} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800">
                <p className="font-semibold flex items-center gap-1.5">
                  {item.correct ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 text-red-600" aria-hidden="true" />
                  )}
                  <span>
                    Q{idx + 1}: {item.correct ? 'Correct' : 'Incorrect'} ({item.points_earned}/{item.points_possible} pts)
                  </span>
                </p>
                {item.explanation && <p className="mt-1 text-slate-600">{item.explanation}</p>}
              </div>
            ))}
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-slate-500 py-4">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Loading course assessments…</span>
        </div>
      ) : activeAssessment ? (
        <div className="space-y-4 rounded-xl border border-[#1E3A5F]/25 bg-slate-50/60 p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h3 className="font-semibold text-slate-900">{activeAssessment.title}</h3>
              <p className="text-xs text-slate-600">
                {activeAssessment.question_count} questions · {activeAssessment.total_points} marks · Pass mark {activeAssessment.pass_mark_percent}%
              </p>
            </div>
            {activeAssessment.time_limit_seconds > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono font-semibold tabular-nums text-slate-900">
                <Clock3 className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
                {Math.floor(remainingSeconds / 60)}:{String(remainingSeconds % 60).padStart(2, '0')}
              </span>
            )}
          </div>

          <div className="space-y-3">
            {activeAssessment.questions.map((q, idx) => (
              <fieldset key={q.id} className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                <legend className="text-sm font-medium text-slate-900 px-1">
                  {idx + 1}. {q.prompt}{' '}
                  <span className="text-xs font-normal text-slate-500">({q.points} {q.points === 1 ? 'pt' : 'pts'})</span>
                </legend>
                <div className="space-y-1.5">
                  {q.options.map((opt, optIdx) => {
                    const value = q.question_type === 'true_false' ? optIdx === 0 : optIdx;
                    const checked = answers[q.id] === value;
                    return (
                      <label
                        key={optIdx}
                        className={`flex items-start gap-2.5 rounded-md border px-3 py-2 text-sm cursor-pointer transition-colors ${
                          checked
                            ? 'border-[#1E3A5F] bg-[#1E3A5F]/5 text-slate-900'
                            : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name={q.id}
                          checked={checked}
                          onChange={() => setAnswers((prev) => ({ ...prev, [q.id]: value }))}
                          className="mt-0.5 accent-[#1E3A5F]"
                        />
                        <span>{opt}</span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <button
              type="button"
              onClick={() => {
                if (activeAssessment.assessment_type === 'final_exam') return;
                setActiveAssessment(null);
                setStartedAtMs(null);
              }}
              disabled={activeAssessment.assessment_type === 'final_exam' || submitting}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
            >
              {activeAssessment.assessment_type === 'final_exam' ? 'Final Exam cannot be paused' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => void handleSubmit()}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1E3A5F] px-4 py-2 text-sm font-medium text-white hover:bg-[#162C49] disabled:opacity-60"
            >
              {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              <span>
                {activeAssessment.assessment_type === 'final_exam'
                  ? 'Submit Final Exam (Locks Attempt)'
                  : 'Submit & Grade'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {!canTake && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
              Enroll in this course to unlock retakable module quizzes, graded checkpoints, and the 1-attempt Final Exam.
            </p>
          )}

          {moduleQuizzes.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Module Quizzes (Retakable Practice)
              </h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {moduleQuizzes.map((a) => (
                  <div key={a.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3.5 py-2.5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">{a.title}</p>
                      <p className="text-xs text-slate-500">
                        {a.question_count} Qs · Retakable
                        {a.best_score_pct !== null ? ` · Best: ${a.best_score_pct}%` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={!canTake || busyId === a.id}
                      onClick={() => void handleStart(a)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 shrink-0"
                    >
                      {a.attempts_used > 0 ? 'Retake' : 'Start'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {gradedCheckpoints.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                Graded Checkpoint / Practical Assessment
              </h3>
              {gradedCheckpoints.map((a) => (
                <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/50 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{a.title}</p>
                    <p className="text-xs text-slate-600">
                      {a.question_count} Qs · Pass mark {a.pass_mark_percent}% · Attempts {a.attempts_used}/{a.max_attempts ?? 2}
                      {a.best_score_pct !== null ? ` · Best: ${a.best_score_pct}%` : ''}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!canTake || a.locked || busyId === a.id}
                    onClick={() => void handleStart(a)}
                    className="rounded-lg bg-[#1E3A5F] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#162C49] disabled:opacity-50"
                  >
                    {a.locked ? 'Locked' : a.attempts_used > 0 ? 'Retake' : 'Start Checkpoint'}
                  </button>
                </div>
              ))}
            </div>
          )}

          {finalExams.map((a) => (
            <div key={a.id} className="rounded-xl border border-amber-300 bg-amber-50/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{a.title}</p>
                  <p className="text-xs text-slate-700 mt-0.5">
                    {a.question_count} questions · {a.total_points} marks · {Math.ceil(a.time_limit_seconds / 60)} min · Pass mark 75% · Max 1 attempt
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!canTake || a.locked || busyId === a.id}
                  onClick={() => void handleStart(a)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A5F] px-4 py-2 text-xs font-semibold text-white hover:bg-[#162C49] disabled:opacity-50"
                >
                  {a.locked && <Lock className="h-3.5 w-3.5" aria-hidden="true" />}
                  <span>
                    {a.locked ? 'Locked (1/1 Used)' : confirmFinalId === a.id ? 'Confirm & Begin Final Exam' : 'Start Final Exam'}
                  </span>
                </button>
              </div>
              {confirmFinalId === a.id && !a.locked && (
                <p className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs text-amber-950">
                  <strong>Strict 1-Attempt Notice:</strong> Once submitted, this Final Exam locks permanently unless reset by an administrator. Click <strong>Confirm &amp; Begin Final Exam</strong> to start your single attempt.
                </p>
              )}
            </div>
          ))}
        </div>
      )}

      {isAdmin && (
        <form onSubmit={handleAdminReset} className="border-t border-slate-100 pt-4 space-y-2">
          <p className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <RotateCcw className="h-3.5 w-3.5 text-[#1E3A5F]" aria-hidden="true" />
            Admin Override: Reset Student Final Exam Lock
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={resetUserId}
              onChange={(e) => setResetUserId(e.target.value)}
              placeholder="Student user UUID"
              className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900"
            />
            <button
              type="submit"
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              Reset Lock
            </button>
          </div>
          {resetNotice && <p className="text-xs text-emerald-700">{resetNotice}</p>}
        </form>
      )}
    </section>
  );
}
