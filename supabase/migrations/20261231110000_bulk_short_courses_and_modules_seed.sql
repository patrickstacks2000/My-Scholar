-- Idempotent compact SQL migration:
-- 1) Ensures short_courses.modules_json defaults cleanly to '[]'::jsonb (prevents ERROR 23502)
-- 2) Seeds additional published short courses continuing after 44444444-4444-4444-8444-000000000025
-- 3) Builds bulky 6-8 units per course WITH 7 structured sub-unit slides per unit (42-56 slides/course)
-- 4) Syncs public.course_modules for every unit of every published course
-- 5) Backfills Module Quizzes, Checkpoint Tests, and strict 75% 1-attempt Final Exams + questions
-- 6) Keeps RLS intact, reloads PostgREST schema, and outputs verification counts

BEGIN;

-- 1) Schema & constraint safety
ALTER TABLE public.short_courses
  ALTER COLUMN modules_json SET DEFAULT '[]'::jsonb;

UPDATE public.short_courses
SET modules_json = '[]'::jsonb
WHERE modules_json IS NULL;

ALTER TABLE public.short_courses
  ADD COLUMN IF NOT EXISTS course_code text;

UPDATE public.short_courses
SET course_code = COALESCE(track_code, course_number, slug)
WHERE course_code IS NULL;

-- Compatibility view public.courses
CREATE OR REPLACE VIEW public.courses AS
SELECT
  id,
  title,
  COALESCE(course_code, track_code, course_number, slug) AS code,
  price_zmw,
  summary,
  category,
  instructor_type,
  instructor_display_name,
  is_published,
  created_at
FROM public.short_courses;
GRANT SELECT ON public.courses TO anon, authenticated, service_role;

-- Compatibility columns on public.resources
ALTER TABLE public.resources
  ADD COLUMN IF NOT EXISTS price_zmw numeric(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS is_paid boolean NOT NULL DEFAULT false;

-- Compatibility column on public.practice_exams
ALTER TABLE public.practice_exams
  ADD COLUMN IF NOT EXISTS topic text;

-- Compatibility support on public.friendships (handles both when friendships is a VIEW or a TABLE)
DO $$
DECLARE
  v_relkind "char";
BEGIN
  SELECT c.relkind INTO v_relkind
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'friendships';

  IF v_relkind = 'v' OR v_relkind IS NULL THEN
    DROP VIEW IF EXISTS public.friendships CASCADE;
    CREATE OR REPLACE VIEW public.friendships AS
    SELECT
      id,
      requester_id,
      addressee_id,
      LEAST(requester_id, addressee_id) AS user_a,
      GREATEST(requester_id, addressee_id) AS user_b,
      status,
      created_at
    FROM public.peer_connections;

    GRANT SELECT, INSERT, UPDATE, DELETE ON public.friendships TO authenticated;
    GRANT SELECT ON public.friendships TO anon, service_role;
  ELSIF v_relkind = 'r' THEN
    ALTER TABLE public.friendships
      ADD COLUMN IF NOT EXISTS user_a uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS user_b uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS requester_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
      ADD COLUMN IF NOT EXISTS addressee_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE;

    UPDATE public.friendships
    SET user_a = LEAST(requester_id, addressee_id),
        user_b = GREATEST(requester_id, addressee_id)
    WHERE user_a IS NULL AND requester_id IS NOT NULL AND addressee_id IS NOT NULL;
  END IF;
END $$;

-- Fix is_admin permissions so profiles select never throws 42501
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

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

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
END;
$$;

ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.profiles TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "profiles_select_directory_anon" ON public.profiles;
CREATE POLICY "profiles_select_directory_anon" ON public.profiles
  FOR SELECT TO anon
  USING (true);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'short_courses_price_strictly_between_30_150'
  ) THEN
    ALTER TABLE public.short_courses
      ADD CONSTRAINT short_courses_price_strictly_between_30_150
      CHECK (price_zmw > 30 AND price_zmw < 150);
  END IF;
END $$;

-- 2) Idempotently insert new published short courses continuing after ...000025
-- Always supplies modules_json = '[]'::jsonb (populated in step 3) and handles id/slug/track_code safely.
DO $$
DECLARE
  v_seed RECORD;
  v_existing_id uuid;
