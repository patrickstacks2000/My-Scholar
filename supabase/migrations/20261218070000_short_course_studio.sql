-- Normalized lecturer short courses, course materials, and server-graded assessments.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

ALTER TABLE public.short_courses
  ADD COLUMN IF NOT EXISTS slug text,
  ADD COLUMN IF NOT EXISTS institution_code text NOT NULL DEFAULT 'GEN',
  ADD COLUMN IF NOT EXISTS preview_slide_limit integer NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS is_published boolean NOT NULL DEFAULT true;

UPDATE public.short_courses
SET slug = trim(both '-' FROM regexp_replace(lower(title), '[^a-z0-9]+', '-', 'g'))
  || '-' || left(replace(id::text, '-', ''), 8)
WHERE slug IS NULL OR slug = '';
UPDATE public.short_courses SET slug = 'legacy-' || left(replace(id::text, '-', ''), 12)
WHERE slug IS NULL OR slug = '';
UPDATE public.short_courses SET price_zmw = 30.01 WHERE price_zmw <= 30;
UPDATE public.short_courses SET price_zmw = 149.99 WHERE price_zmw >= 150;
ALTER TABLE public.short_courses ALTER COLUMN slug SET NOT NULL;
ALTER TABLE public.short_courses
  ADD CONSTRAINT short_courses_price_strictly_between_30_150
    CHECK (price_zmw > 30 AND price_zmw < 150),
  ADD CONSTRAINT short_courses_preview_limit_nonnegative CHECK (preview_slide_limit >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS short_courses_slug_unique ON public.short_courses (slug);

CREATE TABLE IF NOT EXISTS public.course_modules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.short_courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  content text NOT NULL DEFAULT '',
  summary text NOT NULL DEFAULT '',
  storage_path text,
  original_filename text,
  file_sha256 text,
  page_count integer,
  position integer NOT NULL DEFAULT 0,
  is_preview boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT course_modules_page_count_positive CHECK (page_count IS NULL OR page_count > 0),
  CONSTRAINT course_modules_sha256_valid CHECK (file_sha256 IS NULL OR file_sha256 ~ '^[a-f0-9]{64}$')
);
CREATE INDEX IF NOT EXISTS course_modules_course_order ON public.course_modules (course_id, position);
CREATE UNIQUE INDEX IF NOT EXISTS course_modules_file_sha256_unique
  ON public.course_modules (file_sha256) WHERE file_sha256 IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id uuid NOT NULL REFERENCES public.short_courses(id) ON DELETE CASCADE,
  title text NOT NULL,
  assessment_type text NOT NULL CHECK (assessment_type IN ('quiz', 'test', 'exam', 'practice_set')),
  time_limit_seconds integer NOT NULL DEFAULT 0 CHECK (time_limit_seconds >= 0),
  pass_score_pct numeric(5,2) NOT NULL DEFAULT 50 CHECK (pass_score_pct BETWEEN 0 AND 100),
  max_attempts integer NOT NULL DEFAULT 1 CHECK (max_attempts > 0),
  shuffle_questions boolean NOT NULL DEFAULT false,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessments_course_published ON public.assessments (course_id, is_published);

CREATE TABLE IF NOT EXISTS public.assessment_questions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  question_type text NOT NULL CHECK (question_type IN ('mcq', 'true_false', 'short_answer')),
  prompt text NOT NULL,
  options_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  correct_answer_json jsonb,
  points numeric(8,2) NOT NULL DEFAULT 1 CHECK (points > 0),
  explanation text NOT NULL DEFAULT '',
  position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessment_questions_assessment_order
  ON public.assessment_questions (assessment_id, position);

CREATE TABLE IF NOT EXISTS public.course_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.short_courses(id) ON DELETE CASCADE,
  payment_id uuid REFERENCES public.payments(id),
  amount_paid_zmw numeric(10,2) NOT NULL CHECK (amount_paid_zmw > 30 AND amount_paid_zmw < 150),
  lecturer_credit_zmw numeric(10,2) NOT NULL DEFAULT 0 CHECK (lecturer_credit_zmw >= 0),
  completed_modules jsonb NOT NULL DEFAULT '[]'::jsonb,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, course_id),
  UNIQUE (payment_id)
);
CREATE INDEX IF NOT EXISTS course_enrollments_course ON public.course_enrollments (course_id, enrolled_at DESC);
CREATE INDEX IF NOT EXISTS course_enrollments_lecturer_credit ON public.course_enrollments (lecturer_credit_zmw);

