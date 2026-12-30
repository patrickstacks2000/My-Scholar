-- =============================================================================
-- My Scholar: Full RLS Security Audit, Least-Privilege Policies,
-- Idempotent Auth Signup Trigger, Email Deliveries (payment_id, email_type),
-- and Server/RPC-Only Typed Entitlement Granting (subscription/course/short_course/paper)
-- Safe, idempotent additive migration — does NOT touch production data destructively.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Harden public.email_deliveries with payment_id + (payment_id, email_type)
--    unique constraint, retry attempt tracking, and last_error
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.email_deliveries
  ADD COLUMN IF NOT EXISTS payment_id uuid REFERENCES public.payments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS attempt_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text;

-- Backfill payment_id from dedupe_key ('payment_receipt:<uuid>') where missing
UPDATE public.email_deliveries
SET payment_id = substring(dedupe_key FROM 17)::uuid
WHERE payment_id IS NULL
  AND email_type = 'payment_receipt'
  AND dedupe_key ~ '^payment_receipt:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

CREATE UNIQUE INDEX IF NOT EXISTS idx_email_deliveries_payment_email_type
  ON public.email_deliveries (payment_id, email_type)
  WHERE payment_id IS NOT NULL;

ALTER TABLE IF EXISTS public.email_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.email_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.email_deliveries TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Global Public-Schema RLS & Anon Write Sweep
--    Ensures EVERY table in public has RLS enabled and NO anon writes exist.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  tbl record;
BEGIN
  FOR tbl IN
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl.tablename);
    EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM PUBLIC, anon', tbl.tablename);
  END LOOP;
END $$;

-- Explicitly revoke anon SELECT on private / sensitive tables
DO $$
DECLARE
  t text;
  private_tables text[] := ARRAY[
    'payments',
    'email_deliveries',
    'entitlement_ledger',
    'user_entitlements',
    'subscriptions',
    'short_course_enrollments',
    'course_enrollments',
    'paid_material_unlocks',
    'dm_threads',
    'dm_messages',
    'dm_blocks',
    'dm_reports',
    'kuzipa_threads',
    'kuzipa_messages',
    'profiles',
    'deletion_requests',
    'lecturer_ledger',
    'commission_ledger',
    'lecturer_payout_claims',
    'client_telemetry_events',
    'push_subscriptions',
    'in_app_notifications',
    'friend_requests',
    'friendships',
    'peer_connections',
    'ai_rate_limits',
    'campaign_deliveries'
  ];
BEGIN
  FOREACH t IN ARRAY private_tables
  LOOP
    IF EXISTS (
      SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = t
    ) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon', t);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Least-Privilege Policies: public.payments
--    Users may ONLY insert pending payments for themselves and read own rows.
--    Updates/approvals/receipt stamps are strictly service_role only.
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "payments_select_own" ON public.payments;
CREATE POLICY "payments_select_own" ON public.payments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "payments_insert_own_pending" ON public.payments;
CREATE POLICY "payments_insert_own_pending" ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND status = 'pending'
    AND COALESCE(verification_status, 'pending_verification') IN ('pending', 'pending_verification')
    AND receipt_sent_at IS NULL
    AND receipt_provider_id IS NULL
  );

REVOKE UPDATE, DELETE ON public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.payments TO authenticated;
GRANT ALL ON public.payments TO service_role;

