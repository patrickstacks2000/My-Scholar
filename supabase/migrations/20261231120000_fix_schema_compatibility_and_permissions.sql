-- Idempotent Migration: Fix Supabase schema compatibility, missing columns, views & RLS permissions
-- Resolves all PostgREST 400 (Bad Request) and 404 (Not Found) errors:
-- 1. Creates public.courses compatibility view (fixes 404 on /rest/v1/courses)
-- 2. Adds short_courses.course_code compatibility column (fixes 400 on /rest/v1/short_courses)
-- 3. Adds resources.price_zmw and resources.is_paid columns (fixes 400 on /rest/v1/resources)
-- 4. Adds practice_exams.topic column (fixes 400 on /rest/v1/practice_exams)
-- 5. Adds friendships.user_a and friendships.user_b compatibility columns + triggers (fixes 400 on /rest/v1/friendships)
-- 6. Grants public.is_admin execution & profiles read access to anon and authenticated (fixes 42501 on /rest/v1/profiles)

BEGIN;

-- ============================================================================
-- 1. Fix public.is_admin permissions & public.profiles RLS
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_suspended IS NOT TRUE
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = p_user_id AND role = 'admin' AND is_suspended IS NOT TRUE
  );
END;
$$;

-- Grant EXECUTE to anon, authenticated, and service_role across all is_admin overloads
DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT
      n.nspname AS schema_name,
      p.proname AS func_name,
      pg_get_function_identity_arguments(p.oid) AS arg_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'is_admin'
  LOOP
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO anon, authenticated, service_role',
      fn.schema_name,
      fn.func_name,
      fn.arg_sig
    );
  END LOOP;
END;
$$;

-- Ensure public.profiles allows directory reads without 42501
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.profiles TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "profiles_select_directory_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_directory_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "profiles_select_directory_anon" ON public.profiles;
CREATE POLICY "profiles_select_directory_anon" ON public.profiles
  FOR SELECT TO anon
  USING (true);

-- ============================================================================
-- 2. Add course_code compatibility column to public.short_courses
-- ============================================================================
ALTER TABLE public.short_courses
  ADD COLUMN IF NOT EXISTS course_code text;

UPDATE public.short_courses
SET course_code = COALESCE(track_code, course_number, slug)
WHERE course_code IS NULL;

CREATE OR REPLACE FUNCTION public.sync_short_course_code()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.course_code := COALESCE(NEW.course_code, NEW.track_code, NEW.course_number, NEW.slug);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_short_course_code ON public.short_courses;
CREATE TRIGGER trg_sync_short_course_code
  BEFORE INSERT OR UPDATE ON public.short_courses
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_short_course_code();

-- ============================================================================
-- 3. Create public.courses compatibility VIEW
-- ============================================================================
CREATE OR REPLACE VIEW public.courses AS
SELECT
  id,
  title,
  COALESCE(course_code, track_code, course_number, slug) AS code,
  price_zmw,
  summary,
  category,
  instructor_type,
  instructor_display_name,
  is_published,
  created_at
FROM public.short_courses;

GRANT SELECT ON public.courses TO anon, authenticated, service_role;

-- ============================================================================
-- 4. Add missing price_zmw and is_paid columns to public.resources
-- ============================================================================
ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS price_zmw numeric(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT false;

UPDATE public.resources
SET price_zmw = 0.00
WHERE price_zmw IS NULL;

UPDATE public.resources
SET is_paid = false
WHERE is_paid IS NULL;

ALTER TABLE public.resources
  DROP CONSTRAINT IF EXISTS resources_price_zmw_nonnegative;

ALTER TABLE public.resources
  ADD CONSTRAINT resources_price_zmw_nonnegative
  CHECK (price_zmw >= 0);

-- ============================================================================
-- 5. Add missing topic column to public.practice_exams
-- ============================================================================
ALTER TABLE public.practice_exams
  ADD COLUMN IF NOT EXISTS topic text;

-- ============================================================================
-- 6. Add user_a and user_b columns and sync trigger to public.friendships
-- (Handles both when friendships is a VIEW or a TABLE)
-- ============================================================================
DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'friendships';

  IF v_relkind = 'v' OR v_relkind IS NULL THEN
    -- friendships is a VIEW (or does not exist): recreate view with both (user_a, user_b) and (requester_id, addressee_id)
    DROP VIEW IF EXISTS public.friendships CASCADE;
    CREATE OR REPLACE VIEW public.friendships AS
    SELECT
      id,
      requester_id,
      addressee_id,
      LEAST(requester_id, addressee_id) AS user_a,
      GREATEST(requester_id, addressee_id) AS user_b,
      status,
      created_at
    FROM public.peer_connections;

    GRANT SELECT, INSERT, UPDATE, DELETE ON public.friendships TO authenticated;
    GRANT SELECT ON public.friendships TO anon, service_role;
  ELSIF v_relkind = 'r' THEN
    -- friendships is a regular TABLE: add columns, sync, and set trigger
    ALTER TABLE public.friendships
      ADD COLUMN IF NOT EXISTS user_a uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS user_b uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS requester_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS addressee_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE;

    UPDATE public.friendships
    SET user_a = LEAST(requester_id, addressee_id),
        user_b = GREATEST(requester_id, addressee_id)
    WHERE user_a IS NULL AND requester_id IS NOT NULL AND addressee_id IS NOT NULL;

    UPDATE public.friendships
    SET requester_id = COALESCE(requester_id, user_a),
        addressee_id = COALESCE(addressee_id, user_b)
    WHERE (requester_id IS NULL OR addressee_id IS NULL) AND user_a IS NOT NULL AND user_b IS NOT NULL;

    EXECUTE 'ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY';
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.friendships TO authenticated';
    EXECUTE 'GRANT SELECT ON public.friendships TO anon, service_role';
  END IF;
END $$;

-- ============================================================================
-- 7. Notify PostgREST to reload schema cache
-- ============================================================================
NOTIFY pgrst, 'reload schema';

COMMIT;
