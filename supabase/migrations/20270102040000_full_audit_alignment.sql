-- ============================================================================
-- 20270102040000_full_audit_alignment.sql
--
-- Master idempotent audit migration for MyScholar (vppnkktmckbnjehzpnbq).
-- Closes EVERY missing RPC, table, column, view, storage MIME type, and
-- policy gap found during the full-app portal scan:
--   1. public.get_email_by_username(p_username text) RPC (username login)
--   2. public.complete_tuition_booking(p_booking_id uuid) RPC (tuition completion + 30% commission)
--   3. public.admin_financial_transactions table + admin/service_role RLS
--   4. public.commission_ledger.tax_deducted_zmw column
--   5. public.video_hub_items compatibility view (only if absent)
--   6. social-hub-files storage bucket HEIC/HEIF MIME support (iPhone avatars)
--   7. Ensure research_templates & other tables have relaxed/valid checks
--   8. PostgREST schema cache reload
-- ============================================================================

-- 1. Missing RPC: public.get_email_by_username(p_username text)
CREATE OR REPLACE FUNCTION public.get_email_by_username(p_username text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean text := lower(btrim(coalesce(p_username, '')));
  v_email text;
BEGIN
  IF v_clean = '' THEN
    RETURN NULL;
  END IF;

  SELECT lower(btrim(p.email))
    INTO v_email
  FROM public.profiles p
  WHERE lower(btrim(p.username)) = v_clean
    AND p.email IS NOT NULL
    AND btrim(p.email) <> ''
  LIMIT 1;

  RETURN v_email;
END;
$$;

REVOKE ALL ON FUNCTION public.get_email_by_username(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_email_by_username(text) TO anon, authenticated, service_role;

-- 2. Ensure commission_ledger.tax_deducted_zmw exists
DO $$
BEGIN
  IF to_regclass('public.commission_ledger') IS NOT NULL THEN
    ALTER TABLE public.commission_ledger
      ADD COLUMN IF NOT EXISTS tax_deducted_zmw numeric(10, 2) NOT NULL DEFAULT 0;
  END IF;
END $$;

-- 3. Missing RPC: public.complete_tuition_booking(p_booking_id uuid)
CREATE OR REPLACE FUNCTION public.complete_tuition_booking(p_booking_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller uuid := auth.uid();
  v_is_admin boolean := false;
  v_booking record;
  v_gross numeric(10, 2);
  v_fee numeric(10, 2);
  v_net numeric(10, 2);
BEGIN
  IF to_regclass('public.tuition_bookings') IS NULL THEN
    RAISE EXCEPTION 'tuition_bookings table is not installed';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = v_caller AND p.role = 'admin'
  ) INTO v_is_admin;

  SELECT *
    INTO v_booking
  FROM public.tuition_bookings
  WHERE id = p_booking_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Tuition booking not found';
  END IF;

  IF v_caller IS NOT NULL
     AND NOT v_is_admin
     AND v_caller <> v_booking.student_id
     AND v_caller <> v_booking.lecturer_id THEN
    RAISE EXCEPTION 'Not authorized to complete this tuition booking';
  END IF;

  UPDATE public.tuition_bookings
  SET status = 'completed'
  WHERE id = p_booking_id;

  v_gross := GREATEST(0, coalesce(v_booking.gross_amount_zmw, 0));
  v_fee := round(v_gross * 0.30, 2);
  v_net := GREATEST(0, v_gross - v_fee);

  IF to_regclass('public.commission_ledger') IS NOT NULL
     AND v_booking.lecturer_id IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM public.commission_ledger cl
       WHERE cl.booking_id = p_booking_id
     ) THEN
    INSERT INTO public.commission_ledger (
      booking_id,
      lecturer_id,
      gross_amount_zmw,
      platform_commission_zmw,
      tax_deducted_zmw,
      lecturer_net_zmw,
      payout_status
    ) VALUES (
      p_booking_id,
      v_booking.lecturer_id,
      v_gross,
      v_fee,
      round(v_net * 0.10, 2),
      GREATEST(0, v_net - round(v_net * 0.10, 2)),
      CASE WHEN v_gross > 0 THEN 'ready_for_payout' ELSE 'paid_out' END
    );
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.complete_tuition_booking(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.complete_tuition_booking(uuid) TO authenticated, service_role;

-- 4. Missing Table: public.admin_financial_transactions
CREATE TABLE IF NOT EXISTS public.admin_financial_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_type text NOT NULL DEFAULT 'general',
  user_id uuid,
  lecturer_id uuid,
  booking_id uuid,
  short_course_id uuid,
  gross_amount_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  platform_fee_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  net_amount_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  currency text NOT NULL DEFAULT 'ZMW',
  status text NOT NULL DEFAULT 'recorded',
  reference text,
  notes text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'admin_financial_transactions'
      AND c.relkind IN ('r', 'p')
  ) THEN
    EXECUTE 'ALTER TABLE public.admin_financial_transactions ENABLE ROW LEVEL SECURITY';

    EXECUTE 'DROP POLICY IF EXISTS "admin_financial_transactions_admin_select" ON public.admin_financial_transactions';
    EXECUTE $pol$
      CREATE POLICY "admin_financial_transactions_admin_select"
        ON public.admin_financial_transactions
        FOR SELECT
        TO authenticated
        USING (
          EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'admin'
          )
        )
    $pol$;

    EXECUTE 'DROP POLICY IF EXISTS "admin_financial_transactions_service_all" ON public.admin_financial_transactions';
    EXECUTE $pol$
      CREATE POLICY "admin_financial_transactions_service_all"
        ON public.admin_financial_transactions
        FOR ALL
        TO service_role
        USING (true)
        WITH CHECK (true)
    $pol$;
  END IF;
