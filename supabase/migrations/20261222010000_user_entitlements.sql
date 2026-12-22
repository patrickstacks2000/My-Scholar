-- Migration: Unified user_entitlements, active_user_entitlements view,
-- strict expiration enforcement, refund/revocation triggers, and Realtime updates.
-- Safe and idempotent to run in Supabase SQL Editor.

BEGIN;

-- 1. Add subscription_status column on profiles (computed cache, never sole source of truth)
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS subscription_status text NOT NULL DEFAULT 'none';

ALTER TABLE IF EXISTS public.profiles
  DROP CONSTRAINT IF EXISTS profiles_subscription_status_valid;

ALTER TABLE IF EXISTS public.profiles
  ADD CONSTRAINT profiles_subscription_status_valid
  CHECK (subscription_status IN ('active', 'trial', 'expired', 'revoked', 'none'));

-- 2. Unified user_entitlements table
-- One-time purchases (short_course, paid_material, tuition, exam_unlock) use expires_at IS NULL
-- so they remain unlocked even after a monthly subscription expires.
CREATE TABLE IF NOT EXISTS public.user_entitlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entitlement_type text NOT NULL,
  resource_id text NOT NULL DEFAULT '',
  source_payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active',
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  revoked_reason text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_entitlements_type_valid CHECK (
    entitlement_type IN (
      'subscription',
      'trial',
      'short_course',
      'paid_material',
      'tuition',
      'exam_unlock'
    )
  ),
  CONSTRAINT user_entitlements_status_valid CHECK (
    status IN ('active', 'expired', 'revoked')
  ),
  CONSTRAINT user_entitlements_unique_scope UNIQUE (user_id, entitlement_type, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_user_entitlements_user_status
  ON public.user_entitlements (user_id, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_user_entitlements_source_payment
  ON public.user_entitlements (source_payment_id)
  WHERE source_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_entitlements_active_lookup
  ON public.user_entitlements (user_id, entitlement_type, resource_id)
  WHERE status = 'active';

-- 3. Single canonical view for active entitlements
CREATE OR REPLACE VIEW public.active_user_entitlements
WITH (security_invoker = true) AS
SELECT
  id,
  user_id,
  entitlement_type,
  resource_id,
  source_payment_id,
  status,
  starts_at,
  expires_at,
  revoked_at,
  revoked_reason,
  metadata,
  created_at,
  updated_at
FROM public.user_entitlements
WHERE status = 'active'
  AND (expires_at IS NULL OR expires_at > now());

-- 4. RLS & privileges: users may only read their own entitlements; only service_role mutates
ALTER TABLE public.user_entitlements ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS user_entitlements_read_own ON public.user_entitlements;
CREATE POLICY user_entitlements_read_own ON public.user_entitlements
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.user_entitlements FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.user_entitlements TO authenticated;
GRANT SELECT ON public.active_user_entitlements TO authenticated;
GRANT ALL ON public.user_entitlements TO service_role;
GRANT SELECT ON public.active_user_entitlements TO service_role;

-- 5. Helper: recompute profiles.subscription_status from active subscription/trial entitlements
CREATE OR REPLACE FUNCTION public.refresh_user_subscription_status(p_user_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sub_end timestamptz;
  v_trial_end timestamptz;
  v_has_revoked_sub boolean := false;
  v_has_expired_sub boolean := false;
  v_next_status text := 'none';
BEGIN
  IF p_user_id IS NULL THEN
    RETURN 'none';
  END IF;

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
      AND entitlement_type = 'subscription'
      AND status = 'revoked'
  ) INTO v_has_revoked_sub;

  SELECT EXISTS (
    SELECT 1 FROM public.user_entitlements
    WHERE user_id = p_user_id
      AND entitlement_type IN ('subscription', 'trial')
      AND status = 'expired'
  ) INTO v_has_expired_sub;

  IF v_has_expired_sub THEN
    v_next_status := 'expired';
  ELSIF v_has_revoked_sub THEN
    v_next_status := 'revoked';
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

-- 6. Helper: revoke all entitlements sourced from a refunded/rejected/cancelled/chargeback payment
CREATE OR REPLACE FUNCTION public.revoke_entitlements_for_payment(
  p_payment_id uuid,
  p_reason text DEFAULT 'refunded'
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid;
  v_revoked_count integer := 0;
  v_reason text := COALESCE(NULLIF(trim(lower(p_reason)), ''), 'refunded');
BEGIN
  IF p_payment_id IS NULL THEN
    RETURN 0;
  END IF;

  SELECT user_id INTO v_user_id
  FROM public.payments
  WHERE id = p_payment_id;

  WITH revoked_rows AS (
    UPDATE public.user_entitlements
    SET status = 'revoked',
        revoked_at = now(),
        revoked_reason = v_reason,
        updated_at = now()
    WHERE source_payment_id = p_payment_id
      AND status <> 'revoked'
    RETURNING id, user_id
  )
  SELECT count(*)::integer INTO v_revoked_count FROM revoked_rows;

  -- Keep legacy short_course_enrollments and paid_material_unlocks in sync
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'short_course_enrollments'
  ) THEN
    UPDATE public.short_course_enrollments
    SET status = 'revoked',
        payment_verified = false
    WHERE payment_id = p_payment_id;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'paid_material_unlocks'
  ) THEN
    UPDATE public.paid_material_unlocks
    SET verified = false
    WHERE payment_id = p_payment_id;
  END IF;

  IF v_user_id IS NOT NULL THEN
    PERFORM public.refresh_user_subscription_status(v_user_id);
  END IF;

  RETURN v_revoked_count;
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_entitlements_for_payment(uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_entitlements_for_payment(uuid, text)
  TO service_role;

-- 7. Trigger: auto-revoke entitlements whenever a payment transitions to a revocation status
CREATE OR REPLACE FUNCTION public.handle_payment_revocation_trigger()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_status text := lower(COALESCE(NEW.status, ''));
  v_old_status text := lower(COALESCE(OLD.status, ''));
BEGIN
  IF v_new_status IN ('refunded', 'rejected', 'cancelled', 'chargeback')
     AND v_new_status IS DISTINCT FROM v_old_status THEN
    PERFORM public.revoke_entitlements_for_payment(NEW.id, v_new_status);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_payments_revoke_entitlements ON public.payments;
CREATE TRIGGER trg_payments_revoke_entitlements
  AFTER UPDATE OF status ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_payment_revocation_trigger();

-- 8. Trigger: keep updated_at fresh on user_entitlements
CREATE OR REPLACE FUNCTION public.set_user_entitlements_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_user_entitlements_updated_at ON public.user_entitlements;
CREATE TRIGGER trg_user_entitlements_updated_at
  BEFORE UPDATE ON public.user_entitlements
  FOR EACH ROW
  EXECUTE FUNCTION public.set_user_entitlements_updated_at();

-- 9. Idempotent backfill from existing verified tables
-- 9a. Active/historical subscriptions from public.subscriptions
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'subscriptions'
  ) THEN
    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, status, starts_at, expires_at
    )
    SELECT
      s.user_id,
      'subscription',
      'monthly',
      CASE
        WHEN lower(COALESCE(s.status, '')) IN ('revoked', 'cancelled', 'refunded') THEN 'revoked'
        WHEN s.expires_at IS NOT NULL AND s.expires_at <= now() THEN 'expired'
        WHEN s.expires_at IS NULL THEN 'expired'
        ELSE 'active'
      END,
      COALESCE(s.started_at, now()),
      s.expires_at
    FROM public.subscriptions s
    WHERE s.user_id IS NOT NULL
    ON CONFLICT (user_id, entitlement_type, resource_id) DO NOTHING;
  END IF;
