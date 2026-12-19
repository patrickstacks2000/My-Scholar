-- Migration: Strict Paid Access Entitlements, Mandatory Payment Reference Code,
-- Video Hub Source Type / 50MB Size Tracking, and Course Profile Preferences.
-- Safe and idempotent to run in Supabase SQL Editor.

BEGIN;

-- 1. Enforce mandatory non-blank Reference / SMS Code on public.payments
UPDATE public.payments
SET reference_code = COALESCE(
  NULLIF(trim(reference_code), ''),
  NULLIF(trim(payment_reference), ''),
  'LEGACY-' || left(id::text, 8)
)
WHERE reference_code IS NULL OR trim(reference_code) = '';

ALTER TABLE IF EXISTS public.payments
  DROP CONSTRAINT IF EXISTS payments_reference_code_required;

ALTER TABLE IF EXISTS public.payments
  ADD CONSTRAINT payments_reference_code_required
  CHECK (reference_code IS NOT NULL AND char_length(trim(reference_code)) > 0);

-- 2. Video Hub source_type / file_size_bytes + Paid Material columns on public.resources
ALTER TABLE IF EXISTS public.resources
  ADD COLUMN IF NOT EXISTS source_type text,
  ADD COLUMN IF NOT EXISTS file_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_zmw numeric(10,2) NOT NULL DEFAULT 0;

ALTER TABLE IF EXISTS public.resources
  DROP CONSTRAINT IF EXISTS resources_source_type_valid;

ALTER TABLE IF EXISTS public.resources
  ADD CONSTRAINT resources_source_type_valid
  CHECK (source_type IS NULL OR source_type IN ('uploaded_file', 'external_link'));

ALTER TABLE IF EXISTS public.resources
  DROP CONSTRAINT IF EXISTS resources_file_size_nonnegative;

ALTER TABLE IF EXISTS public.resources
  ADD CONSTRAINT resources_file_size_nonnegative
  CHECK (file_size_bytes IS NULL OR file_size_bytes >= 0);

ALTER TABLE IF EXISTS public.resources
  DROP CONSTRAINT IF EXISTS resources_price_zmw_nonnegative;

ALTER TABLE IF EXISTS public.resources
  ADD CONSTRAINT resources_price_zmw_nonnegative
  CHECK (price_zmw >= 0);

UPDATE public.resources
SET source_type = CASE
  WHEN COALESCE(media_url, '') ILIKE '%/storage/v1/object/%scholar-files%'
    OR COALESCE(video_url, '') ILIKE '%/storage/v1/object/%scholar-files%'
    THEN 'uploaded_file'
  ELSE 'external_link'
END
WHERE hub_type = 'video' AND source_type IS NULL;

-- 3. Course profile fields on public.profiles
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS enrolled_courses jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS teachable_courses jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS degree_level text;

-- 4. Strict verification columns on public.short_course_enrollments + fail-closed defaults
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'short_course_enrollments'
  ) THEN
    ALTER TABLE public.short_course_enrollments
      ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
      ADD COLUMN IF NOT EXISTS payment_verified boolean NOT NULL DEFAULT false,
      ADD COLUMN IF NOT EXISTS payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL;

    UPDATE public.short_course_enrollments
    SET payment_verified = true,
        status = 'active'
    WHERE payment_verified = false AND COALESCE(amount_paid_zmw, 0) > 0;
  END IF;
END $$;

