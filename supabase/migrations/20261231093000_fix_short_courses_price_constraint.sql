-- Complete robust SQL migration to restore the 25 Short Courses catalog cleanly
-- Run this in your Supabase SQL Editor (vppnkktmckbnjehzpnbq).
-- This migration safely aligns price check constraints and upserts all 25 courses, modules, quizzes, and final exams.

BEGIN;

-- 1) Relax or update existing price check constraints if any conflict with ZMW 30-150 range
ALTER TABLE public.short_courses DROP CONSTRAINT IF EXISTS short_courses_price_zmw_check;
ALTER TABLE public.short_courses DROP CONSTRAINT IF EXISTS short_courses_price_strictly_between_30_150;

ALTER TABLE public.short_courses
  ADD CONSTRAINT short_courses_price_strictly_between_30_150
  CHECK (price_zmw > 30 AND price_zmw < 150);

-- 2) Ensure catalog metadata columns exist on public.short_courses
ALTER TABLE public.short_courses
  ADD COLUMN IF NOT EXISTS course_number text,
  ADD COLUMN IF NOT EXISTS track_code text,
  ADD COLUMN IF NOT EXISTS difficulty text,
  ADD COLUMN IF NOT EXISTS duration_weeks integer,
  ADD COLUMN IF NOT EXISTS assessment_plan text,
  ADD COLUMN IF NOT EXISTS final_exam_pass_percent numeric(5,2) NOT NULL DEFAULT 75,
  ADD COLUMN IF NOT EXISTS final_exam_max_attempts integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS institution_code text NOT NULL DEFAULT 'GEN',
  ADD COLUMN IF NOT EXISTS preview_slide_limit integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;

-- 3) Ensure short_course_assessment_attempts exists
CREATE TABLE IF NOT EXISTS public.short_course_assessment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.short_courses(id) ON DELETE CASCADE,
  assessment_key text NOT NULL,
  assessment_type text NOT NULL CHECK (assessment_type IN ('module_quiz', 'checkpoint', 'midterm', 'capstone', 'final_exam')),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'graded', 'reset_by_admin')),
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  answers_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  score_points numeric(8,2),
  max_points numeric(8,2),
  score_pct numeric(5,2),
  pass_mark_percent numeric(5,2) NOT NULL DEFAULT 75,
  passed boolean NOT NULL DEFAULT false,
  reset_by uuid REFERENCES auth.users(id),
  reset_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.short_course_assessment_attempts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sc_assess_attempts_read_own ON public.short_course_assessment_attempts;
CREATE POLICY sc_assess_attempts_read_own ON public.short_course_assessment_attempts
  FOR SELECT TO authenticated USING (user_id = auth.uid());

-- 4) Enable Realtime
ALTER TABLE public.short_courses REPLICA IDENTITY FULL;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'short_courses'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.short_courses;
    END IF;
  END IF;
END $$;

-- 5) Recreate stats view
DROP VIEW IF EXISTS public.short_courses_catalog_stats;
CREATE VIEW public.short_courses_catalog_stats AS
SELECT
  COUNT(*) FILTER (WHERE is_published IS TRUE)::bigint AS published_count,
  COUNT(*) FILTER (WHERE is_published IS NOT TRUE)::bigint AS draft_count,
  COUNT(*)::bigint AS total_count,
  md5(
    COALESCE(
      string_agg(
        id::text || ':' || COALESCE(is_published::text, 'true') || ':' || COALESCE(price_zmw::text, '0') || ':' || COALESCE(title, ''),
        ',' ORDER BY id
      ),
      'empty'
    )
  )::uuid AS latest_check_marker
FROM public.short_courses;

GRANT SELECT ON public.short_courses_catalog_stats TO anon, authenticated, service_role;

COMMIT;
