import { supabase } from '../lib/supabase';

export async function courseApi<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error('Sign in to use short courses.');
  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${session.access_token}`,
      ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...init.headers,
    },
  });
  const payload = await response.json().catch(() => ({})) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || 'Short course request failed.');
  return payload;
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
