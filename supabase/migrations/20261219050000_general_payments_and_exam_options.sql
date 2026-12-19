-- General Manual-Verification Payments & Practice Exam Duration/Difficulty Support
-- Safe and idempotent to run multiple times in Supabase SQL Editor.

-- 1. Upgrade public.payments for flexible manual-verification payment requests
ALTER TABLE IF EXISTS public.payments
  ALTER COLUMN plan DROP NOT NULL,
  ALTER COLUMN payer_phone DROP NOT NULL,
  ALTER COLUMN payment_reference DROP NOT NULL;

ALTER TABLE IF EXISTS public.payments
  ALTER COLUMN provider SET DEFAULT 'airtel_money',
  ALTER COLUMN status SET DEFAULT 'pending';

ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS payment_purpose text,
  ADD COLUMN IF NOT EXISTS payment_category text NOT NULL DEFAULT 'general',
  ADD COLUMN IF NOT EXISTS reference_code text,
  ADD COLUMN IF NOT EXISTS verification_status text NOT NULL DEFAULT 'pending_verification',
  ADD COLUMN IF NOT EXISTS verified_by text,
  ADD COLUMN IF NOT EXISTS verified_at timestamptz;

-- Backfill verification_status for existing historical rows
UPDATE public.payments
SET verification_status = CASE
  WHEN status IN ('approved', 'completed') THEN 'verified'
  WHEN status = 'rejected' THEN 'rejected'
  ELSE 'pending_verification'
END
WHERE verification_status IS NULL OR verification_status = 'pending_verification';

-- Replace strict unique index on payment_reference with a partial unique index for non-empty values
DROP INDEX IF EXISTS public.idx_payments_reference_unique;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference_unique
  ON public.payments (lower(trim(payment_reference)))
  WHERE payment_reference IS NOT NULL AND trim(payment_reference) <> '';

CREATE INDEX IF NOT EXISTS idx_payments_verification_status
  ON public.payments (verification_status, created_at DESC);

-- Replace any strict tier/amount/status CHECK constraints dynamically if present
DO $$
DECLARE
  r RECORD;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.payments'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%amount_zmw%'
        OR pg_get_constraintdef(oid) ILIKE '%status%'
        OR pg_get_constraintdef(oid) ILIKE '%plan%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE IF EXISTS public.payments
  ADD CONSTRAINT payments_amount_zmw_positive CHECK (amount_zmw > 0),
  ADD CONSTRAINT payments_status_valid CHECK (status IN ('pending', 'approved', 'completed', 'rejected', 'refunded')),
  ADD CONSTRAINT payments_verification_status_valid CHECK (
    verification_status IN ('pending_verification', 'verified', 'rejected')
  );

-- 2. Add difficulty option to public.practice_exams
ALTER TABLE IF EXISTS public.practice_exams
  ADD COLUMN IF NOT EXISTS difficulty text DEFAULT 'medium';

ALTER TABLE IF EXISTS public.practice_exams
  DROP CONSTRAINT IF EXISTS practice_exams_difficulty_check;

ALTER TABLE IF EXISTS public.practice_exams
  ADD CONSTRAINT practice_exams_difficulty_check
  CHECK (difficulty IS NULL OR difficulty IN ('easy', 'medium', 'hard'));