BEGIN
  FOR v_seed IN
    SELECT * FROM (
      VALUES
        (
          '44444444-4444-4444-8444-000000000026'::uuid,
          'MCOO26'::text,
          'AI-401'::text,
          'advanced'::text,
          5::integer,
          '4 module quizzes + 1 checkpoint test + final exam (75% pass mark, 1 attempt)'::text,
          75.00::numeric,
          1::integer,
          'Advanced AI Systems & Ethical Governance'::text,
          'ai-401-advanced-ai-systems-ethical-governance'::text,
          'GEN'::text,
          'Design, evaluate, and govern enterprise AI architectures, LLM fine-tuning pipelines, evaluation harnesses, and institutional compliance controls.'::text,
          'AI & Systems'::text,
          'kuzipa'::text,
          'Kuzipa AI Faculty'::text,
          115.00::numeric,
          2::integer
        ),
        (
          '44444444-4444-4444-8444-000000000027'::uuid,
          'MCOO27'::text,
          'FIN-402'::text,
          'advanced'::text,
          5::integer,
          '4 module quizzes + 1 checkpoint test + final exam (75% pass mark, 1 attempt)'::text,
          75.00::numeric,
          1::integer,
          'Macro-Financial Risk & Central Banking Operations'::text,
          'fin-402-macro-financial-risk-central-banking-operations'::text,
          'GEN'::text,
          'Analyze systemic liquidity stress-testing, monetary policy transmission channels, FX reserve management, and sovereign debt restructuring mechanics.'::text,
          'Economics & Finance'::text,
          'kuzipa'::text,
          'Kuzipa AI Faculty'::text,
          125.00::numeric,
          2::integer
        ),
        (
          '44444444-4444-4444-8444-000000000028'::uuid,
          'MCOO28'::text,
          'LAW-403'::text,
          'advanced'::text,
          4::integer,
          '4 module quizzes + 1 checkpoint test + final exam (75% pass mark, 1 attempt)'::text,
          75.00::numeric,
          1::integer,
          'Commercial Contract Drafting & Regulatory Arbitration'::text,
          'law-403-commercial-contract-drafting-regulatory-arbitration'::text,
          'GEN'::text,
          'Draft enforceable commercial agreements, risk allocation schedules, cross-border arbitration clauses, and statutory compliance audits.'::text,
          'Law & Governance'::text,
          'kuzipa'::text,
          'Kuzipa AI Faculty'::text,
          95.00::numeric,
          2::integer
        )
    ) AS t(
      id, course_number, track_code, difficulty, duration_weeks, assessment_plan,
      final_exam_pass_percent, final_exam_max_attempts, title, slug, institution_code,
      summary, category, instructor_type, instructor_display_name, price_zmw, preview_slide_limit
    )
  LOOP
    SELECT c.id INTO v_existing_id
    FROM public.short_courses c
    WHERE c.id = v_seed.id
       OR c.slug = v_seed.slug
       OR c.track_code = v_seed.track_code
    ORDER BY (c.id = v_seed.id) DESC
    LIMIT 1;

    IF v_existing_id IS NOT NULL THEN
      UPDATE public.short_courses
      SET
        course_number = COALESCE(NULLIF(course_number, ''), v_seed.course_number),
        track_code = COALESCE(NULLIF(track_code, ''), v_seed.track_code),
        difficulty = COALESCE(NULLIF(difficulty, ''), v_seed.difficulty),
        duration_weeks = COALESCE(duration_weeks, v_seed.duration_weeks),
        assessment_plan = COALESCE(NULLIF(assessment_plan, ''), v_seed.assessment_plan),
        final_exam_pass_percent = 75.00,
        final_exam_max_attempts = 1,
        title = v_seed.title,
        summary = v_seed.summary,
        category = v_seed.category,
        price_zmw = v_seed.price_zmw,
        preview_slide_limit = COALESCE(preview_slide_limit, v_seed.preview_slide_limit),
        is_published = true,
        modules_json = COALESCE(modules_json, '[]'::jsonb)
      WHERE id = v_existing_id;
    ELSE
      INSERT INTO public.short_courses (
        id, course_number, track_code, difficulty, duration_weeks, assessment_plan,
        final_exam_pass_percent, final_exam_max_attempts, title, slug, institution_code,
        summary, category, instructor_type, instructor_display_name, lecturer_id,
        price_zmw, preview_slide_limit, is_published, modules_json
      ) VALUES (
        v_seed.id, v_seed.course_number, v_seed.track_code, v_seed.difficulty, v_seed.duration_weeks, v_seed.assessment_plan,
        v_seed.final_exam_pass_percent, v_seed.final_exam_max_attempts, v_seed.title, v_seed.slug, v_seed.institution_code,
        v_seed.summary, v_seed.category, v_seed.instructor_type, v_seed.instructor_display_name, NULL,
        v_seed.price_zmw, v_seed.preview_slide_limit, true, '[]'::jsonb
      );
    END IF;
  END LOOP;
END $$;

-- 3) Helper function to generate bulky structured unit JSONB with 7 sub-unit slides per unit
CREATE OR REPLACE FUNCTION public._seed_build_bulky_course_modules(
  p_course_id uuid,
  p_course_title text,
  p_category text,
  p_track_code text,
  p_summary text,
  p_unit_count integer
) RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
  v_modules jsonb := '[]'::jsonb;
  v_u integer;
  v_mod_id text;
  v_unit_title text;
  v_unit_focus text;
  v_mod_type text;
  v_week integer;
  v_slides jsonb;
  v_content text;
  v_cat text := COALESCE(NULLIF(trim(p_category), ''), 'Academic Bootcamp');
  v_code text := COALESCE(NULLIF(trim(p_track_code), ''), 'CORE');
  v_summ text := COALESCE(NULLIF(trim(p_summary), ''), 'Applied mastery of core concepts, analytical tools, and institutional evaluation.');
  v_titles text[] := ARRAY[
    'Foundational Architecture, Terminology & Scoping',
    'Core Analytical Models & Quantitative Frameworks',
    'Data Structuring, Workflows & Applied Tooling',
    'Mid-Course Checkpoint: Diagnostic Integration Lab',
    'Governance, Risk Controls & Regulatory Compliance',
    'Advanced Case Diagnostics & Edge-Case Resolution',
    'Capstone Implementation & Audit Documentation',
    'Comprehensive Synthesis & Final Exam Readiness'
  ];
  v_focuses text[] := ARRAY[
    'First-principles definitions, system boundaries, and stakeholder requirements',
    'Structured equations, decision matrices, and verifiable analytical derivations',
    'End-to-end operational pipelines, instrumentation, and quality controls',
    'Timed multi-concept diagnostic synthesis and common misconception repair',
    'Internal controls, ethical guardrails, audit trails, and statutory alignment',
    'Stress-testing under skewed inputs, failure recovery, and variance diagnosis',
    'Production-ready deliverable assembly, peer review rubric, and executive brief',
    'Full-syllabus recall integration, pacing strategy, and 75% pass threshold drills'
  ];
