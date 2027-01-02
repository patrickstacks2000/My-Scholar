-- =============================================================================
-- 20270102050000_paid_materials_payments_alignment.sql
--
-- Idempotent migration to align paid study materials (File Hub) with the
-- typed checkout, entitlement, receipt, and ledger tracing pipeline.
--
-- Safety guarantees:
--   - Checks relkind IN ('r', 'p') before altering/indexing/enabling RLS on
--     any relation that may exist as a VIEW (e.g. admin_financial_transactions).
--   - Adds updated_at / nullable compatibility columns before referencing them.
--   - Normalizes legacy data before adding/updating CHECK constraints (no 23514).
--   - Re-runnable without data loss or duplicate ledger entries.
-- =============================================================================

-- 1. public.resources: ensure paid material pricing columns & index
ALTER TABLE IF EXISTS public.resources
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_zmw numeric(10, 2) NOT NULL DEFAULT 0;

DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'resources';

  IF v_relkind IN ('r', 'p') THEN
    -- Normalize any inconsistent rows before applying CHECK constraints
    UPDATE public.resources
    SET price_zmw = 0
    WHERE price_zmw IS NULL OR price_zmw < 0;

    UPDATE public.resources
    SET is_paid = true
    WHERE is_paid = false AND price_zmw > 0;

    ALTER TABLE public.resources DROP CONSTRAINT IF EXISTS resources_price_zmw_nonnegative;
    ALTER TABLE public.resources
      ADD CONSTRAINT resources_price_zmw_nonnegative
      CHECK (price_zmw >= 0 AND price_zmw <= 50000);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_resources_paid_hub
  ON public.resources (is_paid, hub_type, created_at DESC)
  WHERE is_paid = true;

-- 2. public.payments: ensure paid_material / paper columns, constraints, and indexes
ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS item_type text,
  ADD COLUMN IF NOT EXISTS item_key text,
  ADD COLUMN IF NOT EXISTS paper_id uuid,
  ADD COLUMN IF NOT EXISTS resource_id uuid,
  ADD COLUMN IF NOT EXISTS resource_type text,
  ADD COLUMN IF NOT EXISTS lecturer_id uuid,
  ADD COLUMN IF NOT EXISTS target_title text,
  ADD COLUMN IF NOT EXISTS course_id uuid,
  ADD COLUMN IF NOT EXISTS short_course_id uuid,
  ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS periods integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS entitlement_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  r record;
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'payments';

  IF v_relkind IN ('r', 'p') THEN
    -- Drop legacy plan/category/item_type check constraints that omit 'paper' or 'paid_material'
    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.payments'::regclass
        AND contype = 'c'
        AND (
          conname IN ('payments_plan_check', 'payments_payment_category_check', 'payments_item_type_check', 'payments_resource_type_check')
          OR pg_get_constraintdef(oid) ILIKE '%paid_material%'
          OR pg_get_constraintdef(oid) ILIKE '%payment_category%'
          OR pg_get_constraintdef(oid) ILIKE '%item_type%'
        )
    LOOP
      EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    -- Backfill paper_id / resource_id pairs cleanly where one is missing
    UPDATE public.payments
    SET
      paper_id = COALESCE(paper_id, resource_id),
      resource_id = COALESCE(resource_id, paper_id),
      updated_at = now()
    WHERE (item_type IN ('paper', 'paid_material') OR payment_category = 'paid_material')
      AND (paper_id IS NULL OR resource_id IS NULL)
      AND (paper_id IS NOT NULL OR resource_id IS NOT NULL);

    -- Add inclusive plan constraint supporting both 'paid_material:<uuid>' and 'paper:<uuid>'
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_plan_check
      CHECK (
        plan IS NULL
        OR btrim(plan) = ''
        OR plan IN (
          'short_course',
          'course',
          'paid_material',
          'paper',
          'material',
          'resource',
          'past_paper',
          'slide_deck',
          'subscription',
          'subscription_30',
          'tuition',
          'lecturer_tuition',
          'tuition_booking',
          'exam_unlock',
          'exam_pack',
          'general',
          'trial',
          'tier_1',
          'tier_2',
          'tier_2_pro',
          'monthly',
          'quarterly',
          'semester',
          'yearly',
          'annual',
          'student',
          'lecturer',
          'lecturer_monthly',
          'lecturer_annual'
        )
        OR plan LIKE 'short_course:%'
        OR plan LIKE 'course:%'
        OR plan LIKE 'paid_material:%'
        OR plan LIKE 'paper:%'
        OR plan LIKE 'subscription:%'
        OR plan LIKE 'tuition:%'
        OR plan LIKE 'tuition_booking:%'
        OR plan LIKE 'exam_unlock:%'
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_paper_id
  ON public.payments (paper_id)
  WHERE paper_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_resource_id
  ON public.payments (resource_id)
  WHERE resource_id IS NOT NULL;

-- 3. public.paid_material_unlocks: ensure all columns, unique key, and RLS exist
CREATE TABLE IF NOT EXISTS public.paid_material_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  resource_id text NOT NULL,
  payment_id uuid,
  verified boolean NOT NULL DEFAULT false,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE IF EXISTS public.paid_material_unlocks
  ADD COLUMN IF NOT EXISTS payment_id uuid,
  ADD COLUMN IF NOT EXISTS verified boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS verified_by text,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'paid_material_unlocks';

  IF v_relkind IN ('r', 'p') THEN
    -- Deduplicate legacy rows before ensuring unique index
    DELETE FROM public.paid_material_unlocks a
    USING (
      SELECT
        ctid,
        row_number() OVER (
          PARTITION BY user_id, resource_id
          ORDER BY
            CASE WHEN verified THEN 0 ELSE 1 END,
            verified_at DESC NULLS LAST,
            updated_at DESC NULLS LAST,
            created_at DESC NULLS LAST,
            ctid DESC
        ) AS rn
      FROM public.paid_material_unlocks
    ) d
    WHERE a.ctid = d.ctid AND d.rn > 1;

    ALTER TABLE public.paid_material_unlocks ENABLE ROW LEVEL SECURITY;

    DROP POLICY IF EXISTS "paid_material_unlocks_select_own" ON public.paid_material_unlocks;
    CREATE POLICY "paid_material_unlocks_select_own"
      ON public.paid_material_unlocks
      FOR SELECT
      TO authenticated
      USING (auth.uid() = user_id);

    DROP POLICY IF EXISTS "paid_material_unlocks_admin_select" ON public.paid_material_unlocks;
    CREATE POLICY "paid_material_unlocks_admin_select"
      ON public.paid_material_unlocks
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.profiles p
          WHERE p.id = auth.uid() AND p.role = 'admin'
        )
      );

    DROP POLICY IF EXISTS "paid_material_unlocks_service_all" ON public.paid_material_unlocks;
    CREATE POLICY "paid_material_unlocks_service_all"
      ON public.paid_material_unlocks
      FOR ALL
      TO service_role
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_paid_material_unlocks_user_resource
  ON public.paid_material_unlocks (user_id, resource_id);

