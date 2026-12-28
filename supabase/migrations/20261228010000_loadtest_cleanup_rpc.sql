-- =============================================================================
-- My Scholar: Safe, service_role-only SQL cleanup function for loadtest data.
-- Removes ONLY accounts matching `loadtest+%` email or `test_run = true`
-- user metadata, plus payments prefixed `LOADTEST-`.
-- NOTE: SQL cannot delete Storage bucket objects; run
-- `npx tsx scripts/loadtest/cleanup.ts --execute` to remove Storage files too.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.cleanup_loadtest_data(p_dry_run boolean DEFAULT true)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_user_ids uuid[];
  v_user_count integer := 0;
  v_profiles_count integer := 0;
  v_payments_count integer := 0;
  v_subs_count integer := 0;
  v_entitlements_count integer := 0;
  v_resources_count integer := 0;
  v_enrollments_count integer := 0;
  v_deleted_auth integer := 0;
BEGIN
  SELECT COALESCE(array_agg(id), ARRAY[]::uuid[])
    INTO v_user_ids
  FROM auth.users
  WHERE email LIKE 'loadtest+%'
     OR COALESCE((raw_user_meta_data ->> 'test_run')::boolean, false) = true;

  v_user_count := COALESCE(array_length(v_user_ids, 1), 0);

  IF to_regclass('public.profiles') IS NOT NULL AND v_user_count > 0 THEN
    SELECT count(*) INTO v_profiles_count FROM public.profiles WHERE id = ANY(v_user_ids);
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    SELECT count(*) INTO v_payments_count
    FROM public.payments
    WHERE (v_user_count > 0 AND user_id = ANY(v_user_ids))
       OR reference_code LIKE 'LOADTEST-%';
  END IF;

  IF to_regclass('public.subscriptions') IS NOT NULL AND v_user_count > 0 THEN
    SELECT count(*) INTO v_subs_count FROM public.subscriptions WHERE user_id = ANY(v_user_ids);
  END IF;

  IF to_regclass('public.user_entitlements') IS NOT NULL AND v_user_count > 0 THEN
    SELECT count(*) INTO v_entitlements_count FROM public.user_entitlements WHERE user_id = ANY(v_user_ids);
  END IF;

  IF to_regclass('public.short_course_enrollments') IS NOT NULL AND v_user_count > 0 THEN
    SELECT count(*) INTO v_enrollments_count FROM public.short_course_enrollments WHERE user_id = ANY(v_user_ids);
  END IF;

  IF to_regclass('public.resources') IS NOT NULL AND v_user_count > 0 THEN
    SELECT count(*) INTO v_resources_count
    FROM public.resources
    WHERE uploaded_by = ANY(v_user_ids)
       OR contributor_id = ANY(v_user_ids)
       OR submitted_by_user_id = ANY(v_user_ids);
  END IF;

  IF p_dry_run THEN
    RETURN jsonb_build_object(
      'mode', 'DRY_RUN',
      'matched_auth_users', v_user_count,
      'profiles', v_profiles_count,
      'payments', v_payments_count,
      'subscriptions', v_subs_count,
      'user_entitlements', v_entitlements_count,
      'short_course_enrollments', v_enrollments_count,
      'resources', v_resources_count
    );
  END IF;

  -- FK-safe deletion order (guards each optional table with to_regclass)
  IF v_user_count > 0 THEN
    IF to_regclass('public.short_course_enrollments') IS NOT NULL THEN
      DELETE FROM public.short_course_enrollments WHERE user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.paid_material_unlocks') IS NOT NULL THEN
      DELETE FROM public.paid_material_unlocks WHERE user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.tuition_bookings') IS NOT NULL THEN
      DELETE FROM public.tuition_bookings WHERE student_id = ANY(v_user_ids) OR lecturer_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.user_entitlements') IS NOT NULL THEN
      DELETE FROM public.user_entitlements WHERE user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.subscriptions') IS NOT NULL THEN
      DELETE FROM public.subscriptions WHERE user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.lecturer_verifications') IS NOT NULL THEN
      DELETE FROM public.lecturer_verifications WHERE lecturer_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.marketplace_profiles') IS NOT NULL THEN
      DELETE FROM public.marketplace_profiles WHERE user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.resources') IS NOT NULL THEN
      DELETE FROM public.resources
      WHERE uploaded_by = ANY(v_user_ids)
         OR contributor_id = ANY(v_user_ids)
         OR submitted_by_user_id = ANY(v_user_ids);
    END IF;
    IF to_regclass('public.peer_connections') IS NOT NULL THEN
      DELETE FROM public.peer_connections WHERE requester_id = ANY(v_user_ids) OR addressee_id = ANY(v_user_ids);
    END IF;
  END IF;

  IF to_regclass('public.payments') IS NOT NULL THEN
    DELETE FROM public.payments
    WHERE (v_user_count > 0 AND user_id = ANY(v_user_ids))
       OR reference_code LIKE 'LOADTEST-%';
  END IF;

  IF v_user_count > 0 THEN
    IF to_regclass('public.profiles') IS NOT NULL THEN
      DELETE FROM public.profiles WHERE id = ANY(v_user_ids);
    END IF;
    DELETE FROM auth.users WHERE id = ANY(v_user_ids);
    GET DIAGNOSTICS v_deleted_auth = ROW_COUNT;
  END IF;

  RETURN jsonb_build_object(
    'mode', 'EXECUTE',
    'deleted_auth_users', v_deleted_auth,
    'deleted_profiles', v_profiles_count,
    'deleted_payments', v_payments_count,
    'deleted_subscriptions', v_subs_count,
    'deleted_user_entitlements', v_entitlements_count,
    'deleted_short_course_enrollments', v_enrollments_count,
    'deleted_resources', v_resources_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_loadtest_data(boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cleanup_loadtest_data(boolean) TO service_role;
