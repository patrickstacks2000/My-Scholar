-- =============================================================================
-- 20270102060000_admin_direct_messages_privacy_and_access.sql
--
-- Idempotent migration ensuring:
--   1. Admins can direct message any registered user (peer or non-peer), and
--      recipients can reply back to Admins via public.can_direct_message().
--   2. Strict participant-only RLS on public.dm_threads, public.dm_messages,
--      and realtime.messages — NO admin can read or spy on conversations
--      between other users where the admin is not a participant.
-- =============================================================================

-- 1. Bidirectional Admin <-> User direct-messaging permission helper
CREATE OR REPLACE FUNCTION public.can_direct_message(
  p_sender_id uuid,
  p_recipient_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_has_is_admin boolean := false;
  v_has_suspended boolean := false;
  v_either_admin boolean := false;
  v_has_peer boolean := false;
  v_user_a uuid;
  v_user_b uuid;
  v_sql text;
BEGIN
  IF p_sender_id IS NULL OR p_recipient_id IS NULL OR p_sender_id = p_recipient_id THEN
    RETURN false;
  END IF;

  IF to_regclass('public.profiles') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_admin'
    ) INTO v_has_is_admin;

    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'is_suspended'
    ) INTO v_has_suspended;

    v_sql := 'SELECT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id IN ($1, $2) AND (' ||
      'lower(coalesce(p.role, '''')) = ''admin''' ||
      CASE WHEN v_has_is_admin THEN ' OR coalesce(p.is_admin, false) = true' ELSE '' END ||
      ')' ||
      CASE WHEN v_has_suspended THEN ' AND coalesce(p.is_suspended, false) = false' ELSE '' END ||
      ')';

    EXECUTE v_sql INTO v_either_admin USING p_sender_id, p_recipient_id;
    IF coalesce(v_either_admin, false) THEN
      RETURN true;
    END IF;
  END IF;

  IF to_regclass('public.peer_connections') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.peer_connections pc
      WHERE lower(coalesce(pc.status, '')) IN ('accepted', 'approved')
        AND (
          (pc.requester_id = p_sender_id AND pc.addressee_id = p_recipient_id)
          OR (pc.requester_id = p_recipient_id AND pc.addressee_id = p_sender_id)
        )
    ) INTO v_has_peer;

    IF v_has_peer THEN
      RETURN true;
    END IF;
  END IF;

  IF to_regclass('public.friendships') IS NOT NULL THEN
    v_user_a := least(p_sender_id, p_recipient_id);
    v_user_b := greatest(p_sender_id, p_recipient_id);
    SELECT EXISTS (
      SELECT 1
      FROM public.friendships f
      WHERE f.user_a = v_user_a AND f.user_b = v_user_b
    ) INTO v_has_peer;
    IF v_has_peer THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.can_direct_message(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.can_direct_message(uuid, uuid) TO authenticated, service_role;

-- 2. Strict participant-only RLS on dm_threads and dm_messages (never allow spying on other users)
DO $$
DECLARE
  v_threads_relkind "char";
  v_messages_relkind "char";
  v_has_modern_threads boolean := false;
BEGIN
  SELECT c.relkind
    INTO v_threads_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'dm_threads';

  SELECT c.relkind
    INTO v_messages_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'dm_messages';

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dm_threads' AND column_name = 'user_a_id'
  ) INTO v_has_modern_threads;

  IF v_threads_relkind IN ('r', 'p') THEN
    ALTER TABLE public.dm_threads ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "dm_threads_select_participant" ON public.dm_threads;
    DROP POLICY IF EXISTS "dm_threads_insert_participant" ON public.dm_threads;
    DROP POLICY IF EXISTS "dm_threads_update_participant" ON public.dm_threads;

    IF v_has_modern_threads THEN
      EXECUTE $p$
        CREATE POLICY "dm_threads_select_participant" ON public.dm_threads
          FOR SELECT TO authenticated
          USING ((SELECT auth.uid()) IN (user_a_id, user_b_id));
        CREATE POLICY "dm_threads_insert_participant" ON public.dm_threads
          FOR INSERT TO authenticated
          WITH CHECK (
            (SELECT auth.uid()) IN (user_a_id, user_b_id)
            AND user_a_id <> user_b_id
            AND public.can_direct_message(user_a_id, user_b_id)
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
            AND public.can_direct_message(user_a, user_b)
          );
        CREATE POLICY "dm_threads_update_participant" ON public.dm_threads
          FOR UPDATE TO authenticated
          USING ((SELECT auth.uid()) IN (user_a, user_b))
          WITH CHECK ((SELECT auth.uid()) IN (user_a, user_b));
      $p$;
    END IF;
  END IF;

  IF v_messages_relkind IN ('r', 'p') THEN
    ALTER TABLE public.dm_messages ENABLE ROW LEVEL SECURITY;
    DROP POLICY IF EXISTS "dm_messages_select_participant" ON public.dm_messages;
    DROP POLICY IF EXISTS "dm_messages_insert_sender" ON public.dm_messages;
    DROP POLICY IF EXISTS "dm_messages_update_receipts" ON public.dm_messages;

    IF v_has_modern_threads THEN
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
                AND public.can_direct_message(t.user_a_id, t.user_b_id)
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
                AND public.can_direct_message(t.user_a, t.user_b)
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