CREATE OR REPLACE FUNCTION public.activate_paid_short_course_enrollment(
  p_user_id uuid,
  p_course_id uuid,
  p_payment_id uuid
) RETURNS public.course_enrollments
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment public.payments;
  v_course public.short_courses;
  v_enrollment public.course_enrollments;
  v_credit numeric(10,2);
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_course_id::text), hashtext(p_user_id::text));
  SELECT * INTO v_payment
  FROM public.payments
  WHERE id = p_payment_id AND user_id = p_user_id AND status = 'approved';
  IF NOT FOUND OR v_payment.plan <> 'short_course:' || p_course_id::text THEN
    RAISE EXCEPTION 'approved_course_payment_required';
  END IF;
  SELECT * INTO v_course FROM public.short_courses WHERE id = p_course_id;
  IF NOT FOUND OR v_payment.amount_zmw <= 30 OR v_payment.amount_zmw >= 150
    OR abs(v_payment.amount_zmw - v_course.price_zmw) >= 0.01 THEN
    RAISE EXCEPTION 'short_course_payment_amount_mismatch';
  END IF;

  SELECT * INTO v_enrollment
  FROM public.course_enrollments
  WHERE user_id = p_user_id AND course_id = p_course_id;
  IF NOT FOUND THEN
    v_credit := CASE WHEN v_course.instructor_type = 'lecturer'
      THEN round(v_payment.amount_zmw * 0.70, 2) ELSE 0 END;
    INSERT INTO public.course_enrollments (
      user_id, course_id, payment_id, amount_paid_zmw, lecturer_credit_zmw
    ) VALUES (
      p_user_id, p_course_id, p_payment_id, v_payment.amount_zmw, v_credit
    ) RETURNING * INTO v_enrollment;
  END IF;

  IF v_course.instructor_type = 'lecturer' AND v_course.lecturer_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.lecturer_ledger
      WHERE payment_id IS NOT DISTINCT FROM v_enrollment.payment_id
        AND source_type = 'short_course'
    ) THEN
    INSERT INTO public.lecturer_ledger (
      lecturer_id, course_id, payment_id, student_id, source_type,
      gross_amount_zmw, lecturer_share_zmw, platform_fee_zmw, payout_status
    ) VALUES (
      v_course.lecturer_id, p_course_id, v_enrollment.payment_id, p_user_id, 'short_course',
      v_enrollment.amount_paid_zmw, v_enrollment.lecturer_credit_zmw,
      round(v_enrollment.amount_paid_zmw - v_enrollment.lecturer_credit_zmw, 2),
      'ready_for_payout'
    );
  END IF;
  RETURN v_enrollment;
