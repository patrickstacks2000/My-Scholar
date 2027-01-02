-- =============================================================================
-- MyScholar: Complete Idempotent Schema, Constraints, Triggers, RLS & Seed SQL
-- for the Research Hub Tab (Project: vppnkktmckbnjehzpnbq)
--
-- Fixes:
--   ERROR: new row for relation "research_projects" violates check constraint
--          "research_projects_methodology_check"
-- And guarantees every table, column, check constraint, unique index, trigger,
-- RLS policy, grant, starter template, and notification category required by
-- the Research Tab works cleanly. Safe to re-run multiple times.
-- =============================================================================

BEGIN;

-- ============================================================================
-- 0. Shared helpers (public.is_admin & updated_at trigger function)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;
  RETURN EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin' AND is_suspended IS NOT TRUE
  );
END;
$$;

DO $$
DECLARE
  fn RECORD;
BEGIN
  FOR fn IN
    SELECT
      n.nspname AS schema_name,
      p.proname AS func_name,
      pg_get_function_identity_arguments(p.oid) AS arg_sig
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'is_admin'
  LOOP
    EXECUTE format(
      'GRANT EXECUTE ON FUNCTION %I.%I(%s) TO anon, authenticated, service_role',
      fn.schema_name,
      fn.func_name,
      fn.arg_sig
    );
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.set_research_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Ensure preferred_locale exists on public.profiles (used by Research + i18n)
DO $$
BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    ALTER TABLE public.profiles
      ADD COLUMN IF NOT EXISTS preferred_locale text NOT NULL DEFAULT 'en';
  END IF;
END $$;

-- ============================================================================
-- 1. public.research_projects
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.research_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  doc_type text NOT NULL DEFAULT 'dissertation',
  research_question text,
  methodology text DEFAULT 'mixed_methods',
  assistance_mode text DEFAULT 'hybrid',
  design_notes jsonb NOT NULL DEFAULT '{"sampling":"","instruments":"","ethics":"","analysis_plan":""}'::jsonb,
  guide_lecturer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  selected_service text,
  quoted_rate_zmw numeric(12, 2),
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.research_projects
  ADD COLUMN IF NOT EXISTS student_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS doc_type text DEFAULT 'dissertation',
  ADD COLUMN IF NOT EXISTS research_question text,
  ADD COLUMN IF NOT EXISTS methodology text DEFAULT 'mixed_methods',
  ADD COLUMN IF NOT EXISTS assistance_mode text DEFAULT 'hybrid',
  ADD COLUMN IF NOT EXISTS design_notes jsonb DEFAULT '{"sampling":"","instruments":"","ethics":"","analysis_plan":""}'::jsonb,
  ADD COLUMN IF NOT EXISTS guide_lecturer_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS selected_service text,
  ADD COLUMN IF NOT EXISTS quoted_rate_zmw numeric(12, 2),
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.research_projects
  ALTER COLUMN doc_type SET DEFAULT 'dissertation',
  ALTER COLUMN methodology SET DEFAULT 'mixed_methods',
  ALTER COLUMN methodology DROP NOT NULL,
  ALTER COLUMN assistance_mode SET DEFAULT 'hybrid',
  ALTER COLUMN assistance_mode DROP NOT NULL,
  ALTER COLUMN research_question DROP NOT NULL,
  ALTER COLUMN guide_lecturer_id DROP NOT NULL,
  ALTER COLUMN selected_service DROP NOT NULL,
  ALTER COLUMN quoted_rate_zmw DROP NOT NULL,
  ALTER COLUMN design_notes SET DEFAULT '{"sampling":"","instruments":"","ethics":"","analysis_plan":""}'::jsonb,
  ALTER COLUMN status SET DEFAULT 'active',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();

