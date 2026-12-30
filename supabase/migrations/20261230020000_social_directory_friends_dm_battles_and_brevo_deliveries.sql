-- =============================================================================
-- My Scholar: Open Directory Profiles RLS, Friend Requests & Friendships,
-- Non-Peer-Blocked Direct Messages, Live Study Battles & Brevo Email Deliveries
-- Idempotent migration — safe to execute multiple times in Supabase SQL Editor.
-- =============================================================================

-- 1. Ensure authenticated users can read public directory fields on public.profiles
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_directory_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_directory_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

-- 2. Friend Requests & Friendships tables (paired with peer_connections for full compatibility)
CREATE TABLE IF NOT EXISTS public.friend_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friend_requests_no_self CHECK (sender_id <> receiver_id),
  CONSTRAINT friend_requests_unique_pair UNIQUE (sender_id, receiver_id)
);

CREATE INDEX IF NOT EXISTS idx_friend_requests_sender ON public.friend_requests (sender_id, status);
CREATE INDEX IF NOT EXISTS idx_friend_requests_receiver ON public.friend_requests (receiver_id, status);

ALTER TABLE public.friend_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "friend_requests_select_participant" ON public.friend_requests;
CREATE POLICY "friend_requests_select_participant" ON public.friend_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "friend_requests_insert_sender" ON public.friend_requests;
CREATE POLICY "friend_requests_insert_sender" ON public.friend_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = sender_id AND sender_id <> receiver_id);

DROP POLICY IF EXISTS "friend_requests_update_participant" ON public.friend_requests;
CREATE POLICY "friend_requests_update_participant" ON public.friend_requests
  FOR UPDATE TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = receiver_id)
  WITH CHECK (auth.uid() = sender_id OR auth.uid() = receiver_id);

DROP POLICY IF EXISTS "friend_requests_delete_participant" ON public.friend_requests;
CREATE POLICY "friend_requests_delete_participant" ON public.friend_requests
  FOR DELETE TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = receiver_id);

CREATE TABLE IF NOT EXISTS public.friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friendships_ordered_pair CHECK (user_a < user_b),
  CONSTRAINT friendships_unique_pair UNIQUE (user_a, user_b)
);

CREATE INDEX IF NOT EXISTS idx_friendships_user_a ON public.friendships (user_a);
CREATE INDEX IF NOT EXISTS idx_friendships_user_b ON public.friendships (user_b);

ALTER TABLE public.friendships ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "friendships_select_participant" ON public.friendships;
CREATE POLICY "friendships_select_participant" ON public.friendships
  FOR SELECT TO authenticated
  USING (auth.uid() = user_a OR auth.uid() = user_b);

DROP POLICY IF EXISTS "friendships_insert_participant" ON public.friendships;
CREATE POLICY "friendships_insert_participant" ON public.friendships
  FOR INSERT TO authenticated
  WITH CHECK ((auth.uid() = user_a OR auth.uid() = user_b) AND user_a < user_b);

DROP POLICY IF EXISTS "friendships_delete_participant" ON public.friendships;
CREATE POLICY "friendships_delete_participant" ON public.friendships
  FOR DELETE TO authenticated
  USING (auth.uid() = user_a OR auth.uid() = user_b);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.friend_requests TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.friendships TO authenticated;