END $$;

-- 9b. Trials from profiles where no subscription entitlement exists yet
INSERT INTO public.user_entitlements (
  user_id, entitlement_type, resource_id, status, starts_at, expires_at
)
SELECT
  p.id,
  'trial',
  'default',
  CASE
    WHEN p.trial_ends_at IS NOT NULL AND p.trial_ends_at > now() THEN 'active'
    ELSE 'expired'
  END,
  COALESCE(p.created_at, now()),
  p.trial_ends_at
FROM public.profiles p
WHERE lower(COALESCE(p.subscription_tier, '')) = 'trial'
  AND p.trial_ends_at IS NOT NULL
ON CONFLICT (user_id, entitlement_type, resource_id) DO NOTHING;

-- 9c. One-time short course purchases (expires_at = NULL so they persist past subscription expiry)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'course_enrollments'
  ) THEN
    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at
    )
    SELECT
      ce.user_id,
      'short_course',
      ce.course_id::text,
      ce.payment_id,
      'active',
      COALESCE(ce.enrolled_at, now()),
      NULL
    FROM public.course_enrollments ce
    WHERE ce.user_id IS NOT NULL AND ce.course_id IS NOT NULL
    ON CONFLICT (user_id, entitlement_type, resource_id) DO NOTHING;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'short_course_enrollments'
  ) THEN
    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at
    )
    SELECT
      sce.user_id,
      'short_course',
      sce.course_id::text,
      sce.payment_id,
      CASE
        WHEN lower(COALESCE(sce.status, 'active')) IN ('revoked', 'cancelled', 'refunded') THEN 'revoked'
        ELSE 'active'
      END,
      COALESCE(sce.enrolled_at, now()),
      NULL
    FROM public.short_course_enrollments sce
    WHERE sce.user_id IS NOT NULL
      AND sce.course_id IS NOT NULL
      AND sce.payment_verified = true
    ON CONFLICT (user_id, entitlement_type, resource_id) DO NOTHING;
  END IF;
END $$;

-- 9d. One-time paid study material unlocks (expires_at = NULL)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'paid_material_unlocks'
  ) THEN
    INSERT INTO public.user_entitlements (
      user_id, entitlement_type, resource_id, source_payment_id, status, starts_at, expires_at
    )
    SELECT
      pmu.user_id,
      'paid_material',
      pmu.resource_id::text,
      pmu.payment_id,
      'active',
      COALESCE(pmu.verified_at, pmu.created_at, now()),
      NULL
    FROM public.paid_material_unlocks pmu
    WHERE pmu.user_id IS NOT NULL
      AND pmu.resource_id IS NOT NULL
      AND pmu.verified = true
    ON CONFLICT (user_id, entitlement_type, resource_id) DO NOTHING;
  END IF;
END $$;

-- 9e. Refresh profiles.subscription_status for all non-admin profiles
DO $$
DECLARE
  v_uid uuid;
BEGIN
  FOR v_uid IN SELECT id FROM public.profiles WHERE role <> 'admin' LOOP
    PERFORM public.refresh_user_subscription_status(v_uid);
  END LOOP;
END $$;

-- 10. Enable Supabase Realtime on user_entitlements so approvals/renewals/revocations unlock immediately
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'user_entitlements'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.user_entitlements;
  END IF;
END $$;

COMMIT;
