-- Optional server-side persistence for the first-time user tour dismissal state.
-- Safe and idempotent to run in Supabase SQL Editor.

ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS tour_dismissed boolean NOT NULL DEFAULT false;