END $$;

GRANT SELECT ON public.admin_financial_transactions TO authenticated;
GRANT ALL ON public.admin_financial_transactions TO service_role;

-- 5. Compatibility view: public.video_hub_items (only if neither table nor view exists)
DO $$
BEGIN
  IF to_regclass('public.video_hub_items') IS NULL
     AND to_regclass('public.resources') IS NOT NULL THEN
    EXECUTE $view$
      CREATE VIEW public.video_hub_items AS
      SELECT
        r.id,
        r.title,
        r.course_code,
        r.category,
        r.academic_year,
        r.institution_id,
        r.program_id,
        r.media_url,
        r.video_url,
        r.external_url,
        r.playlist_items_json,
        r.attachments_json,
        r.origin_scope,
        r.approval_status,
        'video'::text AS item_type,
        coalesce(r.approval_status, 'approved') <> 'rejected' AS is_published,
        r.created_at
      FROM public.resources r
      WHERE r.hub_type = 'video'
    $view$;
    GRANT SELECT ON public.video_hub_items TO anon, authenticated, service_role;
  END IF;
END $$;

-- 6. Storage bucket MIME update: allow HEIC/HEIF for iPhone avatar uploads in social-hub-files
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'social-hub-files') THEN
    UPDATE storage.buckets
    SET allowed_mime_types = (
      SELECT array_agg(DISTINCT m)
      FROM unnest(
        coalesce(allowed_mime_types, ARRAY[]::text[]) ||
        ARRAY['image/heic', 'image/heif', 'image/jpeg', 'image/png', 'image/webp', 'image/gif']
      ) AS m
    )
    WHERE id = 'social-hub-files';
  END IF;
END $$;

-- 7. Relax category check constraints on research_templates if present
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.research_templates') IS NOT NULL THEN
    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.research_templates'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%category%'
    LOOP
      EXECUTE format('ALTER TABLE public.research_templates DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
  END IF;
END $$;

-- 8. Ensure core community & study tables have safe grants (RLS remains enabled)
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'social_posts',
    'social_comments',
    'social_post_reactions',
    'study_groups',
    'study_group_members',
    'study_rooms',
    'study_battles',
    'exam_countdowns',
    'weekly_study_topics',
    'lecturer_courses'
  ] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', tbl);
      EXECUTE format('GRANT ALL ON public.%I TO service_role', tbl);
    END IF;
  END LOOP;

  FOREACH tbl IN ARRAY ARRAY['institutions', 'programs'] LOOP
    IF to_regclass('public.' || tbl) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO anon, authenticated, service_role', tbl);
    END IF;
  END LOOP;
END $$;

DO $$
BEGIN
  IF to_regclass('public.social_posts') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'social_posts' AND cmd = 'SELECT'
     ) THEN
    CREATE POLICY "social_posts_auth_select"
      ON public.social_posts FOR SELECT TO authenticated USING (true);
  END IF;

  IF to_regclass('public.study_groups') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'study_groups' AND cmd = 'SELECT'
     ) THEN
    CREATE POLICY "study_groups_auth_select"
      ON public.study_groups FOR SELECT TO authenticated USING (true);
  END IF;

  IF to_regclass('public.study_group_members') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'study_group_members' AND cmd = 'SELECT'
     ) THEN
    CREATE POLICY "study_group_members_auth_select"
      ON public.study_group_members FOR SELECT TO authenticated USING (true);
  END IF;

  IF to_regclass('public.social_post_reactions') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'social_post_reactions' AND cmd = 'SELECT'
     ) THEN
    CREATE POLICY "social_post_reactions_auth_select"
      ON public.social_post_reactions FOR SELECT TO authenticated USING (true);
  END IF;

  IF to_regclass('public.lecturer_courses') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'lecturer_courses' AND cmd = 'SELECT'
     ) THEN
    CREATE POLICY "lecturer_courses_auth_select"
      ON public.lecturer_courses FOR SELECT TO authenticated USING (true);
  END IF;
END $$;

-- 9. Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';