-- Align peer_connections RLS whether addressee_id or recipient_id is used
DO $$
DECLARE
  has_addressee boolean;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'peer_connections'
  ) THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'peer_connections' AND column_name = 'addressee_id'
    ) INTO has_addressee;

    ALTER TABLE public.peer_connections ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "peer_connections_select_participant" ON public.peer_connections;
    DROP POLICY IF EXISTS "peer_connections_insert_requester" ON public.peer_connections;
    DROP POLICY IF EXISTS "peer_connections_update_participant" ON public.peer_connections;
    DROP POLICY IF EXISTS "peer_connections_delete_participant" ON public.peer_connections;

    IF has_addressee THEN
      EXECUTE $p$
        CREATE POLICY "peer_connections_select_participant" ON public.peer_connections
          FOR SELECT TO authenticated
          USING (auth.uid() = requester_id OR auth.uid() = addressee_id);
        CREATE POLICY "peer_connections_insert_requester" ON public.peer_connections
          FOR INSERT TO authenticated
          WITH CHECK (auth.uid() = requester_id AND requester_id <> addressee_id AND status = 'pending');
        CREATE POLICY "peer_connections_update_participant" ON public.peer_connections
          FOR UPDATE TO authenticated
          USING (auth.uid() = addressee_id OR auth.uid() = requester_id)
          WITH CHECK (auth.uid() = addressee_id OR auth.uid() = requester_id);
        CREATE POLICY "peer_connections_delete_participant" ON public.peer_connections
          FOR DELETE TO authenticated
          USING (auth.uid() = requester_id OR auth.uid() = addressee_id);
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "peer_connections_select_participant" ON public.peer_connections
          FOR SELECT TO authenticated
          USING (auth.uid() = requester_id OR auth.uid() = recipient_id);
        CREATE POLICY "peer_connections_insert_requester" ON public.peer_connections
          FOR INSERT TO authenticated
          WITH CHECK (auth.uid() = requester_id AND requester_id <> recipient_id AND status = 'pending');
        CREATE POLICY "peer_connections_update_participant" ON public.peer_connections
          FOR UPDATE TO authenticated
          USING (auth.uid() = recipient_id OR auth.uid() = requester_id)
          WITH CHECK (auth.uid() = recipient_id OR auth.uid() = requester_id);
        CREATE POLICY "peer_connections_delete_participant" ON public.peer_connections
          FOR DELETE TO authenticated
          USING (auth.uid() = requester_id OR auth.uid() = recipient_id);
      $p$;
    END IF;
  END IF;
END $$;

-- 3. Allow Direct Messaging between any two non-blocked authenticated users (remove peer-only DM gate)
DO $$
DECLARE
  has_modern_threads boolean;
  has_legacy_messages boolean;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dm_threads' AND column_name = 'user_a_id'
  ) INTO has_modern_threads;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dm_messages' AND column_name = 'recipient_id'
  ) INTO has_legacy_messages;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'dm_threads'
  ) THEN
    ALTER TABLE public.dm_threads ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "dm_threads_select_participant" ON public.dm_threads;
    DROP POLICY IF EXISTS "dm_threads_insert_participant" ON public.dm_threads;
    DROP POLICY IF EXISTS "dm_threads_update_participant" ON public.dm_threads;

    IF has_modern_threads THEN
      EXECUTE $p$
        CREATE POLICY "dm_threads_select_participant" ON public.dm_threads
          FOR SELECT TO authenticated
          USING ((SELECT auth.uid()) IN (user_a_id, user_b_id));
        CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
          FOR INSERT TO authenticated
          WITH CHECK (
            (SELECT auth.uid()) IN (user_a_id, user_b_id)
            AND user_a_id <> user_b_id
            AND NOT EXISTS (
              SELECT 1 FROM public.dm_blocks b
              WHERE (b.blocker_id = user_a_id AND b.blocked_id = user_b_id)
                 OR (b.blocker_id = user_b_id AND b.blocked_id = user_a_id)
            )
          );
        CREATE POLICY "dm_threads_update_participant" ON public.dm_threads
          FOR UPDATE TO authenticated
          USING ((SELECT auth.uid()) IN (user_a_id, user_b_id))
          WITH CHECK ((SELECT auth.uid()) IN (user_a_id, user_b_id));
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "dm_threads_select_participant" ON public.dm_threads
          FOR SELECT TO authenticated
          USING ((SELECT auth.uid()) IN (user_a, user_b));
        CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
          FOR INSERT TO authenticated
          WITH CHECK (
            (SELECT auth.uid()) IN (user_a, user_b)
            AND user_a <> user_b
            AND NOT EXISTS (
              SELECT 1 FROM public.dm_blocks b
              WHERE (b.blocker_id = user_a AND b.blocked_id = user_b)
                 OR (b.blocker_id = user_b AND b.blocked_id = user_a)
            )
          );
        CREATE POLICY "dm_threads_update_participant" ON public.dm_threads
          FOR UPDATE TO authenticated
          USING ((SELECT auth.uid()) IN (user_a, user_b))
          WITH CHECK ((SELECT auth.uid()) IN (user_a, user_b));
      $p$;
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'dm_messages'
  ) THEN
    ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "dm_messages_select_participant" ON public.dm_messages;
    DROP POLICY IF EXISTS "dm_messages_insert_sender" ON public.dm_messages;
    DROP POLICY IF EXISTS "dm_messages_update_receipts" ON public.dm_messages;

    IF has_modern_threads THEN
      EXECUTE $p$
        CREATE POLICY "dm_messages_select_participant" ON public.dm_messages
          FOR SELECT TO authenticated
          USING (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
            )
          );
        CREATE POLICY "dm_messages_insert_sender" ON public.dm_messages
          FOR INSERT TO authenticated
          WITH CHECK (
            sender_id = (SELECT auth.uid())
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
                AND NOT EXISTS (
                  SELECT 1 FROM public.dm_blocks b
                  WHERE (b.blocker_id = t.user_a_id AND b.blocked_id = t.user_b_id)
                     OR (b.blocker_id = t.user_b_id AND b.blocked_id = t.user_a_id)
                )
            )
          );
        CREATE POLICY "dm_messages_update_receipts" ON public.dm_messages
          FOR UPDATE TO authenticated
          USING (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
            )
          )
          WITH CHECK (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
            )
          );
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "dm_messages_select_participant" ON public.dm_messages
          FOR SELECT TO authenticated
          USING (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
            )
          );
        CREATE POLICY "dm_messages_insert_sender" ON public.dm_messages
          FOR INSERT TO authenticated
          WITH CHECK (
            sender_id = (SELECT auth.uid())
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
                AND NOT EXISTS (
                  SELECT 1 FROM public.dm_blocks b
                  WHERE (b.blocker_id = t.user_a AND b.blocked_id = t.user_b)
                     OR (b.blocker_id = t.user_b AND b.blocked_id = t.user_a)
                )
            )
          );
        CREATE POLICY "dm_messages_update_receipts" ON public.dm_messages
          FOR UPDATE TO authenticated
          USING (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
            )
          )
          WITH CHECK (
            EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE t.id = dm_messages.thread_id
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
            )
          );
      $p$;
    END IF;
  END IF;