CREATE INDEX IF NOT EXISTS idx_paid_material_unlocks_payment_id
  ON public.paid_material_unlocks (payment_id)
  WHERE payment_id IS NOT NULL;

GRANT SELECT ON public.paid_material_unlocks TO authenticated;
GRANT ALL ON public.paid_material_unlocks TO service_role;

-- 4. public.lecturer_ledger: ensure paid_material source_type & payment deduplication index
ALTER TABLE IF EXISTS public.lecturer_ledger
  ADD COLUMN IF NOT EXISTS course_id uuid,
  ADD COLUMN IF NOT EXISTS booking_id uuid,
  ADD COLUMN IF NOT EXISTS payment_id uuid,
  ADD COLUMN IF NOT EXISTS student_id uuid,
  ADD COLUMN IF NOT EXISTS source_type text NOT NULL DEFAULT 'short_course',
  ADD COLUMN IF NOT EXISTS gross_amount_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS lecturer_share_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS platform_fee_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payout_status text NOT NULL DEFAULT 'ready_for_payout',
  ADD COLUMN IF NOT EXISTS paid_out_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

DO $$
DECLARE
  r record;
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'lecturer_ledger';

  IF v_relkind IN ('r', 'p') THEN
    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.lecturer_ledger'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%source_type%'
    LOOP
      EXECUTE format('ALTER TABLE public.lecturer_ledger DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    ALTER TABLE public.lecturer_ledger
      ADD CONSTRAINT lecturer_ledger_source_type_check
      CHECK (source_type IN ('short_course', 'tuition', 'paid_material', 'paper', 'general'));

    -- Deduplicate any existing paid_material rows sharing a payment_id before unique index
    DELETE FROM public.lecturer_ledger a
    USING (
      SELECT
        ctid,
        row_number() OVER (
          PARTITION BY payment_id
          ORDER BY created_at DESC NULLS LAST, ctid DESC
        ) AS rn
      FROM public.lecturer_ledger
      WHERE payment_id IS NOT NULL AND source_type = 'paid_material'
    ) d
    WHERE a.ctid = d.ctid AND d.rn > 1;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_lecturer_ledger_paid_material_payment_unique
  ON public.lecturer_ledger (payment_id)
  WHERE payment_id IS NOT NULL AND source_type = 'paid_material';

-- 5. Guarded setup for public.admin_financial_transactions (safe whether TABLE or VIEW)
DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'admin_financial_transactions';

  IF v_relkind IS NULL THEN
    CREATE TABLE public.admin_financial_transactions (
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
    v_relkind := 'r';
  END IF;

  IF v_relkind IN ('r', 'p') THEN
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

    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_admin_financial_transactions_type_ref ON public.admin_financial_transactions (transaction_type, reference)';
  END IF;
END $$;

-- 6. Upgrade approve_payment_and_grant_access to match & trace paid materials end-to-end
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
  v_res_title text;
  v_uploader_id uuid;
  v_uploader_role text;
  v_uploader_name text;
  v_is_lecturer_owned boolean := false;
  v_platform_fee numeric(10, 2) := 0;
  v_lecturer_share numeric(10, 2) := 0;
  v_app_net numeric(10, 2) := 0;
  v_admin_tx_relkind "char";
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
  v_amount := round(GREATEST(COALESCE(v_payment.amount_zmw, 0), 0), 2);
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

    IF to_regclass('public.subscriptions') IS NOT NULL THEN
      SELECT max(expires_at) INTO v_sub_table_end
      FROM public.subscriptions
      WHERE user_id = v_payment.user_id
        AND status = 'active'
        AND expires_at > v_now;
    END IF;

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

    IF to_regclass('public.subscriptions') IS NOT NULL THEN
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
    END IF;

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
        WHEN lower(v_item_key) LIKE 'paper:%' THEN NULLIF(btrim(substring(v_item_key from 7)), '')
        WHEN lower(v_item_key) LIKE 'paid_material:%' THEN NULLIF(btrim(substring(v_item_key from 15)), '')
      END
    );
    IF v_resource_id IS NULL THEN
      RAISE EXCEPTION 'Missing paper_id / resource_id for % payment %', v_item_type, p_payment_id USING ERRCODE = 'P0001';
    END IF;
    v_paper_id := v_resource_id;
    v_item_key := CASE
      WHEN lower(v_item_key) LIKE 'paper:%' OR lower(v_item_key) LIKE 'paid_material:%' THEN v_item_key
      ELSE v_item_type || ':' || v_resource_id
    END;

    -- Resolve target resource & creator ownership for ledger attribution
    IF v_resource_id ~* v_uuid_pattern AND to_regclass('public.resources') IS NOT NULL THEN
      SELECT
        NULLIF(btrim(r.title), ''),
        COALESCE(r.submitted_by_user_id, r.contributor_id, r.uploaded_by),
        lower(btrim(COALESCE(r.submitted_by_role, '')))
      INTO
        v_res_title,
        v_uploader_id,
        v_uploader_role
      FROM public.resources r
      WHERE r.id = v_resource_id::uuid
      LIMIT 1;

      IF v_uploader_id IS NOT NULL THEN
        SELECT
          lower(btrim(COALESCE(p.role, v_uploader_role, ''))),
          COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Verified Lecturer')
        INTO
          v_uploader_role,
          v_uploader_name
        FROM public.profiles p
        WHERE p.id = v_uploader_id
        LIMIT 1;
      END IF;
    END IF;

    v_is_lecturer_owned := (v_uploader_id IS NOT NULL AND v_uploader_role = 'lecturer');
    v_res_title := COALESCE(
      NULLIF(btrim(v_res_title), ''),
      NULLIF(btrim(v_payment.target_title), ''),
      NULLIF(btrim(v_payment.metadata ->> 'target_title'), ''),
      'Paid Study Material'
    );
    IF NOT (v_res_title ILIKE 'Paid Material:%') THEN
      v_res_title := 'Paid Material: ' || v_res_title;
    END IF;

    IF v_is_lecturer_owned THEN
      v_platform_fee := round(v_amount * 0.30, 2);
      v_lecturer_share := GREATEST(0, round(v_amount - v_platform_fee, 2));
      v_app_net := v_platform_fee;
    ELSE
      v_uploader_id := COALESCE(v_payment.lecturer_id, NULL);
      v_uploader_name := 'MyScholar Platform';
      v_platform_fee := 0;
      v_lecturer_share := 0;
      v_app_net := v_amount;
    END IF;

    UPDATE public.payments
    SET
      status = 'verified',
      verification_status = 'verified',
      item_type = v_item_type,
      item_key = v_item_key,
      paper_id = COALESCE(paper_id, CASE WHEN v_paper_id ~* v_uuid_pattern THEN v_paper_id::uuid ELSE NULL END),
      resource_id = COALESCE(resource_id, CASE WHEN v_resource_id ~* v_uuid_pattern THEN v_resource_id::uuid ELSE NULL END),
      resource_type = COALESCE(NULLIF(btrim(resource_type), ''), 'file'),
      lecturer_id = COALESCE(lecturer_id, CASE WHEN v_is_lecturer_owned THEN v_uploader_id ELSE NULL END),
      target_title = COALESCE(NULLIF(btrim(target_title), ''), v_res_title),
      metadata = COALESCE(metadata, '{}'::jsonb) || jsonb_build_object(
        'item_type', v_item_type,
        'item_key', v_item_key,
        'resource_id', v_resource_id,
        'paper_id', v_paper_id,
        'target_title', v_res_title
      ),
      verified_by = v_admin,
      verified_at = v_now,
      reviewed_by = v_admin,
      reviewed_at = v_now,
      updated_at = v_now
    WHERE id = p_payment_id;

    INSERT INTO public.paid_material_unlocks (
      user_id, resource_id, payment_id, verified, verified_by, verified_at, updated_at
    )
    VALUES (v_payment.user_id, v_resource_id, p_payment_id, true, v_admin, v_now, v_now)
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
      jsonb_build_object('item_type', v_item_type, 'item_key', v_item_key, 'amount_zmw', v_amount, 'verified_by', v_admin), v_now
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
      v_payment.user_id, 'paper', v_item_key,
      CASE WHEN v_paper_id ~* v_uuid_pattern THEN v_paper_id::uuid ELSE NULL END,
      v_billing_mode, v_periods, p_payment_id, 'active', v_now, NULL, v_now
    )
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO UPDATE SET
      source_payment_id = EXCLUDED.source_payment_id,
      updated_at = v_now;

    -- Record 70/30 lecturer earnings entry when paid material belongs to a verified lecturer
    IF v_is_lecturer_owned AND v_uploader_id IS NOT NULL AND v_amount > 0 AND to_regclass('public.lecturer_ledger') IS NOT NULL THEN
      INSERT INTO public.lecturer_ledger (
        lecturer_id, payment_id, student_id, source_type,
        gross_amount_zmw, lecturer_share_zmw, platform_fee_zmw, payout_status
      )
      SELECT
        v_uploader_id,
        p_payment_id,
        v_payment.user_id,
        'paid_material',
        v_amount,
        v_lecturer_share,
        v_platform_fee,
        'ready_for_payout'
      WHERE NOT EXISTS (
        SELECT 1 FROM public.lecturer_ledger ll
        WHERE ll.payment_id = p_payment_id AND ll.source_type = 'paid_material'
      );
    END IF;

    -- Record admin financial transaction only when relation is a concrete TABLE (never a VIEW)
    SELECT c.relkind INTO v_admin_tx_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'admin_financial_transactions';

    IF v_admin_tx_relkind IN ('r', 'p') AND v_amount > 0 THEN
      INSERT INTO public.admin_financial_transactions (
        transaction_type, user_id, lecturer_id, gross_amount_zmw, platform_fee_zmw, net_amount_zmw,
        currency, status, reference, notes, metadata
      )
      SELECT
        'paid_material',
        v_payment.user_id,
        CASE WHEN v_is_lecturer_owned THEN v_uploader_id ELSE NULL END,
        v_amount,
        v_platform_fee,
        v_app_net,
        'ZMW',
        'completed',
        p_payment_id::text,
        v_res_title || ' (' || v_uploader_name || ')',
        jsonb_build_object(
          'payment_id', p_payment_id,
          'resource_id', v_resource_id,
          'paper_id', v_paper_id,
          'item_key', v_item_key,
          'creator_name', v_uploader_name,
          'creator_payout_zmw', v_lecturer_share
        )
      WHERE NOT EXISTS (
        SELECT 1 FROM public.admin_financial_transactions aft
        WHERE aft.reference = p_payment_id::text
           OR (aft.metadata ->> 'payment_id') = p_payment_id::text
      );
    END IF;

    RETURN jsonb_build_object(
      'ok', true,
      'grant_type', v_item_type,
      'item_key', v_item_key,
      'paper_id', v_paper_id,
      'resource_id', v_resource_id,
      'lecturer_id', CASE WHEN v_is_lecturer_owned THEN v_uploader_id ELSE NULL END,
      'payment_id', p_payment_id
    );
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

    IF to_regclass('public.entitlement_ledger') IS NOT NULL THEN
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

    IF to_regclass('public.entitlement_ledger') IS NOT NULL THEN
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

-- 7. Reload PostgREST schema cache
NOTIFY pgrst, 'reload schema';
