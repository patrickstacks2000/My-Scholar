-- =============================================================================
-- My Scholar — Post-Hardening Upgrades (Payments Webhooks, Refunds, Exam Drafts, Payout Claims)
-- =============================================================================

ALTER TABLE IF EXISTS public.payments
  ADD COLUMN IF NOT EXISTS webhook_event_id text,
  ADD COLUMN IF NOT EXISTS provider_reference text,
  ADD COLUMN IF NOT EXISTS is_refunded boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_webhook_event_id_unique
  ON public.payments (webhook_event_id)
  WHERE webhook_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_provider_reference
  ON public.payments (provider_reference)
  WHERE provider_reference IS NOT NULL;

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS exam_draft jsonb DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS whatsapp_reminders_opt_in boolean DEFAULT false;

-- Lecturer Payout Claims Table
CREATE TABLE IF NOT EXISTS public.lecturer_payout_claims (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lecturer_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  amount_zmw numeric(10,2) NOT NULL CHECK (amount_zmw > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid', 'rejected')),
  mobile_money_number text NOT NULL,
  notes text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lecturer_payout_claims_lecturer_id
  ON public.lecturer_payout_claims (lecturer_id);

ALTER TABLE public.lecturer_payout_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lecturer_payout_claims_select_own_or_admin" ON public.lecturer_payout_claims;
CREATE POLICY "lecturer_payout_claims_select_own_or_admin" ON public.lecturer_payout_claims
  FOR SELECT TO authenticated
  USING (
    lecturer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
    )
  );

DROP POLICY IF EXISTS "lecturer_payout_claims_insert_lecturer" ON public.lecturer_payout_claims;
CREATE POLICY "lecturer_payout_claims_insert_lecturer" ON public.lecturer_payout_claims
  FOR INSERT TO authenticated
  WITH CHECK (
    lecturer_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND (profiles.role = 'lecturer' OR profiles.role = 'admin')
    )
  );
