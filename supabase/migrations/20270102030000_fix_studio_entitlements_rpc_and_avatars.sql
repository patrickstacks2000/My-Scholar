-- ============================================================================
-- 20270102030000_fix_studio_entitlements_rpc_and_avatars.sql
--
-- Idempotent unified schema alignment for MyScholar (vppnkktmckbnjehzpnbq):
--   1. Grants EXECUTE on public.get_email_by_username(text) to anon/authenticated
--   2. Ensures public.entitlement_ledger columns & own-read RLS exist
--   3. Relaxes public.email_reminders columns/constraints (nullable recipient_email,
--      safe reminder_type/channel/status CHECK constraints)
--   4. Aligns public.short_courses (auto-slug fallback trigger, 0..500 ZMW price)
--      and public.course_modules (slides_json jsonb)
--   5. Aligns public.tuition_bookings (offered_rate_zmw, offer_note, >= 0 amount)
--   6. Aligns public.profiles lecturer fields & 0..500 ZMW session_rate_zmw
--   7. Reloads PostgREST schema cache
-- ============================================================================

-- 1. Grant EXECUTE on get_email_by_username RPC if present
DO $$
BEGIN
  IF to_regprocedure('public.get_email_by_username(text)') IS NOT NULL THEN
    GRANT EXECUTE ON FUNCTION public.get_email_by_username(text) TO anon, authenticated, service_role;
  END IF;
END $$;

-- 2. Align public.entitlement_ledger
CREATE TABLE IF NOT EXISTS public.entitlement_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  item_type text NOT NULL DEFAULT 'subscription',
  item_key text NOT NULL,
  billing_mode text,
  periods int DEFAULT 1,
  source_payment_id uuid,
  status text NOT NULL DEFAULT 'active',
  starts_at timestamptz DEFAULT now(),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.entitlement_ledger
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'subscription',
  ADD COLUMN IF NOT EXISTS item_key text,
  ADD COLUMN IF NOT EXISTS billing_mode text,
  ADD COLUMN IF NOT EXISTS periods int DEFAULT 1,
  ADD COLUMN IF NOT EXISTS source_payment_id uuid,
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS starts_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.entitlement_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "entitlement_ledger_select_own" ON public.entitlement_ledger;
CREATE POLICY "entitlement_ledger_select_own"
  ON public.entitlement_ledger
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

-- 3. Align public.email_reminders columns & CHECK constraints
CREATE TABLE IF NOT EXISTS public.email_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL UNIQUE,
  recipient_email text,
  reminder_type text NOT NULL DEFAULT 'custom',
  channel text NOT NULL DEFAULT 'email',
  subject text NOT NULL DEFAULT 'MyScholar Reminder',
  html_body text NOT NULL DEFAULT '',
  text_body text NOT NULL DEFAULT '',
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending',
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.email_reminders
  ADD COLUMN IF NOT EXISTS recipient_email text,
  ADD COLUMN IF NOT EXISTS reminder_type text DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS channel text DEFAULT 'email',
  ADD COLUMN IF NOT EXISTS subject text DEFAULT 'MyScholar Reminder',
  ADD COLUMN IF NOT EXISTS html_body text DEFAULT '',
  ADD COLUMN IF NOT EXISTS text_body text DEFAULT '',
  ADD COLUMN IF NOT EXISTS scheduled_for timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS attempts int DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.email_reminders
  ALTER COLUMN recipient_email DROP NOT NULL,
  ALTER COLUMN recipient_email SET DEFAULT NULL;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.email_reminders'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) ILIKE '%reminder_type%'
        OR pg_get_constraintdef(oid) ILIKE '%channel%'
        OR pg_get_constraintdef(oid) ILIKE '%status%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.email_reminders DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.email_reminders
  ADD CONSTRAINT email_reminders_reminder_type_check
    CHECK (reminder_type IN ('exam_countdown', 'weekly_topic', 'renewal_reminder_3d', 'grace_period', 'custom')),
  ADD CONSTRAINT email_reminders_channel_check
    CHECK (channel IN ('email', 'in_app', 'both')),
  ADD CONSTRAINT email_reminders_status_check
    CHECK (status IN ('pending', 'processing', 'sent', 'failed'));

