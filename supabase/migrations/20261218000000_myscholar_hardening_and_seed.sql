-- My Scholar Security Hardening, Lifecycle Schemas, RLS Policies & Idempotent Starter Seed
-- Safe to run multiple times without duplicating rows or breaking existing data.

-- 1. Ensure extension & schema enhancements
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 2. Extend existing core tables cleanly
ALTER TABLE IF EXISTS public.profiles
  ADD COLUMN IF NOT EXISTS marketing_opt_in boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS trial_ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS subscription_ends_at timestamptz;

ALTER TABLE IF EXISTS public.resources
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid,
  ADD COLUMN IF NOT EXISTS submitted_by_role text,
  ADD COLUMN IF NOT EXISTS reward_granted boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS origin_scope text DEFAULT 'local',
  ADD COLUMN IF NOT EXISTS approval_status text DEFAULT 'approved',
  ADD COLUMN IF NOT EXISTS institution_tag text,
  ADD COLUMN IF NOT EXISTS file_url text,
  ADD COLUMN IF NOT EXISTS external_pdf_url text;

-- 3. Subscriptions table
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'tier_2',
  amount_zmw numeric(10, 2) NOT NULL DEFAULT 30.00,
  status text NOT NULL DEFAULT 'trialing',
  started_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_subscriptions_user_id_unique
  ON public.subscriptions (user_id);

-- 4. Payments table (manual Airtel Money verification + future providers)
CREATE TABLE IF NOT EXISTS public.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan text NOT NULL,
  amount_zmw numeric(10, 2) NOT NULL,
  provider text NOT NULL DEFAULT 'airtel_money',
  payer_phone text NOT NULL,
  payment_reference text NOT NULL,
  status text NOT NULL DEFAULT 'pending',
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS provider text DEFAULT 'airtel_money',
  ADD COLUMN IF NOT EXISTS reviewed_by text,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_reference_unique
  ON public.payments (lower(trim(payment_reference)));

CREATE INDEX IF NOT EXISTS idx_payments_user_status
  ON public.payments (user_id, status, created_at DESC);

