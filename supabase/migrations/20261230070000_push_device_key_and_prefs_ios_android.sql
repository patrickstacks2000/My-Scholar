-- ============================================================================
-- 20261230070000_push_device_key_and_prefs_ios_android.sql
--
-- Idempotent migration adding:
--   1. public.push_subscriptions.device_key + partial unique index (user_id, device_key)
--      so iOS/Android/Web devices update their single row cleanly on token rotation
--   2. public.notification_preferences category push columns:
--      peer_requests_push, messages_push, courses_push, admin_push
--      (backfilled from legacy peer_requests/messages/courses/admin_alerts cols)
--   3. Safe trigger on public.payments (when verified/approved/completed) so
--      subscription:30d and short course unlocks (incl. a0ed7345-53c8-412a-a012-1522c6ceb05f)
--      emit public.notifications rows without duplicating existing entries.
-- ============================================================================

-- 1. push_subscriptions: device_key for Android/iOS/Web push parity
DO $$
BEGIN
  IF to_regclass('public.push_subscriptions') IS NOT NULL THEN
    ALTER TABLE public.push_subscriptions
      ADD COLUMN IF NOT EXISTS device_key text,
      ADD COLUMN IF NOT EXISTS fcm_token text,
      ADD COLUMN IF NOT EXISTS platform text NOT NULL DEFAULT 'web',
      ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS user_agent text,
      ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();

    CREATE UNIQUE INDEX IF NOT EXISTS idx_push_subscriptions_user_device_key
      ON public.push_subscriptions (user_id, device_key)
      WHERE device_key IS NOT NULL;

    CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
      ON public.push_subscriptions (user_id, is_active);
  END IF;
END $$;

-- 2. notification_preferences: *_push columns synced with legacy columns
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  peer_requests boolean NOT NULL DEFAULT true,
  messages boolean NOT NULL DEFAULT true,
  courses boolean NOT NULL DEFAULT true,
  admin_alerts boolean NOT NULL DEFAULT true,
  peer_requests_push boolean NOT NULL DEFAULT true,
  messages_push boolean NOT NULL DEFAULT true,
  courses_push boolean NOT NULL DEFAULT true,
  admin_push boolean NOT NULL DEFAULT true,
  push_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
BEGIN
  IF to_regclass('public.notification_preferences') IS NOT NULL THEN
    ALTER TABLE public.notification_preferences
      ADD COLUMN IF NOT EXISTS peer_requests_push boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS messages_push boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS courses_push boolean NOT NULL DEFAULT true,
      ADD COLUMN IF NOT EXISTS admin_push boolean NOT NULL DEFAULT true;

    -- Backfill new *_push columns from legacy columns when present
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'notification_preferences' AND column_name = 'peer_requests'
    ) THEN
      UPDATE public.notification_preferences
      SET peer_requests_push = coalesce(peer_requests, true),
          messages_push = coalesce(messages, true),
          courses_push = coalesce(courses, true),
          admin_push = coalesce(admin_alerts, true)
      WHERE updated_at IS NOT NULL;
    END IF;
  END IF;
END $$;

-- 3. Trigger: emit course/subscription notifications when a payment flips to verified/approved/completed
CREATE OR REPLACE FUNCTION public.notify_payment_unlocked_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_new_status text := lower(coalesce(NEW.status, ''));
  v_old_status text := lower(coalesce(OLD.status, ''));
  v_new_ver text := lower(coalesce(NEW.verification_status, ''));
  v_old_ver text := lower(coalesce(OLD.verification_status, ''));
  v_is_now_verified boolean;
  v_was_verified boolean;
  v_item_key text := lower(coalesce(NEW.item_key, ''));
  v_course_id uuid;
  v_course_title text;
  v_action_url text := '/payments';
  v_title text := 'Payment Verified';
  v_body text;
  v_ref text := coalesce(nullif(btrim(NEW.reference_code), ''), nullif(btrim(NEW.payment_reference), ''), 'ref');
  v_dedupe_exists boolean := false;
BEGIN
  IF to_regclass('public.notifications') IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_now_verified := (v_new_status IN ('verified', 'approved', 'completed') OR v_new_ver IN ('verified', 'approved'));
  v_was_verified := (v_old_status IN ('verified', 'approved', 'completed') OR v_old_ver IN ('verified', 'approved'));

  IF NOT v_is_now_verified OR v_was_verified THEN
    RETURN NEW;
  END IF;

  IF v_new_ver IN ('rejected', 'refunded', 'cancelled', 'chargeback') THEN
    RETURN NEW;
  END IF;

  -- Prevent duplicate notification if one was already inserted for this payment
  SELECT EXISTS (
    SELECT 1 FROM public.notifications n
    WHERE n.user_id = NEW.user_id
      AND n.metadata ->> 'payment_id' = NEW.id::text
      AND n.metadata ->> 'event' = 'payment_unlocked'
  ) INTO v_dedupe_exists;

  IF v_dedupe_exists THEN
    RETURN NEW;
  END IF;

  IF v_item_key LIKE 'subscription%' OR lower(coalesce(NEW.plan, '')) LIKE 'subscription%' THEN
    v_title := 'Subscription Activated';
    v_body := 'Your My Scholar monthly subscription (' || v_ref || ') is now active. Enjoy full access.';
    v_action_url := '/dashboard';
  ELSIF NEW.short_course_id IS NOT NULL OR v_item_key LIKE 'short_course%' THEN
    v_course_id := NEW.short_course_id;
    IF v_course_id IS NOT NULL AND to_regclass('public.short_courses') IS NOT NULL THEN
      SELECT title INTO v_course_title
      FROM public.short_courses
      WHERE id = v_course_id
      LIMIT 1;
    END IF;
    v_title := 'Short Course Unlocked';
    v_body := 'Your payment (' || v_ref || ') is verified. Access ' || coalesce(nullif(btrim(v_course_title), ''), 'your short course') || ' now.';
    v_action_url := CASE
      WHEN v_course_id IS NOT NULL THEN '/courses?course=' || v_course_id::text
      ELSE '/courses'
    END;
  ELSE
    v_body := 'Your payment (' || v_ref || ') has been verified and access is unlocked.';
  END IF;

  INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
  VALUES (
    NEW.user_id,
    'course',
    v_title,
    v_body,
    v_action_url,
    jsonb_build_object(
      'event', 'payment_unlocked',
      'payment_id', NEW.id::text,
      'item_key', coalesce(NEW.item_key, ''),
      'short_course_id', NEW.short_course_id,
      'reference_code', v_ref
    )
  );

  RETURN NEW;
EXCEPTION
  WHEN others THEN
    RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF to_regclass('public.payments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_notify_payment_unlocked_event ON public.payments;
    CREATE TRIGGER trg_notify_payment_unlocked_event
      AFTER UPDATE ON public.payments
      FOR EACH ROW
      EXECUTE FUNCTION public.notify_payment_unlocked_event();
  END IF;
END $$;

-- 4. Index to keep dedupe lookup fast for payment/email notifications
DO $$
BEGIN
  IF to_regclass('public.email_deliveries') IS NOT NULL THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_email_deliveries_dedupe_key_unique
      ON public.email_deliveries (dedupe_key)
      WHERE dedupe_key IS NOT NULL;
  END IF;
EXCEPTION
  WHEN unique_violation THEN NULL;
  WHEN others THEN NULL;
END $$;
