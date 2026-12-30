/*
# Core schema: profiles, catalog, resources, and social tables (with dedup indexes)

1. Plain-English explanation
   The live database was missing the foundational tables the app queries on every
   screen (profiles, resources, the friend/social tables, institutions, programs),
   which caused 400 Bad Request and 404 Not Found errors and made sign-up fail.
   This migration creates those tables, plus the requested duplicate-prevention
   layer: unique lowercase emails, unique verified phone numbers, and unique
   usernames, while keeping full_name non-unique.

2. New Tables
   - `institutions` — university list (id, name, short_code)
   - `programs` — programs per institution (id, institution_id, name)
   - `profiles` — one row per user account (synced with auth.users):
     id (matches auth.users), username (unique), email, correspondence_email,
     phone_number, phone_e164 (normalized), phone_verified, full_name (NOT unique),
     role, onboarding/institution/program fields, lecturer verification fields,
     subscription fields, audit fields. Lowercase emails are unique.
   - `resources` — study materials with full metadata matching the app's queries.
   - `friend_requests` — peer connection requests between users.
   - `friendships` — accepted peer connections.
   - `study_groups` / `study_group_members` — peer study rooms backing tables.

3. Security
   - RLS enabled on every new table.
   - profiles: users see/update only their own row (auth.uid() = id); INSERT is
     allowed only for your own id (self-signup). No public write.
   - resources: everyone signed-in can read; contributors insert/update their own.
   - friend_requests / friendships: only the two participants can read/write.
   - study_groups readable by authenticated; members manage their membership.
   - Grants issued for authenticated (and service_role for server jobs).

4. Important notes
   - Unique indexes (case-insensitive email, unique username, unique verified phone)
     are created with IF NOT EXISTS and never drop or modify data.
   - No triggers are created; the app writes profiles after auth sign-up.
*/

-- 1. Institutions & programs -----------------------------------------------
CREATE TABLE IF NOT EXISTS institutions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  short_code text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS programs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  institution_id uuid REFERENCES institutions(id) ON DELETE CASCADE,
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Profiles ---------------------------------------------------------------
CREATE TABLE IF NOT EXISTS profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  email text,
  correspondence_email text,
  phone_number text,
  phone_e164 text,
  phone_verified boolean NOT NULL DEFAULT false,
  full_name text,
  role text NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'lecturer', 'admin')),
  onboarding_completed boolean NOT NULL DEFAULT false,
  institution_id uuid REFERENCES institutions(id) ON DELETE SET NULL,
  institution_name text,
  is_self_employed boolean DEFAULT false,
  program_id uuid REFERENCES programs(id) ON DELETE SET NULL,
  program_name text,
  year_of_study integer,
  degree_level text,
  enrolled_courses jsonb NOT NULL DEFAULT '[]'::jsonb,
  teachable_courses jsonb NOT NULL DEFAULT '[]'::jsonb,
  subscription_tier text,
  subscription_status text DEFAULT 'none',
  trial_ends_at timestamptz,
  subscription_ends_at timestamptz,
  qualifications text,
  years_of_experience integer,
  qualification_doc_url text,
  qualification_doc_name text,
  lecturer_verified boolean DEFAULT false,
  is_verified_lecturer boolean DEFAULT false,
  verification_status text DEFAULT 'approved',
  lecturer_status text,
  lecturer_submitted_at timestamptz,
  avatar_url text,
  department text,
  courses_taught jsonb,
  specialization text,
  teaching_experience_summary text,
  bio text,
  teaching_mode text,
  availability text,
  ai_screening_status text,
  ai_screening_summary jsonb,
  ai_screening_score integer,
  admin_note text,
  rejection_reason text,
  reviewed_at timestamptz,
  reviewed_by text,
  is_suspended boolean DEFAULT false,
  session_duration_mins integer,
  session_rate_zmw numeric,
  marketing_opt_in boolean DEFAULT false,
  whatsapp_reminders_opt_in boolean DEFAULT false,
  tour_dismissed boolean,
  startup_tour_dismissed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Resources --------------------------------------------------------------
CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  hub_type text NOT NULL DEFAULT 'file' CHECK (hub_type IN ('file', 'video')),
  hub text,
  category text,
  course_code text,
  academic_year integer,
  media_url text,
  thumbnail_url text,
  duration_seconds integer,
  extracted_text text,
  attachments_json jsonb,
  playlist_items_json jsonb,
  video_url text,
  external_url text,
  external_pdf_url text,
  file_url text,
  storage_path text,
  storage_bucket text,
  mime_type text,
  source_type text,
  file_size_bytes bigint,
  is_paid boolean DEFAULT false,
  price_zmw numeric,
  institution_tag text,
  origin_scope text DEFAULT 'local',
  approval_status text DEFAULT 'approved',
  contributor_id uuid,
  uploaded_by uuid,
  submitted_by_user_id uuid,
  submitted_by_role text,
  reward_granted boolean DEFAULT false,
  reward_days integer DEFAULT 2,
  upload_mode text DEFAULT 'separate',
  bundle_id text,
  file_count integer,
  file_sha256 text,
  is_demo boolean DEFAULT false,
  program_id uuid,
  institution_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resources_hub_type ON resources (hub_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_resources_course_code ON resources (course_code);

-- 4. Social / friends -------------------------------------------------------
CREATE TABLE IF NOT EXISTS friend_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  addressee_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (requester_id, addressee_id)
);

CREATE TABLE IF NOT EXISTS friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  friend_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, friend_id)
);

CREATE TABLE IF NOT EXISTS study_groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  course_code text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS study_group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES study_groups(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (group_id, user_id)
);

