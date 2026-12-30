-- Migration: Fix subscription expiry vs receipt mismatch, unify get_user_access_state
-- across user_entitlements + entitlement_ledger + subscriptions + verified payments + profiles,
-- harden approve_payment_and_grant_access routing for subscription, course, short_course,
-- paper, paid_material, tuition (lecturer meeting), and exam_unlock, and reconcile any
-- already-verified subscription receipts whose entitlements drifted out of sync.
-- Safe and idempotent to run manually in Supabase SQL Editor.

BEGIN;

-- ---------------------------------------------------------------------------
-- 0. Ensure required columns exist on public.payments (prevents 42703 when
--    earlier optional hardening migrations were skipped on a database)
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS is_refunded boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz,
  ADD COLUMN IF NOT EXISTS verification_status text,
  ADD COLUMN IF NOT EXISTS verified_by text,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS item_type text,
  ADD COLUMN IF NOT EXISTS item_key text,
  ADD COLUMN IF NOT EXISTS billing_mode text DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS periods integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS entitlement_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_category text,
  ADD COLUMN IF NOT EXISTS reference_code text,
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'user_entitlements'
      AND column_name = 'plan_code'
  ) THEN
    EXECUTE 'ALTER TABLE public.user_entitlements ALTER COLUMN plan_code DROP NOT NULL';
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 1. Reconcile active subscription state from all authoritative sources
--    without letting an older expired trial or earlier revoked row block a
--    newer verified active subscription.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refresh_user_subscription_status(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_sub_end timestamptz;
  v_ledger_end timestamptz;
  v_pay_end timestamptz;
  v_legacy_sub_end timestamptz;
  v_trial_end timestamptz;
  v_profile_sub_end timestamptz;
  v_profile_trial_end timestamptz;
  v_profile_sub_status text := 'none';
  v_latest_revoked_at timestamptz := NULL;
  v_has_sub_ent_row boolean := false;
  v_best_active_sub timestamptz := NULL;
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

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = p_user_id
      AND entitlement_type = 'subscription'
  ) INTO v_has_sub_ent_row;

  SELECT max(COALESCE(revoked_at, updated_at))
  INTO v_latest_revoked_at
  FROM public.user_entitlements
  WHERE user_id = p_user_id
    AND entitlement_type = 'subscription'
    AND status = 'revoked';

  -- Active subscription in user_entitlements
  SELECT max(expires_at) INTO v_sub_end
  FROM public.user_entitlements
  WHERE user_id = p_user_id
    AND entitlement_type = 'subscription'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > v_now;

  -- Active subscription in entitlement_ledger newer than any revocation
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'entitlement_ledger'
  ) THEN
    SELECT max(el.expires_at) INTO v_ledger_end
    FROM public.entitlement_ledger el
    WHERE el.user_id = p_user_id
      AND el.item_type = 'subscription'
      AND el.status = 'active'
      AND el.expires_at IS NOT NULL
      AND el.expires_at > v_now
      AND (
        v_latest_revoked_at IS NULL
        OR COALESCE(el.updated_at, el.starts_at) > v_latest_revoked_at
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.user_entitlements ue
        WHERE ue.source_payment_id = el.source_payment_id
          AND ue.status = 'revoked'
      );
  END IF;

  -- Verified non-refunded subscription payment with future entitlement_expires_at
  SELECT max(p.entitlement_expires_at) INTO v_pay_end
  FROM public.payments p
  WHERE p.user_id = p_user_id
    AND COALESCE(p.is_refunded, false) = false
    AND lower(COALESCE(p.status, '')) IN ('verified', 'approved', 'completed')
    AND lower(COALESCE(p.verification_status, '')) NOT IN ('rejected', 'refunded', 'cancelled', 'chargeback')
    AND (
      lower(COALESCE(p.item_type, '')) = 'subscription'
      OR lower(COALESCE(p.item_key, '')) LIKE 'subscription:%'
      OR lower(COALESCE(p.payment_category, '')) = 'subscription'
    )
    AND p.entitlement_expires_at IS NOT NULL
    AND p.entitlement_expires_at > v_now
    AND (
      v_latest_revoked_at IS NULL
      OR COALESCE(p.verified_at, p.reviewed_at, p.created_at) > v_latest_revoked_at
    )
    AND NOT EXISTS (
      SELECT 1 FROM public.user_entitlements ue
      WHERE ue.source_payment_id = p.id
        AND ue.status = 'revoked'
    );

  -- Active row in public.subscriptions newer than any revocation
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'subscriptions'
  ) THEN
    SELECT max(s.expires_at) INTO v_legacy_sub_end
    FROM public.subscriptions s
    WHERE s.user_id = p_user_id
      AND s.status = 'active'
      AND s.expires_at IS NOT NULL
      AND s.expires_at > v_now
      AND (
        v_latest_revoked_at IS NULL
        OR s.updated_at > v_latest_revoked_at
      );
  END IF;

  v_best_active_sub := GREATEST(v_sub_end, v_ledger_end, v_pay_end, v_legacy_sub_end);

  IF v_best_active_sub IS NOT NULL THEN
    UPDATE public.profiles
    SET subscription_status = 'active',
        subscription_tier = 'tier_2',
        subscription_ends_at = v_best_active_sub
    WHERE id = p_user_id
      AND role <> 'admin';
    RETURN 'active';
  END IF;

  -- Active trial in user_entitlements
  SELECT max(expires_at) INTO v_trial_end
  FROM public.user_entitlements
  WHERE user_id = p_user_id
    AND entitlement_type = 'trial'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > v_now;

  IF v_trial_end IS NOT NULL THEN
    UPDATE public.profiles
    SET subscription_status = 'trial',
        subscription_tier = 'trial',
        trial_ends_at = v_trial_end
    WHERE id = p_user_id
      AND role <> 'admin';
    RETURN 'trial';
  END IF;

  -- Mark overdue active subscription/trial rows expired
  UPDATE public.user_entitlements
  SET status = 'expired',
      updated_at = v_now
  WHERE user_id = p_user_id
    AND entitlement_type IN ('subscription', 'trial')
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at <= v_now;

  IF v_latest_revoked_at IS NOT NULL OR lower(v_profile_sub_status) = 'revoked' THEN
    v_next_status := 'revoked';
  ELSIF NOT v_has_sub_ent_row AND v_profile_sub_end IS NOT NULL AND v_profile_sub_end > v_now THEN
    v_next_status := 'active';
  ELSIF v_profile_trial_end IS NOT NULL AND v_profile_trial_end > v_now
        AND NOT EXISTS (
          SELECT 1 FROM public.user_entitlements
          WHERE user_id = p_user_id AND entitlement_type = 'trial'
        ) THEN
    v_next_status := 'trial';
  ELSIF v_has_sub_ent_row OR v_profile_sub_end IS NOT NULL OR v_profile_trial_end IS NOT NULL THEN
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

