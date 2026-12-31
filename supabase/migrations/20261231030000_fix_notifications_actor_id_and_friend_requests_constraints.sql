-- =============================================================================
-- My Scholar: Align public.notifications columns, triggers, and social pairs
-- Idempotent migration — safe to execute multiple times in Supabase SQL Editor.
-- =============================================================================

-- 1. Ensure all notification columns used by triggers & backend API exist
ALTER TABLE IF EXISTS public.notifications
  ADD COLUMN IF NOT EXISTS actor_id uuid,
  ADD COLUMN IF NOT EXISTS entity_type text,
  ADD COLUMN IF NOT EXISTS entity_id uuid,
  ADD COLUMN IF NOT EXISTS type text,
  ADD COLUMN IF NOT EXISTS category text DEFAULT 'system',
  ADD COLUMN IF NOT EXISTS title text DEFAULT '',
  ADD COLUMN IF NOT EXISTS body text DEFAULT '',
  ADD COLUMN IF NOT EXISTS action_url text,
  ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS is_read boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS read_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications ALTER COLUMN category SET DEFAULT 'system';
    ALTER TABLE public.notifications ALTER COLUMN title SET DEFAULT '';
    ALTER TABLE public.notifications ALTER COLUMN body SET DEFAULT '';
    ALTER TABLE public.notifications ALTER COLUMN metadata SET DEFAULT '{}'::jsonb;
    ALTER TABLE public.notifications ALTER COLUMN is_read SET DEFAULT false;

    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_category_check;
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_category_check
      CHECK (
        category IS NULL OR category IN (
          'peer_request',
          'friend_request',
          'message',
          'dm',
          'course',
          'tuition',
          'admin',
          'system',
          'general',
          'battle'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_notifications_actor_id
  ON public.notifications (actor_id)
  WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_entity
  ON public.notifications (entity_type, entity_id)
  WHERE entity_type IS NOT NULL;

-- 2. Re-install fault-tolerant peer_connections notification trigger
CREATE OR REPLACE FUNCTION public.notify_peer_connection_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_name text;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND lower(coalesce(NEW.status, '')) = 'pending' THEN
    SELECT coalesce(nullif(btrim(full_name), ''), nullif(btrim(username), ''), 'A scholar')
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.requester_id
      LIMIT 1;

    INSERT INTO public.notifications (
      user_id, actor_id, entity_type, entity_id, category, title, body, action_url, metadata
    )
    VALUES (
      NEW.addressee_id,
      NEW.requester_id,
      'peer_connection',
      NEW.id,
      'peer_request',
      'New Friend Request',
      coalesce(v_actor_name, 'A scholar') || ' sent you a peer connection request.',
      '/social?tab=directory',
      jsonb_build_object(
        'connection_id', NEW.id,
        'requester_id', NEW.requester_id,
        'addressee_id', NEW.addressee_id,
        'status', 'pending'
      )
    );
  ELSIF TG_OP = 'UPDATE'
    AND lower(coalesce(OLD.status, '')) = 'pending'
    AND lower(coalesce(NEW.status, '')) IN ('accepted', 'approved') THEN
    SELECT coalesce(nullif(btrim(full_name), ''), nullif(btrim(username), ''), 'Your peer')
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.addressee_id
      LIMIT 1;

    INSERT INTO public.notifications (
      user_id, actor_id, entity_type, entity_id, category, title, body, action_url, metadata
    )
    VALUES (
      NEW.requester_id,
      NEW.addressee_id,
      'peer_connection',
      NEW.id,
      'peer_request',
      'Friend Request Accepted',
      coalesce(v_actor_name, 'Your peer') || ' accepted your friend request. You can now send direct messages.',
      '/social?tab=inbox&peer=' || NEW.addressee_id::text,
      jsonb_build_object(
        'connection_id', NEW.id,
        'requester_id', NEW.requester_id,
        'addressee_id', NEW.addressee_id,
        'status', 'accepted'
      )
    );
  END IF;

  RETURN NEW;
EXCEPTION
  WHEN others THEN
    RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.peer_connections') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_notify_peer_connection_event ON public.peer_connections;
    CREATE TRIGGER trg_notify_peer_connection_event
      AFTER INSERT OR UPDATE ON public.peer_connections
      FOR EACH ROW
      EXECUTE FUNCTION public.notify_peer_connection_event();
  END IF;
END $$;

-- 3. Ensure base tables friend_requests / friendships have unique pair constraints
--    (safely skips if they are compatibility views over peer_connections)
DO $$
DECLARE
  fr_kind char;
  fs_kind char;
BEGIN
  SELECT c.relkind
    INTO fr_kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'friend_requests';

  IF fr_kind IN ('r', 'p') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = 'public.friend_requests'::regclass
        AND contype IN ('u', 'p')
        AND pg_get_constraintdef(oid) LIKE '%(sender_id, receiver_id)%'
    ) THEN
      DELETE FROM public.friend_requests a
      USING public.friend_requests b
      WHERE a.ctid < b.ctid
        AND a.sender_id = b.sender_id
        AND a.receiver_id = b.receiver_id;

      ALTER TABLE public.friend_requests
        ADD CONSTRAINT friend_requests_unique_pair UNIQUE (sender_id, receiver_id);
    END IF;
  END IF;

  SELECT c.relkind
    INTO fs_kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relname = 'friendships';

  IF fs_kind IN ('r', 'p') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = 'public.friendships'::regclass
        AND contype IN ('u', 'p')
        AND pg_get_constraintdef(oid) LIKE '%(user_a, user_b)%'
    ) THEN
      DELETE FROM public.friendships a
      USING public.friendships b
      WHERE a.ctid < b.ctid
        AND a.user_a = b.user_a
        AND a.user_b = b.user_b;

      ALTER TABLE public.friendships
        ADD CONSTRAINT friendships_unique_pair UNIQUE (user_a, user_b);
    END IF;
  END IF;
END $$;
