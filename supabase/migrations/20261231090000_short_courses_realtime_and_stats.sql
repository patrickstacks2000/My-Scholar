-- Idempotent migration: Enable live Realtime tracking and accurate stats view for public.short_courses
-- NOTE: Run supabase/migrations/20261219040000_catalog_25_short_courses_final_exam.sql FIRST
-- to restore all 25 catalog courses, modules, quizzes, final exams, and catalog metadata columns.

BEGIN;

-- 1) Ensure full row identity so Realtime DELETE/UPDATE events broadcast cleanly
ALTER TABLE public.short_courses REPLICA IDENTITY FULL;

-- 2) Add public.short_courses to supabase_realtime publication (idempotent)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'short_courses'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.short_courses;
    END IF;
  END IF;
END $$;

-- 3) Ensure authenticated users can read all published courses (+ own drafts / admin)
ALTER TABLE public.short_courses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS short_courses_select_authenticated ON public.short_courses;
CREATE POLICY short_courses_select_authenticated ON public.short_courses
  FOR SELECT TO authenticated USING (
    is_published IS TRUE
    OR lecturer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

-- 4) Keep aggregate live stats view updated with deterministic marker on ANY insert/update/delete
CREATE OR REPLACE VIEW public.short_courses_catalog_stats AS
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
