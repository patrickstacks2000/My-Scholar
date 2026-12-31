-- Idempotent safety check & starter seed for Research Hub + Locale Switcher
-- Project: vppnkktmckbnjehzpnbq (MyScholar)

-- 1. Ensure preferred_locale column exists on public.profiles
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS preferred_locale text NOT NULL DEFAULT 'en';

-- 2. Seed starter research templates (idempotent via slug uniqueness)
INSERT INTO public.research_templates (slug, title, category, summary, locale, sections)
VALUES
  (
    'standard-dissertation-5-chapter',
    '5-Chapter Dissertation Structure',
    'dissertation',
    'Classic undergraduate and postgraduate dissertation outline covering introduction through conclusions and recommendations.',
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

-- 3. Guard against client-side status escalation on lecturer_guide_applications
CREATE OR REPLACE FUNCTION public.prevent_guide_app_status_escalation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  IF auth.role() <> 'service_role' AND NOT coalesce(public.is_admin(), false) THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'pending';
      NEW.reviewed_at := NULL;
    ELSIF TG_OP = 'UPDATE' AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at) THEN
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
