-- =============================================================================
-- My Scholar: Production Auth Credentials, Normalization & Deduplication Migration
-- Project: vppnkktmckbnjehzpnbq
--
-- Design guarantees:
--   1. Supabase Auth (auth.users) is the single source of truth for credentials.
--      No passwords, hashes, or auth tokens are ever stored in public tables.
--   2. full_name stays NON-UNIQUE (multiple scholars can share the same name).
--   3. Optional username/handle gets a case-insensitive unique index.
--   4. email gets a case-insensitive unique index on lower(trim(email)).
--   5. phone_e164 gets a unique PARTIAL index ONLY when phone_verified = true.
--   6. Includes read-only audit queries & a full admin merge checklist so zero
--      user-owned records (courses, messages, orders, entitlements) are orphaned.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Add normalized phone columns safely (if not already present)
-- -----------------------------------------------------------------------------
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS phone_e164 text,
  ADD COLUMN IF NOT EXISTS phone_verified boolean NOT NULL DEFAULT false;

-- Helper function for deterministic E.164 normalization (defaulting Zambian 09x/07x to +260)
CREATE OR REPLACE FUNCTION public.normalize_phone_e164(raw_phone text, default_cc text DEFAULT '+260')
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_clean text;
  v_cc text;
  v_digits text;
BEGIN
  IF raw_phone IS NULL OR btrim(raw_phone) = '' THEN
    RETURN NULL;
  END IF;

  v_cc := regexp_replace(coalesce(default_cc, '+260'), '\D', '', 'g');
  IF v_cc = '' THEN v_cc := '260'; END IF;

  v_clean := regexp_replace(btrim(raw_phone), '[\s\-\(\)\.]', '', 'g');

  IF v_clean LIKE '+%' THEN
    v_digits := regexp_replace(substring(v_clean FROM 2), '\D', '', 'g');
    IF v_digits ~ '^[1-9][0-9]{7,14}$' THEN
      RETURN '+' || v_digits;
    END IF;
    RETURN NULL;
  END IF;

  IF v_clean LIKE '00%' THEN
    v_digits := regexp_replace(substring(v_clean FROM 3), '\D', '', 'g');
    IF v_digits ~ '^[1-9][0-9]{7,14}$' THEN
      RETURN '+' || v_digits;
    END IF;
    RETURN NULL;
  END IF;

  v_digits := regexp_replace(v_clean, '\D', '', 'g');
  IF v_digits = '' THEN RETURN NULL; END IF;

  -- Local Zambian 09x / 07x / 021x numbers
  IF v_digits ~ '^0(9|7)[0-9]{8}$' OR v_digits ~ '^021[0-9]{7}$' THEN
    RETURN '+' || v_cc || substring(v_digits FROM 2);
  END IF;

  -- 9-digit Zambian mobile without leading 0
  IF v_digits ~ '^(9|7)[0-9]{8}$' THEN
    RETURN '+' || v_cc || v_digits;
  END IF;

  -- Already prefixed with country code digits without '+'
  IF v_digits LIKE (v_cc || '%') AND length(v_digits) = length(v_cc) + 9 THEN
    RETURN '+' || v_digits;
  END IF;

  IF v_digits ~ '^[1-9][0-9]{9,14}$' THEN
    RETURN '+' || v_digits;
  END IF;

  RETURN NULL;
END;
$$;

-- Backfill normalized email and phone_e164 without overwriting existing verified values
UPDATE public.profiles
SET email = lower(btrim(email))
WHERE email IS NOT NULL AND email <> lower(btrim(email));

UPDATE public.profiles
SET phone_e164 = public.normalize_phone_e164(coalesce(nullif(btrim(phone_number), ''), nullif(btrim(phone), '')))
WHERE phone_e164 IS NULL
  AND coalesce(nullif(btrim(phone_number), ''), nullif(btrim(phone), '')) IS NOT NULL;

-- Ensure full_name has NO unique constraint (keep a normal lookup index only)
CREATE INDEX IF NOT EXISTS idx_profiles_full_name_lookup
  ON public.profiles (lower(full_name));

-- -----------------------------------------------------------------------------
-- 2. Safely create unique indexes (guards prevent failure if duplicates exist)
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_dup_emails integer := 0;
  v_dup_usernames integer := 0;
  v_dup_verified_phones integer := 0;
