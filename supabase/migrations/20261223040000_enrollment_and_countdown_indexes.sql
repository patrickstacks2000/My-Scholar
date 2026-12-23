-- Migration: Covering indexes for short_course_enrollments, exam_countdowns,
-- weekly_study_topics, and practice_attempts to eliminate table scans and lower REST latency.
-- Safe and idempotent to run in Supabase SQL Editor.

BEGIN;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'short_course_enrollments'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_short_course_enrollments_user_enrolled
      ON public.short_course_enrollments (user_id, enrolled_at DESC);

    CREATE INDEX IF NOT EXISTS idx_short_course_enrollments_course_user
      ON public.short_course_enrollments (course_id, user_id);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'exam_countdowns'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_exam_countdowns_user_date
      ON public.exam_countdowns (user_id, exam_date ASC);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'weekly_study_topics'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_weekly_study_topics_user_week
      ON public.weekly_study_topics (user_id, week_start_date, created_at ASC);
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'practice_attempts'
  ) THEN
    CREATE INDEX IF NOT EXISTS idx_practice_attempts_user_completed
      ON public.practice_attempts (user_id, completed_at DESC);
  END IF;
END;
$$;

COMMIT;
