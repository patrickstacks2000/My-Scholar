-- Idempotent Migration: Admin Super Access & Social Hub / Study Group Memberships RLS
-- Fixes:
--   1. "new row violates row-level security policy for table study_group_members" (42501 / 401)
--   2. Missing INSERT/UPDATE/DELETE RLS policies on study_groups, study_group_members,
--      social_posts, social_comments, social_post_reactions, study_rooms, study_battles,
--      tuition_bookings, and platform tables for authenticated Admins (is_admin_user()).
--   3. Preserves strict 1-to-1 participant privacy on dm_threads, dm_messages, and realtime.messages
--      (Admins can message anyone via 20270102060000, but NEVER read private DMs between other users).

BEGIN;

-- ============================================================================
-- 1. Ensure schema-safe public.is_admin_user() & public.is_admin() helpers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_admin_user()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_has_is_admin boolean := false;
  v_is_admin boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'profiles'
       AND column_name = 'is_admin'
  ) INTO v_has_is_admin;

  IF v_has_is_admin THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.profiles
       WHERE id = v_uid
         AND (lower(coalesce(role, '')) = 'admin' OR coalesce(is_admin, false) = true)
         AND coalesce(is_suspended, false) = false
    ) INTO v_is_admin;
  ELSE
    SELECT EXISTS (
      SELECT 1
        FROM public.profiles
       WHERE id = v_uid
         AND lower(coalesce(role, '')) = 'admin'
         AND coalesce(is_suspended, false) = false
    ) INTO v_is_admin;
  END IF;

  RETURN coalesce(v_is_admin, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT public.is_admin_user();
$$;

CREATE OR REPLACE FUNCTION public.is_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
DECLARE
  v_has_is_admin boolean := false;
  v_is_admin boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'profiles'
       AND column_name = 'is_admin'
  ) INTO v_has_is_admin;

  IF v_has_is_admin THEN
    SELECT EXISTS (
      SELECT 1
        FROM public.profiles
       WHERE id = p_user_id
         AND (lower(coalesce(role, '')) = 'admin' OR coalesce(is_admin, false) = true)
         AND coalesce(is_suspended, false) = false
    ) INTO v_is_admin;
  ELSE
    SELECT EXISTS (
      SELECT 1
        FROM public.profiles
       WHERE id = p_user_id
         AND lower(coalesce(role, '')) = 'admin'
         AND coalesce(is_suspended, false) = false
    ) INTO v_is_admin;
  END IF;

  RETURN coalesce(v_is_admin, false);
END;
$$;

REVOKE ALL ON FUNCTION public.is_admin_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin_user() TO anon, authenticated, service_role;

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
      AND p.proname IN ('is_admin', 'is_admin_user')
  LOOP
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO anon, authenticated, service_role',
      fn.schema_name,
      fn.func_name,
      fn.arg_sig
    );
  END LOOP;
END $$;

-- ============================================================================
-- 2. Study Groups & Study Group Members RLS Policies
-- ============================================================================
DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'study_groups';

  IF v_relkind IN ('r', 'p') THEN
    ALTER TABLE public.study_groups ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_groups TO authenticated;
    GRANT SELECT ON public.study_groups TO anon;

    DROP POLICY IF EXISTS "study_groups_select_all" ON public.study_groups;
    DROP POLICY IF EXISTS "study_groups_insert_creator_or_admin" ON public.study_groups;
    DROP POLICY IF EXISTS "study_groups_update_creator_or_admin" ON public.study_groups;
    DROP POLICY IF EXISTS "study_groups_delete_creator_or_admin" ON public.study_groups;
    DROP POLICY IF EXISTS "Authenticated users can view study groups" ON public.study_groups;

    CREATE POLICY "study_groups_select_all" ON public.study_groups
      FOR SELECT TO anon, authenticated
      USING (true);

    CREATE POLICY "study_groups_insert_creator_or_admin" ON public.study_groups
      FOR INSERT TO authenticated
      WITH CHECK ((SELECT auth.uid()) = created_by OR public.is_admin_user());

    CREATE POLICY "study_groups_update_creator_or_admin" ON public.study_groups
      FOR UPDATE TO authenticated
      USING ((SELECT auth.uid()) = created_by OR public.is_admin_user())
      WITH CHECK ((SELECT auth.uid()) = created_by OR public.is_admin_user());

    CREATE POLICY "study_groups_delete_creator_or_admin" ON public.study_groups
      FOR DELETE TO authenticated
      USING ((SELECT auth.uid()) = created_by OR public.is_admin_user());
  END IF;
END $$;

DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'study_group_members';

  IF v_relkind IN ('r', 'p') THEN
    ALTER TABLE public.study_group_members ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_group_members TO authenticated;

    DROP POLICY IF EXISTS "study_group_members_select_all" ON public.study_group_members;
    DROP POLICY IF EXISTS "study_group_members_insert_self_or_admin" ON public.study_group_members;
    DROP POLICY IF EXISTS "study_group_members_update_self_or_admin" ON public.study_group_members;
    DROP POLICY IF EXISTS "study_group_members_delete_self_or_admin" ON public.study_group_members;
    DROP POLICY IF EXISTS "Authenticated users can view study group members" ON public.study_group_members;

    CREATE POLICY "study_group_members_select_all" ON public.study_group_members
      FOR SELECT TO authenticated
      USING (true);

    CREATE POLICY "study_group_members_insert_self_or_admin" ON public.study_group_members
      FOR INSERT TO authenticated
      WITH CHECK (
        (SELECT auth.uid()) = user_id
        OR public.is_admin_user()
        OR EXISTS (
          SELECT 1
            FROM public.study_groups g
           WHERE g.id = study_group_members.group_id
             AND g.created_by = (SELECT auth.uid())
        )
      );

    CREATE POLICY "study_group_members_update_self_or_admin" ON public.study_group_members
      FOR UPDATE TO authenticated
      USING ((SELECT auth.uid()) = user_id OR public.is_admin_user())
      WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin_user());

    CREATE POLICY "study_group_members_delete_self_or_admin" ON public.study_group_members
      FOR DELETE TO authenticated
      USING (
        (SELECT auth.uid()) = user_id
        OR public.is_admin_user()
        OR EXISTS (
          SELECT 1
            FROM public.study_groups g
           WHERE g.id = study_group_members.group_id
             AND g.created_by = (SELECT auth.uid())
        )
      );
  END IF;
END $$;

-- ============================================================================
-- 3. Social Posts, Comments, Reactions, Study Rooms & Battles RLS Policies
-- ============================================================================
DO $$
DECLARE
  v_relkind "char";
  v_has_author_col boolean := false;
BEGIN
  SELECT c.relkind INTO v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'social_posts';

  IF v_relkind IN ('r', 'p') THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'social_posts' AND column_name = 'author_id'
    ) INTO v_has_author_col;

    ALTER TABLE public.social_posts ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_posts TO authenticated;
    GRANT SELECT ON public.social_posts TO anon;

    DROP POLICY IF EXISTS "social_posts_select_all" ON public.social_posts;
    DROP POLICY IF EXISTS "social_posts_insert_author_or_admin" ON public.social_posts;
    DROP POLICY IF EXISTS "social_posts_update_author_or_admin" ON public.social_posts;
    DROP POLICY IF EXISTS "social_posts_delete_author_or_admin" ON public.social_posts;

    CREATE POLICY "social_posts_select_all" ON public.social_posts
      FOR SELECT TO anon, authenticated
      USING (true);

    IF v_has_author_col THEN
      EXECUTE $p$
        CREATE POLICY "social_posts_insert_author_or_admin" ON public.social_posts
          FOR INSERT TO authenticated
          WITH CHECK ((SELECT auth.uid()) = author_id OR public.is_admin_user());
        CREATE POLICY "social_posts_update_author_or_admin" ON public.social_posts
          FOR UPDATE TO authenticated
          USING ((SELECT auth.uid()) = author_id OR public.is_admin_user())
          WITH CHECK ((SELECT auth.uid()) = author_id OR public.is_admin_user());
        CREATE POLICY "social_posts_delete_author_or_admin" ON public.social_posts
          FOR DELETE TO authenticated
          USING ((SELECT auth.uid()) = author_id OR public.is_admin_user());
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "social_posts_insert_author_or_admin" ON public.social_posts
          FOR INSERT TO authenticated
          WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin_user());
        CREATE POLICY "social_posts_update_author_or_admin" ON public.social_posts
          FOR UPDATE TO authenticated
          USING ((SELECT auth.uid()) = user_id OR public.is_admin_user())
          WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin_user());
        CREATE POLICY "social_posts_delete_author_or_admin" ON public.social_posts
          FOR DELETE TO authenticated
          USING ((SELECT auth.uid()) = user_id OR public.is_admin_user());
      $p$;
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_relkind "char";
  v_has_author_col boolean := false;
