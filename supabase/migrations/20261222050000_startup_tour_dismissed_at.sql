-- Persist startup tour dismissal timestamp per profile.
-- Safe and idempotent to run in Supabase SQL Editor.

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS startup_tour_dismissed_at timestamptz NULL;
