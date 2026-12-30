/*
# Reminder Logs & Reminder Channel Settings (Brevo email reminders)

1. Plain-English explanation
   Replaces the unreliable WhatsApp reminder flow with transactional email reminders
   sent through Brevo from a Supabase Edge Function. Every scheduled reminder is
   tracked in `reminder_logs` with a full delivery lifecycle so retries are safe
   (a reminder is never double-sent) and every attempt is auditable.

2. New Tables
   - `reminder_logs`: one row per scheduled reminder.
     - `id` (uuid, primary key)
     - `user_id` (uuid, nullable, references auth.users) — recipient account
     - `recipient_email` (text, not null) — where the reminder is sent
     - `recipient_name` (text, nullable)
     - `reminder_type` (text, not null, default 'general') — e.g. subscription_expiry, grace_period, test
     - `channel` (text, not null, default 'email') — 'email' or 'whatsapp'
     - `status` (text, not null, default 'pending') — 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled'
     - `subject`, `body_text`, `deep_link` (text) — rendered content / link back to the app
     - `dedupe_key` (text, unique, nullable) — idempotency: the same key can never send twice
     - `provider` (text, default 'brevo')
     - `provider_message_id` (text, nullable) — Brevo messageId returned on success
     - `scheduled_for` (timestamptz, default now()) — when the reminder becomes due
     - `sent_at` (timestamptz, nullable) — set when Brevo accepted the message
     - `last_error` (text, nullable) — last dispatch error, for auditing
     - `attempt_count` (integer, default 0) — delivery attempts used
     - `created_at`, `updated_at` (timestamptz)
   - `reminder_settings`: single-row (id = 1) app-wide reminder configuration.
     - `reminder_channel` (text, default 'email') — 'email' (Brevo) or 'whatsapp'
     - `whatsapp_paused` (boolean, default true) — WhatsApp reminders are paused by default
     - `updated_at` (timestamptz)

3. Security
   - RLS enabled on both tables.
   - `reminder_logs`: authenticated users may SELECT their own rows only
     (user_id = auth.uid()). All writes happen server-side (Edge Function /
     server routes) via `service_role`, which is granted the privileges it needs.
   - `reminder_settings`: authenticated users may SELECT the single settings row;
     only `service_role` may update it (through admin-only server routes).
   - Grants: `service_role` gets SELECT/INSERT/UPDATE on both tables plus USAGE on
     no sequences (uuid primary keys need none). `authenticated` gets SELECT only.

4. Important notes
   - The unique `dedupe_key` is the idempotency guard: the Edge Function claims a
     due row by flipping 'pending' -> 'processing' and only sends while holding
     the claim, so concurrent runs can never double-send.
   - Failed rows with fewer than 3 attempts are retried on the next run; the
     attempt count and last error are recorded on every attempt.
*/

CREATE TABLE IF NOT EXISTS reminder_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  recipient_email text NOT NULL,
  recipient_name text,
  reminder_type text NOT NULL DEFAULT 'general',
  channel text NOT NULL DEFAULT 'email' CHECK (channel IN ('email', 'whatsapp')),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'sent', 'failed', 'cancelled')),
  subject text,
  body_text text,
  deep_link text,
  dedupe_key text UNIQUE,
  provider text NOT NULL DEFAULT 'brevo',
  provider_message_id text,
  scheduled_for timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  attempt_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reminder_logs_due
  ON reminder_logs (status, scheduled_for)
  WHERE status IN ('pending', 'failed');

CREATE TABLE IF NOT EXISTS reminder_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  reminder_channel text NOT NULL DEFAULT 'email' CHECK (reminder_channel IN ('email', 'whatsapp')),
  whatsapp_paused boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO reminder_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE reminder_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE reminder_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own reminders" ON reminder_logs;
CREATE POLICY "Users can view own reminders"
ON reminder_logs FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Authenticated can view reminder settings" ON reminder_settings;
CREATE POLICY "Authenticated can view reminder settings"
ON reminder_settings FOR SELECT
TO authenticated
USING (true);

GRANT SELECT ON reminder_logs TO authenticated;
GRANT SELECT ON reminder_settings TO authenticated;

GRANT SELECT, INSERT, UPDATE ON reminder_logs TO service_role;
GRANT SELECT, UPDATE ON reminder_settings TO service_role;
