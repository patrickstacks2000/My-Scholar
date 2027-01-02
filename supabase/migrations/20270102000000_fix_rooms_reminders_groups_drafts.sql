-- =============================================================================
-- MyScholar: Fix missing study_rooms / study_battles, study_groups.course_code,
-- email_reminders RLS policies, and research_drafts.author_id
-- Idempotent migration — safe to run multiple times (Project: vppnkktmckbnjehzpnbq)
-- =============================================================================

BEGIN;

-- ============================================================================
-- 1. public.study_rooms (fixes 404 PGRST205)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_name text NOT NULL CHECK (char_length(trim(room_name)) >= 2 AND char_length(room_name) <= 140),
  topic text NOT NULL DEFAULT 'General Studies' CHECK (char_length(topic) <= 80),
  max_participants integer NOT NULL DEFAULT 10 CHECK (max_participants >= 2 AND max_participants <= 100),
  participants_count integer NOT NULL DEFAULT 1 CHECK (participants_count >= 1),
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'scheduled', 'ended')),
  scheduled_time text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.study_rooms
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scheduled_time text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_study_rooms_status_created
  ON public.study_rooms (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_rooms_host_id
  ON public.study_rooms (host_id);

ALTER TABLE public.study_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_rooms_select_authenticated" ON public.study_rooms;
CREATE POLICY "study_rooms_select_authenticated" ON public.study_rooms
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "study_rooms_insert_host" ON public.study_rooms;
CREATE POLICY "study_rooms_insert_host" ON public.study_rooms
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "study_rooms_update_host" ON public.study_rooms;
CREATE POLICY "study_rooms_update_host" ON public.study_rooms
  FOR UPDATE TO authenticated
  USING (auth.uid() = host_id)
  WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "study_rooms_delete_host" ON public.study_rooms;
CREATE POLICY "study_rooms_delete_host" ON public.study_rooms
  FOR DELETE TO authenticated
  USING (auth.uid() = host_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_rooms TO authenticated;
GRANT ALL ON public.study_rooms TO service_role;

-- ============================================================================
-- 2. public.study_battles (fixes 404 PGRST205)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.study_battles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (char_length(trim(title)) >= 2 AND char_length(title) <= 140),
  topic text NOT NULL DEFAULT 'General Studies' CHECK (char_length(topic) <= 80),
  max_participants integer NOT NULL DEFAULT 10 CHECK (max_participants >= 2 AND max_participants <= 100),
  participants_count integer NOT NULL DEFAULT 1 CHECK (participants_count >= 1),
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'scheduled', 'ended')),
  scheduled_time text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.study_battles
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS scheduled_time text,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_study_battles_status_created
  ON public.study_battles (status, created_at DESC);

ALTER TABLE public.study_battles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_battles_select_authenticated" ON public.study_battles;
CREATE POLICY "study_battles_select_authenticated" ON public.study_battles
  FOR SELECT TO authenticated
  USING (is_demo = false);

DROP POLICY IF EXISTS "study_battles_insert_host" ON public.study_battles;
CREATE POLICY "study_battles_insert_host" ON public.study_battles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = host_id AND is_demo = false);

DROP POLICY IF EXISTS "study_battles_update_host" ON public.study_battles;
CREATE POLICY "study_battles_update_host" ON public.study_battles
  FOR UPDATE TO authenticated
  USING (auth.uid() = host_id)
  WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "study_battles_delete_host" ON public.study_battles;
CREATE POLICY "study_battles_delete_host" ON public.study_battles
  FOR DELETE TO authenticated
  USING (auth.uid() = host_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_battles TO authenticated;
GRANT ALL ON public.study_battles TO service_role;

-- ============================================================================
-- 3. public.study_groups.course_code default & backfill
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.study_groups') IS NOT NULL THEN
    ALTER TABLE public.study_groups
      ADD COLUMN IF NOT EXISTS course_code text DEFAULT 'GENERAL';
    UPDATE public.study_groups
      SET course_code = 'GENERAL'
      WHERE course_code IS NULL OR btrim(course_code) = '';
    ALTER TABLE public.study_groups
      ALTER COLUMN course_code SET DEFAULT 'GENERAL';
  END IF;
END $$;

-- ============================================================================
-- 4. public.email_reminders (fixes 403 RLS insert error)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.email_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL UNIQUE,
  recipient_email text,
  reminder_type text NOT NULL DEFAULT 'custom',
  channel text NOT NULL DEFAULT 'email',
  subject text NOT NULL,
  html_body text NOT NULL,
  text_body text NOT NULL,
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
  ADD COLUMN IF NOT EXISTS attempts int DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_error text,
  ADD COLUMN IF NOT EXISTS sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.email_reminders
  ALTER COLUMN recipient_email DROP NOT NULL,
  ALTER COLUMN recipient_email SET DEFAULT NULL,
  ALTER COLUMN reminder_type SET DEFAULT 'custom',
  ALTER COLUMN channel SET DEFAULT 'email',
  ALTER COLUMN status SET DEFAULT 'pending',
  ALTER COLUMN attempts SET DEFAULT 0;

-- Fast index for post comments retrieval
CREATE INDEX IF NOT EXISTS idx_social_comments_post_created
  ON public.social_comments (post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_social_comments_author_id
  ON public.social_comments (author_id);

ALTER TABLE public.email_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_reminders_select_own" ON public.email_reminders;
CREATE POLICY "email_reminders_select_own" ON public.email_reminders
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "email_reminders_insert_own" ON public.email_reminders;
CREATE POLICY "email_reminders_insert_own" ON public.email_reminders
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND COALESCE(status, 'pending') = 'pending'
    AND COALESCE(attempts, 0) = 0
    AND sent_at IS NULL
  );

DROP POLICY IF EXISTS "email_reminders_update_own_pending" ON public.email_reminders;
CREATE POLICY "email_reminders_update_own_pending" ON public.email_reminders
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND status = 'pending')
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

DROP POLICY IF EXISTS "email_reminders_delete_own" ON public.email_reminders;
CREATE POLICY "email_reminders_delete_own" ON public.email_reminders
  FOR DELETE TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "email_reminders_service_role_all" ON public.email_reminders;
CREATE POLICY "email_reminders_service_role_all" ON public.email_reminders
  FOR ALL TO service_role
  USING (true)
  WITH CHECK (true);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_reminders TO authenticated;
GRANT ALL ON public.email_reminders TO service_role;

-- ============================================================================
-- 5. public.research_drafts.author_id (fixes 23502 not-null error)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.research_drafts') IS NOT NULL THEN
    ALTER TABLE public.research_drafts
      ADD COLUMN IF NOT EXISTS author_id uuid REFERENCES auth.users(id) ON DELETE SET NULL;
    ALTER TABLE public.research_drafts
      ALTER COLUMN author_id SET DEFAULT auth.uid(),
      ALTER COLUMN author_id DROP NOT NULL;

    -- Backfill author_id from owning project's student_id when null
    UPDATE public.research_drafts rd
    SET author_id = rp.student_id
    FROM public.research_projects rp
    WHERE rd.project_id = rp.id
      AND rd.author_id IS NULL;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';

COMMIT;