-- ---------------------------------------------------------------------------
-- 4. Least-Privilege Policies & Escalation Guard: public.profiles
--    Authenticated users may read directory fields and edit their own profile,
--    but cannot self-modify role, subscription, verification, or suspension fields.
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
DROP POLICY IF EXISTS "profiles_select_directory_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_directory_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = id
    AND role IN ('student', 'lecturer')
    AND COALESCE(subscription_tier, 'trial') = 'trial'
    AND COALESCE(lecturer_verified, false) = false
    AND COALESCE(is_suspended, false) = false
  );

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.guard_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := current_setting('role', true);
BEGIN
  IF v_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  -- Preserve privileged billing, role, verification, and moderation fields
  NEW.role := OLD.role;
  NEW.subscription_tier := OLD.subscription_tier;
  NEW.subscription_status := OLD.subscription_status;
  NEW.subscription_ends_at := OLD.subscription_ends_at;
  NEW.trial_ends_at := OLD.trial_ends_at;
  NEW.lecturer_verified := OLD.lecturer_verified;
  NEW.verification_status := OLD.verification_status;
  NEW.is_suspended := OLD.is_suspended;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_guard_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profile_privileged_columns();

REVOKE DELETE ON public.profiles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

-- ---------------------------------------------------------------------------
-- 5. Least-Privilege Policies: Enrollments & Entitlements
--    Entitlements & active enrollments are NEVER writable by client JWTs.
-- ---------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.entitlement_ledger ENABLE ROW LEVEL SECURITY;
REVOKE INSERT, UPDATE, DELETE ON public.entitlement_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.entitlement_ledger TO authenticated;
GRANT ALL ON public.entitlement_ledger TO service_role;

ALTER TABLE IF EXISTS public.user_entitlements ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "user_entitlements_select_own" ON public.user_entitlements;
CREATE POLICY "user_entitlements_select_own" ON public.user_entitlements
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE ON public.user_entitlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_entitlements TO authenticated;
GRANT ALL ON public.user_entitlements TO service_role;

ALTER TABLE IF EXISTS public.subscriptions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "subscriptions_select_own" ON public.subscriptions;
CREATE POLICY "subscriptions_select_own" ON public.subscriptions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);
REVOKE INSERT, UPDATE, DELETE ON public.subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.subscriptions TO authenticated;
GRANT ALL ON public.subscriptions TO service_role;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'paid_material_unlocks'
  ) THEN
    ALTER TABLE public.paid_material_unlocks ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "paid_material_unlocks_select_own" ON public.paid_material_unlocks;
    CREATE POLICY "paid_material_unlocks_select_own" ON public.paid_material_unlocks
      FOR SELECT TO authenticated
      USING (auth.uid() = user_id);
    REVOKE INSERT, UPDATE, DELETE ON public.paid_material_unlocks FROM PUBLIC, anon, authenticated;
    GRANT SELECT ON public.paid_material_unlocks TO authenticated;
    GRANT ALL ON public.paid_material_unlocks TO service_role;
  END IF;
END $$;

-- Protect short_course_enrollments against client-side payment self-verification
ALTER TABLE IF EXISTS public.short_course_enrollments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "short_course_enrollments_select_own" ON public.short_course_enrollments;
CREATE POLICY "short_course_enrollments_select_own" ON public.short_course_enrollments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "short_course_enrollments_insert_pending" ON public.short_course_enrollments;
CREATE POLICY "short_course_enrollments_insert_pending" ON public.short_course_enrollments
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND COALESCE(status, 'pending_payment') = 'pending_payment'
    AND COALESCE(payment_verified, false) = false
    AND payment_id IS NULL
  );

DROP POLICY IF EXISTS "short_course_enrollments_update_own" ON public.short_course_enrollments;
CREATE POLICY "short_course_enrollments_update_own" ON public.short_course_enrollments
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.guard_short_course_enrollment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text := current_setting('role', true);
BEGIN
  IF v_role = 'service_role' OR session_user IN ('postgres', 'supabase_admin') THEN
    RETURN NEW;
  END IF;

  -- Prevent client JWTs from marking an enrollment active/verified or tampering with paid amounts
  NEW.status := OLD.status;
  NEW.payment_verified := OLD.payment_verified;
  NEW.payment_id := OLD.payment_id;
  NEW.amount_paid_zmw := OLD.amount_paid_zmw;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_short_course_enrollment_status ON public.short_course_enrollments;