-- 5. Lecturer ledger (and commission_ledger compatibility)
CREATE TABLE IF NOT EXISTS public.lecturer_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  lecturer_id uuid NOT NULL,
  course_id uuid,
  booking_id uuid,
  payment_id uuid,
  student_id uuid,
  source_type text NOT NULL DEFAULT 'short_course',
  gross_amount_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  lecturer_share_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  platform_fee_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  payout_status text NOT NULL DEFAULT 'ready_for_payout',
  paid_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_lecturer_ledger_lecturer
  ON public.lecturer_ledger (lecturer_id, payout_status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.commission_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid,
  lecturer_id uuid NOT NULL,
  gross_amount_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  platform_commission_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  lecturer_net_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  payout_status text NOT NULL DEFAULT 'held_in_escrow',
  paid_out_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Account deletion audit log (21-day Data Protection Act No. 3 of 2021 SLA)
CREATE TABLE IF NOT EXISTS public.deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  username text,
  email text,
  reason text,
  status text NOT NULL DEFAULT 'pending',
  requested_at timestamptz NOT NULL DEFAULT now(),
  sla_due_at timestamptz NOT NULL DEFAULT (now() + interval '21 days'),
  completed_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_deletion_requests_user
  ON public.deletion_requests (user_id, requested_at DESC);

-- 7. Kuzipa persistent threads & messages
CREATE TABLE IF NOT EXISTS public.kuzipa_threads (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT 'New Study Chat',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.kuzipa_messages (
  id text PRIMARY KEY,
  thread_id text NOT NULL REFERENCES public.kuzipa_threads(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  role text NOT NULL,
  mode text NOT NULL DEFAULT 'study_router',
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 8. Exam Folder & Short Courses tables (if not yet present)
CREATE TABLE IF NOT EXISTS public.quizlets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  course_code text NOT NULL,
  topic text,
  questions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_demo boolean DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.practice_exams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  course_code text NOT NULL,
  academic_year integer,
  duration_mins integer DEFAULT 30,
  questions_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  is_demo boolean DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.practice_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_type text NOT NULL,
  reference_id text,
  course_code text,
  score_awarded numeric(8, 2) NOT NULL DEFAULT 0,
  max_score numeric(8, 2) NOT NULL DEFAULT 0,
  answers_json jsonb,
  ai_feedback_json jsonb,
  completed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.short_courses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  summary text,
  category text,
  instructor_type text NOT NULL DEFAULT 'kuzipa',
  instructor_display_name text,
  lecturer_id uuid,
  price_zmw numeric(10, 2) NOT NULL DEFAULT 35.00,
  modules_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.short_course_enrollments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  course_id uuid NOT NULL REFERENCES public.short_courses(id) ON DELETE CASCADE,
  amount_paid_zmw numeric(10, 2) NOT NULL DEFAULT 0,
  completed_modules jsonb NOT NULL DEFAULT '[]'::jsonb,
  completed_at timestamptz,
  enrolled_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_short_course_enrollments_user_course
  ON public.short_course_enrollments (user_id, course_id);

-- 9. Strict Row-Level Security (RLS) policies scoped to auth.uid()
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lecturer_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commission_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deletion_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kuzipa_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.kuzipa_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quizlets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_exams ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.practice_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.short_courses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.short_course_enrollments ENABLE ROW LEVEL SECURITY;

-- Subscriptions policies (read own row; mutations strictly via verified server/admin service role)
DROP POLICY IF EXISTS "subscriptions_select_own" ON public.subscriptions;
CREATE POLICY "subscriptions_select_own" ON public.subscriptions
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

-- Payments policies (student inserts pending payment for self and reads own payments; admin verification via server only)
DROP POLICY IF EXISTS "payments_select_own" ON public.payments;
CREATE POLICY "payments_select_own" ON public.payments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "payments_insert_own_pending" ON public.payments;
CREATE POLICY "payments_insert_own_pending" ON public.payments
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

-- Lecturer ledger & Commission ledger (lecturers read their own rows only; updates strictly via server/admin)
DROP POLICY IF EXISTS "lecturer_ledger_select_own" ON public.lecturer_ledger;
CREATE POLICY "lecturer_ledger_select_own" ON public.lecturer_ledger
  FOR SELECT TO authenticated
  USING (auth.uid() = lecturer_id);

DROP POLICY IF EXISTS "commission_ledger_select_own" ON public.commission_ledger;
CREATE POLICY "commission_ledger_select_own" ON public.commission_ledger
  FOR SELECT TO authenticated
  USING (auth.uid() = lecturer_id);

-- Deletion requests (user can create/read own deletion requests)
DROP POLICY IF EXISTS "deletion_requests_select_own" ON public.deletion_requests;
CREATE POLICY "deletion_requests_select_own" ON public.deletion_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "deletion_requests_insert_own" ON public.deletion_requests;
CREATE POLICY "deletion_requests_insert_own" ON public.deletion_requests
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id);

-- Kuzipa threads & messages
DROP POLICY IF EXISTS "kuzipa_threads_own" ON public.kuzipa_threads;
CREATE POLICY "kuzipa_threads_own" ON public.kuzipa_threads
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "kuzipa_messages_own" ON public.kuzipa_messages;
CREATE POLICY "kuzipa_messages_own" ON public.kuzipa_messages
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Practice attempts (strictly scoped to auth.uid())
DROP POLICY IF EXISTS "practice_attempts_own" ON public.practice_attempts;
CREATE POLICY "practice_attempts_own" ON public.practice_attempts
  FOR ALL TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Quizlets & Practice Exams (authenticated learners can view and create generated drills)
DROP POLICY IF EXISTS "quizlets_select_authenticated" ON public.quizlets;
CREATE POLICY "quizlets_select_authenticated" ON public.quizlets
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "quizlets_insert_authenticated" ON public.quizlets;
CREATE POLICY "quizlets_insert_authenticated" ON public.quizlets
  FOR INSERT TO authenticated
  WITH CHECK (true);

DROP POLICY IF EXISTS "practice_exams_select_authenticated" ON public.practice_exams;
CREATE POLICY "practice_exams_select_authenticated" ON public.practice_exams
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "practice_exams_insert_authenticated" ON public.practice_exams;
CREATE POLICY "practice_exams_insert_authenticated" ON public.practice_exams
  FOR INSERT TO authenticated
  WITH CHECK (true);

-- Short Courses & Enrollments
DROP POLICY IF EXISTS "short_courses_select_authenticated" ON public.short_courses;
CREATE POLICY "short_courses_select_authenticated" ON public.short_courses
  FOR SELECT TO authenticated
  USING (true);

DROP POLICY IF EXISTS "short_courses_insert_lecturer" ON public.short_courses;
CREATE POLICY "short_courses_insert_lecturer" ON public.short_courses
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = lecturer_id OR lecturer_id IS NULL);

DROP POLICY IF EXISTS "short_course_enrollments_select_own" ON public.short_course_enrollments;
CREATE POLICY "short_course_enrollments_select_own" ON public.short_course_enrollments
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "short_course_enrollments_update_own" ON public.short_course_enrollments;
CREATE POLICY "short_course_enrollments_update_own" ON public.short_course_enrollments
  FOR UPDATE TO authenticated
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 10. Idempotent Starter Seed Data (3 Quizlets, 2 Practice Exams, 2 Short Courses with 6 slides each)
INSERT INTO public.quizlets (id, title, course_code, topic, questions_json, is_demo)
VALUES
  (
    '11111111-1111-4111-8111-111111111101',
    'Microeconomics Foundations: Demand, Elasticity & Consumer Choice',
    'EC101',
    'Demand, Supply & Price Elasticity',
    '[
      {"id":"q-ec101-1","prompt":"When price rises by 10% and quantity demanded falls by 25%, demand for the good is best described as:","options":["Price elastic (PED = -2.5)","Price inelastic (PED = -0.4)","Unitary elastic","Perfectly inelastic"],"correct_index":0,"explanation":"PED = % change in quantity demanded / % change in price = -25% / 10% = -2.5, whose absolute value exceeds 1."},
      {"id":"q-ec101-2","prompt":"Which factor causes a rightward shift of the entire demand curve rather than a movement along it?","options":["A fall in the own price of the good","A rise in consumer disposable income for a normal good","A supplier tax rebate","A short-term fall in raw material prices"],"correct_index":1,"explanation":"Non-price determinants such as income, tastes, and prices of related goods shift the demand curve."},
      {"id":"q-ec101-3","prompt":"At consumer equilibrium with two goods X and Y, the utility-maximizing rule states that:","options":["MUx = MUy","MUx / Px = MUy / Py","Px = Py","Total utility equals zero"],"correct_index":1,"explanation":"A rational consumer equates marginal utility per kwacha spent across goods: MUx/Px = MUy/Py."},
      {"id":"q-ec101-4","prompt":"If two goods have a cross-price elasticity of demand (XED) of +1.4, they are:","options":["Complements","Substitutes","Inferior goods","Giffen goods"],"correct_index":1,"explanation":"Positive XED indicates that a price increase in good B raises demand for good A, meaning they are substitutes."},
      {"id":"q-ec101-5","prompt":"In the short run, the law of diminishing marginal returns begins when:","options":["Total output becomes negative","Marginal product of the variable input starts falling","Fixed costs exceed variable costs","Average total cost reaches zero"],"correct_index":1,"explanation":"Diminishing marginal returns occurs when adding successive units of a variable factor to fixed capital yields smaller increments to total output."}
    ]'::jsonb,
    false
  ),
  (
    '11111111-1111-4111-8111-111111111102',
    'Algorithms, Complexity & Core Data Structures Drill',
    'CS110',
    'Big-O Notation, Stacks, Queues & Trees',
    '[
      {"id":"q-cs110-1","prompt":"What is the worst-case time complexity of binary search on a sorted array of n elements?","options":["O(1)","O(log n)","O(n)","O(n log n)"],"correct_index":1,"explanation":"Binary search halves the remaining search interval on every comparison, taking O(log n) steps."},
      {"id":"q-cs110-2","prompt":"Which data structure strictly enforces Last-In, First-Out (LIFO) ordering?","options":["Queue","Stack","Hash Table","Min-Heap"],"correct_index":1,"explanation":"A stack pushes and pops elements from the top, making the most recently inserted element the first removed."},
      {"id":"q-cs110-3","prompt":"Which traversal of a Binary Search Tree visits nodes in ascending sorted order?","options":["Pre-order","In-order","Post-order","Level-order"],"correct_index":1,"explanation":"In-order traversal visits Left subtree, Root, then Right subtree, producing sorted keys in a BST."},
      {"id":"q-cs110-4","prompt":"Why is a hash table expected lookup O(1) while worst-case lookup is O(n)?","options":["Sorting overhead","Hash collisions chaining all keys into one bucket","Recursive stack overflow","Disk paging"],"correct_index":1,"explanation":"If a poor hash function maps all keys to the same bucket, lookup degrades to a linear scan of n items."},
      {"id":"q-cs110-5","prompt":"Which sorting algorithm guarantees O(n log n) worst-case time and is stable?","options":["Quick Sort","Merge Sort","Selection Sort","Bubble Sort"],"correct_index":1,"explanation":"Merge Sort always splits and merges in O(n log n) time and preserves the relative order of equal keys."}
    ]'::jsonb,
    false
  ),
  (
    '11111111-1111-4111-8111-111111111103',
    'Constitutional Law & Separation of Powers Essentials',
    'LA101',
    'Constitutionalism, Judicial Review & Fundamental Rights',
    '[
      {"id":"q-la101-1","prompt":"Under constitutional supremacy in Zambia, any ordinary statute inconsistent with the Constitution is:","options":["Valid until Parliament amends the Constitution","Void to the extent of the inconsistency","Enforceable only by statutory instrument","Suspended for 90 days"],"correct_index":1,"explanation":"Article 1 of the Constitution establishes constitutional supremacy: inconsistent laws are void to the extent of their inconsistency."},
      {"id":"q-la101-2","prompt":"Which constitutional doctrine prevents one arm of government from usurping the core functions of another?","options":["Parliamentary sovereignty","Separation of powers","Stare decisis","Ultra vires"],"correct_index":1,"explanation":"Separation of powers allocates legislative, executive, and judicial functions among distinct organs with checks and balances."},
      {"id":"q-la101-3","prompt":"In administrative law, acting beyond powers conferred by an enabling Act is known as:","options":["Res judicata","Ultra vires","Obiter dictum","Ratio decidendi"],"correct_index":1,"explanation":"Ultra vires means beyond legal authority; courts quash public decisions taken outside statutory jurisdiction."},
      {"id":"q-la101-4","prompt":"The principle of natural justice requiring a decision-maker to hear both sides is:","options":["Nemo judex in causa sua","Audi alteram partem","Pacta sunt servanda","Volenti non fit injuria"],"correct_index":1,"explanation":"Audi alteram partem means hear the other side, ensuring fair notice and an opportunity to respond."},
      {"id":"q-la101-5","prompt":"Which Zambian court has original and final jurisdiction over presidential election petitions and constitutional interpretation?","options":["High Court","Court of Appeal","Constitutional Court","Subordinate Court"],"correct_index":2,"explanation":"The Constitutional Court exercises original and final jurisdiction over constitutional interpretation and presidential petitions."}
    ]'::jsonb,
    false
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.practice_exams (id, title, course_code, academic_year, duration_mins, questions_json, is_demo)
VALUES
  (
    '22222222-2222-4222-8222-222222222201',
    'Macroeconomics & Zambian Monetary Policy Mock Paper',
    'EC201',
    2026,
    30,
    '[
      {"id":"ex-ec201-1","type":"mcq","prompt":"When the Bank of Zambia raises the Monetary Policy Rate (MPR) to curb inflation, the immediate intended effect is to:","options":["Reduce commercial bank lending rates and expand credit","Increase borrowing costs and cool aggregate demand","Fix exchange rates permanently","Eliminate fiscal deficits"],"correct_index":1,"max_marks":2,"rubric_or_answer":"Higher MPR raises market interest rates, discouraging excessive credit growth and aggregate demand."},
      {"id":"ex-ec201-2","type":"mcq","prompt":"Which component is excluded when converting Gross Domestic Product (GDP) from nominal to real terms?","options":["Physical output volume","Changes in the general price level (inflation)","Export quantities","Government consumption volume"],"correct_index":1,"max_marks":2,"rubric_or_answer":"Real GDP removes price-level inflation using base-year prices."},
      {"id":"ex-ec201-3","type":"short_answer","prompt":"Distinguish between cost-push inflation and demand-pull inflation using a practical Zambian economic example for each.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Demand-pull arises when aggregate demand exceeds productive capacity (e.g., rapid fiscal/credit expansion). Cost-push arises when production costs surge (e.g., fuel, electricity tariff, or fertilizer import shocks from Kwacha depreciation), shifting SRAS left."},
      {"id":"ex-ec201-4","type":"short_answer","prompt":"Explain how persistent Kwacha depreciation affects both inflation and Zambia''s external debt service burden.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Depreciation raises landed ZMW cost of imported fuel, inputs, and consumer goods (imported inflation), and increases the ZMW revenue needed to pay USD-denominated external debt interest and principal."},
      {"id":"ex-ec201-5","type":"short_answer","prompt":"Evaluate two fiscal policy measures the Ministry of Finance can use to stimulate youth employment without destabilizing debt sustainability.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Targeted vocational/agri-value-chain incentives, SME credit guarantees, or re-allocating recurrent waste into productive capital projects paired with domestic revenue mobilization."}
    ]'::jsonb,
    false
  ),
  (
    '22222222-2222-4222-8222-222222222202',
    'Database Systems & Web Architecture Practice Exam',
    'CS210',
    2026,
    30,
    '[
      {"id":"ex-cs210-1","type":"mcq","prompt":"Which normal form removes transitive functional dependencies between non-key attributes?","options":["First Normal Form (1NF)","Second Normal Form (2NF)","Third Normal Form (3NF)","Unnormalized Form"],"correct_index":2,"max_marks":2,"rubric_or_answer":"3NF requires 2NF plus no non-key attribute transitively dependent on the primary key."},
      {"id":"ex-cs210-2","type":"mcq","prompt":"What does Row-Level Security (RLS) in PostgreSQL enforce?","options":["Faster disk compression","Per-row access policies evaluated against the authenticated user context","Automatic JSON validation","Zero-downtime backups"],"correct_index":1,"max_marks":2,"rubric_or_answer":"RLS restricts which table rows a query can read or modify using user identity policies such as auth.uid()."},
      {"id":"ex-cs210-3","type":"short_answer","prompt":"Explain the ACID properties of relational database transactions with a mobile-money transfer example.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Atomicity (debit and credit both succeed or roll back), Consistency (balances obey constraints), Isolation (concurrent transfers do not double-spend), Durability (committed balances survive crashes)."},
      {"id":"ex-cs210-4","type":"short_answer","prompt":"Why must privileged administrative keys remain strictly on the server rather than inside frontend JavaScript bundles?","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Any bundle shipped to the browser is readable by users; exposing service keys allows attackers to bypass RLS, alter balances, or read private user tables directly."},
      {"id":"ex-cs210-5","type":"short_answer","prompt":"Design a normalized schema (tables and foreign keys) for students enrolling in short courses and submitting payment references.","options":[],"correct_index":null,"max_marks":6,"rubric_or_answer":"Profiles(id PK), short_courses(id PK), payments(id PK, user_id FK, payment_reference UNIQUE, status), short_course_enrollments(id PK, user_id FK, course_id FK, UNIQUE(user_id, course_id))."}
    ]'::jsonb,
    false
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.short_courses (id, title, summary, category, instructor_type, instructor_display_name, lecturer_id, price_zmw, modules_json)
VALUES
  (
    '33333333-3333-4333-8333-333333333301',
    'Zambian Macroeconomics & Fiscal Policy Sprint',
    'Master IS-LM, inflation dynamics, Bank of Zambia monetary tools, and exam essay technique across 6 crisp slides plus a graded final check.',
    'Economics & Finance',
    'kuzipa',
    'Kuzipa AI',
    NULL,
    35.00,
    '[
      {"id":"sc1-slide-1","title":"Slide 1: Output, GDP & Price Deflators","content":"### Core National Income Accounting\n\nNominal GDP values output at **current market prices**, while Real GDP values output at **constant base-year prices** so inflation does not distort real growth.\n\n- **Expenditure Identity:** Y = C + I + G + (X - M)\n- **GDP Deflator:** (Nominal GDP / Real GDP) x 100\n- Watch out for transfer payments: social cash transfers and pensions are **excluded** from G because no current good or service is produced in return.","keyTakeaways":"Always distinguish nominal vs real growth before interpreting macro data; transfer payments never enter GDP directly.","quizPrompt":"Why are intermediate copper concentrates excluded when measuring Zambia''s final GDP?","quizRubric":"To avoid double counting, because the value of intermediate inputs is already embedded in the final exported/manufactured product."},
      {"id":"sc1-slide-2","title":"Slide 2: Aggregate Demand & Multiplier Effects","content":"### How Spending Ripples Through the Economy\n\nAn autonomous rise in government infrastructure spending or investment raises total income by more than the initial kwacha injection because recipients re-spend part of their income.\n\n- **Keynesian Multiplier:** k = 1 / (1 - MPC(1 - t) + MPM)\n- Higher **marginal propensity to import (MPM)** leaks demand abroad and shrinks the domestic multiplier.\n- In exam problems, explicitly list each leakage: savings, taxes, and imports.","keyTakeaways":"High import dependence weakens fiscal multipliers; always subtract taxes and imports when computing open-economy multipliers.","quizPrompt":"If MPC = 0.75 in a closed no-tax economy, what is the spending multiplier?","quizRubric":"k = 1 / (1 - 0.75) = 4. A ZMW 10m injection expands income by ZMW 40m."},
      {"id":"sc1-slide-3","title":"Slide 3: Money Supply & Bank of Zambia Tools","content":"### Monetary Policy Transmission\n\nThe **Bank of Zambia (BoZ)** anchors inflation through the **Monetary Policy Rate (MPR)**, open-market operations, and statutory reserve ratios.\n\n1. Raising MPR increases interbank overnight rates.\n2. Commercial banks tighten lending rates and credit growth slows.\n3. Higher local yields attract portfolio inflows and stabilize the Kwacha, dampening imported inflation.","keyTakeaways":"Trace the full transmission chain from MPR -> interbank rate -> credit & exchange rate -> CPI inflation.","quizPrompt":"Trace two channels through which a higher BoZ policy rate reduces CPI inflation.","quizRubric":"(1) Interest-rate channel reduces borrowing and aggregate demand; (2) Exchange-rate channel supports the Kwacha and lowers import costs."},
      {"id":"sc1-slide-4","title":"Slide 4: Fiscal Deficits & Debt Sustainability","content":"### Primary Balance vs Overall Balance\n\n- **Primary Deficit** = Non-interest spending minus revenue.\n- **Overall Deficit** = Primary deficit plus interest payments on public debt.\n- When real interest rate **r** exceeds real GDP growth **g** (r > g), the debt-to-GDP ratio rises automatically unless the government runs a primary surplus.","keyTakeaways":"Quote the r vs g debt dynamic formula in upper-year macro essays to score distinction marks.","quizPrompt":"What fiscal condition must hold for debt-to-GDP to stabilize if r > g?","quizRubric":"The government must run a sufficiently large primary budget surplus to offset the r - g snowball effect."},
      {"id":"sc1-slide-5","title":"Slide 5: Exchange Rates & Balance of Payments","content":"### Current Account & Copper Terms of Trade\n\nZambia''s current account is strongly influenced by **copper export earnings** and **fuel/fertilizer imports**.\n\n- **Current Account:** Trade in goods, services, primary income (dividends/interest), and secondary transfers.\n- **Financial Account:** Foreign direct investment (FDI), portfolio flows, and external loans.\n- Under a floating exchange rate, balance of payments pressures adjust primarily through Kwacha depreciation or appreciation.","keyTakeaways":"Separate primary income (debt interest & mining dividends) from trade balance when analyzing current account deficits.","quizPrompt":"How do foreign mining dividend repatriations appear in the Balance of Payments?","quizRubric":"As a debit (outflow) under Primary Income in the Current Account."},
      {"id":"sc1-slide-6","title":"Slide 6: Exam Essay Blueprint & Final Check","content":"### Structuring 20-Mark Macro Questions\n\n1. **Define** the core concept precisely in 2 lines.\n2. **Model** the shift using clear AD/AS or IS-LM equilibrium mechanisms.\n3. **Contextualize** with current Zambian monetary/fiscal trade-offs.\n4. **Evaluate** lags, crowding out, and distributional trade-offs before concluding.","keyTakeaways":"High-scoring essays combine clean diagrams/identities with realistic policy trade-offs.","quizPrompt":"Explain why a simultaneous tightening of monetary policy and expansionary fiscal policy can crowd out private investment.","quizRubric":"Expansionary fiscal policy shifts IS right raising rates, while tighter monetary policy shifts LM left raising rates further, discouraging private borrowing (crowding out)."}
    ]'::jsonb
  ),
  (
    '33333333-3333-4333-8333-333333333302',
    'Algorithms, SQL & Exam Problem Solving',
    'Build fast exam mastery across asymptotic complexity, recursion, relational SQL joins, and clean API security across 6 guided slides.',
    'Computer Science',
    'kuzipa',
    'Kuzipa AI',
    NULL,
    40.00,
    '[
      {"id":"sc2-slide-1","title":"Slide 1: Big-O Complexity & Recurrences","content":"### Measuring Algorithmic Growth\n\nAsymptotic notation ignores constant factors and focuses on how runtime scales as input size **n** grows large.\n\n- **O(1):** Direct array index or hash lookup.\n- **O(log n):** Binary search or balanced tree lookup.\n- **O(n log n):** Merge sort and heap sort.\n- **O(n^2):** Nested loops comparing all pairs.","keyTakeaways":"Always drop lower-order terms and constant multipliers when simplifying Big-O expressions.","quizPrompt":"What is the simplified Big-O time complexity of 3n^2 + 12n log n + 50?","quizRubric":"O(n^2) because n^2 dominates n log n and constants as n approaches infinity."},
      {"id":"sc2-slide-2","title":"Slide 2: Linear Structures — Stacks vs Queues","content":"### Choosing the Right Container\n\n- **Stack (LIFO):** Function call frames, undo history, bracket matching, DFS traversal.\n- **Queue (FIFO):** Print spoolers, breadth-first search (BFS), background job queues.\n- **Deque:** Double-ended queue allowing O(1) push/pop on both ends (sliding window maximums).","keyTakeaways":"Match DFS to stacks/recursion and BFS (shortest unweighted path) to FIFO queues.","quizPrompt":"Why does Breadth-First Search use a queue instead of a stack?","quizRubric":"A queue processes vertices in order of distance (level by level), guaranteeing the shortest unweighted path first."},
      {"id":"sc2-slide-3","title":"Slide 3: Hashing, Collisions & Trade-offs","content":"### Fast Lookups in Practice\n\nA hash table maps keys via a deterministic **hash function** into array buckets.\n\n- **Separate Chaining:** Each bucket holds a linked list or dynamic array of colliding keys.\n- **Open Addressing:** Probing (linear, quadratic, double hashing) finds the next open slot.\n- Keep the load factor **alpha = n / m** below ~0.75 by resizing.","keyTakeaways":"Always mention load factor and hash function quality when justifying O(1) average lookup.","quizPrompt":"What happens to lookup performance if load factor approaches 1.0 under linear probing?","quizRubric":"Primary clustering increases probe lengths dramatically, degrading operations toward O(n)."},
      {"id":"sc2-slide-4","title":"Slide 4: Relational SQL Joins & Indexing","content":"### Writing Fast Exam SQL Queries\n\n- **INNER JOIN:** Keeps only rows matching on both sides.\n- **LEFT JOIN:** Keeps all left rows plus matching right rows (NULL when absent).\n- **B-Tree Indexes:** Speed up `WHERE`, `JOIN`, and `ORDER BY` filters from O(n) table scans to O(log n) index seeks.","keyTakeaways":"Put WHERE filters on indexed columns and avoid wrapping indexed columns in functions inside predicates.","quizPrompt":"When would you choose LEFT JOIN instead of INNER JOIN in a student enrollment report?","quizRubric":"When you need to list all courses (or students) even if they currently have zero enrollments."},
      {"id":"sc2-slide-5","title":"Slide 5: Concurrency, Locks & Transactions","content":"### Preventing Race Conditions\n\nWhen multiple requests update the same balance or reward status simultaneously:\n\n1. Use atomic conditional updates (`WHERE status = ''pending'' AND reward_granted = false`).\n2. Wrap multi-table state changes inside database transactions.\n3. Enforce uniqueness constraints in SQL (not only in UI state) to block double credits.","keyTakeaways":"Database-level UNIQUE constraints and conditional WHERE predicates defeat race conditions reliably.","quizPrompt":"Why is a UI-only duplicate check insufficient to block double reward submissions?","quizRubric":"Concurrent or direct API requests bypass browser state; server/database constraints enforce atomicity and uniqueness."},
      {"id":"sc2-slide-6","title":"Slide 6: Practical Exam Walkthrough & Final Quiz","content":"### Exam Checklist Before Submitting\n\n- State **base case** and **recursive step** cleanly.\n- Show **time AND space complexity** (recursion stack counts as O(h) space!).\n- Validate inputs, boundary cases (empty array, duplicate keys), and SQL null semantics.","keyTakeaways":"Stating space complexity explicitly often earns the extra 1–2 marks missed by most students.","quizPrompt":"What is the auxiliary space complexity of recursive Merge Sort on an array of n numbers?","quizRubric":"O(n) because merging requires a temporary array of size n (plus O(log n) call stack, dominated by O(n))."}
    ]'::jsonb
  )
ON CONFLICT (id) DO NOTHING;
