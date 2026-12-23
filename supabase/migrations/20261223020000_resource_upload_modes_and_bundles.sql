-- Add multi-file upload mode & bundle grouping metadata to public.resources
-- Supports both "separate" (1 row per file, +2 days per approved file)
-- and "bundle" (grouped under 1 bundle_id, credited once per bundle_id).

ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS upload_mode text NOT NULL DEFAULT 'separate';

ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS bundle_id text NULL;

ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS file_count integer NOT NULL DEFAULT 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'resources_upload_mode_check'
      AND conrelid = 'public.resources'::regclass
  ) THEN
    ALTER TABLE public.resources
      ADD CONSTRAINT resources_upload_mode_check
      CHECK (upload_mode IN ('separate', 'bundle'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'resources_file_count_check'
      AND conrelid = 'public.resources'::regclass
  ) THEN
    ALTER TABLE public.resources
      ADD CONSTRAINT resources_file_count_check
      CHECK (file_count >= 1);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_resources_bundle_id
  ON public.resources (bundle_id)
  WHERE bundle_id IS NOT NULL;

-- Ensure at most one +2 day reward is ever granted per bundle_id
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'resources'
      AND column_name = 'reward_granted'
  ) AND NOT EXISTS (
    SELECT bundle_id
    FROM public.resources
    WHERE bundle_id IS NOT NULL
      AND reward_granted = true
    GROUP BY bundle_id
    HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS idx_resources_bundle_single_reward
      ON public.resources (bundle_id)
      WHERE bundle_id IS NOT NULL AND reward_granted = true;
  END IF;
END $$;
