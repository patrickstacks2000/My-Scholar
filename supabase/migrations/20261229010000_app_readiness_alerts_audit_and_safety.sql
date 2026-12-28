-- =============================================================================
-- Migration: App-Readiness Tables, Payment Audit Notes, Notifications & Safety
-- Idempotent: safe to run in Supabase SQL Editor. Never alters existing rows
-- destructively and keeps all privileged RPCs restricted to service_role.
-- =============================================================================

BEGIN;

-- 1) Transactional Web Push Subscriptions
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text,
  auth text,
  platform text NOT NULL DEFAULT 'web',
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT push_subscriptions_user_endpoint_unique UNIQUE (user_id, endpoint)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id
  ON public.push_subscriptions (user_id, updated_at DESC);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS push_subscriptions_select_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_select_own
  ON public.push_subscriptions FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS push_subscriptions_insert_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_insert_own
  ON public.push_subscriptions FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS push_subscriptions_update_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_update_own
  ON public.push_subscriptions FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS push_subscriptions_delete_own ON public.push_subscriptions;
CREATE POLICY push_subscriptions_delete_own
  ON public.push_subscriptions FOR DELETE TO authenticated
  USING (user_id = auth.uid());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;

-- 2) Transactional In-App Notifications Drawer Feed
CREATE TABLE IF NOT EXISTS public.in_app_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  category text NOT NULL DEFAULT 'general',
  link_section text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_in_app_notifications_user_created
  ON public.in_app_notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_in_app_notifications_user_unread
  ON public.in_app_notifications (user_id, read_at)
  WHERE read_at IS NULL;

ALTER TABLE public.in_app_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS in_app_notifications_select_own ON public.in_app_notifications;
CREATE POLICY in_app_notifications_select_own
  ON public.in_app_notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS in_app_notifications_update_own ON public.in_app_notifications;
CREATE POLICY in_app_notifications_update_own
  ON public.in_app_notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

REVOKE INSERT, DELETE ON public.in_app_notifications FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.in_app_notifications TO authenticated;
GRANT ALL ON public.in_app_notifications TO service_role;

-- 3) Payment Audit Notes, Lifecycle Expiry & Audit Trail
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS admin_notes text,
  ADD COLUMN IF NOT EXISTS rejection_reason text,
  ADD COLUMN IF NOT EXISTS audit_log jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_payments_status_created_at
  ON public.payments (status, created_at DESC);

-- 4) Client Crash & Latency Telemetry Table (server service_role writes only)
CREATE TABLE IF NOT EXISTS public.client_telemetry_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  event_type text NOT NULL CHECK (event_type IN ('crash', 'error', 'latency')),
  route text,
  endpoint text,
  message text,
  stack_preview text,
  latency_ms integer,
  status_code integer,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_client_telemetry_created
  ON public.client_telemetry_events (created_at DESC);

ALTER TABLE public.client_telemetry_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_telemetry_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.client_telemetry_events TO service_role;

-- 5) Safety Controls: Ensure dm_blocks & dm_reports exist with strict RLS
CREATE TABLE IF NOT EXISTS public.dm_blocks (
  blocker_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);

ALTER TABLE public.dm_blocks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dm_blocks_manage_own ON public.dm_blocks;
CREATE POLICY dm_blocks_manage_own
  ON public.dm_blocks FOR ALL TO authenticated
  USING (blocker_id = auth.uid())
  WITH CHECK (blocker_id = auth.uid());
GRANT SELECT, INSERT, DELETE ON public.dm_blocks TO authenticated;
GRANT ALL ON public.dm_blocks TO service_role;

CREATE TABLE IF NOT EXISTS public.dm_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  thread_id uuid,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.dm_reports ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS dm_reports_insert_own ON public.dm_reports;
CREATE POLICY dm_reports_insert_own
  ON public.dm_reports FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid());
DROP POLICY IF EXISTS dm_reports_select_own ON public.dm_reports;
CREATE POLICY dm_reports_select_own
  ON public.dm_reports FOR SELECT TO authenticated
  USING (reporter_id = auth.uid());
GRANT SELECT, INSERT ON public.dm_reports TO authenticated;
GRANT ALL ON public.dm_reports TO service_role;

-- 6) Ensure deletion_requests audit table exists for 21-day DPA compliance
CREATE TABLE IF NOT EXISTS public.deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  email text,
  username text,
  status text NOT NULL DEFAULT 'pending',
  requested_at timestamptz NOT NULL DEFAULT now(),
  sla_due_at timestamptz,
  processed_at timestamptz
);

ALTER TABLE public.deletion_requests ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS deletion_requests_insert_own ON public.deletion_requests;
CREATE POLICY deletion_requests_insert_own
  ON public.deletion_requests FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());
DROP POLICY IF EXISTS deletion_requests_select_own ON public.deletion_requests;
CREATE POLICY deletion_requests_select_own
  ON public.deletion_requests FOR SELECT TO authenticated
  USING (user_id = auth.uid());
GRANT SELECT, INSERT ON public.deletion_requests TO authenticated;
GRANT ALL ON public.deletion_requests TO service_role;

-- 7) Harden RPC privileges: keep payment/entitlement/exam-reset RPCs restricted to service_role
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT p.oid::regprocedure AS sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname IN (
        'approve_payment_and_grant_access',
        'revoke_entitlements_for_payment',
        'activate_subscription_from_payment',
        'activate_paid_short_course_enrollment',
        'reset_short_course_final_exam'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END;
$$;

COMMIT;