END $$;

-- 4. Live Study Rooms & Battles (no demo/seed battles)
ALTER TABLE IF EXISTS public.study_rooms
  ADD COLUMN IF NOT EXISTS is_demo boolean NOT NULL DEFAULT false;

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

ALTER TABLE public.study_battles ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_battles_select_authenticated" ON public.study_battles;
CREATE POLICY "study_battles_select_authenticated" ON public.study_battles
  FOR SELECT TO authenticated
  USING (is_demo = false);

DROP POLICY IF EXISTS "study_battles_insert_host" ON public.study_battles;
CREATE POLICY "study_battles_insert_host" ON public.study_battles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = host_id AND is_demo = false);

DROP POLICY IF EXISTS "study_battles_delete_host" ON public.study_battles;
CREATE POLICY "study_battles_delete_host" ON public.study_battles
  FOR DELETE TO authenticated
  USING (auth.uid() = host_id);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.study_battles TO authenticated;

-- 5. Idempotent Brevo Transactional Email Deliveries Log (service_role / server only)
CREATE TABLE IF NOT EXISTS public.email_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dedupe_key text NOT NULL UNIQUE,
  email_type text NOT NULL CHECK (
    email_type IN (
      'payment_receipt',
      'auth_verification_or_reset',
      'payment_failed',
      'subscription_expiry_reminder',
      'lecturer_verification_status',
      'welcome_onboarding'
    )
  ),
  recipient_email text NOT NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  provider text NOT NULL DEFAULT 'brevo',
  provider_message_id text,
  sent_at timestamptz,
  error_message text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_type_status
  ON public.email_deliveries (email_type, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_email_deliveries_user_id
  ON public.email_deliveries (user_id, created_at DESC);

ALTER TABLE public.email_deliveries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.email_deliveries FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.email_deliveries TO service_role;
