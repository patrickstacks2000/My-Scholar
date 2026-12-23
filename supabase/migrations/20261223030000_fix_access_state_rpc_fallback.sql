-- Migration: Align public.get_user_access_state and public.refresh_user_subscription_status
-- with profiles/subscriptions fallback when user_entitlements has not been backfilled yet,
-- while preserving strict revocation and expiry enforcement. Safe and idempotent.

BEGIN;

-- 1. Permit post-approval revocation verification statuses on public.payments if the constraint exists
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'payments'
      AND column_name = 'verification_status'
  ) THEN
    ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_verification_status_valid;
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_verification_status_valid
      CHECK (
        verification_status IN (
          'pending_verification',
          'verified',
          'rejected',
          'refunded',
          'cancelled',
          'chargeback'
        )
      );
  END IF;
END;
$$;

-- 2. Keep active subscribers/trial accounts from showing expired when user_entitlements
-- lacks subscription/trial rows, while honoring explicit revoked/expired entitlement rows.
CREATE OR REPLACE FUNCTION public.refresh_user_subscription_status(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub_end timestamptz;
  v_trial_end timestamptz;
  v_profile_sub_end timestamptz;
  v_profile_trial_end timestamptz;
  v_profile_sub_status text := 'none';
  v_has_revoked_sub boolean := false;
  v_has_expired_sub boolean := false;
  v_has_managed_sub_rows boolean := false;
  v_next_status text := 'none';
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 'none';
  END IF;

  SELECT
    COALESCE(subscription_status, 'none'),
    subscription_ends_at,
    trial_ends_at
  INTO
    v_profile_sub_status,
    v_profile_sub_end,
    v_profile_trial_end
  FROM public.profiles
  WHERE id = p_user_id;

  -- Active paid subscription requires status = 'active' AND future expires_at
  SELECT max(expires_at) INTO v_sub_end
  FROM public.user_entitlements
  WHERE user_id = p_user_id
    AND entitlement_type = 'subscription'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > now();

  IF v_sub_end IS NOT NULL THEN
    v_next_status := 'active';
    UPDATE public.profiles
    SET subscription_status = 'active',
        subscription_tier = 'tier_2',
        subscription_ends_at = v_sub_end
    WHERE id = p_user_id
      AND role <> 'admin';
    RETURN v_next_status;
  END IF;

  -- Active trial requires status = 'active' AND future expires_at
  SELECT max(expires_at) INTO v_trial_end
  FROM public.user_entitlements
  WHERE user_id = p_user_id
    AND entitlement_type = 'trial'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > now();

  IF v_trial_end IS NOT NULL THEN
    v_next_status := 'trial';
    UPDATE public.profiles
    SET subscription_status = 'trial',
        subscription_tier = 'trial',
        trial_ends_at = v_trial_end
    WHERE id = p_user_id
      AND role <> 'admin';
    RETURN v_next_status;
  END IF;

  -- Mark any overdue active subscription/trial rows as expired
  UPDATE public.user_entitlements
  SET status = 'expired',
      updated_at = now()
  WHERE user_id = p_user_id
    AND entitlement_type IN ('subscription', 'trial')
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at <= now();

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = p_user_id
      AND entitlement_type IN ('subscription', 'trial')
  ) INTO v_has_managed_sub_rows;

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = p_user_id
      AND entitlement_type = 'subscription'
      AND status = 'revoked'
  ) INTO v_has_revoked_sub;

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = p_user_id
      AND entitlement_type IN ('subscription', 'trial')
      AND status = 'expired'
  ) INTO v_has_expired_sub;

  IF v_has_revoked_sub OR lower(v_profile_sub_status) = 'revoked' THEN
    v_next_status := 'revoked';
  ELSIF v_has_managed_sub_rows AND v_has_expired_sub THEN
    v_next_status := 'expired';
  ELSIF NOT v_has_managed_sub_rows AND v_profile_sub_end IS NOT NULL AND v_profile_sub_end > now() THEN
    v_next_status := 'active';
  ELSIF NOT v_has_managed_sub_rows AND v_profile_trial_end IS NOT NULL AND v_profile_trial_end > now() THEN
    v_next_status := 'trial';
  ELSIF v_profile_sub_end IS NOT NULL OR v_profile_trial_end IS NOT NULL THEN
    v_next_status := 'expired';
  ELSE
    v_next_status := 'none';
  END IF;

  UPDATE public.profiles
  SET subscription_status = v_next_status
  WHERE id = p_user_id
    AND role <> 'admin';

  RETURN v_next_status;
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_user_subscription_status(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_user_subscription_status(uuid)
  TO service_role;

-- 3. Authoritative RPC: public.get_user_access_state
-- Checks active user_entitlements first, and if no subscription/trial entitlement row
-- exists (and user is not revoked), checks active subscriptions table & profile dates.
CREATE OR REPLACE FUNCTION public.get_user_access_state(p_user_id uuid DEFAULT auth.uid())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role text := current_setting('request.jwt.claim.role', true);
  v_uid uuid := auth.uid();
  v_target_user_id uuid := COALESCE(p_user_id, auth.uid());
  v_profile_role text := 'student';
  v_sub_end timestamptz;
  v_trial_end timestamptz;
  v_legacy_sub_end timestamptz;
  v_profile_sub_end timestamptz;
  v_profile_trial_end timestamptz;
  v_profile_tier text;
  v_profile_sub_status text := 'none';
  v_has_revoked_sub boolean := false;
  v_has_expired_sub boolean := false;
  v_has_managed_sub_rows boolean := false;
  v_access_mode text := 'payments_only';
  v_subscription_status text := 'none';
  v_effective_expires_at timestamptz := NULL;
  v_active_short_course_ids text[] := ARRAY[]::text[];
  v_active_material_ids text[] := ARRAY[]::text[];
  v_active_tuition_ids text[] := ARRAY[]::text[];
  v_entitlements jsonb := '[]'::jsonb;
  v_pending_payment_count integer := 0;
BEGIN
  IF v_target_user_id IS NULL THEN
    RETURN jsonb_build_object(
      'access_mode', 'payments_only',
      'subscription_status', 'none',
      'subscription_expires_at', NULL,
      'active_short_course_ids', '[]'::jsonb,
      'active_material_ids', '[]'::jsonb,
      'active_tuition_ids', '[]'::jsonb,
      'pending_payment_count', 0,
      'entitlements', '[]'::jsonb
    );
  END IF;

  IF v_caller_role IS DISTINCT FROM 'service_role' AND v_uid IS DISTINCT FROM v_target_user_id THEN
    RAISE EXCEPTION 'Forbidden: cannot inspect another user''s access state' USING ERRCODE = '42501';
  END IF;

  SELECT
    COALESCE(role, 'student'),
    subscription_tier,
    COALESCE(subscription_status, 'none'),
    subscription_ends_at,
    trial_ends_at
  INTO
    v_profile_role,
    v_profile_tier,
    v_profile_sub_status,
    v_profile_sub_end,
    v_profile_trial_end
  FROM public.profiles
  WHERE id = v_target_user_id;

  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'user_id', user_id,
          'entitlement_type', entitlement_type,
          'resource_id', resource_id,
          'target_id', resource_id,
          'source_payment_id', source_payment_id,
          'status', status,
          'starts_at', starts_at,
          'expires_at', expires_at,
          'revoked_at', revoked_at,
          'revoked_reason', revoked_reason,
          'metadata', metadata,
          'created_at', created_at,
          'updated_at', updated_at
        )
        ORDER BY updated_at DESC
      ),
      '[]'::jsonb
    )
  INTO v_entitlements
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND (
      (entitlement_type IN ('subscription', 'trial') AND expires_at IS NOT NULL AND expires_at > now())
      OR (entitlement_type NOT IN ('subscription', 'trial') AND (expires_at IS NULL OR expires_at > now()))
    );

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_short_course_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type = 'short_course'
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > now());

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_material_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type IN ('paid_material', 'material')
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > now());

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_tuition_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type = 'tuition'
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > now());

  SELECT count(*)::integer
  INTO v_pending_payment_count
  FROM public.payments
  WHERE user_id = v_target_user_id
    AND (lower(COALESCE(status, '')) = 'pending' OR lower(COALESCE(verification_status, '')) = 'pending_verification')
    AND lower(COALESCE(status, '')) NOT IN ('approved', 'completed', 'rejected', 'refunded', 'cancelled', 'chargeback');

  IF v_profile_role = 'admin' THEN
    RETURN jsonb_build_object(
      'access_mode', 'full',
      'subscription_status', 'active',
      'subscription_expires_at', NULL,
      'active_short_course_ids', to_jsonb(v_active_short_course_ids),
      'active_material_ids', to_jsonb(v_active_material_ids),
      'active_tuition_ids', to_jsonb(v_active_tuition_ids),
      'pending_payment_count', v_pending_payment_count,
      'entitlements', v_entitlements
    );
  END IF;

  SELECT max(expires_at) INTO v_sub_end
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND entitlement_type = 'subscription'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > now();

  SELECT max(expires_at) INTO v_trial_end
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND entitlement_type = 'trial'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > now();

  IF v_sub_end IS NOT NULL THEN
    v_access_mode := 'full';
    v_subscription_status := 'active';
    v_effective_expires_at := v_sub_end;
  ELSIF v_trial_end IS NOT NULL THEN
    v_access_mode := 'full';
    v_subscription_status := 'trial';
    v_effective_expires_at := v_trial_end;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.user_entitlements
      WHERE user_id = v_target_user_id
        AND entitlement_type IN ('subscription', 'trial')
    ) INTO v_has_managed_sub_rows;

    SELECT EXISTS (
      SELECT 1 FROM public.user_entitlements
      WHERE user_id = v_target_user_id
        AND entitlement_type = 'subscription'
        AND status = 'revoked'
    ) INTO v_has_revoked_sub;

    SELECT EXISTS (
      SELECT 1 FROM public.user_entitlements
      WHERE user_id = v_target_user_id
        AND entitlement_type IN ('subscription', 'trial')
        AND (
          status = 'expired'
          OR (status = 'active' AND expires_at IS NOT NULL AND expires_at <= now())
        )
    ) INTO v_has_expired_sub;

    IF v_has_revoked_sub OR lower(v_profile_sub_status) = 'revoked' THEN
      v_access_mode := 'payments_only';
      v_subscription_status := 'revoked';
      v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
    ELSIF NOT v_has_managed_sub_rows THEN
      -- Check active row in public.subscriptions or active future dates on public.profiles
      IF EXISTS (
        SELECT 1 FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name = 'subscriptions'
      ) THEN
        SELECT max(expires_at) INTO v_legacy_sub_end
        FROM public.subscriptions
        WHERE user_id = v_target_user_id
          AND status = 'active'
          AND expires_at IS NOT NULL
          AND expires_at > now();
      END IF;

      IF v_legacy_sub_end IS NOT NULL THEN
        v_access_mode := 'full';
        v_subscription_status := 'active';
        v_effective_expires_at := v_legacy_sub_end;
      ELSIF v_profile_sub_end IS NOT NULL AND v_profile_sub_end > now() THEN
        v_access_mode := 'full';
        v_subscription_status := 'active';
        v_effective_expires_at := v_profile_sub_end;
      ELSIF v_profile_trial_end IS NOT NULL AND v_profile_trial_end > now() THEN
        v_access_mode := 'full';
        v_subscription_status := 'trial';
        v_effective_expires_at := v_profile_trial_end;
      ELSIF v_profile_sub_end IS NOT NULL OR v_profile_trial_end IS NOT NULL THEN
        v_access_mode := 'payments_only';
        v_subscription_status := 'expired';
        v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
      ELSIF lower(COALESCE(v_profile_tier, '')) IN ('tier_1', 'tier_2', 'tier_2_pro', 'monthly') THEN
        v_access_mode := 'payments_only';
        v_subscription_status := 'expired';
        v_effective_expires_at := NULL;
      ELSE
        v_access_mode := 'payments_only';
        v_subscription_status := 'none';
        v_effective_expires_at := NULL;
      END IF;
    ELSE
      v_access_mode := 'payments_only';
      v_subscription_status := CASE WHEN v_has_expired_sub THEN 'expired' ELSE 'none' END;
      v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'access_mode', v_access_mode,
    'subscription_status', v_subscription_status,
    'subscription_expires_at', v_effective_expires_at,
    'active_short_course_ids', to_jsonb(v_active_short_course_ids),
    'active_material_ids', to_jsonb(v_active_material_ids),
    'active_tuition_ids', to_jsonb(v_active_tuition_ids),
    'pending_payment_count', v_pending_payment_count,
    'entitlements', v_entitlements
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_user_access_state(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_user_access_state(uuid) TO authenticated, service_role;

COMMIT;
