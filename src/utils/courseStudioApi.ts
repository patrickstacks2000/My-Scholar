import { getSupabaseAccessToken } from '../lib/supabase';
import { resilientFetch, toFriendlyFetchError } from './resilientFetch';

export class CourseApiError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'CourseApiError';
    this.status = status;
    this.code = code;
  }
}

export async function courseApi<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getSupabaseAccessToken();
  if (!token) throw new CourseApiError('Sign in to use short courses.', 401);
  let response: Response;
  try {
    response = await resilientFetch(
      path,
      {
        ...init,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
          ...init.headers,
        },
      },
      { timeoutMs: 25_000 }
    );
  } catch (err) {
    throw toFriendlyFetchError(err, 'Short course request timed out. Please try again.');
  }
  const payload = await response.json().catch(() => ({})) as T & { error?: string; code?: string };
  if (!response.ok) {
    throw new CourseApiError(payload.error || 'Short course request failed.', response.status, payload.code);
  }
  return payload;
}

export async function downloadProtectedWorkbookPdf(
  courseId: string,
  unitIndex?: number,
  overrideToken?: string
): Promise<void> {
  let token = overrideToken?.trim() || '';
  if (!token) {
    token = (await getSupabaseAccessToken()) ?? '';
  }
  if (!token) {
    throw new CourseApiError('Sign in and enroll in this course to download the full workbook.', 401, 'AUTH_REQUIRED');
  }
  const qs = typeof unitIndex === 'number' && Number.isInteger(unitIndex) && unitIndex >= 0
    ? `?unitIndex=${unitIndex}`
    : '';
  const response = await resilientFetch(
    `/api/short-courses/${encodeURIComponent(courseId)}/workbook${qs}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
    { timeoutMs: 30_000 }
  );
  if (!response.ok) {
    const errPayload = (await response.json().catch(() => ({}))) as { error?: string; code?: string };
    throw new CourseApiError(
      errPayload.error || 'Enroll in this course to download the full workbook.',
      response.status,
      errPayload.code
    );
  }
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/pdf')) {
    throw new CourseApiError('Unable to download a valid PDF workbook right now.', 500);
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const filename = match?.[1] || `short-course-workbook${typeof unitIndex === 'number' ? `-unit-${unitIndex + 1}` : ''}.pdf`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface CatalogAssessmentSummary {
  id: string;
  course_id: string;
  title: string;
  assessment_type: 'module_quiz' | 'checkpoint' | 'midterm' | 'capstone' | 'final_exam';
  module_id?: string | null;
  time_limit_seconds: number;
  pass_mark_percent: number;
  max_attempts: number | null;
  is_graded: boolean;
  total_points: number;
  question_count: number;
  attempts_used: number;
  locked: boolean;
  best_score_pct: number | null;
  passed: boolean;
  last_submitted_at: string | null;
  questions: Array<{
    id: string;
    question_type: 'mcq' | 'true_false';
    prompt: string;
    options: string[];
    points: number;
  }>;
}

export interface FinalExamStateResponse {
  attempts_used: number;
  max_attempts: number;
  pass_mark_percent: number;
  locked: boolean;
  score_pct: number | null;
  passed: boolean;
  certificate_eligible: boolean;
  certificate_issued_at: string | null;
}

export interface CourseAssessmentsResponse {
  course_id: string;
  track_code?: string;
  enrolled: boolean;
  policy_badge: string;
  final_exam_state: FinalExamStateResponse;
  assessments: CatalogAssessmentSummary[];
}

export interface GradedSubmissionResponse {
  assessment_id: string;
  assessment_type: CatalogAssessmentSummary['assessment_type'];
  score_points: number;
  max_points: number;
  score_pct: number;
  pass_mark_percent: number;
  passed: boolean;
  certificate_eligible: boolean;
  locked: boolean;
  attempts_used?: number;
  max_attempts?: number;
  feedback: Array<{
    question_id: string;
    correct: boolean;
    points_earned: number;
    points_possible: number;
    selected_answer: number | boolean | null;
    correct_answer: number | boolean;
    explanation: string;
  }>;
}

export function fetchCourseAssessments(courseId: string): Promise<CourseAssessmentsResponse> {
  return courseApi<CourseAssessmentsResponse>(`/api/short-courses/${encodeURIComponent(courseId)}/assessments`);
}

export function startCourseAssessment(courseId: string, assessmentId: string): Promise<{
  attempt_id: string | null;
  started_at: string;
  policy_badge?: string;
  assessment: CatalogAssessmentSummary;
}> {
  return courseApi(`/api/short-courses/${encodeURIComponent(courseId)}/assessments/${encodeURIComponent(assessmentId)}/start`, {
    method: 'POST',
  });
}

export function submitCourseAssessment(
  courseId: string,
  assessmentId: string,
  answers: Record<string, number | boolean>
): Promise<GradedSubmissionResponse> {
  return courseApi(`/api/short-courses/${encodeURIComponent(courseId)}/assessments/${encodeURIComponent(assessmentId)}/submit`, {
    method: 'POST',
    body: JSON.stringify({ answers }),
  });
}

export function adminResetFinalExam(courseId: string, userId: string): Promise<{ ok: boolean }> {
  return courseApi(`/api/admin/short-courses/${encodeURIComponent(courseId)}/final-exam/reset`, {
    method: 'POST',
    body: JSON.stringify({ user_id: userId }),
  });
}

export interface StudioQuestion {
  id?: string;
  question_type: 'mcq' | 'true_false' | 'short_answer';
  prompt: string;
  options_json: string[];
  correct_answer_json: unknown;
  points: number;
  explanation?: string;
}

export interface StudioAssessment {
  id: string;
  title: string;
  assessment_type: 'quiz' | 'test' | 'exam' | 'practice_set';
  time_limit_seconds: number;
  pass_score_pct: number;
  max_attempts: number;
  shuffle_questions: boolean;
  is_published: boolean;
  questions?: StudioQuestion[];
}

export interface StudioModule {
  id: string;
  title: string;
  content: string;
  summary: string;
  storage_path: string | null;
  original_filename: string | null;
  file_sha256?: string | null;
  page_count: number | null;
  position: number;
  is_preview: boolean;
}

export interface StudioCourse {
  id: string;
  title: string;
  slug: string;
  summary: string;
  category: string;
  institution_code: string;
  instructor_type: 'lecturer' | 'kuzipa';
  instructor_display_name: string;
  lecturer_id: string | null;
  price_zmw: number;
  preview_slide_limit: number;
  is_published: boolean;
  modules: StudioModule[];
  assessments: StudioAssessment[];
}