CREATE TRIGGER trg_guard_short_course_enrollment_status
  BEFORE UPDATE ON public.short_course_enrollments
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_short_course_enrollment_status();

REVOKE DELETE ON public.short_course_enrollments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.short_course_enrollments TO authenticated;
GRANT ALL ON public.short_course_enrollments TO service_role;

-- Optional legacy public.messages table hardening if present
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables WHERE schemaname = 'public' AND tablename = 'messages'
  ) THEN
    ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;
    REVOKE ALL ON public.messages FROM PUBLIC, anon;
    GRANT ALL ON public.messages TO service_role;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Idempotent Auth Signup Trigger (ON CONFLICT DO NOTHING)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_raw_role text := lower(btrim(COALESCE(NEW.raw_user_meta_data ->> 'role', '')));
  v_role text;
  v_username text;
  v_full_name text;
  v_institution text;
BEGIN
  IF v_raw_role = 'lecturer' THEN
    v_role := 'lecturer';
  ELSE
    v_role := 'student';
  END IF;

  v_username := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'username', '')), '');
  IF v_username IS NULL THEN
    v_username := regexp_replace(split_part(COALESCE(NEW.email, 'user'), '@', 1), '[^a-zA-Z0-9_]', '_', 'g')
      || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6);
  END IF;

  v_full_name := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  v_institution := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'institution_name', '')), '');

  BEGIN
    INSERT INTO public.profiles (
      id,
      username,
      role,
      full_name,
      email,
      institution_name,
      onboarding_completed,
      subscription_tier,
      trial_ends_at,
      verification_status
    )
    VALUES (
      NEW.id,
      v_username,
      v_role,
      v_full_name,
      NEW.email,
      v_institution,
      false,
      'trial',
      now() + interval '7 days',
      CASE WHEN v_role = 'lecturer' THEN 'draft' ELSE 'pending' END
    )
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION
    WHEN unique_violation THEN
      -- Handle rare username collision idempotently by suffixing UUID fragment
      INSERT INTO public.profiles (
        id,
        username,
        role,
        full_name,
        email,
        institution_name,
        onboarding_completed,
        subscription_tier,
        trial_ends_at,
        verification_status
      )
      VALUES (
        NEW.id,
        left(v_username, 40) || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6),
        v_role,
        v_full_name,
        NEW.email,
        v_institution,
        false,
        'trial',
        now() + interval '7 days',
        CASE WHEN v_role = 'lecturer' THEN 'draft' ELSE 'pending' END
      )
      ON CONFLICT (id) DO NOTHING;
  END;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- ---------------------------------------------------------------------------
-- 7. Server-Side / Service-Role Only Entitlement Granting RPC
--    Supports subscription (ZMW 30 / 30d), course, short_course, paper,
--    tuition, and exam_unlock strictly after payment approval.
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
  v_item_type text;
  v_item_key text;
  v_plan text;
  v_category text;
  v_pay_type text;
  v_kind text;
  v_billing_mode text;
  v_periods integer;
  v_days integer;
  v_base_end timestamptz;
  v_next_end timestamptz;
  v_amount numeric(10, 2);
  v_course_id text;
  v_short_course_id text;
  v_paper_id text;
  v_booking_id text;