BEGIN
  FOR v_u IN 1..GREATEST(COALESCE(p_unit_count, 6), 6) LOOP
    v_mod_id := 'unit-' || v_u;
    v_unit_title := 'Unit ' || v_u || ': ' || COALESCE(v_titles[LEAST(v_u, 8)], 'Applied Mastery Module ' || v_u);
    v_unit_focus := COALESCE(v_focuses[LEAST(v_u, 8)], 'Applied synthesis and structured problem solving');
    v_week := GREATEST(1, LEAST(6, CEIL(v_u::numeric / 1.5)::integer));
    v_mod_type := CASE
      WHEN v_u = p_unit_count THEN 'final_exam'
      WHEN v_u = p_unit_count - 1 THEN 'capstone'
      WHEN v_u = 4 THEN 'checkpoint'
      ELSE 'lesson'
    END;

    v_slides := jsonb_build_array(
      -- Sub-unit 1: Objectives
      jsonb_build_object(
        'id', v_mod_id || '-s1',
        'title', v_u || '.1 Learning Outcomes & Institutional Framing',
        'sectionType', 'objectives',
        'body', format(
          'This opening sub-unit anchors **%s** (%s) inside **%s**. Learners establish the measurable competencies, vocabulary, and deliverable expectations required before attempting quantitative exercises or graded evaluations in %s.',
          v_unit_title, v_code, p_course_title, v_cat
        ),
        'keyPoints', jsonb_build_array(
          format('Define primary boundaries and objectives for %s.', v_unit_focus),
          format('Connect %s deliverables to real %s operational outcomes.', v_code, v_cat),
          'Verify baseline readiness and prerequisite concepts prior to worked labs.'
        ),
        'speakerNotes', format('Introduce %s using concrete examples from %s before diving into notation.', v_unit_title, v_cat),
        'checklist', jsonb_build_array(
          format('Reviewed the syllabus scope for Unit %s (%s)', v_u, v_mod_type),
          'Identified core variables, actors, and institutional constraints',
          'Confirmed prerequisite definitions from prior units'
        )
      ),
      -- Sub-unit 2: Core Concepts & Comparison Matrix
      jsonb_build_object(
        'id', v_mod_id || '-s2',
        'title', v_u || '.2 Core Theory, Principles & Analytical Matrix',
        'sectionType', 'concepts',
        'body', format(
          'Master the foundational mechanisms governing **%s** within **%s**. Every practitioner must distinguish between baseline heuristics and defensible analytical standards when executing %s workflows: %s',
          v_unit_focus, p_course_title, v_cat, v_summ
        ),
        'keyPoints', jsonb_build_array(
          format('Primary mechanism: %s with explicit assumption tracking.', v_unit_focus),
          format('Distinguish high-integrity %s methods from ad-hoc approximations.', v_cat),
          'Document inputs, transformations, and audit tolerances clearly.'
        ),
        'speakerNotes', 'Walk carefully through the comparison table rows and clarify when each methodological tier applies.',
        'comparisonTable', jsonb_build_object(
          'caption', format('Unit %s Methodological Comparison (%s)', v_u, v_code),
          'headers', jsonb_build_array('Dimension', 'Baseline Practice', 'Institutional Standard'),
          'rows', jsonb_build_array(
            jsonb_build_array('Scope & Assumptions', 'Implicit assumptions, informal notes', 'Explicitly documented constraints & tolerances'),
            jsonb_build_array('Verification Rigor', 'Spot-check only', 'Reproducible step-by-step audit trail'),
            jsonb_build_array('Decision Readiness', 'Descriptive summary', 'Quantified trade-offs & pass-threshold evidence')
          )
        )
      ),
      -- Sub-unit 3: Worked Example
      jsonb_build_object(
        'id', v_mod_id || '-s3',
        'title', v_u || '.3 Step-by-Step Worked Scenario & Derivation',
        'sectionType', 'worked_example',
        'body', format(
          'Follow a complete, inspectable walkthrough applying **%s** to an authentic **%s** scenario for **%s**. Pay close attention to how intermediate checks prevent compounding errors.',
          v_unit_title, v_cat, p_course_title
        ),
        'keyPoints', jsonb_build_array(
          'Isolate given parameters, constraints, and decision criteria first.',
          'Execute transformations sequentially while checking unit consistency.',
          'Validate the final output against boundary expectations before reporting.'
        ),
        'speakerNotes', 'Pause after Step 2 to ask why order of operations matters in institutional evaluations.',
        'workedExample', jsonb_build_object(
          'title', format('Applied %s Scenario — Unit %s', v_code, v_u),
          'problem', format('An operations lead in %s must evaluate competing options under strict budget, compliance, and timeline constraints while maintaining measurable quality in %s.', v_cat, p_course_title),
          'steps', jsonb_build_array(
            'Step 1: Inventory all baseline inputs, constraints, and risk tolerances.',
            format('Step 2: Apply the %s analytical framework to compute comparative scores.', v_unit_focus),
            'Step 3: Run sensitivity checks under a 15% adverse variance assumption.',
            'Step 4: Select the optimal option and record transparent audit justification.'
          ),
          'solution', format('The calibrated workflow satisfies all Unit %s thresholds, preserves full traceability, and demonstrates why structured verification outperforms intuition.', v_u)
        )
      ),
      -- Sub-unit 4: Edge Cases & Common Pitfalls
      jsonb_build_object(
        'id', v_mod_id || '-s4',
        'title', v_u || '.4 Failure Modes, Edge Cases & Common Pitfalls',
        'sectionType', 'edge_cases',
        'body', format(
          'Real-world %s environments frequently fail at boundary conditions rather than textbook averages. This sub-unit isolates recurring mistakes learners and practitioners make across **%s**.',
          v_cat, v_unit_title
        ),
        'keyPoints', jsonb_build_array(
          'Detect silent scope creep and unverified data transformations early.',
          'Never skip boundary testing when sample size or liquidity is constrained.',
          'Separate correlation symptoms from structural root causes.'
        ),
        'speakerNotes', 'Emphasize that Final Exam scenarios specifically test recognition of these edge cases.',
        'commonPitfalls', jsonb_build_array(
          format('Treating incomplete %s inputs as representative without sensitivity adjustment.', v_cat),
          'Omitting intermediate reconciliation checks before finalizing conclusions.',
          'Confusing compliance documentation with substantive risk mitigation.',
          format('Skipping peer or rubric verification on Unit %s deliverables.', v_u)
        )
      ),
      -- Sub-unit 5: Operational Verification Checklist
      jsonb_build_object(
        'id', v_mod_id || '-s5',
        'title', v_u || '.5 Verification Checklist & Quality Assurance Protocol',
        'sectionType', 'checklist',
        'body', format(
          'Before signing off on any deliverable in **%s**, apply this standardized pre-submission verification protocol tailored to **%s**.',
          p_course_title, v_unit_focus
        ),
        'keyPoints', jsonb_build_array(
          'Standardize evidence formatting so reviewers verify claims in minutes.',
          'Enforce dual-check signoff on calculations and statutory clauses.',
          'Archive assumptions alongside final outputs for audit readiness.'
        ),
        'speakerNotes', 'Recommend learners reuse this checklist on both the Checkpoint and Final Exam.',
        'checklist', jsonb_build_array(
          format('All inputs and %s assumptions explicitly cited and dated', v_cat),
          'Every derived calculation reconciled back to source records',
          'Adverse/stress scenario documented with mitigation trigger',
          format('Deliverable aligned to Unit %s grading rubric and %s standards', v_u, v_code)
        )
      ),
      -- Sub-unit 6: Applied Exercise
      jsonb_build_object(
        'id', v_mod_id || '-s6',
        'title', v_u || '.6 Guided Practice Problem & Rubric Check',
        'sectionType', 'exercise',
        'body', format(
          'Consolidate mastery of **%s** by completing the structured synthesis task below before attempting the Unit %s graded quiz.',
          v_unit_title, v_u
        ),
        'keyPoints', jsonb_build_array(
          'State your governing assumption explicitly in one concise sentence.',
          'Show intermediate logic cleanly rather than jumping to conclusions.',
          'Self-score your draft using the rubric below before checking feedback.'
        ),
        'speakerNotes', 'Encourage timed completion (10-12 minutes) to simulate exam pacing.',
        'practicePrompt', jsonb_build_object(
          'prompt', format('Draft a structured 4-step analytical memo applying %s to solve a recurring bottleneck in %s.', v_unit_focus, p_course_title),
          'hint', format('Start from the Unit %s comparison matrix, highlight one edge-case risk, and state the verification control.', v_u),
          'rubric', 'Full marks require: (1) accurate concept framing, (2) structured intermediate steps, (3) explicit edge-case mitigation, and (4) clear actionable recommendation.'
        )
      ),
      -- Sub-unit 7: Summary & Exam Bridge
      jsonb_build_object(
        'id', v_mod_id || '-s7',
        'title', v_u || '.7 Unit Synthesis & Assessment Bridge',
        'sectionType', 'summary',
        'body', format(
          'You have completed all seven sub-units of **%s** inside **%s**. Review the synthesis bullets below, complete the interactive module quiz, and advance toward the strict 75%% single-attempt Final Exam.',
          v_unit_title, p_course_title
        ),
        'keyPoints', jsonb_build_array(
          format('Core mastery: %s applied reliably in %s contexts.', v_unit_focus, v_cat),
          'Audit discipline: documented assumptions, reconciliation, and risk controls.',
          'Next milestone: complete the module quiz and track readiness for the 75% Final Exam.'
        ),
        'speakerNotes', format('Summarize Unit %s and preview how it connects to Unit %s / Final Assessment.', v_u, LEAST(v_u + 1, p_unit_count))
      )
    );

    v_content := format(
      E'### %s\n\n**Course:** %s (%s) · **Track Focus:** %s\n\n#### 1. Learning Outcomes\n- Master %s within institutional %s workflows.\n- Reconcile baseline assumptions against rigorous verification standards.\n\n#### 2. Core Conceptual Architecture\n%s\n\n#### 3. Worked Scenario & Edge Cases\n- Isolate inputs, apply structured transformation steps, verify boundary sensitivity (15%% adverse variance), and document controls.\n- Guard against incomplete inputs, skipped reconciliations, and rubric omissions.\n\n#### 4. Practice & Final Exam Readiness\nComplete all 7 interactive sub-unit slides, pass the unit quiz, and synthesize concepts for the strict 75%% single-attempt Final Exam.',
      v_unit_title, p_course_title, v_code, v_unit_focus, v_unit_focus, v_cat, v_summ
    );

    v_modules := v_modules || jsonb_build_array(
      jsonb_build_object(
        'id', v_mod_id,
        'title', v_unit_title,
        'week', v_week,
        'moduleType', v_mod_type,
        'content', v_content,
        'learningObjectives', jsonb_build_array(
          format('Apply %s accurately in %s settings.', v_unit_focus, v_cat),
          'Audit assumptions, calculations, and edge-case boundaries systematically.',
          format('Demonstrate exam-ready precision aligned with %s standards.', v_code)
        ),
        'prerequisites', jsonb_build_array(
          CASE WHEN v_u = 1 THEN 'Course orientation and foundational numeracy/literacy' ELSE format('Completion of Unit %s concepts and practice check', v_u - 1) END,
          'Active enrollment or preview review of course syllabus'
        ),
        'worksheetOutline', format('Unit %s Workbook: (A) Concept Matrix · (B) Worked Derivation · (C) Edge-Case Audit · (D) 4-Step Practice Memo', v_u),
        'keyTakeaways', format('%s builds reproducible analytical judgment for %s (%s). Always verify inputs, boundary conditions, and compliance traceability before sign-off.', v_unit_title, p_course_title, v_code),
        'quizPrompt', format('Explain how you would apply %s to diagnose and resolve an operational failure inside %s, citing one verification check and one edge-case safeguard.', v_unit_focus, p_course_title),
        'quizRubric', 'Award full marks for accurate terminology, concrete diagnostic reasoning, explicit boundary/edge-case control, and structured verification steps.',
        'slides', v_slides
      )
    );
  END LOOP;

  RETURN v_modules;
