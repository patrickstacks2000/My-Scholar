-- Idempotent migration: Guide service pricing columns & non-negative DB constraints
-- Applies to public.lecturer_guide_applications and public.research_projects.

ALTER TABLE public.lecturer_guide_applications
  ADD COLUMN IF NOT EXISTS dissertation_guidance_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS thesis_guidance_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS article_review_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS methodology_design_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS billing_unit text NOT NULL DEFAULT 'per_project',
  ADD COLUMN IF NOT EXISTS pricing_notes text;

-- Normalize any unexpected nulls or legacy negative values before enforcing constraints
UPDATE public.lecturer_guide_applications
SET
  dissertation_guidance_zmw = GREATEST(COALESCE(dissertation_guidance_zmw, 0), 0),
  thesis_guidance_zmw = GREATEST(COALESCE(thesis_guidance_zmw, 0), 0),
  article_review_zmw = GREATEST(COALESCE(article_review_zmw, 0), 0),
  methodology_design_zmw = GREATEST(COALESCE(methodology_design_zmw, 0), 0),
  billing_unit = CASE
    WHEN billing_unit IN ('per_project', 'per_session', 'per_chapter') THEN billing_unit
    ELSE 'per_project'
  END;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lecturer_guide_dissertation_zmw_non_negative'
      AND conrelid = 'public.lecturer_guide_applications'::regclass
  ) THEN
    ALTER TABLE public.lecturer_guide_applications
      ADD CONSTRAINT lecturer_guide_dissertation_zmw_non_negative
      CHECK (dissertation_guidance_zmw >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lecturer_guide_thesis_zmw_non_negative'
      AND conrelid = 'public.lecturer_guide_applications'::regclass
  ) THEN
    ALTER TABLE public.lecturer_guide_applications
      ADD CONSTRAINT lecturer_guide_thesis_zmw_non_negative
      CHECK (thesis_guidance_zmw >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lecturer_guide_article_zmw_non_negative'
      AND conrelid = 'public.lecturer_guide_applications'::regclass
  ) THEN
    ALTER TABLE public.lecturer_guide_applications
      ADD CONSTRAINT lecturer_guide_article_zmw_non_negative
      CHECK (article_review_zmw >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lecturer_guide_methodology_zmw_non_negative'
      AND conrelid = 'public.lecturer_guide_applications'::regclass
  ) THEN
    ALTER TABLE public.lecturer_guide_applications
      ADD CONSTRAINT lecturer_guide_methodology_zmw_non_negative
      CHECK (methodology_design_zmw >= 0);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'lecturer_guide_billing_unit_valid'
      AND conrelid = 'public.lecturer_guide_applications'::regclass
  ) THEN
    ALTER TABLE public.lecturer_guide_applications
      ADD CONSTRAINT lecturer_guide_billing_unit_valid
      CHECK (billing_unit IN ('per_project', 'per_session', 'per_chapter'));
  END IF;
END $$;

ALTER TABLE public.research_projects
  ADD COLUMN IF NOT EXISTS selected_service text,
  ADD COLUMN IF NOT EXISTS quoted_rate_zmw numeric(12, 2);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'research_projects_selected_service_valid'
      AND conrelid = 'public.research_projects'::regclass
  ) THEN
    ALTER TABLE public.research_projects
      ADD CONSTRAINT research_projects_selected_service_valid
      CHECK (
        selected_service IS NULL OR selected_service IN (
          'dissertation_guidance',
          'thesis_guidance',
          'article_review',
          'methodology_design'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'research_projects_quoted_rate_zmw_non_negative'
      AND conrelid = 'public.research_projects'::regclass
  ) THEN
    ALTER TABLE public.research_projects
      ADD CONSTRAINT research_projects_quoted_rate_zmw_non_negative
      CHECK (quoted_rate_zmw IS NULL OR quoted_rate_zmw >= 0);
  END IF;
END $$;
