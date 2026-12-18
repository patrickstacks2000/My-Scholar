-- =============================================================================
-- My Scholar — Campaigns, Reminders & Compliance Migration
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.campaign_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  campaign_type text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed')),
  error_message text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_campaign_deliveries_user_id
  ON public.campaign_deliveries (user_id);

ALTER TABLE public.campaign_deliveries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "campaign_deliveries_select_admin" ON public.campaign_deliveries;
CREATE POLICY "campaign_deliveries_select_admin" ON public.campaign_deliveries
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles
      WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
    )
  );

-- Ensure profile columns for opt-ins and tokens
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS email_marketing_opt_in boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS whatsapp_opt_in boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS whatsapp_phone text,
  ADD COLUMN IF NOT EXISTS email_marketing_token text DEFAULT encode(gen_random_bytes(16), 'hex'),
  ADD COLUMN IF NOT EXISTS marketing_opt_out_token text DEFAULT encode(gen_random_bytes(16), 'hex');

-- Views for due campaigns
CREATE OR REPLACE VIEW public.due_renewal_reminders_3d AS
SELECT
  p.id AS user_id,
  p.email,
  p.full_name,
  p.whatsapp_phone,
  p.whatsapp_opt_in,
  p.email_marketing_opt_in,
  s.expires_at AS subscription_expires_at,
  s.reminder_3d_sent_at
FROM public.profiles p
JOIN public.subscriptions s ON s.user_id = p.id
WHERE s.status = 'active'
  AND (p.whatsapp_opt_in = true OR p.email_marketing_opt_in = true)
  AND s.expires_at IS NOT NULL
  AND s.expires_at <= now() + interval '3 days'
  AND s.expires_at > now()
  AND (s.reminder_3d_sent_at IS NULL OR s.reminder_3d_sent_at < s.expires_at - interval '30 days');

CREATE OR REPLACE VIEW public.due_grace_period_reminders AS
SELECT
  p.id AS user_id,
  p.email,
  p.full_name,
  p.whatsapp_phone,
  p.whatsapp_opt_in,
  p.email_marketing_opt_in,
  s.expires_at AS subscription_expires_at
FROM public.profiles p
JOIN public.subscriptions s ON s.user_id = p.id
WHERE s.status = 'active'
  AND (p.whatsapp_opt_in = true OR p.email_marketing_opt_in = true)
  AND s.expires_at IS NOT NULL
  AND s.expires_at < now()
  AND s.expires_at >= now() - interval '3 days';

CREATE OR REPLACE VIEW public.due_day3_study_emails AS
SELECT
  p.id AS user_id,
  p.email,
  p.full_name,
  p.whatsapp_phone,
  p.whatsapp_opt_in,
  p.email_marketing_opt_in,
  p.created_at
FROM public.profiles p
WHERE p.email_marketing_opt_in = true
  AND p.created_at >= now() - interval '4 days'
  AND p.created_at <= now() - interval '2 days'
  AND NOT EXISTS (
    SELECT 1 FROM public.campaign_deliveries cd
    WHERE cd.user_id = p.id AND cd.campaign_type = 'day_3_after_signup'
  );

-- Function to mark campaign delivery sent
CREATE OR REPLACE FUNCTION public.mark_campaign_delivery_sent(
  p_delivery_id uuid,
  p_mark_reminder_3d boolean DEFAULT false
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_user_id uuid;
  v_campaign_type text;
BEGIN
  SELECT user_id, campaign_type INTO v_user_id, v_campaign_type
  FROM public.campaign_deliveries
  WHERE id = p_delivery_id;

  UPDATE public.campaign_deliveries
  SET status = 'sent', sent_at = now(), error_message = null
  WHERE id = p_delivery_id;

  IF p_mark_reminder_3d AND v_user_id IS NOT NULL THEN
    UPDATE public.subscriptions
    SET reminder_3d_sent_at = now()
    WHERE user_id = v_user_id AND status = 'active';
  END IF;
END;
$$;

-- Function to mark campaign delivery failed
CREATE OR REPLACE FUNCTION public.mark_campaign_delivery_failed(
  p_delivery_id uuid,
  p_error text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE public.campaign_deliveries
  SET status = 'failed', error_message = p_error
  WHERE id = p_delivery_id;
END;
$$;

-- Function to approve lecturer payout claim
CREATE OR REPLACE FUNCTION public.approve_payout_claim(
  p_claim_id uuid,
  p_admin_id text,
  p_payout_phone text DEFAULT '0975431580',
  p_payout_name text DEFAULT 'Patrick Mukomena'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_claim record;
BEGIN
  SELECT * INTO v_claim
  FROM public.lecturer_payout_claims
  WHERE id = p_claim_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Payout claim % not found', p_claim_id;
  END IF;

  UPDATE public.lecturer_payout_claims
  SET
    status = 'approved',
    reviewed_by = p_admin_id,
    reviewed_at = now(),
    notes = coalesce(notes, '') || ' [Paid via Airtel Money ' || p_payout_phone || ' / ' || p_payout_name || ']'
  WHERE id = p_claim_id
  RETURNING * INTO v_claim;

  RETURN to_jsonb(v_claim);
END;
$$;
