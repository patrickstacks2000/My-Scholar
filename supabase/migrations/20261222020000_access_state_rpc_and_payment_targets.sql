-- Migration: get_user_access_state RPC, payment target linking columns,
-- short_course_enrollments pending_payment status, and Realtime publications.
-- Safe and idempotent to run in Supabase SQL Editor.

BEGIN;

-- 1. Add nullable target-linking columns on public.payments so every checkout
-- stays strictly locked to its intended course, enrollment, lecturer, or material.
ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS payment_type text,
  ADD COLUMN IF NOT EXISTS course_id text,
  ADD COLUMN IF NOT EXISTS enrollment_id text,
  ADD COLUMN IF NOT EXISTS lecturer_id text,
  ADD COLUMN IF NOT EXISTS resource_type text,
  ADD COLUMN IF NOT EXISTS resource_id text,
  ADD COLUMN IF NOT EXISTS target_title text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_payments_course_id
  ON public.payments (course_id)
  WHERE course_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_resource_id
  ON public.payments (resource_id)
  WHERE resource_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_enrollment_id
  ON public.payments (enrollment_id)
  WHERE enrollment_id IS NOT NULL;

-- 2. Permit 'pending_payment' status on short_course_enrollments when creating
-- an enrollment row prior to opening the payment checkout modal.
ALTER TABLE IF EXISTS public.short_course_enrollments
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS payment_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL;

ALTER TABLE IF EXISTS public.short_course_enrollments
  DROP CONSTRAINT IF EXISTS short_course_enrollments_status_check;

ALTER TABLE IF EXISTS public.short_course_enrollments
  ADD CONSTRAINT short_course_enrollments_status_check
  CHECK (status IN ('pending', 'pending_payment', 'active', 'completed', 'rejected', 'revoked'));

-- 3. Authoritative RPC: public.get_user_access_state
-- Enforces strict expiry on subscriptions/trials (status='active' AND expires_at > now()),
-- while keeping one-time purchases (short_course, paid_material/material, tuition, exam_unlock)
-- unlocked even after a subscription expires.
-- Admins always receive access_mode = 'full'.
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
  v_profile_sub_end timestamptz;
  v_profile_trial_end timestamptz;
  v_profile_tier text;
  v_profile_sub_status text := 'none';
  v_has_revoked_sub boolean := false;
  v_has_expired_sub boolean := false;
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

  -- Authenticated users may only inspect their own access state; service_role may inspect any user.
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

  -- Active one-time and time-limited entitlements from user_entitlements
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

  -- Admins always retain full access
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

  -- Check authoritative active subscription / trial entitlements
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

    v_access_mode := 'payments_only';
    IF v_has_expired_sub THEN
      v_subscription_status := 'expired';
      v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
    ELSIF v_has_revoked_sub OR lower(v_profile_sub_status) = 'revoked' THEN
      v_subscription_status := 'revoked';
      v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
    ELSIF lower(COALESCE(v_profile_tier, '')) IN ('tier_1', 'tier_2', 'tier_2_pro', 'monthly') THEN
      v_subscription_status := 'expired';
      v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
    ELSE
      v_subscription_status := 'none';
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

-- 4. Enable Realtime publications idempotently on payments & short_course_enrollments
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'payments'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.payments;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'short_course_enrollments'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.short_course_enrollments;
    END IF;
  END IF;
END;
$$;

COMMIT;
