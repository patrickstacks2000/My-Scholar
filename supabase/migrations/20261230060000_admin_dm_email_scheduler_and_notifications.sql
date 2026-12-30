-- ============================================================================
-- 20261230060000_admin_dm_email_scheduler_and_notifications.sql
--
-- Idempotent migration adding:
--   1. public.can_direct_message(p_sender_id, p_recipient_id) RPC with admin bypass
--   2. DM attachment columns on public.dm_messages + dm-attachments storage bucket
--   3. Scheduled email columns/status check/index on public.email_deliveries
--   4. public.notifications (Realtime enabled) + public.notification_preferences
--   5. Extra columns on public.push_subscriptions (is_active, fcm_token, platform)
--   6. Event triggers for peer_connections and short_course_enrollments notifications
-- ============================================================================

-- 1. can_direct_message RPC (server-enforced admin bypass + accepted peer check)
CREATE OR REPLACE FUNCTION public.can_direct_message(
  p_sender_id uuid,
  p_recipient_id uuid
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sender_role text;
  v_is_admin boolean := false;
  v_has_peer boolean := false;
  v_user_a uuid;
  v_user_b uuid;
BEGIN
  IF p_sender_id IS NULL OR p_recipient_id IS NULL OR p_sender_id = p_recipient_id THEN
    RETURN false;
  END IF;

  -- Check if sender is an admin in public.profiles
  SELECT lower(coalesce(role, '')) INTO v_sender_role
  FROM public.profiles
  WHERE id = p_sender_id
  LIMIT 1;

  IF v_sender_role = 'admin' THEN
    v_is_admin := true;
  END IF;

  IF NOT v_is_admin AND EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'is_admin'
  ) THEN
    EXECUTE 'SELECT coalesce(is_admin, false) FROM public.profiles WHERE id = $1 LIMIT 1'
      INTO v_is_admin
      USING p_sender_id;
  END IF;

  IF coalesce(v_is_admin, false) THEN
    RETURN true;
  END IF;

  -- Check peer_connections for accepted or approved relationship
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

  -- Fallback check legacy friendships table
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

-- 2. DM message attachments columns + storage bucket
DO $$
BEGIN
  IF to_regclass('public.dm_messages') IS NOT NULL THEN
    ALTER TABLE public.dm_messages
      ADD COLUMN IF NOT EXISTS attachment_url text,
      ADD COLUMN IF NOT EXISTS attachment_name text,
      ADD COLUMN IF NOT EXISTS attachment_type text,
      ADD COLUMN IF NOT EXISTS attachment_size bigint;
  END IF;
END $$;

-- Update dm_messages insert trigger/policy helper only if storage exists
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit)
    VALUES ('dm-attachments', 'dm-attachments', true, 10485760)
    ON CONFLICT (id) DO UPDATE SET
      file_size_limit = EXCLUDED.file_size_limit;
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END $$;

DO $$
BEGIN
  IF to_regclass('storage.objects') IS NOT NULL THEN
    DROP POLICY IF EXISTS "dm_attachments_auth_insert" ON storage.objects;
    CREATE POLICY "dm_attachments_auth_insert"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'dm-attachments'
        AND auth.uid()::text = (storage.foldername(name))[1]
      );

    DROP POLICY IF EXISTS "dm_attachments_auth_select" ON storage.objects;
    CREATE POLICY "dm_attachments_auth_select"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (bucket_id = 'dm-attachments');

    DROP POLICY IF EXISTS "dm_attachments_owner_delete" ON storage.objects;
    CREATE POLICY "dm_attachments_owner_delete"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'dm-attachments'
        AND auth.uid()::text = (storage.foldername(name))[1]
      );
  END IF;
EXCEPTION
  WHEN insufficient_privilege THEN NULL;
END $$;

-- 3. Extend public.email_deliveries for admin scheduled emails
DO $$
DECLARE
  v_constraint record;
