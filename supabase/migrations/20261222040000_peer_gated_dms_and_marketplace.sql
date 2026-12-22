-- =============================================================================
-- My Scholar — Payments Plan Check, Peer-Gated DMs, and Marketplace Profiles
-- Idempotent additive migration (safe to run multiple times)
-- =============================================================================

-- 1. Ensure payments_plan_check permits short_course, paid_material, subscription, tuition, exam_unlock, general
ALTER TABLE IF EXISTS public.payments
  DROP CONSTRAINT IF EXISTS payments_plan_check;

ALTER TABLE IF EXISTS public.payments
  ADD CONSTRAINT payments_plan_check
  CHECK (
    plan IS NULL OR
    plan IN (
      'short_course',
      'paid_material',
      'subscription',
      'tuition',
      'exam_unlock',
      'general',
      'trial',
      'tier_2',
      'monthly',
      'yearly',
      'annual'
    )
    OR plan LIKE 'short_course:%'
    OR plan LIKE 'paid_material:%'
  );

-- 2. Synced Marketplace Player flag & marketplace_profiles table
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS is_marketplace_player boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.marketplace_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  username text,
  full_name text,
  role text NOT NULL DEFAULT 'student',
  headline text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_marketplace_profiles_user_id
  ON public.marketplace_profiles (user_id);

ALTER TABLE public.marketplace_profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "marketplace_profiles_select_authenticated" ON public.marketplace_profiles;
CREATE POLICY "marketplace_profiles_select_authenticated" ON public.marketplace_profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "marketplace_profiles_manage_own" ON public.marketplace_profiles;
CREATE POLICY "marketplace_profiles_manage_own" ON public.marketplace_profiles
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. Authoritative are_peers(a, b) helper function backed by peer_connections
CREATE OR REPLACE FUNCTION public.are_peers(p_user_a uuid, p_user_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.peer_connections pc
    WHERE pc.status = 'accepted'
      AND (
        (pc.requester_id = p_user_a AND pc.recipient_id = p_user_b)
        OR (pc.requester_id = p_user_b AND pc.recipient_id = p_user_a)
      )
  );
$$;

GRANT EXECUTE ON FUNCTION public.are_peers(uuid, uuid) TO authenticated;

-- 4. Peer-gated INSERT RLS on dm_threads and dm_messages
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'dm_threads'
  ) THEN
    DROP POLICY IF EXISTS "dm_threads_insert_participant" ON public.dm_threads;
    CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
      FOR INSERT TO authenticated
      WITH CHECK (
        (auth.uid() = user_a OR auth.uid() = user_b)
        AND public.are_peers(user_a, user_b)
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'dm_messages'
  ) THEN
    DROP POLICY IF EXISTS "dm_messages_insert_sender" ON public.dm_messages;
    CREATE POLICY "dm_messages_insert_sender" ON public.dm_messages
      FOR INSERT TO authenticated
      WITH CHECK (
        auth.uid() = sender_id
        AND public.are_peers(sender_id, recipient_id)
      );
  END IF;
END $$;