BEGIN
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payment % not found', p_payment_id USING ERRCODE = 'P0002';
  END IF;

  v_plan := lower(btrim(COALESCE(v_payment.plan, '')));
  v_category := lower(btrim(COALESCE(v_payment.payment_category, '')));
  v_pay_type := lower(btrim(COALESCE(v_payment.payment_type, '')));
  v_kind := lower(btrim(COALESCE(v_payment.payment_kind, '')));
  v_amount := GREATEST(COALESCE(v_payment.amount_zmw, 0), 0);
  v_billing_mode := CASE
    WHEN lower(btrim(COALESCE(v_payment.billing_mode, v_payment.metadata ->> 'billing_mode', 'standard'))) = 'advance'
      THEN 'advance'
    ELSE 'standard'
  END;
  v_periods := GREATEST(1, LEAST(24, COALESCE(v_payment.periods, 1)));

  v_item_type := lower(btrim(COALESCE(v_payment.item_type, '')));
  IF v_item_type = '' THEN
    IF v_category IN ('subscription', 'course', 'short_course', 'paper', 'tuition', 'exam_unlock') THEN
      v_item_type := v_category;
    ELSIF v_category = 'paid_material' OR v_pay_type = 'paid_material' OR v_plan LIKE 'paid_material:%' OR v_plan LIKE 'paper:%' THEN
      v_item_type := 'paper';
    ELSIF v_plan LIKE 'short_course:%' OR v_plan = 'short_course' THEN
      v_item_type := 'short_course';
    ELSIF v_plan LIKE 'course:%' OR v_plan = 'course' THEN
      v_item_type := 'course';
    ELSIF v_plan LIKE 'tuition_booking:%' OR v_plan = 'tuition' THEN
      v_item_type := 'tuition';
    ELSIF v_plan LIKE 'exam_unlock:%' OR v_plan = 'exam_unlock' THEN
      v_item_type := 'exam_unlock';
    ELSE
      v_item_type := 'subscription';
    END IF;
  ELSIF v_item_type = 'paid_material' THEN
    v_item_type := 'paper';
  END IF;

  IF v_item_type = 'subscription' AND v_payment.user_id IS NOT NULL THEN
    v_days := COALESCE(
      NULLIF(p_days, 0),
      public.get_subscription_duration_days(
        CASE WHEN v_plan LIKE 'subscription:%' THEN substring(v_plan from 14) ELSE v_plan END
      ) * v_periods
    );
    v_days := GREATEST(v_days, 1);

    SELECT GREATEST(COALESCE(subscription_ends_at, v_now), v_now)
      INTO v_base_end
    FROM public.profiles
    WHERE id = v_payment.user_id;

    v_next_end := COALESCE(v_base_end, v_now) + make_interval(days => v_days);
    v_item_key := COALESCE(NULLIF(btrim(v_payment.item_key), ''), 'subscription:30d');

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = 'subscription',
      item_key = v_item_key,
      entitlement_expires_at = v_next_end,
      verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      verified_at = v_now,
      reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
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

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'subscription', 'monthly', 'monthly', p_payment_id,
      'active', v_now, v_next_end, NULL, NULL,
      jsonb_build_object('plan', v_plan, 'days', v_days, 'amount_zmw', v_amount, 'billing_mode', v_billing_mode, 'periods', v_periods),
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

  IF v_item_type = 'course' AND v_payment.user_id IS NOT NULL THEN
    v_course_id := COALESCE(
      NULLIF(btrim(v_payment.course_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'course_id'), ''),
      CASE WHEN v_plan LIKE 'course:%' THEN NULLIF(btrim(substring(v_plan from 8)), '') END
    );
    IF v_course_id IS NULL THEN
      RAISE EXCEPTION 'Missing course_id for course payment %', p_payment_id;
    END IF;
    v_item_key := 'course:' || v_course_id;

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = 'course',
      item_key = v_item_key,
      verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      verified_at = v_now,
      reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'course', v_course_id, v_course_id, p_payment_id,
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

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, course_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'course', v_item_key, v_course_id::uuid, v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'course',
      'item_key', v_item_key,
      'course_id', v_course_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_item_type = 'short_course' AND v_payment.user_id IS NOT NULL THEN
    v_short_course_id := COALESCE(
      NULLIF(btrim(v_payment.short_course_id::text), ''),
      NULLIF(btrim(v_payment.course_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'short_course_id'), ''),
      NULLIF(btrim(v_payment.metadata ->> 'course_id'), ''),
      CASE WHEN v_plan LIKE 'short_course:%' THEN NULLIF(btrim(substring(v_plan from 14)), '') END
    );
    IF v_short_course_id IS NULL THEN
      RAISE EXCEPTION 'Missing short_course_id for short_course payment %', p_payment_id;
    END IF;
    v_item_key := 'short_course:' || v_short_course_id;

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = 'short_course',
      item_key = v_item_key,
      verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      verified_at = v_now,
      reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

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
      status = 'active',
      payment_verified = true,
      payment_id = p_payment_id;

    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, target_id, source_payment_id,
      status, starts_at, expires_at, revoked_at, revoked_reason, metadata, updated_at
    )
    VALUES (
      v_payment.user_id, 'short_course', v_short_course_id, v_short_course_id, p_payment_id,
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

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, short_course_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'short_course', v_item_key, v_short_course_id::uuid, v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'short_course',
      'item_key', v_item_key,
      'short_course_id', v_short_course_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_item_type = 'paper' AND v_payment.user_id IS NOT NULL THEN
    v_paper_id := COALESCE(
      NULLIF(btrim(v_payment.paper_id::text), ''),
      NULLIF(btrim(v_payment.resource_id::text), ''),
      NULLIF(btrim(v_payment.metadata ->> 'paper_id'), ''),
      NULLIF(btrim(v_payment.metadata ->> 'resource_id'), ''),
      CASE
        WHEN v_plan LIKE 'paper:%' THEN NULLIF(btrim(substring(v_plan from 7)), '')
        WHEN v_plan LIKE 'paid_material:%' THEN NULLIF(btrim(substring(v_plan from 15)), '')
      END
    );
    IF v_paper_id IS NULL THEN
      RAISE EXCEPTION 'Missing paper_id for paper payment %', p_payment_id;
    END IF;
    v_item_key := 'paper:' || v_paper_id;

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = 'paper',
      item_key = v_item_key,
      verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      verified_at = v_now,
      reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.paid_material_unlocks (
      user_id, resource_id, payment_id, verified, verified_by, verified_at, updated_at
    )
    VALUES (v_payment.user_id, v_paper_id, p_payment_id, true, p_admin_id, v_now, v_now)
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
      v_payment.user_id, 'paid_material', v_paper_id, v_paper_id, p_payment_id,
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

    INSERT INTO public.entitlement_ledger (
      user_id, item_type, item_key, paper_id, billing_mode, periods, source_payment_id, status, starts_at, expires_at, updated_at
    )
    VALUES (
      v_payment.user_id, 'paper', v_item_key, v_paper_id::uuid, v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      updated_at = v_now;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', 'paper',
      'item_key', v_item_key,
      'paper_id', v_paper_id,
      'payment_id', p_payment_id
    );
  END IF;

  IF v_item_type = 'tuition' AND v_payment.user_id IS NOT NULL THEN
    v_booking_id := COALESCE(
      NULLIF(btrim(v_payment.metadata ->> 'booking_id'), ''),
      CASE WHEN v_plan LIKE 'tuition_booking:%' THEN split_part(substring(v_plan from 17), ':', 1) END
    );
    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      verified_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      verified_at = v_now,
      reviewed_by = COALESCE(NULLIF(btrim(p_admin_id), ''), 'admin'),
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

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

    RETURN jsonb_build_object('ok', true, 'grant_type', 'tuition', 'booking_id', v_booking_id, 'payment_id', p_payment_id);
  END IF;

  RETURN jsonb_build_object('ok', true, 'grant_type', v_item_type, 'payment_id', p_payment_id);
END;
$$;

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

  UPDATE public.entitlement_ledger
  SET
    status = 'revoked',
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

REVOKE ALL ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.revoke_entitlements_for_payment(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_profile_privileged_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.guard_short_course_enrollment_status() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.approve_payment_and_grant_access(uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.revoke_entitlements_for_payment(uuid, text) TO service_role;

COMMIT;
