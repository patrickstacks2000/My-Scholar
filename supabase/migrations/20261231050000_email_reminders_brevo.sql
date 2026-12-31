-- ============================================================================
-- 20261231050000_email_reminders_brevo.sql
--
-- Replaces WhatsApp push reminders with scheduled Brevo transactional emails.
-- Creates public.email_reminders with strict RLS, service_role access,
-- and an atomic claim_due_email_reminders() RPC using FOR UPDATE SKIP LOCKED.
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.email_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  dedupe_key text NOT NULL UNIQUE,
  recipient_email text,
  reminder_type text NOT NULL DEFAULT 'custom'
    CHECK (reminder_type IN ('exam_countdown', 'weekly_topic', 'renewal_reminder_3d', 'grace_period', 'custom')),
  channel text NOT NULL DEFAULT 'email'
    CHECK (channel IN ('email', 'in_app', 'both')),
  subject text NOT NULL,
  html_body text NOT NULL,
  text_body text NOT NULL,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed')),
  attempts int NOT NULL DEFAULT 0,
  last_error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Guard columns in case table was previously created with fewer columns
ALTER TABLE public.email_reminders
  ADD COLUMN IF NOT EXISTS recipient_email text,
  ADD COLUMN IF NOT EXISTS reminder_type text NOT NULL DEFAULT 'custom',
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'email',
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- Fast polling index for dispatch-email-reminders Edge Function
CREATE INDEX IF NOT EXISTS idx_email_reminders_due_pending
  ON public.email_reminders (scheduled_for ASC)
  WHERE status = 'pending';

-- Fast user lookup index for Study Calendar / Settings UI
CREATE INDEX IF NOT EXISTS idx_email_reminders_user_scheduled
  ON public.email_reminders (user_id, scheduled_for ASC);

-- Auto-maintain updated_at
CREATE OR REPLACE FUNCTION public.touch_email_reminders_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_email_reminders_updated_at ON public.email_reminders;
CREATE TRIGGER trg_email_reminders_updated_at
  BEFORE UPDATE ON public.email_reminders
  FOR EACH ROW
  EXECUTE FUNCTION public.touch_email_reminders_updated_at();

-- Enable strict Row Level Security
ALTER TABLE public.email_reminders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "email_reminders_select_own" ON public.email_reminders;
CREATE POLICY "email_reminders_select_own"
  ON public.email_reminders
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "email_reminders_insert_own" ON public.email_reminders;
CREATE POLICY "email_reminders_insert_own"
  ON public.email_reminders
  FOR INSERT
  TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND status = 'pending'
    AND attempts = 0
    AND sent_at IS NULL
  );

DROP POLICY IF EXISTS "email_reminders_update_own_pending" ON public.email_reminders;
CREATE POLICY "email_reminders_update_own_pending"
  ON public.email_reminders
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id AND status = 'pending')
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

DROP POLICY IF EXISTS "email_reminders_delete_own" ON public.email_reminders;
CREATE POLICY "email_reminders_delete_own"
  ON public.email_reminders
  FOR DELETE
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "email_reminders_service_role_all" ON public.email_reminders;
CREATE POLICY "email_reminders_service_role_all"
  ON public.email_reminders
  FOR ALL
  TO service_role
  USING (true)
  WITH CHECK (true);

REVOKE ALL ON public.email_reminders FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.email_reminders TO authenticated;
GRANT ALL ON public.email_reminders TO service_role;

-- Atomic batch-claiming RPC used by dispatch-email-reminders Edge Function.
-- Uses FOR UPDATE SKIP LOCKED so concurrent cron ticks never double-send.
CREATE OR REPLACE FUNCTION public.claim_due_email_reminders(
  p_batch_size int DEFAULT 25
)
RETURNS SETOF public.email_reminders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(p_batch_size, 25), 100));
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT er.id
    FROM public.email_reminders er
    WHERE er.status = 'pending'
      AND er.scheduled_for <= now()
      AND er.channel IN ('email', 'both')
    ORDER BY er.scheduled_for ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.email_reminders er
  SET
    status = 'processing',
    attempts = er.attempts + 1,
    updated_at = now()
  FROM claimed
  WHERE er.id = claimed.id
  RETURNING er.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_due_email_reminders(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_email_reminders(int) TO service_role;

-- Optional helper RPC to mark due in_app-only reminders as delivered into public.notifications
CREATE OR REPLACE FUNCTION public.claim_due_in_app_reminders(
  p_batch_size int DEFAULT 25
)
RETURNS SETOF public.email_reminders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_limit int := GREATEST(1, LEAST(COALESCE(p_batch_size, 25), 100));
BEGIN
  RETURN QUERY
  WITH claimed AS (
    SELECT er.id
    FROM public.email_reminders er
    WHERE er.status = 'pending'
      AND er.scheduled_for <= now()
      AND er.channel = 'in_app'
    ORDER BY er.scheduled_for ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  )
  UPDATE public.email_reminders er
  SET
    status = 'processing',
    attempts = er.attempts + 1,
    updated_at = now()
  FROM claimed
  WHERE er.id = claimed.id
  RETURNING er.*;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_due_in_app_reminders(int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_due_in_app_reminders(int) TO service_role;