-- Update RPC so verified short course activation marks both course_enrollments and short_course_enrollments active + verified
CREATE OR REPLACE FUNCTION public.activate_paid_short_course_enrollment(
  p_user_id uuid,
  p_course_id uuid,
  p_payment_id uuid
) RETURNS public.course_enrollments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments;
  v_course public.short_courses;
  v_enrollment public.course_enrollments;
  v_credit numeric(10,2);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_course_id::text), hashtext(p_user_id::text));
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id AND user_id = p_user_id AND status = 'approved';
  IF NOT FOUND OR v_payment.plan <> 'short_course:' || p_course_id::text THEN
    RAISE EXCEPTION 'approved_course_payment_required';
  END IF;
  SELECT * INTO v_course FROM public.short_courses WHERE id = p_course_id;
  IF NOT FOUND OR v_payment.amount_zmw <= 30 OR v_payment.amount_zmw >= 150
    OR abs(v_payment.amount_zmw - v_course.price_zmw) >= 0.01 THEN
    RAISE EXCEPTION 'short_course_payment_amount_mismatch';
  END IF;

  SELECT * INTO v_enrollment
  FROM public.course_enrollments
  WHERE user_id = p_user_id AND course_id = p_course_id;
  IF NOT FOUND THEN
    v_credit := CASE WHEN v_course.instructor_type = 'lecturer'
      THEN round(v_payment.amount_zmw * 0.70, 2) ELSE 0 END;
    INSERT INTO public.course_enrollments (
      user_id, course_id, payment_id, amount_paid_zmw, lecturer_credit_zmw
    ) VALUES (
      p_user_id, p_course_id, p_payment_id, v_payment.amount_zmw, v_credit
    ) RETURNING * INTO v_enrollment;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'short_course_enrollments'
  ) THEN
    INSERT INTO public.short_course_enrollments (
      user_id, course_id, amount_paid_zmw, completed_modules, completed_at, status, payment_verified, payment_id
    ) VALUES (
      p_user_id, p_course_id, v_payment.amount_zmw, '[]'::jsonb, NULL, 'active', true, p_payment_id
    )
    ON CONFLICT (user_id, course_id) DO UPDATE SET
      status = 'active',
      payment_verified = true,
      payment_id = COALESCE(public.short_course_enrollments.payment_id, EXCLUDED.payment_id),
      amount_paid_zmw = GREATEST(COALESCE(public.short_course_enrollments.amount_paid_zmw, 0), EXCLUDED.amount_paid_zmw);
  END IF;

  IF v_course.instructor_type = 'lecturer' AND v_course.lecturer_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.lecturer_ledger
      WHERE payment_id IS NOT DISTINCT FROM v_enrollment.payment_id
        AND source_type = 'short_course'
    ) THEN
    INSERT INTO public.lecturer_ledger (
      lecturer_id, course_id, payment_id, student_id, source_type,
      gross_amount_zmw, lecturer_share_zmw, platform_fee_zmw, payout_status
    ) VALUES (
      v_course.lecturer_id, p_course_id, v_enrollment.payment_id, p_user_id, 'short_course',
      v_enrollment.amount_paid_zmw, v_enrollment.lecturer_credit_zmw,
      round(v_enrollment.amount_paid_zmw - v_enrollment.lecturer_credit_zmw, 2),
      'ready_for_payout'
    );
  END IF;
  RETURN v_enrollment;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_paid_short_course_enrollment(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_paid_short_course_enrollment(uuid, uuid, uuid)
  TO service_role;

-- 5. Dedicated paid_material_unlocks table (never unlocked by ZMW 30 monthly subscription)
CREATE TABLE IF NOT EXISTS public.paid_material_unlocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  resource_id uuid NOT NULL REFERENCES public.resources(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.payments(id) ON DELETE SET NULL,
  verified boolean NOT NULL DEFAULT false,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, resource_id)
);

CREATE INDEX IF NOT EXISTS idx_paid_material_unlocks_user
  ON public.paid_material_unlocks (user_id, verified);

ALTER TABLE public.paid_material_unlocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS paid_material_unlocks_read_own ON public.paid_material_unlocks;
CREATE POLICY paid_material_unlocks_read_own ON public.paid_material_unlocks
  FOR SELECT TO authenticated
  USING (user_id = auth.uid());

REVOKE INSERT, UPDATE, DELETE ON public.paid_material_unlocks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.paid_material_unlocks TO authenticated;
GRANT ALL ON public.paid_material_unlocks TO service_role;

COMMIT;
