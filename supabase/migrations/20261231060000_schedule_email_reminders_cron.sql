-- ============================================================================
-- 20261231060000_schedule_email_reminders_cron.sql
--
-- Enables pg_cron and pg_net, registers project_url and secret_key entries in
-- Supabase Vault (never storing real secret values in source control), and
-- schedules a recurring cron job invoking:
--   /functions/v1/dispatch-email-reminders
--
-- IMPORTANT AFTER RUNNING THIS MIGRATION:
-- Update the Vault secret_key with your actual CRON_SECRET matching your
-- Edge Function secret:
--
--   SELECT vault.update_secret(
--     (SELECT id FROM vault.secrets WHERE name = 'secret_key'),
--     '<YOUR_STRONG_CRON_SECRET>'
--   );
--
-- Or if not yet created:
--   SELECT vault.create_secret('<YOUR_STRONG_CRON_SECRET>', 'secret_key', 'Shared cron bearer token for Edge Functions');
-- ============================================================================

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA extensions;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Enable pg_cron from Supabase Dashboard -> Database -> Extensions.';
  WHEN undefined_file THEN
    RAISE NOTICE 'pg_cron extension is not available in this environment.';
END $$;

DO $$
BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Enable pg_net from Supabase Dashboard -> Database -> Extensions.';
  WHEN undefined_file THEN
    RAISE NOTICE 'pg_net extension is not available in this environment.';
END $$;

-- Store project_url and secret_key placeholder in Supabase Vault idempotently.
-- Replace secret_key immediately in Supabase Vault or Dashboard -> Integrations -> Vault.
DO $$
BEGIN
  IF to_regclass('vault.secrets') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'project_url') THEN
      PERFORM vault.create_secret(
        'https://vppnkktmckbnjehzpnbq.supabase.co',
        'project_url',
        'MyScholar Supabase project base URL for pg_cron Edge Function dispatch'
      );
    END IF;

    IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'secret_key') THEN
      PERFORM vault.create_secret(
        'REPLACE_WITH_YOUR_CRON_SECRET',
        'secret_key',
        'Shared secret matching Edge Function CRON_SECRET (update before enabling live dispatch)'
      );
      RAISE NOTICE 'Vault secret_key initialized with placeholder. Update it with your real CRON_SECRET via vault.update_secret().';
    END IF;
  ELSE
    RAISE NOTICE 'Supabase Vault (vault.secrets) is not enabled in this environment.';
  END IF;
END $$;

-- Remove any older duplicate schedule before creating the recurring job.
DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL THEN
    PERFORM cron.unschedule(jobid)
    FROM cron.job
    WHERE jobname = 'dispatch-email-reminders-every-5m';

    PERFORM cron.schedule(
      'dispatch-email-reminders-every-5m',
      '*/5 * * * *',
      $cron$
      SELECT net.http_post(
        url := rtrim(
          (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'project_url' LIMIT 1),
          '/'
        ) || '/functions/v1/dispatch-email-reminders',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'secret_key' LIMIT 1),
          'x-cron-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'secret_key' LIMIT 1)
        ),
        body := jsonb_build_object(
          'source', 'pg_cron',
          'batch_size', 25,
          'triggered_at', now()
        ),
        timeout_milliseconds := 10000
      ) AS request_id;
      $cron$
    );
  ELSE
    RAISE NOTICE 'cron.job table not found. Enable pg_cron first, then re-run this migration.';
  END IF;
END $$;
