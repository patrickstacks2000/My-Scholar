CREATE TABLE IF NOT EXISTS public.dm_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reporter_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  reported_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  thread_id uuid NOT NULL REFERENCES public.dm_threads(id) ON DELETE CASCADE,
  message_id uuid REFERENCES public.dm_messages(id) ON DELETE SET NULL,
  reason text NOT NULL CHECK (char_length(reason) BETWEEN 3 AND 500),
  status text NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_dm_reports_status_created
  ON public.dm_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dm_reports_reporter_created
  ON public.dm_reports(reporter_id, created_at DESC);

ALTER TABLE public.dm_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dm_reports FROM anon, authenticated;
GRANT INSERT ON public.dm_reports TO authenticated;
GRANT ALL ON public.dm_reports TO service_role;

DROP POLICY IF EXISTS "dm_reports_insert_own" ON public.dm_reports;
CREATE POLICY "dm_reports_insert_own" ON public.dm_reports
  FOR INSERT TO authenticated
  WITH CHECK (reporter_id = auth.uid());