BEGIN
  -- 2a. Case-insensitive unique index on normalized email
  SELECT count(*) INTO v_dup_emails
  FROM (
    SELECT lower(btrim(email))
    FROM public.profiles
    WHERE email IS NOT NULL AND btrim(email) <> ''
    GROUP BY lower(btrim(email))
    HAVING count(*) > 1
  ) d;

  IF v_dup_emails = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_email_lower_unique
      ON public.profiles (lower(btrim(email)))
      WHERE email IS NOT NULL AND btrim(email) <> '';
  ELSE
    RAISE NOTICE 'Skipped idx_profiles_email_lower_unique: found % duplicate email group(s). Run audit query below first.', v_dup_emails;
  END IF;

  -- 2b. Optional case-insensitive unique index on username/handle
  SELECT count(*) INTO v_dup_usernames
  FROM (
    SELECT lower(btrim(username))
    FROM public.profiles
    WHERE username IS NOT NULL AND btrim(username) <> ''
    GROUP BY lower(btrim(username))
    HAVING count(*) > 1
  ) d;

  IF v_dup_usernames = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower_unique
      ON public.profiles (lower(btrim(username)))
      WHERE username IS NOT NULL AND btrim(username) <> '';
  ELSE
    RAISE NOTICE 'Skipped idx_profiles_username_lower_unique: found % duplicate username group(s). Run audit query below first.', v_dup_usernames;
  END IF;

  -- 2c. Unique partial index on verified phone_e164
  SELECT count(*) INTO v_dup_verified_phones
  FROM (
    SELECT phone_e164
    FROM public.profiles
    WHERE phone_verified = true AND phone_e164 IS NOT NULL
    GROUP BY phone_e164
    HAVING count(*) > 1
  ) d;

  IF v_dup_verified_phones = 0 THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_phone_e164_verified_unique
      ON public.profiles (phone_e164)
      WHERE phone_verified = true AND phone_e164 IS NOT NULL;
  ELSE
    RAISE NOTICE 'Skipped idx_profiles_phone_e164_verified_unique: found % duplicate verified phone group(s). Run audit query below first.', v_dup_verified_phones;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. SAFE READ-ONLY AUDIT QUERIES (Run before any manual account merge)
-- -----------------------------------------------------------------------------
/*
-- A. Duplicate emails (case-insensitive)
SELECT lower(btrim(email)) AS normalized_email,
       count(*) AS profile_count,
       array_agg(id ORDER BY created_at ASC) AS profile_ids,
       array_agg(username ORDER BY created_at ASC) AS usernames
FROM public.profiles
WHERE email IS NOT NULL AND btrim(email) <> ''
GROUP BY lower(btrim(email))
HAVING count(*) > 1
ORDER BY profile_count DESC;

-- B. Duplicate normalized phones (all and verified-only)
SELECT phone_e164,
       count(*) AS profile_count,
       count(*) FILTER (WHERE phone_verified = true) AS verified_count,
       array_agg(id ORDER BY created_at ASC) AS profile_ids
FROM public.profiles
WHERE phone_e164 IS NOT NULL
GROUP BY phone_e164
HAVING count(*) > 1
ORDER BY verified_count DESC, profile_count DESC;

-- C. Orphaned profiles (profiles.id missing from auth.users) or auth email mismatch
SELECT p.id AS profile_id,
       p.username,
       p.email AS profile_email,
       u.id AS auth_user_id,
       u.email AS auth_email,
       u.email_confirmed_at
FROM public.profiles p
LEFT JOIN auth.users u ON u.id = p.id
WHERE u.id IS NULL
   OR lower(coalesce(btrim(p.email), '')) <> lower(coalesce(btrim(u.email), ''))
ORDER BY p.created_at ASC;

-- D. Auth users missing a profile row
SELECT u.id AS auth_user_id, u.email, u.created_at, u.email_confirmed_at
FROM auth.users u
LEFT JOIN public.profiles p ON p.id = u.id
WHERE p.id IS NULL
ORDER BY u.created_at ASC;
*/

-- -----------------------------------------------------------------------------
-- 4. ADMIN MERGE / DEDUPLICATION CHECKLIST (Prevent orphaned user records)
-- -----------------------------------------------------------------------------
/*
Before deleting or archiving a duplicate profile (:dup_id) into the canonical
account (:keep_id), run inside a single BEGIN ... COMMIT transaction:

1. Reassign course enrollments & progress (resolve conflicts by keeping earliest/completed row):
   - public.short_course_enrollments (user_id)
   - public.course_enrollments (user_id)
   - public.lecturer_courses (lecturer_id)
   - public.practice_attempts (user_id)

2. Reassign payments, orders, subscriptions & entitlements:
   - public.payments (user_id)
   - public.subscriptions (user_id)
   - public.user_entitlements (user_id)
   - public.tuition_bookings (student_id, lecturer_id)

3. Reassign messages & social records (dedupe self-links where requester_id = addressee_id):
   - public.dm_threads (user_a, user_b)
   - public.dm_messages (sender_id)
   - public.peer_connections (requester_id, addressee_id)
   - public.social_posts (author_id) / public.social_comments (author_id)
   - public.notifications (user_id, actor_id)

4. Reassign user-contributed study materials & files:
   - public.resources (uploaded_by, contributor_id, submitted_by_user_id)

5. Audit & archive:
   - Copy merged fields (phone_e164, institution_id, bio, avatar_url) to :keep_id if blank.
   - Verify row counts for :dup_id across every table above are 0.
   - Remove :dup_id from public.profiles and disable/delete the duplicate auth.users row
     via Supabase Auth Admin API (never via raw password manipulation).
   - Re-run this migration to enforce idx_profiles_email_lower_unique and
     idx_profiles_phone_e164_verified_unique.
*/
