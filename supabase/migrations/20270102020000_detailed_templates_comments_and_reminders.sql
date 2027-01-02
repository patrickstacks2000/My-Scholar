-- =============================================================================
-- MyScholar Migration: Detailed Academic Research Templates, Social Comment Indexes,
-- and Email Reminders recipient_email NULL constraint fix
-- Idempotent migration for live Supabase project: vppnkktmckbnjehzpnbq
-- =============================================================================

BEGIN;

-- 1. Fix recipient_email in email_reminders (allow NULL for in-app reminders)
DO $$
BEGIN
  IF to_regclass('public.email_reminders') IS NOT NULL THEN
    ALTER TABLE public.email_reminders ALTER COLUMN recipient_email DROP NOT NULL;
    ALTER TABLE public.email_reminders ALTER COLUMN recipient_email SET DEFAULT NULL;
  END IF;
END $$;

-- 2. Accelerate Social Hub comments queries with composite index
DO $$
BEGIN
  IF to_regclass('public.social_comments') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_social_comments_post_created ON public.social_comments (post_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_social_comments_author_id ON public.social_comments (author_id);
  END IF;
END $$;

COMMIT;