END;
$$;

-- 4) Helper to insert rich deterministic questions into public.assessment_questions
CREATE OR REPLACE FUNCTION public._seed_populate_assessment_questions(
  p_assessment_id uuid,
  p_course_title text,
  p_category text,
  p_track_code text,
  p_kind text, -- 'quiz', 'test', 'exam'
  p_q_count integer,
  p_unit_label text DEFAULT 'Core Curriculum'
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_i integer;
  v_q_id uuid;
  v_q_type text;
  v_prompt text;
  v_options jsonb;
  v_correct jsonb;
  v_expl text;
  v_points numeric(8,2);
  v_cat text := COALESCE(NULLIF(trim(p_category), ''), 'Academic Studies');
  v_code text := COALESCE(NULLIF(trim(p_track_code), ''), 'COURSE');
BEGIN
  FOR v_i IN 1..p_q_count LOOP
    v_q_id := md5(p_assessment_id::text || ':q:' || v_i)::uuid;
    v_points := CASE WHEN p_kind = 'exam' THEN 2.00 ELSE 1.00 END;

    IF (v_i % 4 = 0) THEN
      v_q_type := 'true_false';
      v_options := '["True", "False"]'::jsonb;
      IF (v_i % 8 = 0) THEN
        v_prompt := format('[%s · %s] Relying solely on informal spot-checks without documenting input assumptions is sufficient for institutional audit readiness in %s.', v_code, p_unit_label, p_course_title);
        v_correct := to_jsonb(false);
        v_expl := 'False. Institutional standards require documented assumptions, intermediate reconciliations, and explicit boundary controls.';
      ELSE
        v_prompt := format('[%s · %s] Explicit sensitivity testing under adverse variance helps detect structural weaknesses early in %s workflows.', v_code, p_unit_label, v_cat);
        v_correct := to_jsonb(true);
        v_expl := 'True. Stress-testing against adverse variance uncovers edge-case failures before final sign-off.';
      END IF;
    ELSE
      v_q_type := 'mcq';
      CASE ((v_i - 1) % 5)
        WHEN 0 THEN
          v_prompt := format('In %s (%s), what is the primary first step when initiating %s analysis?', p_course_title, v_code, p_unit_label);
          v_options := jsonb_build_array(
            'Define system boundaries, baseline inputs, and verifiable assumptions explicitly',
            'Skip scoping and extrapolate from a single unverified anecdote',
            'Discard outlier variance before inspecting source records',
            'Approve final recommendations prior to reconciliation'
          );
          v_correct := to_jsonb(0);
          v_expl := 'Accurate scoping, explicit baseline inputs, and documented assumptions anchor every reliable analytical workflow.';
        WHEN 1 THEN
          v_prompt := format('Which quality control best differentiates institutional %s execution from ad-hoc practice?', v_cat);
          v_options := jsonb_build_array(
            'Relying on undocumented intuition under deadline pressure',
            'Maintaining a reproducible audit trail with step-by-step intermediate reconciliation',
            'Eliminating sensitivity checks whenever baseline numbers look favorable',
            'Ignoring regulatory or rubric tolerances until after deployment'
          );
          v_correct := to_jsonb(1);
          v_expl := 'Reproducible audit trails and intermediate reconciliation ensure errors are caught before decisions lock in.';
        WHEN 2 THEN
          v_prompt := format('During %s in %s, how should edge-case and boundary risks be evaluated?', p_unit_label, p_course_title);
          v_options := jsonb_build_array(
            'Assume average-case conditions always hold across extreme loads',
            'Evaluate only historical successes while omitting variance data',
            'Test adverse boundary scenarios (e.g., 15% shock) and specify mitigation triggers',
            'Defer risk identification to external reviewers after sign-off'
          );
          v_correct := to_jsonb(2);
          v_expl := 'Explicit boundary and adverse-variance stress testing reveals failure modes invisible in average-case summaries.';
        WHEN 3 THEN
          v_prompt := format('What makes a final deliverable in %s defensible under formal %s assessment?', p_course_title, v_cat);
          v_options := jsonb_build_array(
            'Extensive jargon without traceable evidence',
            'Single-point forecasts lacking sensitivity bounds',
            'Unstructured narrative omitting decision criteria',
            'Traceable evidence linking assumptions, calculations, risk controls, and clear recommendations'
          );
          v_correct := to_jsonb(3);
          v_expl := 'Assessors and institutional stakeholders look for end-to-end traceability from assumptions to justified recommendations.';
        ELSE
          v_prompt := format('When reconciling conflicting indicators in %s (%s), which action aligns with best practice?', v_code, p_unit_label);
          v_options := jsonb_build_array(
            'Verify source definitions, isolate variance drivers, and apply the unit checklist before concluding',
            'Delete the conflicting metric to simplify the final report',
            'Select whichever indicator supports the preferred outcome without explanation',
            'Average incompatible units without normalization'
          );
          v_correct := to_jsonb(0);
          v_expl := 'Checking source definitions, normalizing units, and isolating variance drivers prevents flawed conclusions.';
      END CASE;
    END IF;

    INSERT INTO public.assessment_questions (
      id, assessment_id, question_type, prompt, options_json,
      correct_answer_json, points, explanation, position
    ) VALUES (
      v_q_id, p_assessment_id, v_q_type, v_prompt, v_options,
      v_correct, v_points, v_expl, v_i - 1
    )
    ON CONFLICT (id) DO UPDATE SET
      question_type = EXCLUDED.question_type,
      prompt = EXCLUDED.prompt,
      options_json = EXCLUDED.options_json,
      correct_answer_json = EXCLUDED.correct_answer_json,
      points = EXCLUDED.points,
      explanation = EXCLUDED.explanation,
      position = EXCLUDED.position;
  END LOOP;
END;
$$;

-- 5) Backfill bulky modules_json (with sub-unit slides), course_modules, quizzes, checkpoints, and Final Exams
-- across ALL published courses in public.short_courses
DO $$
DECLARE
  r RECORD;
  v_target_units integer;
  v_modules jsonb;
  v_needs_rebuild boolean;
  v_u_rec RECORD;
  v_mod_uuid uuid;
  v_slide_count integer;
  v_q integer;
  v_quiz_id uuid;
  v_test_id uuid;
  v_exam_id uuid;
  v_q_count integer;