BEGIN
  SELECT c.relkind INTO v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'social_comments';

  IF v_relkind IN ('r', 'p') THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'social_comments' AND column_name = 'author_id'
    ) INTO v_has_author_col;

    ALTER TABLE public.social_comments ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.social_comments TO authenticated;
    GRANT SELECT ON public.social_comments TO anon;

    DROP POLICY IF EXISTS "social_comments_select_all" ON public.social_comments;
    DROP POLICY IF EXISTS "social_comments_insert_author_or_admin" ON public.social_comments;
    DROP POLICY IF EXISTS "social_comments_delete_author_or_admin" ON public.social_comments;

    CREATE POLICY "social_comments_select_all" ON public.social_comments
      FOR SELECT TO anon, authenticated
      USING (true);

    IF v_has_author_col THEN
      EXECUTE $p$
        CREATE POLICY "social_comments_insert_author_or_admin" ON public.social_comments
          FOR INSERT TO authenticated
          WITH CHECK ((SELECT auth.uid()) = author_id OR public.is_admin_user());
        CREATE POLICY "social_comments_delete_author_or_admin" ON public.social_comments
          FOR DELETE TO authenticated
          USING ((SELECT auth.uid()) = author_id OR public.is_admin_user());
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "social_comments_insert_author_or_admin" ON public.social_comments
          FOR INSERT TO authenticated
          WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin_user());
        CREATE POLICY "social_comments_delete_author_or_admin" ON public.social_comments
          FOR DELETE TO authenticated
          USING ((SELECT auth.uid()) = user_id OR public.is_admin_user());
      $p$;
    END IF;
  END IF;
END $$;

DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'social_post_reactions';

  IF v_relkind IN ('r', 'p') THEN
    ALTER TABLE public.social_post_reactions ENABLE ROW LEVEL SECURITY;
    GRANT SELECT, INSERT, DELETE ON public.social_post_reactions TO authenticated;
    GRANT SELECT ON public.social_post_reactions TO anon;

    DROP POLICY IF EXISTS "social_post_reactions_select_all" ON public.social_post_reactions;
    DROP POLICY IF EXISTS "social_post_reactions_insert_user_or_admin" ON public.social_post_reactions;
    DROP POLICY IF EXISTS "social_post_reactions_delete_user_or_admin" ON public.social_post_reactions;

    CREATE POLICY "social_post_reactions_select_all" ON public.social_post_reactions
      FOR SELECT TO anon, authenticated
      USING (true);

    CREATE POLICY "social_post_reactions_insert_user_or_admin" ON public.social_post_reactions
      FOR INSERT TO authenticated
      WITH CHECK ((SELECT auth.uid()) = user_id OR public.is_admin_user());

    CREATE POLICY "social_post_reactions_delete_user_or_admin" ON public.social_post_reactions
      FOR DELETE TO authenticated
      USING ((SELECT auth.uid()) = user_id OR public.is_admin_user());
  END IF;
END $$;

DO $$
DECLARE
  t text;
  v_relkind "char";
BEGIN
  FOREACH t IN ARRAY ARRAY['study_rooms', 'study_battles'] LOOP
    SELECT c.relkind INTO v_relkind
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = t;

    IF v_relkind IN ('r', 'p') THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
      EXECUTE format('GRANT SELECT ON public.%I TO anon', t);

      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_select_all', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_insert_host_or_admin', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_update_host_or_admin', t);
      EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_delete_host_or_admin', t);

      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR SELECT TO anon, authenticated USING (true)',
        t || '_select_all', t
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR INSERT TO authenticated WITH CHECK ((SELECT auth.uid()) = host_id OR public.is_admin_user())',
        t || '_insert_host_or_admin', t
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR UPDATE TO authenticated USING ((SELECT auth.uid()) = host_id OR public.is_admin_user()) WITH CHECK ((SELECT auth.uid()) = host_id OR public.is_admin_user())',
        t || '_update_host_or_admin', t
      );
      EXECUTE format(
        'CREATE POLICY %I ON public.%I FOR DELETE TO authenticated USING ((SELECT auth.uid()) = host_id OR public.is_admin_user())',
        t || '_delete_host_or_admin', t
      );
    END IF;
  END LOOP;
END $$;

-- ============================================================================
-- 4. Admin Super-Access Policies Across Non-Private Platform Tables
--    (Excludes dm_threads, dm_messages, dm_blocks, dm_reports, realtime.messages
--     to preserve strict 1-to-1 DM privacy.)
-- ============================================================================
DO $$
DECLARE
  t text;
  v_relkind "char";
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'profiles',
    'resources',
    'short_courses',
    'short_course_modules',
    'short_course_enrollments',
    'course_enrollments',
    'assessments',
    'assessment_questions',
    'assessment_attempts',
    'payments',
    'video_hub_items',
    'tuition_bookings',
    'lecturer_payout_claims',
    'user_entitlements',
    'paid_material_unlocks',
    'notifications',
    'in_app_notifications',
    'peer_connections',
    'exam_countdowns',
    'practice_attempts',
    'practice_exams',
    'quizlet_sets'
  ] LOOP
    SELECT c.relkind INTO v_relkind
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = t;

    IF v_relkind IN ('r', 'p') THEN
      EXECUTE format('DROP POLICY IF EXISTS "admin_super_access_all" ON public.%I', t);
      EXECUTE format(
        'CREATE POLICY "admin_super_access_all" ON public.%I FOR ALL TO authenticated USING (public.is_admin_user()) WITH CHECK (public.is_admin_user())',
        t
      );
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
