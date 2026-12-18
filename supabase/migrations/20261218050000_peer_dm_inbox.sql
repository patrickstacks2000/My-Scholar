-- =============================================================================
-- My Scholar — Peer-to-Peer Direct Inbox (dm_threads, dm_messages, dm_blocks)
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.dm_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_a uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  user_b uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  last_message_text text,
  last_message_at timestamptz DEFAULT now(),
  user_a_last_read_at timestamptz DEFAULT now(),
  user_b_last_read_at timestamptz DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dm_threads_ordered_users CHECK (user_a < user_b),
  CONSTRAINT dm_threads_unique_pair UNIQUE (user_a, user_b)
);

CREATE INDEX IF NOT EXISTS idx_dm_threads_user_a ON public.dm_threads(user_a);
CREATE INDEX IF NOT EXISTS idx_dm_threads_user_b ON public.dm_threads(user_b);
CREATE INDEX IF NOT EXISTS idx_dm_threads_updated_at ON public.dm_threads(updated_at DESC);

ALTER TABLE public.dm_threads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_threads_select_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_select_participant" ON public.dm_threads
  FOR SELECT TO authenticated
  USING (auth.uid() = user_a OR auth.uid() = user_b);

DROP POLICY IF EXISTS "dm_threads_insert_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_a OR auth.uid() = user_b);

DROP POLICY IF EXISTS "dm_threads_update_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_update_participant" ON public.dm_threads
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_a OR auth.uid() = user_b)
  WITH CHECK (auth.uid() = user_a OR auth.uid() = user_b);

-- DM Messages
CREATE TABLE IF NOT EXISTS public.dm_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id uuid NOT NULL REFERENCES public.dm_threads(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(body) >= 1 AND char_length(body) <= 2000),
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dm_messages_thread_id ON public.dm_messages(thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_dm_messages_recipient_unread ON public.dm_messages(recipient_id) WHERE read_at IS NULL;

ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_messages_select_participant" ON public.dm_messages;
CREATE POLICY "dm_messages_select_participant" ON public.dm_messages
  FOR SELECT TO authenticated
  USING (auth.uid() = sender_id OR auth.uid() = recipient_id);

DROP POLICY IF EXISTS "dm_messages_insert_sender" ON public.dm_messages;
CREATE POLICY "dm_messages_insert_sender" ON public.dm_messages
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = sender_id);

-- DM Blocks
CREATE TABLE IF NOT EXISTS public.dm_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dm_blocks_unique_pair UNIQUE (blocker_id, blocked_id),
  CONSTRAINT dm_blocks_no_self CHECK (blocker_id <> blocked_id)
);

CREATE INDEX IF NOT EXISTS idx_dm_blocks_blocker ON public.dm_blocks(blocker_id);
CREATE INDEX IF NOT EXISTS idx_dm_blocks_pair ON public.dm_blocks(blocker_id, blocked_id);

ALTER TABLE public.dm_blocks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_blocks_select_own" ON public.dm_blocks;
CREATE POLICY "dm_blocks_select_own" ON public.dm_blocks
  FOR SELECT TO authenticated
  USING (auth.uid() = blocker_id);

DROP POLICY IF EXISTS "dm_blocks_insert_own" ON public.dm_blocks;
CREATE POLICY "dm_blocks_insert_own" ON public.dm_blocks
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = blocker_id);

DROP POLICY IF EXISTS "dm_blocks_delete_own" ON public.dm_blocks;
CREATE POLICY "dm_blocks_delete_own" ON public.dm_blocks
  FOR DELETE TO authenticated
  USING (auth.uid() = blocker_id);