BEGIN
  FOR r IN
    SELECT
      id, title, category, track_code, summary, duration_weeks,
      preview_slide_limit, assessment_plan, modules_json
    FROM public.short_courses
    WHERE is_published IS TRUE
    ORDER BY course_number NULLS LAST, created_at ASC
  LOOP
    v_target_units := CASE
      WHEN COALESCE(r.duration_weeks, 4) >= 4 THEN 8
      WHEN COALESCE(r.duration_weeks, 4) = 3 THEN 7
      ELSE 6
    END;

    -- Determine whether modules_json is empty, shallow (<6 units), or missing sub-unit slides (<5 per unit)
    v_needs_rebuild := (
      r.modules_json IS NULL
      OR jsonb_typeof(r.modules_json) <> 'array'
      OR jsonb_array_length(r.modules_json) < 6
      OR EXISTS (
        SELECT 1
        FROM jsonb_array_elements(r.modules_json) AS el
        WHERE jsonb_typeof(el->'slides') <> 'array'
           OR jsonb_array_length(COALESCE(el->'slides', '[]'::jsonb)) < 5
      )
    );

    IF v_needs_rebuild THEN
      v_modules := public._seed_build_bulky_course_modules(
        r.id, r.title, r.category, r.track_code, r.summary, v_target_units
      );

      UPDATE public.short_courses
      SET
        modules_json = v_modules,
        assessment_plan = COALESCE(
          NULLIF(trim(assessment_plan), ''),
          '4 module quizzes + 1 checkpoint test + final exam (75% pass mark, 1 attempt)'
        ),
        final_exam_pass_percent = 75.00,
        final_exam_max_attempts = 1
      WHERE id = r.id;
    ELSE
      v_modules := r.modules_json;
      UPDATE public.short_courses
      SET
        assessment_plan = COALESCE(
          NULLIF(trim(assessment_plan), ''),
          '4 module quizzes + 1 checkpoint test + final exam (75% pass mark, 1 attempt)'
        ),
        final_exam_pass_percent = 75.00,
        final_exam_max_attempts = 1
      WHERE id = r.id
        AND (
          final_exam_pass_percent IS DISTINCT FROM 75.00
          OR final_exam_max_attempts IS DISTINCT FROM 1
          OR assessment_plan IS NULL
          OR trim(assessment_plan) = ''
        );
    END IF;

    -- Sync every unit from v_modules into public.course_modules so 0-unit counts never happen
    FOR v_u_rec IN
      SELECT
        (ord - 1)::integer AS pos,
        ord::integer AS unit_num,
        COALESCE(NULLIF(trim(val->>'title'), ''), 'Unit ' || ord || ': Core Instruction') AS unit_title,
        COALESCE(NULLIF(trim(val->>'keyTakeaways'), ''), 'Structured mastery unit covering theory, worked cases, and verification checklists.') AS unit_summary,
        COALESCE(NULLIF(trim(val->>'content'), ''), 'Comprehensive instructional module.') AS base_content,
        COALESCE(val->'slides', '[]'::jsonb) AS unit_slides
      FROM jsonb_array_elements(v_modules) WITH ORDINALITY AS t(val, ord)
    LOOP
      v_slide_count := CASE
        WHEN jsonb_typeof(v_u_rec.unit_slides) = 'array' THEN jsonb_array_length(v_u_rec.unit_slides)
        ELSE 0
      END;

      v_mod_uuid := md5(r.id::text || ':course-module:' || v_u_rec.unit_num)::uuid;

      -- Build comprehensive markdown content appending sub-unit slide titles/bodies if slides exist
      IF NOT EXISTS (
        SELECT 1 FROM public.course_modules cm
        WHERE cm.course_id = r.id AND cm.position = v_u_rec.pos
      ) THEN
        INSERT INTO public.course_modules (
          id, course_id, title, summary, content, position, is_preview, page_count
        ) VALUES (
          v_mod_uuid,
          r.id,
          v_u_rec.unit_title,
          v_u_rec.unit_summary,
          v_u_rec.base_content || COALESCE(
            (
              SELECT E'\n\n#### Sub-Units Covered\n' || string_agg(
                '- **' || COALESCE(s->>'title', 'Sub-unit') || ':** ' || COALESCE(s->>'body', ''),
                E'\n'
              )
              FROM jsonb_array_elements(v_u_rec.unit_slides) AS s
            ),
            ''
          ),
          v_u_rec.pos,
          v_u_rec.unit_num <= GREATEST(COALESCE(r.preview_slide_limit, 2), 2),
          GREATEST(v_slide_count, 5)
        )
        ON CONFLICT (id) DO UPDATE SET
          title = EXCLUDED.title,
          summary = EXCLUDED.summary,
          content = EXCLUDED.content,
          position = EXCLUDED.position,
          is_preview = EXCLUDED.is_preview,
          page_count = EXCLUDED.page_count;
      ELSE
        -- Update empty/thin starter modules so no stale 4-unit stub remains weak
        UPDATE public.course_modules cm
        SET
          title = v_u_rec.unit_title,
          summary = v_u_rec.unit_summary,
          content = v_u_rec.base_content || COALESCE(
            (
              SELECT E'\n\n#### Sub-Units Covered\n' || string_agg(
                '- **' || COALESCE(s->>'title', 'Sub-unit') || ':** ' || COALESCE(s->>'body', ''),
                E'\n'
              )
              FROM jsonb_array_elements(v_u_rec.unit_slides) AS s
            ),
            ''
          ),
          is_preview = (v_u_rec.unit_num <= GREATEST(COALESCE(r.preview_slide_limit, 2), 2)),
          page_count = GREATEST(COALESCE(cm.page_count, 0), v_slide_count, 5)
        WHERE cm.course_id = r.id
          AND cm.position = v_u_rec.pos
          AND (length(COALESCE(cm.content, '')) < 600 OR COALESCE(cm.page_count, 0) < 5);
      END IF;
    END LOOP;

    -- Backfill Unit Quizzes (Units 1-4) if missing for this course
    IF NOT EXISTS (
      SELECT 1 FROM public.assessments a
      WHERE a.course_id = r.id AND a.assessment_type = 'quiz' AND a.is_published IS TRUE
    ) THEN
      FOR v_q IN 1..4 LOOP
        v_quiz_id := md5(r.id::text || ':assess:quiz:' || v_q)::uuid;
        INSERT INTO public.assessments (
          id, course_id, title, assessment_type, time_limit_seconds,
          pass_score_pct, max_attempts, shuffle_questions, is_published
        ) VALUES (
          v_quiz_id,
          r.id,
          format('Unit %s Mastery Quiz', v_q),
          'quiz',
          600,
          60.00,
          999,
          false,
          true
        )
        ON CONFLICT (id) DO NOTHING;

        PERFORM public._seed_populate_assessment_questions(
          v_quiz_id, r.title, r.category, r.track_code, 'quiz', 3, 'Unit ' || v_q
        );
      END LOOP;
    END IF;

    -- Backfill Mid-Course Checkpoint Test if missing
    IF NOT EXISTS (
      SELECT 1 FROM public.assessments a
      WHERE a.course_id = r.id AND a.assessment_type = 'test' AND a.is_published IS TRUE
    ) THEN
      v_test_id := md5(r.id::text || ':assess:checkpoint')::uuid;
      INSERT INTO public.assessments (
        id, course_id, title, assessment_type, time_limit_seconds,
        pass_score_pct, max_attempts, shuffle_questions, is_published
      ) VALUES (
        v_test_id,
        r.id,
        'Mid-Course Diagnostic Checkpoint',
        'test',
        900,
        65.00,
        2,
        true,
        true
      )
      ON CONFLICT (id) DO NOTHING;

      PERFORM public._seed_populate_assessment_questions(
        v_test_id, r.title, r.category, r.track_code, 'test', 5, 'Checkpoint Units 1-4'
      );
    END IF;

    -- Ensure strict Final Exam (75% pass mark, 1 attempt only) exists with 10 questions
    SELECT a.id INTO v_exam_id
    FROM public.assessments a
    WHERE a.course_id = r.id AND a.assessment_type = 'exam'
    ORDER BY a.created_at ASC
    LIMIT 1;

    IF v_exam_id IS NULL THEN
      v_exam_id := md5(r.id::text || ':assess:final-exam')::uuid;
      INSERT INTO public.assessments (
        id, course_id, title, assessment_type, time_limit_seconds,
        pass_score_pct, max_attempts, shuffle_questions, is_published
      ) VALUES (
        v_exam_id,
        r.id,
        COALESCE(r.track_code || ' ', '') || 'Final Certification Exam (75% Pass · 1 Attempt)',
        'exam',
        2400,
        75.00,
        1,
        true,
        true
      )
      ON CONFLICT (id) DO UPDATE SET
        pass_score_pct = 75.00,
        max_attempts = 1,
        is_published = true;
    ELSE
      UPDATE public.assessments
      SET
        pass_score_pct = GREATEST(pass_score_pct, 75.00),
        max_attempts = 1,
        is_published = true
      WHERE id = v_exam_id;
    END IF;

    SELECT COUNT(*) INTO v_q_count
    FROM public.assessment_questions q
    WHERE q.assessment_id = v_exam_id;

    IF COALESCE(v_q_count, 0) < 8 THEN
      PERFORM public._seed_populate_assessment_questions(
        v_exam_id, r.title, r.category, r.track_code, 'exam', 10, 'Comprehensive Final Exam'
      );
    END IF;
  END LOOP;

  -- Clean up temporary helper functions
  DROP FUNCTION IF EXISTS public._seed_build_bulky_course_modules(uuid, text, text, text, text, integer);
  DROP FUNCTION IF EXISTS public._seed_populate_assessment_questions(uuid, text, text, text, text, integer, text);
