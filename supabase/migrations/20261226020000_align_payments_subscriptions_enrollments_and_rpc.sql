-- =============================================================================
-- My Scholar: Align subscriptions, user_entitlements, short_course_enrollments,
-- tuition_bookings, and paid_material_unlocks + atomic payment approval/revocation RPCs.
-- Safe, idempotent migration (can be re-run without losing existing data).
-- =============================================================================

-- 1. public.subscriptions
ALTER TABLE IF EXISTS public.subscriptions
  ADD COLUMN IF NOT EXISTS amount_zmw numeric(10, 2) NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS started_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Deduplicate legacy subscription rows per user (keep active/latest expiry)
DELETE FROM public.subscriptions a
USING (
  SELECT
    ctid,
    row_number() OVER (
      PARTITION BY user_id
      ORDER BY
        CASE WHEN status = 'active' THEN 0 ELSE 1 END,
        expires_at DESC NULLS FIRST,
        updated_at DESC NULLS LAST,
        ctid DESC
    ) AS rn
  FROM public.subscriptions
) d
WHERE a.ctid = d.ctid AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_user_id_unique
  ON public.subscriptions (user_id);

-- 2. public.user_entitlements (align target_id + resource_id, revocation, metadata)
ALTER TABLE IF EXISTS public.user_entitlements
  ADD COLUMN IF NOT EXISTS resource_id text,
  ADD COLUMN IF NOT EXISTS revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_reason text,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'user_entitlements' AND column_name = 'target_id'
  ) THEN
    UPDATE public.user_entitlements
    SET resource_id = target_id
    WHERE resource_id IS NULL AND target_id IS NOT NULL;
  END IF;
END $$;

UPDATE public.user_entitlements
SET resource_id = CASE
  WHEN entitlement_type = 'subscription' THEN 'monthly'
  WHEN entitlement_type = 'trial' THEN 'default'
  ELSE ''
END
WHERE resource_id IS NULL;

-- Deduplicate legacy entitlement rows (keep active / latest expiry / newest row)
DELETE FROM public.user_entitlements a
USING (
  SELECT
    ctid,
    row_number() OVER (
      PARTITION BY user_id, entitlement_type, resource_id
      ORDER BY
        CASE WHEN status = 'active' THEN 0 ELSE 1 END,
        expires_at DESC NULLS FIRST,
        updated_at DESC NULLS LAST,
        ctid DESC
    ) AS rn
  FROM public.user_entitlements
) d
WHERE a.ctid = d.ctid AND d.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_entitlements_user_type_resource
  ON public.user_entitlements (user_id, entitlement_type, resource_id);

CREATE INDEX IF NOT EXISTS idx_user_entitlements_source_payment
  ON public.user_entitlements (source_payment_id)
  WHERE source_payment_id IS NOT NULL;

-- 3. public.short_course_enrollments
ALTER TABLE IF EXISTS public.short_course_enrollments
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS payment_verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS payment_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'short_course_enrollments_status_check'
      AND conrelid = 'public.short_course_enrollments'::regclass
  ) THEN
    ALTER TABLE public.short_course_enrollments
      ADD CONSTRAINT short_course_enrollments_status_check
      CHECK (status IN ('pending', 'pending_payment', 'active', 'completed', 'rejected', 'revoked'));
  END IF;
END $$;

-- Backfill legacy rows with positive amount paid as verified active enrollments
UPDATE public.short_course_enrollments
SET payment_verified = true
WHERE payment_verified = false
  AND COALESCE(amount_paid_zmw, 0) > 0
  AND status IN ('active', 'completed');

CREATE INDEX IF NOT EXISTS idx_short_course_enrollments_payment_id
  ON public.short_course_enrollments (payment_id)
  WHERE payment_id IS NOT NULL;

-- 4. public.tuition_bookings
ALTER TABLE IF EXISTS public.tuition_bookings
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS amount_zmw numeric(10, 2);

-- 5. public.paid_material_unlocks
CREATE TABLE IF NOT EXISTS public.paid_material_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  resource_id text NOT NULL,
  payment_id uuid,
  verified boolean NOT NULL DEFAULT false,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, resource_id)
);

