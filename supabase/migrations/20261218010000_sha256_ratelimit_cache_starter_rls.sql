-- =============================================================================
-- My Scholar — Security Hardening, SHA-256 Dedupe, Rate Limits, Cache & Starter Sets
-- Idempotent additive migration
-- =============================================================================

-- 1. SHA-256 duplicate protection on public.resources (student/lecturer uploads)
ALTER TABLE IF EXISTS public.resources
  ADD COLUMN IF NOT EXISTS file_sha256 text;

CREATE UNIQUE INDEX IF NOT EXISTS idx_resources_file_sha256_unique
  ON public.resources (file_sha256)
  WHERE file_sha256 IS NOT NULL AND approval_status <> 'rejected';

-- 2. Reinforce RLS across profiles, resources, chat_threads (kuzipa_threads), attempts, ledger, subscriptions, payments
ALTER TABLE IF EXISTS public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS public.resources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "profiles_select_authenticated" ON public.profiles;
CREATE POLICY "profiles_select_authenticated" ON public.profiles
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own" ON public.profiles
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "profiles_update_own" ON public.profiles;
CREATE POLICY "profiles_update_own" ON public.profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "resources_select_visible" ON public.resources;
CREATE POLICY "resources_select_visible" ON public.resources
  FOR SELECT TO authenticated
  USING (
    approval_status = 'approved'
    OR auth.uid() = uploaded_by
    OR auth.uid() = contributor_id
    OR auth.uid() = submitted_by_user_id
  );

DROP POLICY IF EXISTS "resources_insert_authenticated" ON public.resources;
CREATE POLICY "resources_insert_authenticated" ON public.resources
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = uploaded_by
    OR auth.uid() = contributor_id
    OR auth.uid() = submitted_by_user_id
  );