END $$;

-- 6) Keep RLS policies & live aggregate stats view intact
ALTER TABLE public.short_courses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS short_courses_select_authenticated ON public.short_courses;
CREATE POLICY short_courses_select_authenticated ON public.short_courses
  FOR SELECT TO authenticated USING (
    is_published IS TRUE
    OR lecturer_id = auth.uid()
    OR EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );

CREATE OR REPLACE VIEW public.short_courses_catalog_stats AS
SELECT
  COUNT(*) FILTER (WHERE is_published IS TRUE)::bigint AS published_count,
  COUNT(*) FILTER (WHERE is_published IS NOT TRUE)::bigint AS draft_count,
  COUNT(*)::bigint AS total_count,
  md5(
    COALESCE(
      string_agg(
        id::text || ':' || COALESCE(is_published::text, 'true') || ':' || COALESCE(price_zmw::text, '0') || ':' || COALESCE(title, ''),
        ',' ORDER BY id
      ),
      'empty'
    )
  )::uuid AS latest_check_marker
FROM public.short_courses;

GRANT SELECT ON public.short_courses_catalog_stats TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;

-- 7) Verification Query: Confirm unit counts, sub-unit slide counts, course_modules rows, and Final Exams
SELECT
  c.course_number,
  c.track_code,
  c.title,
  c.price_zmw,
  COALESCE(jsonb_array_length(c.modules_json), 0) AS json_unit_count,
  COALESCE((
    SELECT SUM(COALESCE(jsonb_array_length(u->'slides'), 0))
    FROM jsonb_array_elements(c.modules_json) AS u
  ), 0) AS sub_unit_slide_count,
  (SELECT COUNT(*) FROM public.course_modules cm WHERE cm.course_id = c.id) AS course_modules_count,
  (SELECT COUNT(*) FROM public.assessments a WHERE a.course_id = c.id AND a.is_published IS TRUE) AS total_assessments,
  (SELECT COUNT(*) FROM public.assessments a WHERE a.course_id = c.id AND a.assessment_type = 'exam' AND a.is_published IS TRUE) AS final_exam_count,
  c.final_exam_pass_percent,
  c.final_exam_max_attempts
FROM public.short_courses c
WHERE c.is_published IS TRUE
ORDER BY c.course_number NULLS LAST, c.created_at ASC;
