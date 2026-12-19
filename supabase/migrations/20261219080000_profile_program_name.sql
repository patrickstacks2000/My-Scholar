-- Add program_name to public.profiles for direct student major/program tracking (e.g. Medicine, Law, Computer Science, etc.)
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS program_name text;