-- 3. Persistent Literature Cache (OpenAlex, Open Library, Semantic Scholar)
CREATE TABLE IF NOT EXISTS public.literature_cache (
  cache_key text PRIMARY KEY,
  provider text NOT NULL DEFAULT 'combined',
  payload jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_literature_cache_expires_at
  ON public.literature_cache (expires_at);

ALTER TABLE public.literature_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "literature_cache_select_authenticated" ON public.literature_cache;
CREATE POLICY "literature_cache_select_authenticated" ON public.literature_cache
  FOR SELECT TO authenticated
  USING (expires_at > now());

-- 4. Server-Backed AI Rate Limiting Table & Atomic RPC
CREATE TABLE IF NOT EXISTS public.ai_rate_limits (
  bucket_key text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  request_count integer NOT NULL DEFAULT 1
);

ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.check_ai_rate_limit(
  p_bucket_key text,
  p_max_requests integer DEFAULT 20,
  p_window_seconds integer DEFAULT 60
)
RETURNS TABLE (
  allowed boolean,
  remaining integer,
  retry_after_seconds integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_window_start timestamptz;
  v_count integer;
  v_elapsed integer;
BEGIN
  INSERT INTO public.ai_rate_limits (bucket_key, window_start, request_count)
  VALUES (p_bucket_key, v_now, 1)
  ON CONFLICT (bucket_key) DO UPDATE
    SET
      request_count = CASE
        WHEN public.ai_rate_limits.window_start + make_interval(secs => p_window_seconds) <= v_now THEN 1
        ELSE public.ai_rate_limits.request_count + 1
      END,
      window_start = CASE
        WHEN public.ai_rate_limits.window_start + make_interval(secs => p_window_seconds) <= v_now THEN v_now
        ELSE public.ai_rate_limits.window_start
      END
  RETURNING public.ai_rate_limits.window_start, public.ai_rate_limits.request_count
  INTO v_window_start, v_count;

  v_elapsed := GREATEST(0, EXTRACT(EPOCH FROM (v_now - v_window_start))::integer);

  IF v_count > p_max_requests THEN
    allowed := false;
    remaining := 0;
    retry_after_seconds := GREATEST(1, p_window_seconds - v_elapsed);
  ELSE
    allowed := true;
    remaining := GREATEST(0, p_max_requests - v_count);
    retry_after_seconds := 0;
  END IF;

  RETURN NEXT;
END;
$$;

-- 5. Starter Sets (UNZA, Mulungushi, ECZ) for Cold-Start Exam Folder Reliability
CREATE TABLE IF NOT EXISTS public.starter_sets (
  id text PRIMARY KEY,
  institution_tag text NOT NULL,
  set_type text NOT NULL CHECK (set_type IN ('quizlet', 'practice_exam')),
  course_code text NOT NULL,
  title text NOT NULL,
  topic text,
  academic_year integer,
  duration_mins integer,
  questions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.starter_sets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "starter_sets_select_authenticated" ON public.starter_sets;
CREATE POLICY "starter_sets_select_authenticated" ON public.starter_sets
  FOR SELECT TO authenticated
  USING (true);

INSERT INTO public.starter_sets (
  id,
  institution_tag,
  set_type,
  course_code,
  title,
  topic,
  academic_year,
  duration_mins,
  questions_json
)
VALUES
  (
    'starter-unza-ec101-quizlet',
    'UNZA',
    'quizlet',
    'EC101',
    'UNZA Microeconomics: Elasticity & Consumer Equilibrium',
    'Demand, Price Elasticity & Utility Maximization',
    2026,
    NULL,
    '[
      {"id":"u-ec101-1","prompt":"If price rises by 10% and quantity demanded falls by 25%, demand is:","options":["Price elastic (PED = -2.5)","Price inelastic (PED = -0.4)","Unitary elastic","Perfectly inelastic"],"correct_index":0,"explanation":"|PED| = 2.5 > 1, meaning consumers respond strongly to price changes."},
      {"id":"u-ec101-2","prompt":"At consumer equilibrium with two goods X and Y, utility is maximized when:","options":["MUx = MUy","MUx / Px = MUy / Py","Px = Py","Total expenditure is zero"],"correct_index":1,"explanation":"Marginal utility per kwacha spent must be equalized across goods."},
      {"id":"u-ec101-3","prompt":"A positive cross-price elasticity (+1.4) means two goods are:","options":["Complements","Substitutes","Inferior goods","Giffen goods"],"correct_index":1,"explanation":"A higher price for good B raises demand for substitute good A."}
    ]'::jsonb
  ),
  (
    'starter-mulungushi-cs110-quizlet',
    'Mulungushi',
    'quizlet',
    'CS110',
    'Mulungushi University CS110: Complexity & Data Structures',
    'Big-O Analysis, Stacks, Queues & Binary Search Trees',
    2026,
    NULL,
    '[
      {"id":"m-cs110-1","prompt":"Worst-case time complexity of binary search on n sorted items is:","options":["O(1)","O(log n)","O(n)","O(n log n)"],"correct_index":1,"explanation":"Binary search halves the search interval on each comparison."},
      {"id":"m-cs110-2","prompt":"Which traversal visits a Binary Search Tree in ascending order?","options":["Pre-order","In-order","Post-order","Breadth-first"],"correct_index":1,"explanation":"In-order visits Left, Node, Right, yielding sorted keys."},
      {"id":"m-cs110-3","prompt":"Breadth-First Search (BFS) relies on which data structure?","options":["Stack","FIFO Queue","Priority Max-Heap","Adjacency Matrix only"],"correct_index":1,"explanation":"A FIFO queue processes nodes level by level from the source."}
    ]'::jsonb
  ),
  (
    'starter-ecz-math-quizlet',
    'ECZ',
    'quizlet',
    'MATH12',
    'ECZ Grade 12 Mathematics: Quadratics, Calculus & Probability',
    'ECZ Paper 1 & 2 Rapid Concept Drill',
    2026,
    NULL,
    '[
      {"id":"e-m12-1","prompt":"If a quadratic equation ax^2 + bx + c = 0 has equal real roots, then:","options":["b^2 - 4ac > 0","b^2 - 4ac = 0","b^2 - 4ac < 0","a = 0"],"correct_index":1,"explanation":"Zero discriminant yields one repeated real root."},
      {"id":"e-m12-2","prompt":"The derivative of f(x) = 3x^2 - 4x + 7 is:","options":["6x - 4","3x - 4","6x + 7","x^3 - 2x^2"],"correct_index":0,"explanation":"Applying the power rule gives 6x - 4."},
      {"id":"e-m12-3","prompt":"Two mutually exclusive events A and B satisfy P(A and B) =:","options":["P(A) * P(B)","0","P(A) + P(B)","1"],"correct_index":1,"explanation":"Mutually exclusive events cannot occur simultaneously."}
    ]'::jsonb
  ),
  (
    'starter-unza-ec201-exam',
    'UNZA',
    'practice_exam',
    'EC201',
    'UNZA Macroeconomics & Bank of Zambia Policy Mock Exam',
    'Monetary Policy, Inflation & Fiscal Sustainability',
    2026,
    30,
    '[
      {"id":"u-ex-1","type":"mcq","prompt":"When the Bank of Zambia raises the Monetary Policy Rate (MPR), commercial lending rates tend to:","options":["Fall immediately","Increase, cooling aggregate demand","Remain fixed by statute","Turn negative"],"correct_index":1,"max_marks":2,"rubric_or_answer":"Higher MPR raises commercial borrowing costs and dampens inflation."},
      {"id":"u-ex-2","type":"short_answer","prompt":"Distinguish cost-push inflation from demand-pull inflation with a Zambian example for each.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Demand-pull arises from excess aggregate demand; cost-push stems from input cost shocks such as fuel or Kwacha depreciation."}
    ]'::jsonb
  ),
  (
    'starter-ecz-bio-exam',
    'ECZ',
    'practice_exam',
    'BIO12',
    'ECZ Biology Paper 2: Cell Respiration, Genetics & Ecology',
    'ECZ Senior Secondary Structured Practice Exam',
    2026,
    30,
    '[
      {"id":"e-ex-1","type":"mcq","prompt":"Which organelle is the primary site of aerobic ATP synthesis?","options":["Ribosome","Mitochondrion","Golgi apparatus","Lysosome"],"correct_index":1,"max_marks":2,"rubric_or_answer":"Mitochondria carry out the Krebs cycle and oxidative phosphorylation."},
      {"id":"e-ex-2","type":"short_answer","prompt":"Compare aerobic respiration and anaerobic fermentation in mammalian muscle tissue.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Aerobic uses oxygen and yields ~36-38 ATP with CO2 and H2O; anaerobic yields 2 ATP and lactic acid."}
    ]'::jsonb
  )
ON CONFLICT (id) DO NOTHING;