END;
$$;
REVOKE ALL ON FUNCTION public.activate_paid_short_course_enrollment(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.activate_paid_short_course_enrollment(uuid, uuid, uuid)
  TO service_role;

CREATE TABLE IF NOT EXISTS public.assessment_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assessment_id uuid NOT NULL REFERENCES public.assessments(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  answers_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  score numeric(8,2),
  max_score numeric(8,2),
  score_pct numeric(5,2),
  needs_review boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'graded')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assessment_attempts_user_assessment
  ON public.assessment_attempts (user_id, assessment_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.start_course_assessment_attempt(
  p_assessment_id uuid,
  p_user_id uuid
) RETURNS public.assessment_attempts
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_max_attempts integer;
  v_attempt_count integer;
  v_attempt public.assessment_attempts;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(p_assessment_id::text), hashtext(p_user_id::text));
  SELECT max_attempts INTO v_max_attempts
  FROM public.assessments
  WHERE id = p_assessment_id AND is_published = true;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'assessment_not_found';
  END IF;
  SELECT count(*) INTO v_attempt_count
  FROM public.assessment_attempts
  WHERE assessment_id = p_assessment_id AND user_id = p_user_id;
  IF v_attempt_count >= v_max_attempts THEN
    RAISE EXCEPTION 'maximum_attempts_reached';
  END IF;
  INSERT INTO public.assessment_attempts (assessment_id, user_id)
  VALUES (p_assessment_id, p_user_id)
  RETURNING * INTO v_attempt;
  RETURN v_attempt;
END;
$$;
REVOKE ALL ON FUNCTION public.start_course_assessment_attempt(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.start_course_assessment_attempt(uuid, uuid) TO service_role;

CREATE TABLE IF NOT EXISTS public.code_folders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  folder_path text NOT NULL UNIQUE,
  description text NOT NULL,
  registered_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.code_folders (folder_path, description) VALUES
  ('src/components', 'Lecturer short-course studio and course player UI'),
  ('server/routes', 'Authenticated short-course and assessment API routes')
ON CONFLICT (folder_path) DO UPDATE SET description = EXCLUDED.description;

ALTER TABLE public.course_modules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.course_enrollments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.assessment_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.code_folders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS course_modules_read_authenticated ON public.course_modules;
CREATE POLICY course_modules_read_authenticated ON public.course_modules
  FOR SELECT TO authenticated USING (false);
DROP POLICY IF EXISTS short_courses_select_authenticated ON public.short_courses;
CREATE POLICY short_courses_select_authenticated ON public.short_courses
  FOR SELECT TO authenticated USING (
    is_published OR lecturer_id = auth.uid() OR EXISTS (
      SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'admin'
    )
  );
DROP POLICY IF EXISTS short_courses_insert_lecturer ON public.short_courses;
CREATE POLICY short_courses_insert_lecturer ON public.short_courses
  FOR INSERT TO authenticated WITH CHECK (
    auth.uid() = lecturer_id AND instructor_type = 'lecturer' AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'lecturer' AND p.is_suspended IS DISTINCT FROM true
        AND (p.lecturer_verified = true OR p.verification_status = 'approved')
    )
  );
DROP POLICY IF EXISTS assessments_read_published ON public.assessments;
CREATE POLICY assessments_read_published ON public.assessments
  FOR SELECT TO authenticated USING (
    is_published AND EXISTS (SELECT 1 FROM public.short_courses c WHERE c.id = course_id AND c.is_published)
  );
-- Assessment answer keys are never selectable by client roles; only server service-role routes read them.
DROP POLICY IF EXISTS assessment_questions_no_client_access ON public.assessment_questions;
CREATE POLICY assessment_questions_no_client_access ON public.assessment_questions
  FOR SELECT TO authenticated USING (false);
DROP POLICY IF EXISTS course_enrollments_read_own ON public.course_enrollments;
CREATE POLICY course_enrollments_read_own ON public.course_enrollments
  FOR SELECT TO authenticated USING (false);
DROP POLICY IF EXISTS assessment_attempts_read_own ON public.assessment_attempts;
CREATE POLICY assessment_attempts_read_own ON public.assessment_attempts
  FOR SELECT TO authenticated USING (user_id = auth.uid());
DROP POLICY IF EXISTS code_folders_read_authenticated ON public.code_folders;
CREATE POLICY code_folders_read_authenticated ON public.code_folders
  FOR SELECT TO authenticated USING (true);

REVOKE SELECT, INSERT, UPDATE, DELETE ON public.course_modules, public.assessments,
  public.assessment_questions, public.course_enrollments, public.assessment_attempts,
  public.code_folders FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.course_modules, public.assessments,
  public.assessment_questions, public.course_enrollments, public.assessment_attempts,
  public.code_folders TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('course-modules', 'course-modules', false, 12582912, ARRAY['application/pdf'])
ON CONFLICT (id) DO UPDATE SET public = false, file_size_limit = 12582912,
  allowed_mime_types = ARRAY['application/pdf'];
DROP POLICY IF EXISTS course_module_files_read_authenticated ON storage.objects;
CREATE POLICY course_module_files_read_authenticated ON storage.objects
  FOR SELECT TO authenticated USING (bucket_id = 'course-modules' AND false);