-- 5. Deduplication layer (requested) ----------------------------------------
CREATE UNIQUE INDEX IF NOT EXISTS profiles_email_lower_unique
  ON profiles (lower(email))
  WHERE email IS NOT NULL AND email <> '';

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_unique
  ON profiles (lower(username));

CREATE UNIQUE INDEX IF NOT EXISTS profiles_phone_e164_verified_unique
  ON profiles (phone_e164)
  WHERE phone_verified = true AND phone_e164 IS NOT NULL;

-- 6. RLS --------------------------------------------------------------------
ALTER TABLE institutions ENABLE ROW LEVEL SECURITY;
ALTER TABLE programs ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE resources ENABLE ROW LEVEL SECURITY;
ALTER TABLE friend_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE friendships ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE study_group_members ENABLE ROW LEVEL SECURITY;

-- institutions / programs: readable by any signed-in user; writes via service role only.
DROP POLICY IF EXISTS "Authenticated can read institutions" ON institutions;
CREATE POLICY "Authenticated can read institutions"
ON institutions FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Authenticated can read programs" ON programs;
CREATE POLICY "Authenticated can read programs"
ON programs FOR SELECT TO authenticated USING (true);

-- profiles: strict self-scope
DROP POLICY IF EXISTS "Users can view own profile" ON profiles;
CREATE POLICY "Users can view own profile"
ON profiles FOR SELECT TO authenticated
USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert own profile" ON profiles;
CREATE POLICY "Users can insert own profile"
ON profiles FOR INSERT TO authenticated
WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own profile" ON profiles;
CREATE POLICY "Users can update own profile"
ON profiles FOR UPDATE TO authenticated
USING (auth.uid() = id)
WITH CHECK (auth.uid() = id);

-- resources: signed-in read; contributor-owned writes
DROP POLICY IF EXISTS "Authenticated can read resources" ON resources;
CREATE POLICY "Authenticated can read resources"
ON resources FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Users can insert own resources" ON resources;
CREATE POLICY "Users can insert own resources"
ON resources FOR INSERT TO authenticated
WITH CHECK (auth.uid() = contributor_id OR auth.uid() = uploaded_by OR auth.uid() = submitted_by_user_id);

DROP POLICY IF EXISTS "Users can update own resources" ON resources;
CREATE POLICY "Users can update own resources"
ON resources FOR UPDATE TO authenticated
USING (auth.uid() = contributor_id OR auth.uid() = uploaded_by OR auth.uid() = submitted_by_user_id)
WITH CHECK (auth.uid() = contributor_id OR auth.uid() = uploaded_by OR auth.uid() = submitted_by_user_id);

-- friend_requests: only participants
DROP POLICY IF EXISTS "Participants can view friend requests" ON friend_requests;
CREATE POLICY "Participants can view friend requests"
ON friend_requests FOR SELECT TO authenticated
USING (auth.uid() = requester_id OR auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Users can send friend requests" ON friend_requests;
CREATE POLICY "Users can send friend requests"
ON friend_requests FOR INSERT TO authenticated
WITH CHECK (auth.uid() = requester_id);

DROP POLICY IF EXISTS "Participants can update friend requests" ON friend_requests;
CREATE POLICY "Participants can update friend requests"
ON friend_requests FOR UPDATE TO authenticated
USING (auth.uid() = requester_id OR auth.uid() = addressee_id)
WITH CHECK (auth.uid() = requester_id OR auth.uid() = addressee_id);

DROP POLICY IF EXISTS "Requesters can cancel friend requests" ON friend_requests;
CREATE POLICY "Requesters can cancel friend requests"
ON friend_requests FOR DELETE TO authenticated
USING (auth.uid() = requester_id);

-- friendships: only the two members
DROP POLICY IF EXISTS "Users can view own friendships" ON friendships;
CREATE POLICY "Users can view own friendships"
ON friendships FOR SELECT TO authenticated
USING (auth.uid() = user_id OR auth.uid() = friend_id);

DROP POLICY IF EXISTS "Users can create own friendships" ON friendships;
CREATE POLICY "Users can create own friendships"
ON friendships FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can remove own friendships" ON friendships;
CREATE POLICY "Users can remove own friendships"
ON friendships FOR DELETE TO authenticated
USING (auth.uid() = user_id OR auth.uid() = friend_id);

-- study groups
DROP POLICY IF EXISTS "Authenticated can read study groups" ON study_groups;
CREATE POLICY "Authenticated can read study groups"
ON study_groups FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS "Authenticated can create study groups" ON study_groups;
CREATE POLICY "Authenticated can create study groups"
ON study_groups FOR INSERT TO authenticated
WITH CHECK (auth.uid() = created_by);

DROP POLICY IF EXISTS "Members can view memberships" ON study_group_members;
CREATE POLICY "Members can view memberships"
ON study_group_members FOR SELECT TO authenticated
USING (auth.uid() = user_id OR EXISTS (
  SELECT 1 FROM study_groups g
  WHERE g.id = study_group_members.group_id AND g.created_by = auth.uid()
));

DROP POLICY IF EXISTS "Users can join study groups" ON study_group_members;
CREATE POLICY "Users can join study groups"
ON study_group_members FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id);

-- 7. Grants -----------------------------------------------------------------
GRANT SELECT ON institutions, programs TO authenticated;
GRANT SELECT ON profiles TO authenticated;
GRANT INSERT, UPDATE ON profiles TO authenticated;
GRANT SELECT ON resources TO authenticated;
GRANT INSERT, UPDATE ON resources TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON friend_requests, friendships TO authenticated;
GRANT SELECT, INSERT ON study_groups TO authenticated;
GRANT SELECT, INSERT, DELETE ON study_group_members TO authenticated;
GRANT SELECT, INSERT, UPDATE ON institutions, programs, profiles, resources TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON friend_requests, friendships, study_groups, study_group_members TO service_role;