BEGIN
  IF to_regclass('public.email_deliveries') IS NOT NULL THEN
    ALTER TABLE public.email_deliveries
      ADD COLUMN IF NOT EXISTS subject text,
      ADD COLUMN IF NOT EXISTS scheduled_for timestamptz DEFAULT now(),
      ADD COLUMN IF NOT EXISTS created_by text,
      ADD COLUMN IF NOT EXISTS payload jsonb DEFAULT '{}'::jsonb,
      ADD COLUMN IF NOT EXISTS provider_message_id text,
      ADD COLUMN IF NOT EXISTS error_message text,
      ADD COLUMN IF NOT EXISTS sent_at timestamptz,
      ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

    -- Drop any legacy status CHECK constraints so 'scheduled', 'processing', 'cancelled' are permitted
    FOR v_constraint IN
      SELECT conname
      FROM pg_constraint
      WHERE conrelid = 'public.email_deliveries'::regclass
        AND contype = 'c'
        AND pg_get_constraintdef(oid) ILIKE '%status%'
    LOOP
      EXECUTE format('ALTER TABLE public.email_deliveries DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
    END LOOP;

    ALTER TABLE public.email_deliveries
      ADD CONSTRAINT email_deliveries_status_check
      CHECK (lower(status) IN ('scheduled', 'pending', 'processing', 'sent', 'failed', 'cancelled'));

    CREATE INDEX IF NOT EXISTS idx_email_deliveries_status_scheduled_for
      ON public.email_deliveries (status, scheduled_for ASC);
  END IF;
END $$;

-- 4. public.notifications (Realtime-enabled)
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL DEFAULT 'system'
    CHECK (category IN ('peer_request', 'message', 'course', 'admin', 'system')),
  title text NOT NULL,
  body text NOT NULL,
  action_url text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id)
  WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_own" ON public.notifications;
CREATE POLICY "notifications_select_own"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "notifications_update_own" ON public.notifications;
CREATE POLICY "notifications_update_own"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

GRANT SELECT, UPDATE ON public.notifications TO authenticated;
GRANT ALL ON public.notifications TO service_role;

DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
  WHEN insufficient_privilege THEN NULL;
END $$;

-- 5. public.notification_preferences
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  peer_requests boolean NOT NULL DEFAULT true,
  messages boolean NOT NULL DEFAULT true,
  courses boolean NOT NULL DEFAULT true,
  admin_alerts boolean NOT NULL DEFAULT true,
  push_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notification_preferences_select_own" ON public.notification_preferences;
CREATE POLICY "notification_preferences_select_own"
  ON public.notification_preferences
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "notification_preferences_insert_own" ON public.notification_preferences;
CREATE POLICY "notification_preferences_insert_own"
  ON public.notification_preferences
  FOR INSERT
  TO authenticated
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "notification_preferences_update_own" ON public.notification_preferences;
CREATE POLICY "notification_preferences_update_own"
  ON public.notification_preferences
  FOR UPDATE
  TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO authenticated;
GRANT ALL ON public.notification_preferences TO service_role;

-- 6. Ensure push_subscriptions supports active flag and FCM tokens
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL,
  p256dh text,
  auth text,
  fcm_token text,
  platform text NOT NULL DEFAULT 'web',
  user_agent text,
  is_active boolean NOT NULL DEFAULT true,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, endpoint)
);

ALTER TABLE public.push_subscriptions
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS fcm_token text,
  ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'web',
  ADD COLUMN IF NOT EXISTS user_agent text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
  ON public.push_subscriptions (user_id, is_active);

-- 7. Event trigger: peer_connections -> public.notifications
CREATE OR REPLACE FUNCTION public.notify_peer_connection_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_name text;
BEGIN
  IF TG_OP = 'INSERT' AND lower(coalesce(NEW.status, '')) = 'pending' THEN
    SELECT coalesce(nullif(btrim(full_name), ''), nullif(btrim(username), ''), 'A scholar')
      INTO v_actor_name
      FROM public.profiles
      WHERE id = NEW.requester_id
      LIMIT 1;

    INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
    VALUES (
      NEW.addressee_id,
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

    INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
    VALUES (
      NEW.requester_id,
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

-- 8. Event trigger: short_course_enrollments -> public.notifications
CREATE OR REPLACE FUNCTION public.notify_short_course_enrollment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_course_title text;
  v_course_slug text;
BEGIN
  IF to_regclass('public.short_courses') IS NOT NULL THEN
    SELECT title, slug
      INTO v_course_title, v_course_slug
      FROM public.short_courses
      WHERE id = NEW.course_id
      LIMIT 1;
  END IF;

  INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
  VALUES (
    NEW.user_id,
    'course',
    'Course Enrollment Confirmed',
    'You are now enrolled in ' || coalesce(nullif(btrim(v_course_title), ''), 'your short course') || '.',
    CASE
      WHEN nullif(btrim(coalesce(v_course_slug, '')), '') IS NOT NULL
        THEN '/courses/' || v_course_slug
      ELSE '/courses?course=' || NEW.course_id::text
    END,
    jsonb_build_object('course_id', NEW.course_id, 'course_slug', v_course_slug)
  );
  RETURN NEW;
EXCEPTION
  WHEN others THEN
    RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.short_course_enrollments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_notify_short_course_enrollment ON public.short_course_enrollments;
    CREATE TRIGGER trg_notify_short_course_enrollment
      AFTER INSERT ON public.short_course_enrollments
      FOR EACH ROW
      EXECUTE FUNCTION public.notify_short_course_enrollment();
  END IF;
END $$;
