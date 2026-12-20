-- Hybrid Lecturer Onboarding, Complete Lecturer Profile Gate, AI Pre-Screening & Admin Approval
-- Idempotent migration: safe to run repeatedly on Supabase PostgreSQL.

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

-- Backfill existing approved lecturers cleanly
UPDATE public.profiles
SET
  is_verified_lecturer = true,
  lecturer_status = 'approved'
WHERE role = 'lecturer'
  AND lecturer_verified = true
  AND LOWER(COALESCE(verification_status, '')) = 'approved'
  AND COALESCE(is_verified_lecturer, false) = false;

-- Audit & AI pre-screening table for lecturer verification submissions
CREATE TABLE IF NOT EXISTS public.lecturer_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lecturer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('draft', 'pending_review', 'approved', 'changes_requested', 'rejected')),
  snapshot_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_screening_status text
    CHECK (ai_screening_status IS NULL OR ai_screening_status IN ('ready_for_approval', 'needs_review', 'flagged')),
  ai_screening_summary jsonb DEFAULT '[]'::jsonb,
  ai_screening_score integer CHECK (ai_screening_score IS NULL OR (ai_screening_score >= 0 AND ai_screening_score <= 100)),
  admin_note text,
  rejection_reason text,
  reviewed_by text,
  reviewed_at timestamptz,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lecturer_verifications_lecturer_id
  ON public.lecturer_verifications(lecturer_id, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_lecturer_verifications_status
  ON public.lecturer_verifications(status, submitted_at DESC);

ALTER TABLE public.lecturer_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Lecturers can view own verification records" ON public.lecturer_verifications;
CREATE POLICY "Lecturers can view own verification records"
  ON public.lecturer_verifications
  FOR SELECT
  USING (auth.uid() = lecturer_id);