REVOKE ALL ON FUNCTION public.refresh_user_subscription_status(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_user_subscription_status(uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Authoritative public.get_user_access_state RPC
--    Never lets a stale/expired trial row block a verified future subscription.
--    Exposes subscription_source and active_course_ids for clear diagnostics.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_user_access_state(p_user_id uuid DEFAULT auth.uid())
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_caller_role text := current_setting('request.jwt.claim.role', true);
  v_uid uuid := auth.uid();
  v_target_user_id uuid := COALESCE(p_user_id, auth.uid());
  v_profile_role text := 'student';
  v_profile_tier text;
  v_profile_sub_status text := 'none';
  v_profile_sub_end timestamptz;
  v_profile_trial_end timestamptz;
  v_sub_end timestamptz;
  v_ledger_end timestamptz;
  v_pay_end timestamptz;
  v_legacy_sub_end timestamptz;
  v_trial_end timestamptz;
  v_latest_revoked_at timestamptz := NULL;
  v_has_sub_ent_row boolean := false;
  v_has_trial_ent_row boolean := false;
  v_access_mode text := 'payments_only';
  v_subscription_status text := 'none';
  v_subscription_source text := 'none';
  v_effective_expires_at timestamptz := NULL;
  v_active_course_ids text[] := ARRAY[]::text[];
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
      'subscription_source', 'none',
      'subscription_expires_at', NULL,
      'active_course_ids', '[]'::jsonb,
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

  SELECT COALESCE(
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
      (entitlement_type IN ('subscription', 'trial') AND expires_at IS NOT NULL AND expires_at > v_now)
      OR (entitlement_type NOT IN ('subscription', 'trial') AND (expires_at IS NULL OR expires_at > v_now))
    );

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_course_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type = 'course'
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > v_now);

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_short_course_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type = 'short_course'
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > v_now);

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_material_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type IN ('paid_material', 'material', 'paper')
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > v_now);

  SELECT COALESCE(array_agg(DISTINCT resource_id), ARRAY[]::text[])
  INTO v_active_tuition_ids
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND status = 'active'
    AND entitlement_type = 'tuition'
    AND resource_id <> ''
    AND (expires_at IS NULL OR expires_at > v_now);

  SELECT count(*)::integer
  INTO v_pending_payment_count
  FROM public.payments
  WHERE user_id = v_target_user_id
    AND (lower(COALESCE(status, '')) = 'pending' OR lower(COALESCE(verification_status, '')) = 'pending_verification')
    AND lower(COALESCE(status, '')) NOT IN ('approved', 'completed', 'verified', 'rejected', 'refunded', 'cancelled', 'chargeback');

  IF v_profile_role = 'admin' THEN
    RETURN jsonb_build_object(
      'access_mode', 'full',
      'subscription_status', 'active',
      'subscription_source', 'admin',
      'subscription_expires_at', NULL,
      'active_course_ids', to_jsonb(v_active_course_ids),
      'active_short_course_ids', to_jsonb(v_active_short_course_ids),
      'active_material_ids', to_jsonb(v_active_material_ids),
      'active_tuition_ids', to_jsonb(v_active_tuition_ids),
      'pending_payment_count', v_pending_payment_count,
      'entitlements', v_entitlements
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = v_target_user_id AND entitlement_type = 'subscription'
  ) INTO v_has_sub_ent_row;

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = v_target_user_id AND entitlement_type = 'trial'
  ) INTO v_has_trial_ent_row;

  SELECT max(COALESCE(revoked_at, updated_at))
  INTO v_latest_revoked_at
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND entitlement_type = 'subscription'
    AND status = 'revoked';

  SELECT max(expires_at) INTO v_sub_end
  FROM public.user_entitlements
  WHERE user_id = v_target_user_id
    AND entitlement_type = 'subscription'
    AND status = 'active'
    AND expires_at IS NOT NULL
    AND expires_at > v_now;

  IF v_sub_end IS NOT NULL THEN
    v_access_mode := 'full';
    v_subscription_status := 'active';
    v_subscription_source := 'entitlements';
    v_effective_expires_at := v_sub_end;
  ELSE
    -- Check entitlement_ledger
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'entitlement_ledger'
    ) THEN
      SELECT max(el.expires_at) INTO v_ledger_end
      FROM public.entitlement_ledger el
      WHERE el.user_id = v_target_user_id
        AND el.item_type = 'subscription'
        AND el.status = 'active'
        AND el.expires_at IS NOT NULL
        AND el.expires_at > v_now
        AND (
          v_latest_revoked_at IS NULL
          OR COALESCE(el.updated_at, el.starts_at) > v_latest_revoked_at
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.user_entitlements ue
          WHERE ue.source_payment_id = el.source_payment_id
            AND ue.status = 'revoked'
        );
    END IF;

    -- Check verified non-refunded subscription payments
    SELECT max(p.entitlement_expires_at) INTO v_pay_end
    FROM public.payments p
    WHERE p.user_id = v_target_user_id
      AND COALESCE(p.is_refunded, false) = false
      AND lower(COALESCE(p.status, '')) IN ('verified', 'approved', 'completed')
      AND lower(COALESCE(p.verification_status, '')) NOT IN ('rejected', 'refunded', 'cancelled', 'chargeback')
      AND (
        lower(COALESCE(p.item_type, '')) = 'subscription'
        OR lower(COALESCE(p.item_key, '')) LIKE 'subscription:%'
        OR lower(COALESCE(p.payment_category, '')) = 'subscription'
      )
      AND p.entitlement_expires_at IS NOT NULL
      AND p.entitlement_expires_at > v_now
      AND (
        v_latest_revoked_at IS NULL
        OR COALESCE(p.verified_at, p.reviewed_at, p.created_at) > v_latest_revoked_at
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.user_entitlements ue
        WHERE ue.source_payment_id = p.id
          AND ue.status = 'revoked'
      );

    -- Check public.subscriptions
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'subscriptions'
    ) THEN
      SELECT max(s.expires_at) INTO v_legacy_sub_end
      FROM public.subscriptions s
      WHERE s.user_id = v_target_user_id
        AND s.status = 'active'
        AND s.expires_at IS NOT NULL
        AND s.expires_at > v_now
        AND (
          v_latest_revoked_at IS NULL
          OR s.updated_at > v_latest_revoked_at
        );
    END IF;

    IF GREATEST(v_ledger_end, v_pay_end, v_legacy_sub_end) IS NOT NULL THEN
      v_access_mode := 'full';
      v_subscription_status := 'active';
      v_effective_expires_at := GREATEST(v_ledger_end, v_pay_end, v_legacy_sub_end);
      v_subscription_source := CASE
        WHEN v_ledger_end = v_effective_expires_at THEN 'ledger'
        WHEN v_pay_end = v_effective_expires_at THEN 'payments'
        ELSE 'subscriptions'
      END;
    ELSE
      SELECT max(expires_at) INTO v_trial_end
      FROM public.user_entitlements
      WHERE user_id = v_target_user_id
        AND entitlement_type = 'trial'
        AND status = 'active'
        AND expires_at IS NOT NULL
        AND expires_at > v_now;

      IF v_trial_end IS NOT NULL THEN
        v_access_mode := 'full';
        v_subscription_status := 'trial';
        v_subscription_source := 'entitlements';
        v_effective_expires_at := v_trial_end;
      ELSIF v_latest_revoked_at IS NOT NULL OR lower(v_profile_sub_status) = 'revoked' THEN
        v_access_mode := 'payments_only';
        v_subscription_status := 'revoked';
        v_subscription_source := 'entitlements';
        v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
      ELSIF NOT v_has_sub_ent_row AND v_profile_sub_end IS NOT NULL AND v_profile_sub_end > v_now THEN
        v_access_mode := 'full';
        v_subscription_status := 'active';
        v_subscription_source := 'profile';
        v_effective_expires_at := v_profile_sub_end;
      ELSIF NOT v_has_trial_ent_row AND v_profile_trial_end IS NOT NULL AND v_profile_trial_end > v_now THEN
        v_access_mode := 'full';
        v_subscription_status := 'trial';
        v_subscription_source := 'profile';
        v_effective_expires_at := v_profile_trial_end;
      ELSIF v_has_sub_ent_row OR v_has_trial_ent_row OR v_profile_sub_end IS NOT NULL OR v_profile_trial_end IS NOT NULL THEN
        v_access_mode := 'payments_only';
        v_subscription_status := 'expired';
        v_subscription_source := 'none';
        v_effective_expires_at := COALESCE(v_profile_sub_end, v_profile_trial_end);
      ELSIF lower(COALESCE(v_profile_tier, '')) IN ('tier_1', 'tier_2', 'tier_2_pro', 'monthly', 'subscription', 'subscription_30', 'subscription:30d') THEN
        v_access_mode := 'payments_only';
        v_subscription_status := 'expired';
        v_subscription_source := 'none';
        v_effective_expires_at := NULL;
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'access_mode', v_access_mode,
    'subscription_status', v_subscription_status,
    'subscription_source', v_subscription_source,
    'subscription_expires_at', v_effective_expires_at,
    'active_course_ids', to_jsonb(v_active_course_ids),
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

