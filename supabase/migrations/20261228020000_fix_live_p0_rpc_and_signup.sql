-- =============================================================================
-- My Scholar: Fix live P0 security leaks (anon-callable payment RPCs),
-- P0 signup outage (profiles.role NOT NULL violation in auth.users trigger),
-- and P1 lecturer-credentials bucket limits (50 MB + iPhone HEIC/HEIF).
-- Safe, idempotent migration. Run in Supabase Dashboard -> SQL Editor.
-- =============================================================================

-- 1. P0 SECURITY FIX: Revoke EXECUTE from PUBLIC, anon, AND authenticated on ALL
--    overloads of privileged payment/entitlement RPCs (Supabase default grants
--    give anon/authenticated EXECUTE directly unless explicitly revoked).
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
        'activate_subscription_from_payment'
      )
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END;
$$;

-- 2. P0 SIGNUP FIX: Ensure auth.users AFTER INSERT trigger never inserts NULL
--    into public.profiles.role (currently causes HTTP 500 23502 on ALL signups
--    and auth.admin.createUser calls). Clamps self-signup roles to student/lecturer.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  v_raw_role text := lower(btrim(COALESCE(NEW.raw_user_meta_data ->> 'role', '')));
  v_role text;
  v_username text;
  v_full_name text;
  v_institution text;
BEGIN
  -- Never allow self-signup metadata to mint an admin role directly.
  IF v_raw_role = 'lecturer' THEN
    v_role := 'lecturer';
  ELSE
    v_role := 'student';
  END IF;

  v_username := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'username', '')), '');
  IF v_username IS NULL THEN
    v_username := regexp_replace(split_part(COALESCE(NEW.email, 'user'), '@', 1), '[^a-zA-Z0-9_]', '_', 'g')
      || '_' || substr(replace(NEW.id::text, '-', ''), 1, 6);
  END IF;

  v_full_name := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'full_name', '')), '');
  v_institution := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'institution_name', '')), '');

  INSERT INTO public.profiles (
    id,
    username,
    role,
    full_name,
    email,
    institution_name,
    onboarding_completed,
    subscription_tier,
    trial_ends_at,
    verification_status
  )
  VALUES (
    NEW.id,
    v_username,
    v_role,
    v_full_name,
    NEW.email,
    v_institution,
    false,
    'trial',
    now() + interval '7 days',
    CASE WHEN v_role = 'lecturer' THEN 'draft' ELSE 'pending' END
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- 3. P1 IPHONE UPLOAD FIX: Raise lecturer-credentials bucket to 50 MB and allow HEIC/HEIF.
UPDATE storage.buckets
SET
  file_size_limit = 52428800,
  allowed_mime_types = ARRAY[
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/heic',
    'image/heif',
    'image/heic-sequence',
    'image/heif-sequence',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/octet-stream'
  ]
WHERE id = 'lecturer-credentials';
