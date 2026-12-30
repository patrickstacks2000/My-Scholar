-- =============================================================================
-- My Scholar: Idempotent Email Payment Receipts Schema & Backfill
-- Adds item_type, item_key, entitlement_expires_at, receipt_sent_at, and
-- receipt_provider_id to public.payments so settled payments emit at most one
-- email receipt via Resend and mirror the exact summary in-app.
-- Safe, idempotent migration (never touches existing rows destructively).
-- =============================================================================

ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS item_type text,
  ADD COLUMN IF NOT EXISTS item_key text,
  ADD COLUMN IF NOT EXISTS entitlement_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS receipt_provider_id text;

CREATE INDEX IF NOT EXISTS idx_payments_receipt_pending
  ON public.payments (status, verification_status, created_at DESC)
  WHERE receipt_sent_at IS NULL;

-- Backfill item_type from existing category/type/plan metadata where missing
UPDATE public.payments
SET item_type = CASE
  WHEN lower(btrim(COALESCE(payment_category, payment_type, ''))) IN (
    'subscription', 'short_course', 'paid_material', 'tuition', 'exam_unlock', 'general'
  ) THEN lower(btrim(COALESCE(payment_category, payment_type)))
  WHEN lower(btrim(COALESCE(plan, ''))) LIKE 'short_course:%' OR lower(btrim(COALESCE(plan, ''))) IN ('short_course', 'course') THEN 'short_course'
  WHEN lower(btrim(COALESCE(plan, ''))) LIKE 'paid_material:%' OR lower(btrim(COALESCE(plan, ''))) IN ('paid_material', 'material', 'resource', 'past_paper', 'slide_deck') THEN 'paid_material'
  WHEN lower(btrim(COALESCE(plan, ''))) LIKE 'tuition_booking:%' OR lower(btrim(COALESCE(plan, ''))) IN ('tuition', 'lecturer_tuition', 'tuition_booking') THEN 'tuition'
  WHEN lower(btrim(COALESCE(plan, ''))) LIKE 'exam_unlock:%' OR lower(btrim(COALESCE(plan, ''))) IN ('exam_unlock', 'exam_pack') THEN 'exam_unlock'
  WHEN lower(btrim(COALESCE(plan, ''))) IN (
    'student', 'lecturer', 'lecturer_monthly', 'lecturer_annual',
    'subscription', 'subscription_30', 'monthly', 'quarterly', 'semester', 'annual', 'yearly', 'tier_1', 'tier_2', 'tier_2_pro'
  ) OR lower(btrim(COALESCE(plan, ''))) LIKE 'subscription:%' THEN 'subscription'
  ELSE 'general'
END
WHERE item_type IS NULL OR btrim(item_type) = '';

-- Backfill item_key from linked course_id, resource_id, metadata, or plan suffix
UPDATE public.payments
SET item_key = COALESCE(
  NULLIF(btrim(course_id::text), ''),
  NULLIF(btrim(resource_id::text), ''),
  NULLIF(btrim(metadata->>'course_id'), ''),
  NULLIF(btrim(metadata->>'resource_id'), ''),
  NULLIF(btrim(metadata->>'booking_id'), ''),
  CASE
    WHEN position(':' IN COALESCE(plan, '')) > 0
      THEN NULLIF(btrim(split_part(plan, ':', 2)), '')
    WHEN item_type = 'subscription' THEN 'monthly'
    ELSE id::text
  END
)
WHERE item_key IS NULL OR btrim(item_key) = '';

-- Backfill entitlement_expires_at for settled payments from linked user_entitlements
UPDATE public.payments p
SET entitlement_expires_at = ue.expires_at
FROM public.user_entitlements ue
WHERE ue.source_payment_id = p.id
  AND p.entitlement_expires_at IS NULL
  AND ue.expires_at IS NOT NULL;
