-- =============================================================================
-- My Scholar — Live Peer Study Rooms & Peer Connections
-- Idempotent additive migration (safe to run multiple times)
-- =============================================================================

-- 1. Live Peer Study Rooms
CREATE TABLE IF NOT EXISTS public.study_rooms (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  room_name text NOT NULL CHECK (char_length(trim(room_name)) >= 2 AND char_length(room_name) <= 140),
  topic text NOT NULL DEFAULT 'General Studies' CHECK (char_length(topic) <= 80),
  max_participants integer NOT NULL DEFAULT 10 CHECK (max_participants >= 2 AND max_participants <= 100),
  participants_count integer NOT NULL DEFAULT 1 CHECK (participants_count >= 1),
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'scheduled', 'ended')),
  scheduled_time text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_study_rooms_status_created
  ON public.study_rooms (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_study_rooms_host_id
  ON public.study_rooms (host_id);

ALTER TABLE public.study_rooms ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "study_rooms_select_authenticated" ON public.study_rooms;
CREATE POLICY "study_rooms_select_authenticated" ON public.study_rooms
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "study_rooms_insert_host" ON public.study_rooms;
CREATE POLICY "study_rooms_insert_host" ON public.study_rooms
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "study_rooms_update_host" ON public.study_rooms;
CREATE POLICY "study_rooms_update_host" ON public.study_rooms
  FOR UPDATE TO authenticated
  USING (auth.uid() = host_id)
  WITH CHECK (auth.uid() = host_id);

DROP POLICY IF EXISTS "study_rooms_delete_host" ON public.study_rooms;
CREATE POLICY "study_rooms_delete_host" ON public.study_rooms
  FOR DELETE TO authenticated
  USING (auth.uid() = host_id);

-- 2. Peer Connections (Friends / Peers & Pending Requests)
CREATE TABLE IF NOT EXISTS public.peer_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT peer_connections_no_self CHECK (requester_id <> recipient_id),
  CONSTRAINT peer_connections_unique_pair UNIQUE (requester_id, recipient_id)
);

CREATE INDEX IF NOT EXISTS idx_peer_connections_requester
  ON public.peer_connections (requester_id, status);
CREATE INDEX IF NOT EXISTS idx_peer_connections_recipient
  ON public.peer_connections (recipient_id, status);

ALTER TABLE public.peer_connections ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "peer_connections_select_participant" ON public.peer_connections;
CREATE POLICY "peer_connections_select_participant" ON public.peer_connections
  FOR SELECT TO authenticated
  USING (auth.uid() = requester_id OR auth.uid() = recipient_id);

DROP POLICY IF EXISTS "peer_connections_insert_requester" ON public.peer_connections;
CREATE POLICY "peer_connections_insert_requester" ON public.peer_connections
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = requester_id AND status = 'pending');

DROP POLICY IF EXISTS "peer_connections_update_participant" ON public.peer_connections;
CREATE POLICY "peer_connections_update_participant" ON public.peer_connections
  FOR UPDATE TO authenticated
  USING (auth.uid() = recipient_id OR auth.uid() = requester_id)
  WITH CHECK (auth.uid() = recipient_id OR auth.uid() = requester_id);

DROP POLICY IF EXISTS "peer_connections_delete_participant" ON public.peer_connections;
CREATE POLICY "peer_connections_delete_participant" ON public.peer_connections
  FOR DELETE TO authenticated
  USING (auth.uid() = requester_id OR auth.uid() = recipient_id);
