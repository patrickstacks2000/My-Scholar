-- =============================================================================
-- My Scholar: Typed Checkout Targets, Entitlement Ledger & 3-Day Expiring View
-- Idempotent additive migration (never touches existing production rows destructively).
-- =============================================================================

-- 1. Extend public.payments with typed target columns and billing mode/periods
ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS item_type text,
  ADD COLUMN IF NOT EXISTS item_key text,
  ADD COLUMN IF NOT EXISTS course_id uuid,
  ADD COLUMN IF NOT EXISTS short_course_id uuid,
  ADD COLUMN IF NOT EXISTS paper_id uuid,
  ADD COLUMN IF NOT EXISTS billing_mode text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS periods integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS entitlement_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_provider_id text;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'payments'
  ) THEN
    ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_billing_mode_check;
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_billing_mode_check
      CHECK (billing_mode IN ('standard', 'advance'));

    ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_periods_check;
    ALTER TABLE public.payments
      ADD CONSTRAINT payments_periods_check
      CHECK (periods >= 1 AND periods <= 24);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_payments_user_item_key_status
  ON public.payments (user_id, item_key, status, created_at DESC);

-- 2. Entitlement Ledger (authoritative record of active / expired / revoked access by item_key)
CREATE TABLE IF NOT EXISTS public.entitlement_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  item_type text NOT NULL CHECK (
    item_type IN ('subscription', 'course', 'short_course', 'paper', 'paid_material', 'tuition', 'exam_unlock', 'general')
  ),
  item_key text NOT NULL,
  course_id uuid,
  short_course_id uuid,
  paper_id uuid,
  billing_mode text NOT NULL DEFAULT 'standard' CHECK (billing_mode IN ('standard', 'advance')),
  periods integer NOT NULL DEFAULT 1 CHECK (periods >= 1 AND periods <= 24),
  source_payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'revoked')),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_user_key_status
  ON public.entitlement_ledger (user_id, item_key, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_entitlement_ledger_source_payment
  ON public.entitlement_ledger (source_payment_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_entitlement_ledger_active_user_key
  ON public.entitlement_ledger (user_id, item_key)
  WHERE status = 'active';

ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "entitlement_ledger_select_own" ON public.entitlement_ledger;
CREATE POLICY "entitlement_ledger_select_own" ON public.entitlement_ledger
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

REVOKE ALL ON public.entitlement_ledger FROM PUBLIC, anon;
GRANT SELECT ON public.entitlement_ledger TO authenticated;
GRANT ALL ON public.entitlement_ledger TO service_role;

-- Backfill active entitlement_ledger entries from existing active user_entitlements (non-destructive)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'user_entitlements'
  ) THEN
    INSERT INTO public.entitlement_ledger (
      user_id,
      item_type,
      item_key,
      short_course_id,
      paper_id,
      billing_mode,
      periods,
      source_payment_id,
      status,
      starts_at,
      expires_at
    )
    SELECT
      ue.user_id,
      CASE
        WHEN ue.entitlement_type IN ('subscription', 'course', 'short_course', 'paper', 'paid_material', 'tuition', 'exam_unlock', 'general')
          THEN ue.entitlement_type
        ELSE 'general'
      END AS item_type,
      CASE
        WHEN ue.entitlement_type = 'subscription' THEN 'subscription:30d'
        WHEN ue.entitlement_type = 'short_course' AND COALESCE(ue.resource_id, '') <> '' THEN 'short_course:' || ue.resource_id
        WHEN ue.entitlement_type = 'paid_material' AND COALESCE(ue.resource_id, '') <> '' THEN 'paper:' || ue.resource_id
        ELSE ue.entitlement_type || ':' || COALESCE(NULLIF(ue.resource_id, ''), ue.id::text)
      END AS item_key,
      CASE
        WHEN ue.entitlement_type = 'short_course' AND ue.resource_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN ue.resource_id::uuid
        ELSE NULL
      END AS short_course_id,
      CASE
        WHEN ue.entitlement_type IN ('paid_material', 'paper') AND ue.resource_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          THEN ue.resource_id::uuid
        ELSE NULL
      END AS paper_id,
      'standard',
      1,
      ue.source_payment_id,
      CASE
        WHEN ue.status = 'revoked' THEN 'revoked'
        WHEN ue.expires_at IS NOT NULL AND ue.expires_at <= now() THEN 'expired'
        ELSE 'active'
      END AS status,
      COALESCE(ue.starts_at, ue.created_at, now()),
      ue.expires_at
    FROM public.user_entitlements ue
    WHERE COALESCE(ue.status, 'active') = 'active'
      AND (ue.expires_at IS NULL OR ue.expires_at > now())
    ON CONFLICT (user_id, item_key) WHERE status = 'active' DO NOTHING;
  END IF;
END $$;

-- 3. Service-role view for subscriptions expiring in the next 3 days
CREATE OR REPLACE VIEW public.expiring_subscriptions_3d AS
SELECT
  p.id AS user_id,
  COALESCE(NULLIF(btrim(p.correspondence_email), ''), NULLIF(btrim(p.email), '')) AS email,
  COALESCE(NULLIF(btrim(p.full_name), ''), NULLIF(btrim(p.username), ''), 'Scholar') AS full_name,
  COALESCE(el.item_key, 'subscription:30d') AS item_key,
  COALESCE(el.expires_at, p.subscription_ends_at) AS expires_at,
  to_char(COALESCE(el.expires_at, p.subscription_ends_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS expires_at_date
FROM public.profiles p
LEFT JOIN LATERAL (
  SELECT l.item_key, l.expires_at
  FROM public.entitlement_ledger l
  WHERE l.user_id = p.id
    AND l.item_type = 'subscription'
    AND l.status = 'active'
    AND l.expires_at IS NOT NULL
  ORDER BY l.expires_at DESC
  LIMIT 1
) el ON true
WHERE COALESCE(el.expires_at, p.subscription_ends_at) IS NOT NULL
  AND COALESCE(el.expires_at, p.subscription_ends_at) > now()
  AND COALESCE(el.expires_at, p.subscription_ends_at) <= (now() + interval '3 days')
  AND COALESCE(NULLIF(btrim(p.correspondence_email), ''), NULLIF(btrim(p.email), '')) IS NOT NULL;

REVOKE ALL ON public.expiring_subscriptions_3d FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.expiring_subscriptions_3d TO service_role;