ALTER TABLE public.paid_material_unlocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "paid_material_unlocks_select_own" ON public.paid_material_unlocks;
CREATE POLICY "paid_material_unlocks_select_own" ON public.paid_material_unlocks
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- 6. Atomic helper: resolve subscription duration from plan literal
CREATE OR REPLACE FUNCTION public.get_subscription_duration_days(p_plan text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE lower(btrim(COALESCE(p_plan, '')))
    WHEN 'annual' THEN 365
    WHEN 'lecturer_annual' THEN 365
    WHEN 'student_annual' THEN 365
    WHEN 'yearly' THEN 365
    WHEN 'semester' THEN 150
    WHEN 'student_semester' THEN 150
    WHEN 'quarterly' THEN 90
    ELSE 30
  END;
$$;

-- 7. Atomic payment verification + entitlement/subscription/enrollment grant RPC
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
  v_plan text;
  v_category text;
  v_pay_type text;
  v_kind text;
  v_days integer;
  v_base_end timestamptz;
  v_next_end timestamptz;
  v_amount numeric(10, 2);
  v_course_id text;
  v_resource_id text;
  v_booking_id text;
  v_is_subscription boolean;
  v_is_short_course boolean;
  v_is_paid_material boolean;
  v_is_tuition boolean;
  v_is_exam_unlock boolean;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found', p_payment_id USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.payments
  SET
    status = 'verified',
    verification_status = 'verified',
    verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
    verified_at = v_now,
    reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
    reviewed_at = v_now,
    updated_at = v_now
  WHERE id = p_payment_id
  RETURNING * INTO v_payment;

  v_plan := lower(btrim(COALESCE(v_payment.plan, '')));
  v_category := lower(btrim(COALESCE(v_payment.payment_category, '')));
  v_pay_type := lower(btrim(COALESCE(v_payment.payment_type, '')));
  v_kind := lower(btrim(COALESCE(v_payment.payment_kind, '')));
  v_amount := GREATEST(COALESCE(v_payment.amount_zmw, 0), 0);

  v_is_subscription := (
    v_category = 'subscription'
    OR v_pay_type = 'subscription'
    OR v_kind = 'subscription'
    OR v_plan IN (
      'student', 'lecturer', 'lecturer_monthly', 'lecturer_annual',
      'subscription', 'subscription_30', 'monthly', 'quarterly',
      'semester', 'annual', 'yearly', 'tier_1', 'tier_2', 'tier_2_pro'
    )
    OR v_plan LIKE 'subscription:%'
  );

  v_is_short_course := (
    v_category = 'short_course'
    OR v_pay_type = 'short_course'
    OR v_kind = 'short_course'
    OR v_plan IN ('short_course', 'course')
    OR v_plan LIKE 'short_course:%'
  );

  v_is_paid_material := (
    v_category = 'paid_material'
    OR v_pay_type = 'paid_material'
    OR v_kind = 'resource'
    OR v_plan IN ('paid_material', 'material', 'resource', 'past_paper', 'slide_deck')
    OR v_plan LIKE 'paid_material:%'
  );

  v_is_tuition := (
    v_category = 'tuition'
    OR v_pay_type = 'tuition'
    OR v_kind = 'tuition'
    OR v_plan IN ('tuition', 'lecturer_tuition', 'tuition_booking')
    OR v_plan LIKE 'tuition_booking:%'
  );

  v_is_exam_unlock := (
    v_category = 'exam_unlock'
    OR v_pay_type = 'exam_unlock'
    OR v_plan IN ('exam_unlock', 'exam_pack')
    OR v_plan LIKE 'exam_unlock:%'
  );

  IF v_is_subscription AND v_payment.user_id IS NOT NULL THEN
    v_days := COALESCE(
      NULLIF(p_days, 0),
      public.get_subscription_duration_days(
        CASE WHEN v_plan LIKE 'subscription:%' THEN substring(v_plan from 14) ELSE v_plan END
      )
    );
    v_days := GREATEST(v_days, 1);

    SELECT GREATEST(COALESCE(subscription_ends_at, v_now), v_now)
      INTO v_base_end
    FROM public.profiles
    WHERE id = v_payment.user_id;

    v_next_end := COALESCE(v_base_end, v_now) + make_interval(days => v_days);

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

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'subscription', 'monthly', 'monthly', p_payment_id,
      'active', v_now, v_next_end, NULL, NULL,
      jsonb_build_object('plan', v_plan, 'days', v_days, 'amount_zmw', v_amount, 'verified_by', p_admin_id),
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

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'subscription',
      'days', v_days,
      'expires_at', v_next_end,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_is_short_course AND v_payment.user_id IS NOT NULL THEN
    v_course_id := COALESCE(
      NULLIF(btrim(v_payment.course_id::text), ''),
      NULLIF(btrim(v_payment.short_course_id::text), ''),
      NULLIF(btrim(v_payment.metadata->>'course_id'), ''),
      CASE WHEN v_plan LIKE 'short_course:%' THEN NULLIF(btrim(substring(v_plan from 14)), '') END
    );

    IF v_course_id IS NULL THEN
      RAISE EXCEPTION 'Missing course_id for short_course payment %', p_payment_id;
    END IF;

    INSERT INTO public.short_course_enrollments (
      user_id, course_id, amount_paid_zmw, completed_modules, status, payment_verified, payment_id
    )
    VALUES (
      v_payment.user_id, v_course_id::uuid,
      CASE WHEN v_amount > 0 THEN v_amount ELSE 45 END,
      '[]'::jsonb, 'active', true, p_payment_id
    )
    ON CONFLICT (user_id, course_id) DO UPDATE SET
      amount_paid_zmw = GREATEST(public.short_course_enrollments.amount_paid_zmw, EXCLUDED.amount_paid_zmw),
      status = 'active',
      payment_verified = true,
      payment_id = p_payment_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'short_course', v_course_id, v_course_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', p_admin_id),
      v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      status = 'active',
      revoked_at = NULL,
      revoked_reason = NULL,
      metadata = EXCLUDED.metadata,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'short_course',
      'course_id', v_course_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_is_paid_material AND v_payment.user_id IS NOT NULL THEN
    v_resource_id := COALESCE(
      NULLIF(btrim(v_payment.resource_id::text), ''),
      NULLIF(btrim(v_payment.metadata->>'resource_id'), ''),
      CASE WHEN v_plan LIKE 'paid_material:%' THEN NULLIF(btrim(substring(v_plan from 15)), '') END
    );

    IF v_resource_id IS NOT NULL THEN
      INSERT INTO public.paid_material_unlocks (
        user_id, resource_id, payment_id, verified, verified_by, verified_at, updated_at
      )
      VALUES (v_payment.user_id, v_resource_id, p_payment_id, true, p_admin_id, v_now, v_now)
      ON CONFLICT (user_id, resource_id) DO UPDATE SET
        payment_id = EXCLUDED.payment_id,
        verified = true,
        verified_by = EXCLUDED.verified_by,
        verified_at = EXCLUDED.verified_at,
        updated_at = v_now;

      INSERT INTO public.user_entitlements (
        user_id, entitlement_type, resource_id, target_id, source_payment_id,
        status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
      )
      VALUES (
        v_payment.user_id, 'paid_material', v_resource_id, v_resource_id, p_payment_id,
        'active', v_now, NULL, NULL, NULL,
        jsonb_build_object('amount_zmw', v_amount, 'verified_by', p_admin_id),
        v_now
      )
      ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id,
        status = 'active',
        revoked_at = NULL,
        revoked_reason = NULL,
        metadata = EXCLUDED.metadata,
        updated_at = v_now;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'paid_material',
      'resource_id', v_resource_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_is_tuition AND v_payment.user_id IS NOT NULL THEN
    v_booking_id := COALESCE(
      NULLIF(btrim(v_payment.metadata->>'booking_id'), ''),
      CASE WHEN v_plan LIKE 'tuition_booking:%' THEN split_part(substring(v_plan from 17), ':', 1) END
    );

    IF v_booking_id IS NOT NULL THEN
      UPDATE public.tuition_bookings
      SET
        status = 'paid_awaiting_lecturer',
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
        jsonb_build_object('amount_zmw', v_amount, 'verified_by', p_admin_id),
        v_now
      )
      ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
        source_payment_id = EXCLUDED.source_payment_id,
        status = 'active',
        revoked_at = NULL,
        revoked_reason = NULL,
        metadata = EXCLUDED.metadata,
        updated_at = v_now;
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'tuition',
      'booking_id', v_booking_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_is_exam_unlock AND v_payment.user_id IS NOT NULL THEN
    v_resource_id := COALESCE(
      CASE WHEN v_plan LIKE 'exam_unlock:%' THEN NULLIF(btrim(substring(v_plan from 13)), '') END,
      p_payment_id::text
    );

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'exam_unlock', v_resource_id, v_resource_id, p_payment_id,
      'active', v_now, NULL, NULL, NULL,
      jsonb_build_object('amount_zmw', v_amount, 'verified_by', p_admin_id),
      v_now
    )
    ON CONFLICT (user_id, entitlement_type, resource_id) DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      status = 'active',
      revoked_at = NULL,
      revoked_reason = NULL,
      metadata = EXCLUDED.metadata,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'exam_unlock',
      'resource_id', v_resource_id,
      'payment_id', p_payment_id
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'grant_type', 'other', 'payment_id', p_payment_id);
END;
$$;

-- 8. Atomic revocation RPC (preserves short-course completed_modules for future re-enrollment)
CREATE OR REPLACE FUNCTION public.revoke_entitlements_for_payment(
  p_payment_id uuid,
  p_reason text DEFAULT 'refunded'
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_reason text := lower(btrim(COALESCE(NULLIF(p_reason, ''), 'refunded')));
BEGIN
  UPDATE public.user_entitlements
  SET
    status = 'revoked',
    revoked_at = v_now,
    revoked_reason = v_reason,
    updated_at = v_now
  WHERE source_payment_id = p_payment_id
    AND status <> 'revoked';

  UPDATE public.short_course_enrollments
  SET
    status = 'revoked',
    payment_verified = false
  WHERE payment_id = p_payment_id;

  UPDATE public.paid_material_unlocks
  SET
    verified = false,
    updated_at = v_now
  WHERE payment_id = p_payment_id;
END;
$$;

REVOKE ALL ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revoke_entitlements_for_payment(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_entitlements_for_payment(uuid, text) TO service_role;