-- Drop any legacy/mismatched CHECK constraints on research_projects columns
DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.research_projects'::regclass
      AND contype = 'c'
      AND (
        conname IN (
          'research_projects_doc_type_check',
          'research_projects_methodology_check',
          'research_projects_assistance_mode_check',
          'research_projects_selected_service_valid',
          'research_projects_quoted_rate_zmw_non_negative',
          'research_projects_status_check'
        )
        OR pg_get_constraintdef(oid) ~* '\y(doc_type|methodology|assistance_mode|selected_service|quoted_rate_zmw|status)\y'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.research_projects DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

-- Normalize legacy values before enforcing clean CHECK constraints
UPDATE public.research_projects
SET
  doc_type = CASE
    WHEN lower(btrim(COALESCE(doc_type, ''))) IN ('dissertation', 'thesis', 'article')
      THEN lower(btrim(doc_type))
    ELSE 'dissertation'
  END,
  methodology = CASE
    WHEN methodology IS NULL OR btrim(methodology) = '' THEN NULL
    WHEN lower(btrim(methodology)) IN ('qualitative', 'qual') THEN 'qualitative'
    WHEN lower(btrim(methodology)) IN ('quantitative', 'quant') THEN 'quantitative'
    WHEN lower(btrim(methodology)) IN ('mixed_methods', 'mixed', 'mixed methods', 'mixed-methods') THEN 'mixed_methods'
    ELSE 'mixed_methods'
  END,
  assistance_mode = CASE
    WHEN assistance_mode IS NULL OR btrim(assistance_mode) = '' THEN NULL
    WHEN lower(btrim(assistance_mode)) IN ('kuzipa', 'ai', 'kuzipa_ai') THEN 'kuzipa'
    WHEN lower(btrim(assistance_mode)) IN ('lecturer', 'guide', 'human') THEN 'lecturer'
    WHEN lower(btrim(assistance_mode)) IN ('hybrid', 'both') THEN 'hybrid'
    ELSE 'hybrid'
  END,
  design_notes = COALESCE(
    design_notes,
    '{"sampling":"","instruments":"","ethics":"","analysis_plan":""}'::jsonb
  ),
  selected_service = CASE
    WHEN selected_service IS NULL OR btrim(selected_service) = '' THEN NULL
    WHEN lower(btrim(selected_service)) IN (
      'dissertation_guidance',
      'thesis_guidance',
      'article_review',
      'methodology_design'
    ) THEN lower(btrim(selected_service))
    ELSE NULL
  END,
  quoted_rate_zmw = CASE
    WHEN quoted_rate_zmw IS NULL THEN NULL
    ELSE GREATEST(quoted_rate_zmw, 0)
  END,
  status = CASE
    WHEN lower(btrim(COALESCE(status, ''))) IN ('active', 'draft', 'in_review', 'completed', 'archived')
      THEN lower(btrim(status))
    ELSE 'active'
  END,
  created_at = COALESCE(created_at, now()),
  updated_at = COALESCE(updated_at, now());

-- Re-add aligned CHECK constraints (allows 'mixed_methods' and legacy 'mixed')
ALTER TABLE public.research_projects
  ADD CONSTRAINT research_projects_doc_type_check
    CHECK (doc_type IN ('dissertation', 'thesis', 'article')),
  ADD CONSTRAINT research_projects_methodology_check
    CHECK (
      methodology IS NULL OR methodology IN (
        'qualitative',
        'quantitative',
        'mixed_methods',
        'mixed'
      )
    ),
  ADD CONSTRAINT research_projects_assistance_mode_check
    CHECK (
      assistance_mode IS NULL OR assistance_mode IN (
        'kuzipa',
        'lecturer',
        'hybrid'
      )
    ),
  ADD CONSTRAINT research_projects_selected_service_valid
    CHECK (
      selected_service IS NULL OR selected_service IN (
        'dissertation_guidance',
        'thesis_guidance',
        'article_review',
        'methodology_design'
      )
    ),
  ADD CONSTRAINT research_projects_quoted_rate_zmw_non_negative
    CHECK (quoted_rate_zmw IS NULL OR quoted_rate_zmw >= 0),
  ADD CONSTRAINT research_projects_status_check
    CHECK (status IN ('active', 'draft', 'in_review', 'completed', 'archived'));

CREATE INDEX IF NOT EXISTS idx_research_projects_student_id
  ON public.research_projects (student_id);
CREATE INDEX IF NOT EXISTS idx_research_projects_guide_lecturer_id
  ON public.research_projects (guide_lecturer_id);
CREATE INDEX IF NOT EXISTS idx_research_projects_updated_at
  ON public.research_projects (updated_at DESC);

DROP TRIGGER IF EXISTS trg_research_projects_updated_at ON public.research_projects;
CREATE TRIGGER trg_research_projects_updated_at
  BEFORE UPDATE ON public.research_projects
  FOR EACH ROW
  EXECUTE FUNCTION public.set_research_updated_at();

ALTER TABLE public.research_projects ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research_projects_select_participant" ON public.research_projects;
CREATE POLICY "research_projects_select_participant" ON public.research_projects
  FOR SELECT TO authenticated
  USING (
    student_id = auth.uid()
    OR guide_lecturer_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_projects_insert_owner" ON public.research_projects;
CREATE POLICY "research_projects_insert_owner" ON public.research_projects
  FOR INSERT TO authenticated
  WITH CHECK (student_id = auth.uid());

DROP POLICY IF EXISTS "research_projects_update_participant" ON public.research_projects;
CREATE POLICY "research_projects_update_participant" ON public.research_projects
  FOR UPDATE TO authenticated
  USING (
    student_id = auth.uid()
    OR guide_lecturer_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  )
  WITH CHECK (
    student_id = auth.uid()
    OR guide_lecturer_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_projects_delete_owner" ON public.research_projects;
CREATE POLICY "research_projects_delete_owner" ON public.research_projects
  FOR DELETE TO authenticated
  USING (
    student_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.research_projects TO authenticated;
GRANT ALL ON public.research_projects TO service_role;

-- ============================================================================
-- 2. public.research_drafts
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.research_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.research_projects(id) ON DELETE CASCADE,
  section_key text NOT NULL,
  title text NOT NULL,
  content_md text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  generated_by text DEFAULT 'user',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.research_drafts
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.research_projects(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS section_key text,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS content_md text DEFAULT '',
  ADD COLUMN IF NOT EXISTS version integer DEFAULT 1,
  ADD COLUMN IF NOT EXISTS generated_by text DEFAULT 'user',
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

ALTER TABLE public.research_drafts
  ALTER COLUMN content_md SET DEFAULT '',
  ALTER COLUMN version SET DEFAULT 1,
  ALTER COLUMN generated_by SET DEFAULT 'user',
  ALTER COLUMN created_at SET DEFAULT now(),
  ALTER COLUMN updated_at SET DEFAULT now();

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.research_drafts'::regclass
      AND contype = 'c'
      AND (
        conname IN ('research_drafts_generated_by_check', 'research_drafts_version_positive')
        OR pg_get_constraintdef(oid) ~* '\y(generated_by|version)\y'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.research_drafts DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

UPDATE public.research_drafts
SET
  content_md = COALESCE(content_md, ''),
  version = GREATEST(COALESCE(version, 1), 1),
  generated_by = CASE
    WHEN generated_by IS NULL OR btrim(generated_by) = '' THEN 'user'
    WHEN lower(btrim(generated_by)) IN ('user', 'template', 'kuzipa', 'lecturer', 'system')
      THEN lower(btrim(generated_by))
    ELSE 'user'
  END,
  created_at = COALESCE(created_at, now()),
  updated_at = COALESCE(updated_at, now());

ALTER TABLE public.research_drafts
  ADD CONSTRAINT research_drafts_generated_by_check
    CHECK (
      generated_by IS NULL OR generated_by IN (
        'user',
        'template',
        'kuzipa',
        'lecturer',
        'system'
      )
    ),
  ADD CONSTRAINT research_drafts_version_positive
    CHECK (version >= 1);

-- Deduplicate any existing (project_id, section_key) rows keeping newest
DELETE FROM public.research_drafts a
USING public.research_drafts b
WHERE a.project_id = b.project_id
  AND a.section_key = b.section_key
  AND (
    COALESCE(a.version, 0) < COALESCE(b.version, 0)
    OR (COALESCE(a.version, 0) = COALESCE(b.version, 0) AND a.ctid < b.ctid)
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_research_drafts_project_section
  ON public.research_drafts (project_id, section_key);
CREATE INDEX IF NOT EXISTS idx_research_drafts_project_updated
  ON public.research_drafts (project_id, updated_at ASC);

DROP TRIGGER IF EXISTS trg_research_drafts_updated_at ON public.research_drafts;
CREATE TRIGGER trg_research_drafts_updated_at
  BEFORE UPDATE ON public.research_drafts
  FOR EACH ROW
  EXECUTE FUNCTION public.set_research_updated_at();

ALTER TABLE public.research_drafts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research_drafts_select_participant" ON public.research_drafts;
CREATE POLICY "research_drafts_select_participant" ON public.research_drafts
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_drafts_insert_participant" ON public.research_drafts;
CREATE POLICY "research_drafts_insert_participant" ON public.research_drafts
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_drafts_update_participant" ON public.research_drafts;
CREATE POLICY "research_drafts_update_participant" ON public.research_drafts
  FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_drafts_delete_participant" ON public.research_drafts;
CREATE POLICY "research_drafts_delete_participant" ON public.research_drafts
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON public.research_drafts TO authenticated;
GRANT ALL ON public.research_drafts TO service_role;

-- ============================================================================
-- 3. public.research_templates + Starter Seed
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.research_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL UNIQUE,
  title text NOT NULL,
  category text,
  summary text,
  default_methodology text DEFAULT 'mixed_methods',
  locale text DEFAULT 'en',
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.research_templates
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS title text,
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS default_methodology text DEFAULT 'mixed_methods',
  ADD COLUMN IF NOT EXISTS locale text DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS sections jsonb DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

ALTER TABLE public.research_templates
  ALTER COLUMN default_methodology SET DEFAULT 'mixed_methods',
  ALTER COLUMN default_methodology DROP NOT NULL;

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.research_templates'::regclass
      AND contype = 'c'
      AND (
        conname IN ('research_templates_default_methodology_check')
        OR pg_get_constraintdef(oid) ~* '\y(default_methodology)\y'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.research_templates DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

UPDATE public.research_templates
SET default_methodology = CASE
  WHEN default_methodology IS NULL OR btrim(default_methodology) = '' THEN 'mixed_methods'
  WHEN lower(btrim(default_methodology)) IN ('qualitative', 'qual') THEN 'qualitative'
  WHEN lower(btrim(default_methodology)) IN ('quantitative', 'quant') THEN 'quantitative'
  WHEN lower(btrim(default_methodology)) IN ('mixed_methods', 'mixed', 'mixed methods', 'mixed-methods') THEN 'mixed_methods'
  ELSE 'mixed_methods'
END
WHERE default_methodology IS NULL
   OR lower(btrim(default_methodology)) NOT IN ('qualitative', 'quantitative', 'mixed_methods', 'mixed');

ALTER TABLE public.research_templates
  ADD CONSTRAINT research_templates_default_methodology_check
    CHECK (
      default_methodology IS NULL OR default_methodology IN (
        'qualitative',
        'quantitative',
        'mixed_methods',
        'mixed'
      )
    );

CREATE UNIQUE INDEX IF NOT EXISTS idx_research_templates_slug
  ON public.research_templates (slug);

INSERT INTO public.research_templates (slug, title, category, summary, default_methodology, locale, sections)
VALUES
  (
    'standard-dissertation-5-chapter',
    '5-Chapter Dissertation Structure',
    'dissertation',
    'Classic undergraduate and postgraduate dissertation outline covering introduction through conclusions and recommendations.',
    'mixed_methods',
    'en',
    '[
      {"section_key":"ch1_introduction","title":"Chapter 1: Introduction & Problem Statement","starter_md":"## Background of the Study\n\n## Statement of the Problem\n\n## Research Objectives\n- Primary objective:\n- Specific objectives:\n\n## Research Questions\n\n## Significance of the Study\n"},
      {"section_key":"ch2_literature_review","title":"Chapter 2: Literature Review","starter_md":"## Theoretical Framework\n\n## Empirical Review\n\n## Identified Research Gap\n\n## Conceptual Framework\n"},
      {"section_key":"ch3_methodology","title":"Chapter 3: Research Methodology","starter_md":"## Research Design\n\n## Target Population & Sampling\n\n## Data Collection Instruments\n\n## Data Analysis Plan\n\n## Ethical Considerations\n"},
      {"section_key":"ch4_findings","title":"Chapter 4: Presentation & Analysis of Findings","starter_md":"## Response Rate & Demographics\n\n## Findings by Research Objective\n\n## Discussion of Key Patterns\n"},
      {"section_key":"ch5_conclusion","title":"Chapter 5: Conclusion & Recommendations","starter_md":"## Summary of Key Findings\n\n## Conclusions\n\n## Recommendations\n\n## Areas for Further Research\n"}
    ]'::jsonb
  ),
  (
    'postgraduate-thesis-outline',
    'Postgraduate Thesis Outline',
    'thesis',
    'Structured Master''s / PhD thesis blueprint with abstract, conceptual synthesis, rigor checks, and policy implications.',
    'mixed_methods',
    'en',
    '[
      {"section_key":"abstract","title":"Abstract","starter_md":"## Abstract\nSummarize context, research question, methodology, key results, and contribution in 250–350 words.\n"},
      {"section_key":"ch1_overview","title":"Chapter 1: Study Overview & Scope","starter_md":"## Context\n\n## Problem & Hypotheses\n\n## Scope & Limitations\n"},
      {"section_key":"ch2_literature","title":"Chapter 2: Critical Literature Review","starter_md":"## Key Debates\n\n## Comparative Synthesis\n\n## Research Gap\n"},
      {"section_key":"ch3_methodology","title":"Chapter 3: Methodology & Rigor","starter_md":"## Philosophical Paradigm\n\n## Sampling Strategy\n\n## Validity / Reliability / Trustworthiness\n\n## Ethics Approval\n"},
      {"section_key":"ch4_results_discussion","title":"Chapter 4: Results & Theoretical Discussion","starter_md":"## Empirical Results\n\n## Triangulation & Literature Comparison\n"},
      {"section_key":"ch5_implications","title":"Chapter 5: Contributions & Implications","starter_md":"## Theoretical Contributions\n\n## Policy & Practice Recommendations\n"}
    ]'::jsonb
  ),
  (
    'imrad-journal-article',
    'IMRaD Journal Article',
    'article',
    'Concise peer-reviewed journal article template following Introduction, Methods, Results, and Discussion.',
    'quantitative',
    'en',
    '[
      {"section_key":"abstract_keywords","title":"Abstract & Keywords","starter_md":"## Abstract\n\n**Keywords:** \n"},
      {"section_key":"introduction","title":"Introduction","starter_md":"## Introduction\nDefine the problem, prior literature, and contribution.\n"},
      {"section_key":"methods","title":"Methods","starter_md":"## Methods\nDescribe design, sample, instruments, ethics, and analysis.\n"},
      {"section_key":"results","title":"Results","starter_md":"## Results\nReport findings objectively with tables/themes referenced.\n"},
      {"section_key":"discussion","title":"Discussion & Conclusion","starter_md":"## Discussion\n\n## Limitations\n\n## Conclusion\n"}
    ]'::jsonb
  )
ON CONFLICT (slug) DO NOTHING;

ALTER TABLE public.research_templates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research_templates_select_all" ON public.research_templates;
CREATE POLICY "research_templates_select_all" ON public.research_templates
  FOR SELECT TO anon, authenticated
  USING (true);

DROP POLICY IF EXISTS "research_templates_admin_write" ON public.research_templates;
CREATE POLICY "research_templates_admin_write" ON public.research_templates
  FOR ALL TO authenticated
  USING (COALESCE(public.is_admin(), false))
  WITH CHECK (COALESCE(public.is_admin(), false));

GRANT SELECT ON public.research_templates TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.research_templates TO authenticated;
GRANT ALL ON public.research_templates TO service_role;

-- ============================================================================
-- 4. public.lecturer_guide_applications
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.lecturer_guide_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  institution text NOT NULL,
  department text,
  highest_degree text NOT NULL,
  orcid_or_profile_url text,
  expertise_areas text[] NOT NULL DEFAULT '{}',
  methodologies text[] NOT NULL DEFAULT '{}',
  max_mentees integer NOT NULL DEFAULT 5,
  bio text,
  dissertation_guidance_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  thesis_guidance_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  article_review_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  methodology_design_zmw numeric(12, 2) NOT NULL DEFAULT 0,
  billing_unit text NOT NULL DEFAULT 'per_project',
  pricing_notes text,
  status text NOT NULL DEFAULT 'pending',
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.lecturer_guide_applications
  ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS full_name text,
  ADD COLUMN IF NOT EXISTS institution text,
  ADD COLUMN IF NOT EXISTS department text,
  ADD COLUMN IF NOT EXISTS highest_degree text,
  ADD COLUMN IF NOT EXISTS orcid_or_profile_url text,
  ADD COLUMN IF NOT EXISTS expertise_areas text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS methodologies text[] DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS max_mentees integer DEFAULT 5,
  ADD COLUMN IF NOT EXISTS bio text,
  ADD COLUMN IF NOT EXISTS dissertation_guidance_zmw numeric(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS thesis_guidance_zmw numeric(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS article_review_zmw numeric(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS methodology_design_zmw numeric(12, 2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS billing_unit text DEFAULT 'per_project',
  ADD COLUMN IF NOT EXISTS pricing_notes text,
  ADD COLUMN IF NOT EXISTS status text DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now();

DO $$
DECLARE
  c RECORD;
BEGIN
  FOR c IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'public.lecturer_guide_applications'::regclass
      AND contype = 'c'
      AND (
        conname IN (
          'lecturer_guide_applications_status_check',
          'lecturer_guide_applications_max_mentees_check',
          'lecturer_guide_dissertation_zmw_non_negative',
          'lecturer_guide_thesis_zmw_non_negative',
          'lecturer_guide_article_zmw_non_negative',
          'lecturer_guide_methodology_zmw_non_negative',
          'lecturer_guide_billing_unit_valid'
        )
        OR pg_get_constraintdef(oid) ~* '\y(status|max_mentees|dissertation_guidance_zmw|thesis_guidance_zmw|article_review_zmw|methodology_design_zmw|billing_unit)\y'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.lecturer_guide_applications DROP CONSTRAINT IF EXISTS %I', c.conname);
  END LOOP;
END $$;

UPDATE public.lecturer_guide_applications
SET
  max_mentees = LEAST(GREATEST(COALESCE(max_mentees, 5), 1), 50),
  dissertation_guidance_zmw = GREATEST(COALESCE(dissertation_guidance_zmw, 0), 0),
  thesis_guidance_zmw = GREATEST(COALESCE(thesis_guidance_zmw, 0), 0),
  article_review_zmw = GREATEST(COALESCE(article_review_zmw, 0), 0),
  methodology_design_zmw = GREATEST(COALESCE(methodology_design_zmw, 0), 0),
  billing_unit = CASE
    WHEN lower(btrim(COALESCE(billing_unit, ''))) IN ('per_project', 'per_session', 'per_chapter')
      THEN lower(btrim(billing_unit))
    ELSE 'per_project'
  END,
  status = CASE
    WHEN lower(btrim(COALESCE(status, ''))) IN ('pending', 'approved', 'rejected')
      THEN lower(btrim(status))
    ELSE 'pending'
  END,
  created_at = COALESCE(created_at, now()),
  updated_at = COALESCE(updated_at, now());

ALTER TABLE public.lecturer_guide_applications
  ADD CONSTRAINT lecturer_guide_applications_status_check
    CHECK (status IN ('pending', 'approved', 'rejected')),
  ADD CONSTRAINT lecturer_guide_applications_max_mentees_check
    CHECK (max_mentees BETWEEN 1 AND 50),
  ADD CONSTRAINT lecturer_guide_dissertation_zmw_non_negative
    CHECK (dissertation_guidance_zmw >= 0),
  ADD CONSTRAINT lecturer_guide_thesis_zmw_non_negative
    CHECK (thesis_guidance_zmw >= 0),
  ADD CONSTRAINT lecturer_guide_article_zmw_non_negative
    CHECK (article_review_zmw >= 0),
  ADD CONSTRAINT lecturer_guide_methodology_zmw_non_negative
    CHECK (methodology_design_zmw >= 0),
  ADD CONSTRAINT lecturer_guide_billing_unit_valid
    CHECK (billing_unit IN ('per_project', 'per_session', 'per_chapter'));

CREATE INDEX IF NOT EXISTS idx_lecturer_guide_apps_user_id
  ON public.lecturer_guide_applications (user_id);
CREATE INDEX IF NOT EXISTS idx_lecturer_guide_apps_status
  ON public.lecturer_guide_applications (status);

-- Guard against client-side status escalation
CREATE OR REPLACE FUNCTION public.prevent_guide_app_status_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF COALESCE(auth.role(), '') IN ('authenticated', 'anon')
     AND NOT COALESCE(public.is_admin(), false) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'pending';
      NEW.reviewed_at := NULL;
    ELSIF TG_OP = 'UPDATE'
      AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at) THEN
      IF OLD.status = 'approved' THEN
        RAISE EXCEPTION 'Approved guide status cannot be modified by applicant.';
      END IF;
      NEW.status := 'pending';
      NEW.reviewed_at := NULL;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_guide_app_status_escalation ON public.lecturer_guide_applications;
CREATE TRIGGER trg_prevent_guide_app_status_escalation
  BEFORE INSERT OR UPDATE ON public.lecturer_guide_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_guide_app_status_escalation();

DROP TRIGGER IF EXISTS trg_lecturer_guide_apps_updated_at ON public.lecturer_guide_applications;
CREATE TRIGGER trg_lecturer_guide_apps_updated_at
  BEFORE UPDATE ON public.lecturer_guide_applications
  FOR EACH ROW
  EXECUTE FUNCTION public.set_research_updated_at();

ALTER TABLE public.lecturer_guide_applications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "lecturer_guide_apps_select" ON public.lecturer_guide_applications;
CREATE POLICY "lecturer_guide_apps_select" ON public.lecturer_guide_applications
  FOR SELECT TO anon, authenticated
  USING (
    status = 'approved'
    OR user_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "lecturer_guide_apps_insert_own" ON public.lecturer_guide_applications;
CREATE POLICY "lecturer_guide_apps_insert_own" ON public.lecturer_guide_applications
  FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "lecturer_guide_apps_update_own_or_admin" ON public.lecturer_guide_applications;
CREATE POLICY "lecturer_guide_apps_update_own_or_admin" ON public.lecturer_guide_applications
  FOR UPDATE TO authenticated
  USING (
    user_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  )
  WITH CHECK (
    user_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "lecturer_guide_apps_delete_own_or_admin" ON public.lecturer_guide_applications;
CREATE POLICY "lecturer_guide_apps_delete_own_or_admin" ON public.lecturer_guide_applications
  FOR DELETE TO authenticated
  USING (
    user_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

GRANT SELECT ON public.lecturer_guide_applications TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.lecturer_guide_applications TO authenticated;
GRANT ALL ON public.lecturer_guide_applications TO service_role;

-- ============================================================================
-- 5. public.research_guide_messages
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.research_guide_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.research_projects(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  message text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.research_guide_messages
  ADD COLUMN IF NOT EXISTS project_id uuid REFERENCES public.research_projects(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS sender_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS message text,
  ADD COLUMN IF NOT EXISTS created_at timestamptz DEFAULT now();

ALTER TABLE public.research_guide_messages
  DROP CONSTRAINT IF EXISTS research_guide_messages_length_check;

ALTER TABLE public.research_guide_messages
  ADD CONSTRAINT research_guide_messages_length_check
    CHECK (length(btrim(message)) > 0 AND length(message) <= 3000) NOT VALID;

CREATE INDEX IF NOT EXISTS idx_research_guide_messages_project_created
  ON public.research_guide_messages (project_id, created_at ASC);

ALTER TABLE public.research_guide_messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "research_guide_messages_select_participant" ON public.research_guide_messages;
CREATE POLICY "research_guide_messages_select_participant" ON public.research_guide_messages
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.research_projects p
      WHERE p.id = project_id
        AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
    )
    OR COALESCE(public.is_admin(), false)
  );

DROP POLICY IF EXISTS "research_guide_messages_insert_participant" ON public.research_guide_messages;
CREATE POLICY "research_guide_messages_insert_participant" ON public.research_guide_messages
  FOR INSERT TO authenticated
  WITH CHECK (
    sender_id = auth.uid()
    AND (
      EXISTS (
        SELECT 1 FROM public.research_projects p
        WHERE p.id = project_id
          AND (p.student_id = auth.uid() OR p.guide_lecturer_id = auth.uid())
      )
      OR COALESCE(public.is_admin(), false)
    )
  );

DROP POLICY IF EXISTS "research_guide_messages_delete_sender_or_admin" ON public.research_guide_messages;
CREATE POLICY "research_guide_messages_delete_sender_or_admin" ON public.research_guide_messages
  FOR DELETE TO authenticated
  USING (
    sender_id = auth.uid()
    OR COALESCE(public.is_admin(), false)
  );

GRANT SELECT, INSERT, DELETE ON public.research_guide_messages TO authenticated;
GRANT ALL ON public.research_guide_messages TO service_role;

-- ============================================================================
-- 6. Allow 'research' category on public.notifications (if table exists)
-- ============================================================================
DO $$
BEGIN
  IF to_regclass('public.notifications') IS NOT NULL THEN
    ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_category_check;
    ALTER TABLE public.notifications
      ADD CONSTRAINT notifications_category_check
      CHECK (
        category IS NULL OR category IN (
          'peer_request',
          'friend_request',
          'message',
          'dm',
          'course',
          'tuition',
          'admin',
          'system',
          'general',
          'battle',
          'research'
        )
      ) NOT VALID;
  END IF;
END $$;

-- ============================================================================
-- 7. Refresh PostgREST schema cache
-- ============================================================================
NOTIFY pgrst, 'reload schema';

COMMIT;

-- ============================================================================
-- Verification check (read-only)
-- ============================================================================
SELECT
  conname AS constraint_name,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.research_projects'::regclass
  AND contype = 'c'
ORDER BY conname;

SELECT 'research_projects' AS table_name, count(*) AS row_count FROM public.research_projects
UNION ALL
SELECT 'research_drafts', count(*) FROM public.research_drafts
UNION ALL
SELECT 'research_templates', count(*) FROM public.research_templates
UNION ALL
SELECT 'lecturer_guide_applications', count(*) FROM public.lecturer_guide_applications
UNION ALL
SELECT 'research_guide_messages', count(*) FROM public.research_guide_messages;
