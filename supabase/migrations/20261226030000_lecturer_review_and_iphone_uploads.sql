-- =============================================================================
-- My Scholar: Align lecturer review statuses/columns and enable iPhone HEIC/HEIF
-- + 50 MB uploads in the lecturer-credentials storage bucket.
-- Safe and idempotent to run in the Supabase SQL Editor.
-- =============================================================================

-- 1. Ensure extended lecturer review columns exist on public.profiles
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS avatar_url text,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS courses_taught jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS specialization text,
  ADD COLUMN IF NOT EXISTS teaching_experience_summary text,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS teaching_mode text DEFAULT 'online',
  ADD COLUMN IF NOT EXISTS availability text,
  ADD COLUMN IF NOT EXISTS is_verified_lecturer boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS lecturer_status text DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS lecturer_submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS ai_screening_status text,
  ADD COLUMN IF NOT EXISTS ai_screening_summary jsonb,
  ADD COLUMN IF NOT EXISTS ai_screening_score integer,
  ADD COLUMN IF NOT EXISTS admin_note text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by text;

-- 2. Expand profiles.verification_status CHECK constraint (if present) so all admin actions succeed
DO $$
DECLARE
  v_con record;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'profiles'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%verification_status%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'verification_status'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT profiles_verification_status_check
      CHECK (
        verification_status IS NULL OR
        verification_status IN (
          'draft', 'pending', 'pending_review', 'changes_requested',
          'approved', 'verified', 'rejected', 'suspended', 'revoked'
        )
      );
  END IF;
END $$;

-- 3. Expand lecturer_verifications.status CHECK constraint to include 'suspended'
DO $$
DECLARE
  v_con record;
BEGIN
  IF to_regclass('public.lecturer_verifications') IS NOT NULL THEN
    FOR v_con IN
      SELECT c.conname
      FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE n.nspname = 'public'
        AND t.relname = 'lecturer_verifications'
        AND c.contype = 'c'
        AND pg_get_constraintdef(c.oid) ILIKE '%status%'
        AND pg_get_constraintdef(c.oid) NOT ILIKE '%ai_screening_status%'
    LOOP
      EXECUTE format('ALTER TABLE public.lecturer_verifications DROP CONSTRAINT IF EXISTS %I', v_con.conname);
    END LOOP;

    ALTER TABLE public.lecturer_verifications
      ADD CONSTRAINT lecturer_verifications_status_check
      CHECK (
        status IN (
          'draft', 'pending', 'pending_review', 'changes_requested',
          'approved', 'rejected', 'suspended'
        )
      );
  END IF;
END $$;

-- 4. Allow iPhone HEIC/HEIF images and 50 MB uploads in lecturer-credentials bucket
UPDATE storage.buckets
SET
  file_size_limit = 52428800, -- 50 MB
  allowed_mime_types = ARRAY[
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream'
  ]
WHERE id = 'lecturer-credentials';