-- ---------------------------------------------------------------------------
-- 3. Strict, unambiguous approve_payment_and_grant_access RPC
--    - Never defaults unknown/ambiguous payment categories to 'subscription'
--    - Safely checks UUID syntax before casting to uuid
--    - Keeps paid_material and paper distinct
--    - Records tuition and exam_unlock in payments, user_entitlements, and entitlement_ledger
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.approve_payment_and_grant_access(
  p_payment_id uuid,
  p_admin_id text DEFAULT 'admin',
  p_days integer DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments%ROWTYPE;
  v_now timestamptz := now();
  v_admin text := COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin');
  v_item_type text;
  v_item_key text;
  v_plan text;
  v_category text;
  v_pay_type text;
  v_billing_mode text;
  v_periods integer;
  v_days integer;
  v_base_end timestamptz;
  v_ledger_end timestamptz;
  v_sub_table_end timestamptz;
  v_next_end timestamptz;
  v_amount numeric(10, 2);
  v_course_id text;
  v_short_course_id text;
  v_paper_id text;
  v_resource_id text;
  v_booking_id text;
  v_exam_id text;
  v_uuid_pattern text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found', p_payment_id USING ERRCODE = 'P0002';
  END IF;

  IF v_payment.user_id IS NULL THEN
    RAISE EXCEPTION 'Payment % has no user_id attached', p_payment_id USING ERRCODE = 'P0001';
  END IF;

  v_plan := lower(btrim(COALESCE(v_payment.plan, '')));
  v_category := lower(btrim(COALESCE(v_payment.payment_category, '')));
  v_pay_type := lower(btrim(COALESCE(v_payment.payment_type, '')));
  v_item_key := btrim(COALESCE(v_payment.item_key, ''));
  v_amount := GREATEST(COALESCE(v_payment.amount_zmw, 0), 0);
  v_billing_mode := CASE
    WHEN lower(btrim(COALESCE(v_payment.billing_mode, v_payment.metadata ->> 'billing_mode', 'standard'))) = 'advance'
      THEN 'advance'
    ELSE 'standard'
  END;
  v_periods := GREATEST(1, LEAST(24, COALESCE(v_payment.periods, 1)));

  v_item_type := lower(btrim(COALESCE(v_payment.item_type, '')));
  IF v_item_type = '' OR v_item_type = 'general' THEN
    IF lower(v_item_key) LIKE 'subscription:%' THEN
      v_item_type := 'subscription';
    ELSIF lower(v_item_key) LIKE 'course:%' THEN
      v_item_type := 'course';
    ELSIF lower(v_item_key) LIKE 'short_course:%' THEN
      v_item_type := 'short_course';
    ELSIF lower(v_item_key) LIKE 'paper:%' THEN
      v_item_type := 'paper';
    ELSIF lower(v_item_key) LIKE 'paid_material:%' THEN
      v_item_type := 'paid_material';
    ELSIF lower(v_item_key) LIKE 'tuition:%' OR lower(v_item_key) LIKE 'tuition_booking:%' THEN
      v_item_type := 'tuition';
    ELSIF lower(v_item_key) LIKE 'exam_unlock:%' THEN
      v_item_type := 'exam_unlock';
    ELSIF v_category IN ('subscription', 'course', 'short_course', 'paper', 'paid_material', 'tuition', 'exam_unlock') THEN
      v_item_type := v_category;
    ELSIF v_pay_type IN ('subscription', 'course', 'short_course', 'paper', 'paid_material', 'tuition', 'exam_unlock') THEN
      v_item_type := v_pay_type;
    ELSIF v_plan LIKE 'short_course:%' OR v_plan = 'short_course' THEN
      v_item_type := 'short_course';
    ELSIF v_plan LIKE 'course:%' OR v_plan = 'course' THEN
      v_item_type := 'course';
    ELSIF v_plan LIKE 'paper:%' OR v_plan = 'paper' THEN
      v_item_type := 'paper';
    ELSIF v_plan LIKE 'paid_material:%' OR v_plan IN ('paid_material', 'material', 'resource', 'past_paper', 'slide_deck') THEN
      v_item_type := 'paid_material';
    ELSIF v_plan LIKE 'tuition_booking:%' OR v_plan LIKE 'tuition:%' OR v_plan IN ('tuition', 'lecturer_tuition', 'tuition_booking') THEN
      v_item_type := 'tuition';
    ELSIF v_plan LIKE 'exam_unlock:%' OR v_plan IN ('exam_unlock', 'exam_pack') THEN
      v_item_type := 'exam_unlock';
    ELSIF v_plan LIKE 'subscription:%' OR v_plan IN ('subscription', 'subscription_30', 'monthly', 'quarterly', 'semester', 'annual', 'yearly', 'tier_1', 'tier_2', 'tier_2_pro', 'student', 'lecturer') THEN
      v_item_type := 'subscription';
    ELSE
      RAISE EXCEPTION 'Ambiguous payment item_type for payment %: specify subscription, course, short_course, paper, paid_material, tuition, or exam_unlock', p_payment_id
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF v_item_type = 'subscription' THEN
    v_days := GREATEST(1, COALESCE(
      NULLIF(p_days, 0),
      public.get_subscription_duration_days(
        CASE WHEN v_plan LIKE 'subscription:%' THEN substring(v_plan from 14) ELSE v_plan END
      ) * v_periods
    ));

    SELECT GREATEST(COALESCE(subscription_ends_at, v_now), v_now)
      INTO v_base_end
    FROM public.profiles
    WHERE id = v_payment.user_id;

    SELECT max(expires_at) INTO v_ledger_end
    FROM public.entitlement_ledger
    WHERE user_id = v_payment.user_id
      AND item_type = 'subscription'
      AND status = 'active'
      AND expires_at > v_now;

    SELECT max(expires_at) INTO v_sub_table_end
    FROM public.subscriptions
    WHERE user_id = v_payment.user_id
      AND status = 'active'
      AND expires_at > v_now;

    v_next_end := GREATEST(COALESCE(v_base_end, v_now), COALESCE(v_ledger_end, v_now), COALESCE(v_sub_table_end, v_now), v_now)
      + make_interval(days => v_days);
    v_item_key := CASE
      WHEN lower(v_item_key) LIKE 'subscription:%' THEN v_item_key
      ELSE 'subscription:30d'
    END;

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = 'subscription',
      item_key = v_item_key,
      entitlement_expires_at = v_next_end,
      verified_by = v_admin,
      verified_at = v_now,
      reviewed_by = v_admin,
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

    UPDATE public.profiles
    SET
      subscription_tier = 'tier_2',
      subscription_status = 'active',
      subscription_ends_at = v_next_end
    WHERE id = v_payment.user_id;

    INSERT INTO public.subscriptions (user_id, plan, status, amount_zmw, started_at, expires_at, updated_at)
    VALUES (
      v_payment.user_id,
      COALESCE(NULLIF(v_plan, ''), 'subscription_30'),
      'active',
      CASE WHEN v_amount > 0 THEN v_amount ELSE 30 END,
      v_now,
      v_next_end,
      v_now
    )
    ON CONFLICT (user_id) DO UPDATE SET
      plan = EXCLUDED.plan,
      status = 'active',
      amount_zmw = EXCLUDED.amount_zmw,
      expires_at = EXCLUDED.expires_at,
      updated_at = v_now;

    UPDATE public.user_entitlements
    SET status = 'active',
        expires_at = GREATEST(COALESCE(expires_at, v_next_end), v_next_end),
        revoked_at = NULL,
        revoked_reason = NULL,
        metadata = jsonb_build_object('plan', v_plan, 'item_key', v_item_key, 'days', v_days, 'amount_zmw', v_amount, 'billing_mode', v_billing_mode, 'periods', v_periods),
        updated_at = v_now
    WHERE source_payment_id = p_payment_id;

    IF NOT FOUND THEN
      INSERT INTO public.user_entitlements (
        user_id, entitlement_type, resource_id, target_id, source_payment_id,
        status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
      )
      VALUES (
        v_payment.user_id, 'subscription', 'monthly', 'monthly', p_payment_id,
        'active', v_now, v_next_end, NULL, NULL,
        jsonb_build_object('plan', v_plan, 'item_key', v_item_key, 'days', v_days, 'amount_zmw', v_amount, 'billing_mode', v_billing_mode, 'periods', v_periods),
        v_now
      )
      ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id,
        status = 'active',
        expires_at = EXCLUDED.expires_at,
        revoked_at = NULL,
        revoked_reason = NULL,
        metadata = EXCLUDED.metadata,
        updated_at = v_now;
    END IF;

    UPDATE public.user_entitlements
    SET status = 'active',
        expires_at = GREATEST(COALESCE(expires_at, v_next_end), v_next_end),
        revoked_at = NULL,
        revoked_reason = NULL,
        updated_at = v_now
    WHERE user_id = v_payment.user_id
      AND entitlement_type = 'subscription'
      AND resource_id = 'monthly';

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'subscription', v_item_key, v_billing_mode, v_periods, p_payment_id, 'active', v_now, v_next_end, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      billing_mode = EXCLUDED.billing_mode,
      periods = EXCLUDED.periods,
      expires_at = EXCLUDED.expires_at,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'subscription',
      'item_key', v_item_key,
      'days', v_days,
      'expires_at', v_next_end,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_item_type = 'course' THEN
    v_course_id := COALESCE(
      NULLIF(btrim(v_payment.course_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'course_id'), ''),
      CASE WHEN v_plan LIKE 'course:%' THEN NULLIF(btrim(substring(v_plan from 8)), '') END
    );
    IF v_course_id IS NULL THEN
      RAISE EXCEPTION 'Missing course_id for course payment %', p_payment_id USING ERRCODE = 'P0001';
    END IF;
    v_item_key := 'course:' || v_course_id;

    UPDATE public.payments
    SET status = 'verified', verification_status = 'verified',
        item_type = 'course', item_key = v_item_key,
        verified_by = v_admin, verified_at = v_now, reviewed_by = v_admin, reviewed_at = v_now, updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'course', v_course_id, v_course_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', v_admin), v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, status = 'active',
      revoked_at = NULL, revoked_reason = NULL, metadata = EXCLUDED.metadata, updated_at = v_now;

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, course_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'course', v_item_key,
      CASE WHEN v_course_id ~* v_uuid_pattern THEN v_course_id::uuid ELSE NULL END,
      v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, updated_at = v_now;

    RETURN jsonb_build_object('ok', true, 'grant_type', 'course', 'item_key', v_item_key, 'course_id', v_course_id, 'payment_id', p_payment_id);
  END IF;

  IF v_item_type = 'short_course' THEN
    v_short_course_id := COALESCE(
      NULLIF(btrim(v_payment.short_course_id::text), ''),
      NULLIF(btrim(v_payment.course_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'short_course_id'), ''),
      NULLIF(btrim(v_payment.metadata ->> 'course_id'), ''),
      CASE WHEN v_plan LIKE 'short_course:%' THEN NULLIF(btrim(substring(v_plan from 14)), '') END
    );
    IF v_short_course_id IS NULL THEN
      RAISE EXCEPTION 'Missing short_course_id for short_course payment %', p_payment_id USING ERRCODE = 'P0001';
    END IF;
    v_item_key := 'short_course:' || v_short_course_id;

    UPDATE public.payments
    SET status = 'verified', verification_status = 'verified',
        item_type = 'short_course', item_key = v_item_key,
        verified_by = v_admin, verified_at = v_now, reviewed_by = v_admin, reviewed_at = v_now, updated_at = v_now
    WHERE id = p_payment_id;

    IF v_short_course_id ~* v_uuid_pattern THEN
      INSERT INTO public.short_course_enrollments (
        user_id, course_id, amount_paid_zmw, completed_modules, status, payment_verified, payment_id
      )
      VALUES (
        v_payment.user_id, v_short_course_id::uuid,
        CASE WHEN v_amount > 0 THEN v_amount ELSE 45 END,
        '[]'::jsonb, 'active', true, p_payment_id
      )
      ON CONFLICT (user_id, course_id) DO UPDATE SET
        amount_paid_zmw = GREATEST(public.short_course_enrollments.amount_paid_zmw, EXCLUDED.amount_paid_zmw),
        status = 'active', payment_verified = true, payment_id = p_payment_id;
    END IF;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'short_course', v_short_course_id, v_short_course_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', v_admin), v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, status = 'active',
      revoked_at = NULL, revoked_reason = NULL, metadata = EXCLUDED.metadata, updated_at = v_now;

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, short_course_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'short_course', v_item_key,
      CASE WHEN v_short_course_id ~* v_uuid_pattern THEN v_short_course_id::uuid ELSE NULL END,
      v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, updated_at = v_now;

    RETURN jsonb_build_object('ok', true, 'grant_type', 'short_course', 'item_key', v_item_key, 'short_course_id', v_short_course_id, 'payment_id', p_payment_id);
  END IF;

  IF v_item_type IN ('paper', 'paid_material') THEN
    v_resource_id := COALESCE(
      NULLIF(btrim(v_payment.paper_id::text), ''),
      NULLIF(btrim(v_payment.resource_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'paper_id'), ''),
      NULLIF(btrim(v_payment.metadata ->> 'resource_id'), ''),
      CASE
        WHEN v_plan LIKE 'paper:%' THEN NULLIF(btrim(substring(v_plan from 7)), '')
        WHEN v_plan LIKE 'paid_material:%' THEN NULLIF(btrim(substring(v_plan from 15)), '')
      END
    );
    IF v_resource_id IS NULL THEN
      RAISE EXCEPTION 'Missing paper_id / resource_id for % payment %', v_item_type, p_payment_id USING ERRCODE = 'P0001';
    END IF;
    v_paper_id := v_resource_id;
    v_item_key := v_item_type || ':' || v_resource_id;

    UPDATE public.payments
    SET status = 'verified', verification_status = 'verified',
        item_type = v_item_type, item_key = v_item_key,
        verified_by = v_admin, verified_at = v_now, reviewed_by = v_admin, reviewed_at = v_now, updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.paid_material_unlocks (
      user_id, resource_id, payment_id, verified, verified_by, verified_at, updated_at
    )
    VALUES (v_payment.user_id, v_resource_id, p_payment_id, true, v_admin, v_now, v_now)
    ON CONFLICT (user_id, resource_id) DO UPDATE SET
      payment_id = EXCLUDED.payment_id, verified = true,
      verified_by = EXCLUDED.verified_by, verified_at = EXCLUDED.verified_at, updated_at = v_now;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'paid_material', v_resource_id, v_resource_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('item_type', v_item_type, 'amount_zmw', v_amount, 'verified_by', v_admin), v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, status = 'active',
      revoked_at = NULL, revoked_reason = NULL, metadata = EXCLUDED.metadata, updated_at = v_now;

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, paper_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'paper', v_item_key,
      CASE WHEN v_paper_id ~* v_uuid_pattern THEN v_paper_id::uuid ELSE NULL END,
      v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, updated_at = v_now;

    RETURN jsonb_build_object('ok', true, 'grant_type', v_item_type, 'item_key', v_item_key, 'paper_id', v_paper_id, 'resource_id', v_resource_id, 'payment_id', p_payment_id);
  END IF;

  IF v_item_type = 'tuition' THEN
    v_booking_id := COALESCE(
      NULLIF(btrim(v_payment.metadata ->> 'booking_id'), ''),
      CASE WHEN v_plan LIKE 'tuition_booking:%' THEN split_part(substring(v_plan from 17), ':', 1) END,
      CASE WHEN lower(v_item_key) LIKE 'tuition:%' THEN NULLIF(btrim(substring(v_item_key from 9)), '') END
    );
    IF v_booking_id IS NULL THEN
      RAISE EXCEPTION 'Missing booking_id for tuition / lecturer meeting payment %', p_payment_id USING ERRCODE = 'P0001';
    END IF;
    v_item_key := 'tuition:' || v_booking_id;

    UPDATE public.payments
    SET status = 'verified', verification_status = 'verified',
        item_type = 'tuition', item_key = v_item_key,
        verified_by = v_admin, verified_at = v_now, reviewed_by = v_admin, reviewed_at = v_now, updated_at = v_now
    WHERE id = p_payment_id;

    UPDATE public.tuition_bookings
    SET status = 'paid_awaiting_lecturer',
        payment_status = 'paid',
        amount_zmw = COALESCE(amount_zmw, NULLIF(v_amount, 0)),
        updated_at = v_now
    WHERE id::text = v_booking_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'tuition', v_booking_id, v_booking_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', v_admin), v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, status = 'active',
      revoked_at = NULL, revoked_reason = NULL, metadata = EXCLUDED.metadata, updated_at = v_now;

    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'entitlement_ledger'
    ) THEN
      INSERT INTO public.entitlement_ledger (
        user_id, item_type, item_key, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
      )
      VALUES (
        v_payment.user_id, 'tuition', v_item_key, v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
      )
      ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id, updated_at = v_now;
    END IF;

    RETURN jsonb_build_object('ok', true, 'grant_type', 'tuition', 'item_key', v_item_key, 'booking_id', v_booking_id, 'payment_id', p_payment_id);
  END IF;

  IF v_item_type = 'exam_unlock' THEN
    v_exam_id := COALESCE(
      NULLIF(btrim(v_payment.metadata ->> 'exam_id'), ''),
      CASE WHEN v_plan LIKE 'exam_unlock:%' THEN NULLIF(btrim(substring(v_plan from 13)), '') END,
      CASE WHEN lower(v_item_key) LIKE 'exam_unlock:%' THEN NULLIF(btrim(substring(v_item_key from 13)), '') END,
      p_payment_id::text
    );
    v_item_key := 'exam_unlock:' || v_exam_id;

    UPDATE public.payments
    SET status = 'verified', verification_status = 'verified',
        item_type = 'exam_unlock', item_key = v_item_key,
        verified_by = v_admin, verified_at = v_now, reviewed_by = v_admin, reviewed_at = v_now, updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'exam_unlock', v_exam_id, v_exam_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', v_admin), v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id, status = 'active',
      revoked_at = NULL, revoked_reason = NULL, metadata = EXCLUDED.metadata, updated_at = v_now;

    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'entitlement_ledger'
    ) THEN
      INSERT INTO public.entitlement_ledger (
        user_id, item_type, item_key, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
      )
      VALUES (
        v_payment.user_id, 'exam_unlock', v_item_key, v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
      )
      ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id, updated_at = v_now;
    END IF;

    RETURN jsonb_build_object('ok', true, 'grant_type', 'exam_unlock', 'item_key', v_item_key, 'exam_id', v_exam_id, 'payment_id', p_payment_id);
  END IF;

  RAISE EXCEPTION 'Unsupported payment item_type "%" for payment %', v_item_type, p_payment_id USING ERRCODE = 'P0001';