-- 3. Update private Realtime broadcast policies for Admin <-> User DMs (strictly participant-only)
DO $$
DECLARE
  v_rt_relkind "char";
  v_has_modern_threads boolean := false;
BEGIN
  SELECT c.relkind
    INTO v_rt_relkind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'realtime' AND c.relname = 'messages';

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'dm_threads' AND column_name = 'user_a_id'
  ) INTO v_has_modern_threads;

  IF v_rt_relkind IN ('r', 'p') AND to_regclass('public.dm_threads') IS NOT NULL THEN
    DROP POLICY IF EXISTS "dm_broadcast_select_participant" ON realtime.messages;
    DROP POLICY IF EXISTS "dm_broadcast_insert_participant" ON realtime.messages;

    IF v_has_modern_threads THEN
      EXECUTE $p$
        CREATE POLICY "dm_broadcast_select_participant" ON realtime.messages
          FOR SELECT TO authenticated
          USING (
            extension = 'broadcast'
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE realtime.topic() = 'dm:' || t.id::text
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
                AND public.can_direct_message(t.user_a_id, t.user_b_id)
            )
          );
        CREATE POLICY "dm_broadcast_insert_participant" ON realtime.messages
          FOR INSERT TO authenticated
          WITH CHECK (
            extension = 'broadcast'
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE realtime.topic() = 'dm:' || t.id::text
                AND (SELECT auth.uid()) IN (t.user_a_id, t.user_b_id)
                AND public.can_direct_message(t.user_a_id, t.user_b_id)
            )
          );
      $p$;
    ELSE
      EXECUTE $p$
        CREATE POLICY "dm_broadcast_select_participant" ON realtime.messages
          FOR SELECT TO authenticated
          USING (
            extension = 'broadcast'
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE realtime.topic() = 'dm:' || t.id::text
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
                AND public.can_direct_message(t.user_a, t.user_b)
            )
          );
        CREATE POLICY "dm_broadcast_insert_participant" ON realtime.messages
          FOR INSERT TO authenticated
          WITH CHECK (
            extension = 'broadcast'
            AND EXISTS (
              SELECT 1 FROM public.dm_threads t
              WHERE realtime.topic() = 'dm:' || t.id::text
                AND (SELECT auth.uid()) IN (t.user_a, t.user_b)
                AND public.can_direct_message(t.user_a, t.user_b)
            )
          );
      $p$;
    END IF;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END $$;