-- 4. Align public.short_courses (auto-slug fallback + 0..500 ZMW) & public.course_modules (slides_json)
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.short_courses') IS NOT NULL THEN
    ALTER TABLE public.short_courses
      ADD COLUMN IF NOT EXISTS slug text,
      ADD COLUMN IF NOT EXISTS institution_code text DEFAULT 'GEN',
      ADD COLUMN IF NOT EXISTS preview_slide_limit int DEFAULT 2,
      ADD COLUMN IF NOT EXISTS is_published boolean DEFAULT true;

    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.short_courses'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%price_zmw%'
    LOOP
      EXECUTE format('ALTER TABLE public.short_courses DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    ALTER TABLE public.short_courses
      ADD CONSTRAINT short_courses_price_zmw_check
      CHECK (price_zmw IS NULL OR (price_zmw >= 0 AND price_zmw <= 500));
  END IF;

  IF to_regclass('public.course_modules') IS NOT NULL THEN
    ALTER TABLE public.course_modules
      ADD COLUMN IF NOT EXISTS slides_json jsonb NOT NULL DEFAULT '[]'::jsonb;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ensure_short_course_slug()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  base_slug text;
BEGIN
  IF NEW.slug IS NULL OR btrim(NEW.slug) = '' THEN
    base_slug := lower(regexp_replace(coalesce(NEW.title, 'course'), '[^a-zA-Z0-9]+', '-', 'g'));
    base_slug := trim(both '-' FROM base_slug);
    IF base_slug = '' THEN
      base_slug := 'course';
    END IF;
    NEW.slug := left(base_slug, 64) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
  END IF;
  IF NEW.institution_code IS NULL OR btrim(NEW.institution_code) = '' THEN
    NEW.institution_code := 'GEN';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.short_courses') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_ensure_short_course_slug ON public.short_courses;
    CREATE TRIGGER trg_ensure_short_course_slug
      BEFORE INSERT OR UPDATE ON public.short_courses
      FOR EACH ROW
      EXECUTE FUNCTION public.ensure_short_course_slug();
  END IF;
END $$;

-- 5. Align public.tuition_bookings (custom offers & free ZMW 0 requests)
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.tuition_bookings') IS NOT NULL THEN
    ALTER TABLE public.tuition_bookings
      ADD COLUMN IF NOT EXISTS offered_rate_zmw numeric,
      ADD COLUMN IF NOT EXISTS offer_note text;

    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.tuition_bookings'::regclass
        AND contype = 'c'
        AND (
          pg_get_constraintdef(oid) ILIKE '%gross_amount_zmw%'
          OR pg_get_constraintdef(oid) ILIKE '%offered_rate_zmw%'
        )
    LOOP
      EXECUTE format('ALTER TABLE public.tuition_bookings DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    ALTER TABLE public.tuition_bookings
      ADD CONSTRAINT tuition_bookings_gross_amount_nonneg_check
      CHECK (gross_amount_zmw IS NULL OR gross_amount_zmw >= 0);

    ALTER TABLE public.tuition_bookings
      ADD CONSTRAINT tuition_bookings_offered_rate_range_check
      CHECK (offered_rate_zmw IS NULL OR (offered_rate_zmw >= 0 AND offered_rate_zmw <= 500));
  END IF;
END $$;

-- 6. Align public.profiles lecturer profile columns & 0..500 ZMW session rate
DO $$
DECLARE
  r record;
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS avatar_url text,
      ADD COLUMN IF NOT EXISTS department text,
      ADD COLUMN IF NOT EXISTS courses_taught text,
      ADD COLUMN IF NOT EXISTS specialization text,
      ADD COLUMN IF NOT EXISTS teaching_experience_summary text,
      ADD COLUMN IF NOT EXISTS bio text,
      ADD COLUMN IF NOT EXISTS teaching_mode text,
      ADD COLUMN IF NOT EXISTS availability text,
      ADD COLUMN IF NOT EXISTS additional_proof_docs jsonb DEFAULT '[]'::jsonb,
      ADD COLUMN IF NOT EXISTS session_rate_zmw numeric,
      ADD COLUMN IF NOT EXISTS is_verified_lecturer boolean DEFAULT false,
      ADD COLUMN IF NOT EXISTS lecturer_status text;

    FOR r IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.profiles'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%session_rate_zmw%'
    LOOP
      EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;

    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_session_rate_zmw_check
      CHECK (session_rate_zmw IS NULL OR (session_rate_zmw >= 0 AND session_rate_zmw <= 500));
  END IF;
END $$;

-- 7. Ensure PostgREST refreshes its schema cache immediately
NOTIFY pgrst, 'reload schema';