END;
$$;

REVOKE ALL ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) TO service_role;

-- ---------------------------------------------------------------------------
-- 4. One-time idempotent reconciliation for verified future subscription receipts
--    Fixes any existing user whose receipt shows active (e.g. Jan 2027) while
--    profiles / subscriptions / user_entitlements drifted out of sync.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    WITH candidates AS (
      SELECT
        p.id AS payment_id,
        p.user_id,
        COALESCE(NULLIF(btrim(p.item_key), ''), 'subscription:30d') AS item_key,
        COALESCE(NULLIF(btrim(p.plan), ''), 'subscription_30') AS plan,
        GREATEST(COALESCE(p.amount_zmw, 30), 0) AS amount_zmw,
        GREATEST(1, LEAST(24, COALESCE(p.periods, 1))) AS periods,
        COALESCE(
          p.entitlement_expires_at,
          NULLIF(p.metadata ->> 'entitlement_expires_at', '')::timestamptz,
          CASE
            WHEN pr.subscription_ends_at > now()
              AND lower(COALESCE(pr.subscription_status, '')) <> 'revoked'
            THEN pr.subscription_ends_at
            ELSE NULL
          END,
          COALESCE(p.verified_at, p.reviewed_at, p.created_at) + make_interval(days => 30 * GREATEST(1, LEAST(24, COALESCE(p.periods, 1))))
        ) AS effective_expires_at
      FROM public.payments p
      LEFT JOIN public.profiles pr ON pr.id = p.user_id
      WHERE p.user_id IS NOT NULL
        AND COALESCE(p.is_refunded, false) = false
        AND lower(COALESCE(p.status, '')) IN ('verified', 'approved', 'completed')
        AND lower(COALESCE(p.verification_status, '')) NOT IN ('rejected', 'refunded', 'cancelled', 'chargeback')
        AND (
          lower(COALESCE(p.item_type, '')) = 'subscription'
          OR lower(COALESCE(p.item_key, '')) LIKE 'subscription:%'
          OR lower(COALESCE(p.payment_category, '')) = 'subscription'
          OR lower(COALESCE(p.plan, '')) IN ('subscription', 'subscription_30', 'monthly', 'tier_1', 'tier_2', 'tier_2_pro')
        )
        AND NOT EXISTS (
          SELECT 1 FROM public.user_entitlements ue
          WHERE ue.status = 'revoked'
            AND (
              ue.source_payment_id = p.id
              OR (
                ue.user_id = p.user_id
                AND ue.entitlement_type = 'subscription'
                AND COALESCE(ue.revoked_at, ue.updated_at) >= COALESCE(p.verified_at, p.reviewed_at, p.created_at)
              )
            )
        )
    )
    SELECT DISTINCT ON (user_id)
      payment_id,
      user_id,
      item_key,
      plan,
      amount_zmw,
      effective_expires_at AS entitlement_expires_at
    FROM candidates
    WHERE effective_expires_at IS NOT NULL
      AND effective_expires_at > now()
    ORDER BY user_id, effective_expires_at DESC
  LOOP
    UPDATE public.payments
    SET entitlement_expires_at = COALESCE(entitlement_expires_at, r.entitlement_expires_at),
        item_type = COALESCE(NULLIF(btrim(item_type), ''), 'subscription'),
        item_key = COALESCE(NULLIF(btrim(item_key), ''), r.item_key)
    WHERE id = r.payment_id;

    UPDATE public.profiles
    SET subscription_tier = 'tier_2',
        subscription_status = 'active',
        subscription_ends_at = GREATEST(COALESCE(subscription_ends_at, r.entitlement_expires_at), r.entitlement_expires_at)
    WHERE id = r.user_id
      AND role <> 'admin';

    UPDATE public.user_entitlements
    SET status = 'active',
        expires_at = GREATEST(COALESCE(expires_at, r.entitlement_expires_at), r.entitlement_expires_at),
        revoked_at = NULL,
        revoked_reason = NULL,
        updated_at = now()
    WHERE source_payment_id = r.payment_id;

    IF NOT FOUND THEN
      INSERT INTO public.user_entitlements (
        user_id, entitlement_type, resource_id, target_id, source_payment_id,
        status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
      )
      VALUES (
        r.user_id, 'subscription', 'monthly', 'monthly', r.payment_id,
        'active', now(), r.entitlement_expires_at, NULL, NULL,
        jsonb_build_object('reconciled_from_payment', r.payment_id, 'item_key', r.item_key),
        now()
      )
      ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id,
        status = 'active',
        expires_at = GREATEST(COALESCE(public.user_entitlements.expires_at, EXCLUDED.expires_at), EXCLUDED.expires_at),
        revoked_at = NULL,
        revoked_reason = NULL,
        updated_at = now()
      WHERE public.user_entitlements.status <> 'active'
         OR public.user_entitlements.expires_at IS NULL
         OR public.user_entitlements.expires_at < EXCLUDED.expires_at;
    END IF;

    UPDATE public.user_entitlements
    SET status = 'active',
        expires_at = GREATEST(COALESCE(expires_at, r.entitlement_expires_at), r.entitlement_expires_at),
        revoked_at = NULL,
        revoked_reason = NULL,
        updated_at = now()
    WHERE user_id = r.user_id
      AND entitlement_type = 'subscription'
      AND resource_id = 'monthly';

    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'entitlement_ledger'
        AND column_name = 'source_payment_id'
    ) THEN
      UPDATE public.entitlement_ledger
      SET status = 'active',
          expires_at = GREATEST(COALESCE(expires_at, r.entitlement_expires_at), r.entitlement_expires_at),
          updated_at = now()
      WHERE source_payment_id = r.payment_id;

      IF NOT FOUND THEN
        UPDATE public.entitlement_ledger
        SET source_payment_id = r.payment_id,
            status = 'active',
            expires_at = GREATEST(COALESCE(expires_at, r.entitlement_expires_at), r.entitlement_expires_at),
            updated_at = now()
        WHERE user_id = r.user_id
          AND item_key = r.item_key;

        IF NOT FOUND THEN
          INSERT INTO public.entitlement_ledger (
            user_id, item_type, item_key, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
          )
          VALUES (
            r.user_id, 'subscription', r.item_key, 'standard', 1, r.payment_id, 'active', now(), r.entitlement_expires_at, now()
          );
        END IF;
      END IF;
    END IF;

    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'subscriptions'
    ) THEN
      INSERT INTO public.subscriptions (user_id, plan, status, amount_zmw, started_at, expires_at, updated_at)
      VALUES (r.user_id, r.plan, 'active', CASE WHEN r.amount_zmw > 0 THEN r.amount_zmw ELSE 30 END, now(), r.entitlement_expires_at, now())
      ON CONFLICT (user_id) DO UPDATE SET
        status = 'active',
        expires_at = GREATEST(COALESCE(public.subscriptions.expires_at, EXCLUDED.expires_at), EXCLUDED.expires_at),
        updated_at = now();
    END IF;
  END LOOP;
END;
$$;

COMMIT;
