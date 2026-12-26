-- =============================================================================
-- My Scholar — Live Schema Alignment for peer_connections, dm_threads,
-- dm_messages, and private Realtime broadcast policies (realtime.messages)
-- Idempotent migration — safe to run in Supabase SQL Editor.
-- =============================================================================

-- 1. Authoritative are_peers(a, b) aligned with live public.peer_connections
--    columns (requester_id, addressee_id, status).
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
        (pc.requester_id = p_user_a AND pc.addressee_id = p_user_b)
        OR (pc.requester_id = p_user_b AND pc.addressee_id = p_user_a)
      )
  );
$$;

GRANT EXECUTE ON FUNCTION public.are_peers(uuid, uuid) TO authenticated;

-- 2. Peer-gated RLS on live public.dm_threads (user_a_id, user_b_id)
ALTER TABLE IF EXISTS public.dm_threads ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_threads_select_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_select_participant" ON public.dm_threads
  FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) IN (user_a_id, user_b_id));

DROP POLICY IF EXISTS "dm_threads_insert_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
  FOR INSERT TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) IN (user_a_id, user_b_id)
    AND user_a_id <> user_b_id
    AND public.are_peers(user_a_id, user_b_id)
  );

DROP POLICY IF EXISTS "dm_threads_update_participant" ON public.dm_threads;
CREATE POLICY "dm_threads_update_participant" ON public.dm_threads
  FOR UPDATE TO authenticated
  USING ((SELECT auth.uid()) IN (user_a_id, user_b_id))
  WITH CHECK ((SELECT auth.uid()) IN (user_a_id, user_b_id));

-- 3. Peer-gated RLS on live public.dm_messages (thread_id, sender_id, sent_at, delivered_at, seen_at)
ALTER TABLE IF EXISTS public.dm_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "dm_messages_select_participant" ON public.dm_messages;
CREATE POLICY "dm_messages_select_participant" ON public.dm_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.dm_threads t
      WHERE t.id = dm_messages.thread_id
        AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
    )
  );

DROP POLICY IF EXISTS "dm_messages_insert_sender" ON public.dm_messages;
CREATE POLICY "dm_messages_insert_sender" ON public.dm_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.dm_threads t
      WHERE t.id = dm_messages.thread_id
        AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
        AND public.are_peers(t.user_a_id, t.user_b_id)
    )
  );

DROP POLICY IF EXISTS "dm_messages_update_receipts" ON public.dm_messages;
CREATE POLICY "dm_messages_update_receipts" ON public.dm_messages
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.dm_threads t
      WHERE t.id = dm_messages.thread_id
        AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.dm_threads t
      WHERE t.id = dm_messages.thread_id
        AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
    )
  );

-- 4. Private Realtime broadcast policies for dm:<threadId> topics
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'realtime'
      AND table_name = 'messages'
  ) THEN
    DROP POLICY IF EXISTS "dm_broadcast_select_participant" ON realtime.messages;
    CREATE POLICY "dm_broadcast_select_participant" ON realtime.messages
      FOR SELECT TO authenticated
      USING (
        extension = 'broadcast'
        AND EXISTS (
          SELECT 1
          FROM public.dm_threads t
          WHERE realtime.topic() = 'dm:' || t.id::text
            AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
            AND public.are_peers(t.user_a_id, t.user_b_id)
        )
      );

    DROP POLICY IF EXISTS "dm_broadcast_insert_participant" ON realtime.messages;
    CREATE POLICY "dm_broadcast_insert_participant" ON realtime.messages
      FOR INSERT TO authenticated
      WITH CHECK (
        extension = 'broadcast'
        AND EXISTS (
          SELECT 1
          FROM public.dm_threads t
          WHERE realtime.topic() = 'dm:' || t.id::text
            AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
            AND public.are_peers(t.user_a_id, t.user_b_id)
        )
      );
  END IF;
END $$;
