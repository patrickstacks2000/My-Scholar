import {
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  type PracticeExam,
  type Quizlet,
} from './examFolder.ts';
import type {
  ShortCourse,
  ShortCourseSlide,
  SlideComparisonTable,
  SlideWorkedExample,
} from './shortCourses.ts';

export const STARTER_QUIZLET_IDS = {
  EC101: '11111111-1111-4111-8111-111111111101',
  CS110: '11111111-1111-4111-8111-111111111102',
  LA101: '11111111-1111-4111-8111-111111111103',
} as const;

export const STARTER_PRACTICE_EXAM_IDS = {
  EC201: '22222222-2222-4222-8222-222222222201',
  CS210: '22222222-2222-4222-8222-222222222202',
} as const;

export const STARTER_SHORT_COURSE_IDS = {
  MACRO_SPRINT: '33333333-3333-4333-8333-333333333301',
  ALGORITHMS_SQL: '33333333-3333-4333-8333-333333333302',
} as const;

export const STARTER_QUIZLETS: Quizlet[] = [
  {
    id: STARTER_QUIZLET_IDS.EC101,
    title: 'Microeconomics Foundations: Demand, Elasticity & Consumer Choice',
    course_code: 'EC101',
    topic: 'Demand, Supply & Price Elasticity',
    program_id: null,
    institution_id: null,
    created_at: '2026-12-01T08:00:00.000Z',
    questions_json: [
      {
        id: 'q-ec101-1',
        prompt:
          'When price rises by 10% and quantity demanded falls by 25%, demand for the good is best described as:',
        options: [
          'Price elastic (PED = -2.5)',
          'Price inelastic (PED = -0.4)',
          'Unitary elastic',
          'Perfectly inelastic',
        ],
        correct_index: 0,
        explanation:
          'PED = % change in quantity demanded / % change in price = -25% / 10% = -2.5, whose absolute value exceeds 1.',
      },
      {
        id: 'q-ec101-2',
        prompt:
          'Which factor causes a rightward shift of the entire demand curve rather than a movement along it?',
        options: [
          'A fall in the own price of the good',
          'A rise in consumer disposable income for a normal good',
          'A supplier tax rebate',
          'A short-term fall in raw material prices',
        ],
        correct_index: 1,
        explanation:
          'Non-price determinants such as income, tastes, and prices of related goods shift the entire demand curve.',
      },
      {
        id: 'q-ec101-3',
        prompt:
          'At consumer equilibrium with two goods X and Y, the utility-maximizing rule states that:',
        options: [
          'MUx = MUy',
          'MUx / Px = MUy / Py',
          'Px = Py',
          'Total utility equals zero',
        ],
        correct_index: 1,
        explanation:
          'A rational consumer equates marginal utility per kwacha spent across goods: MUx/Px = MUy/Py.',
      },
      {
        id: 'q-ec101-4',
        prompt:
          'If two goods have a cross-price elasticity of demand (XED) of +1.4, they are:',
        options: ['Complements', 'Substitutes', 'Inferior goods', 'Giffen goods'],
        correct_index: 1,
        explanation:
          'Positive XED indicates that a price increase in good B raises demand for good A, meaning they are substitutes.',
      },
      {
        id: 'q-ec101-5',
        prompt: 'In the short run, the law of diminishing marginal returns begins when:',
        options: [
          'Total output becomes negative',
          'Marginal product of the variable input starts falling',
          'Fixed costs exceed variable costs',
          'Average total cost reaches zero',
        ],
        correct_index: 1,
        explanation:
          'Diminishing marginal returns occurs when adding successive units of a variable factor to fixed capital yields smaller increments to total output.',
      },
    ],
  },
  {
    id: STARTER_QUIZLET_IDS.CS110,
    title: 'Algorithms, Complexity & Core Data Structures Drill',
    course_code: 'CS110',
    topic: 'Big-O Notation, Stacks, Queues & Trees',
    program_id: null,
    institution_id: null,
    created_at: '2026-12-01T08:00:00.000Z',
    questions_json: [
      {
        id: 'q-cs110-1',
        prompt:
          'What is the worst-case time complexity of binary search on a sorted array of n elements?',
        options: ['O(1)', 'O(log n)', 'O(n)', 'O(n log n)'],
        correct_index: 1,
        explanation:
          'Binary search halves the remaining search interval on every comparison, taking O(log n) steps.',
      },
      {
        id: 'q-cs110-2',
        prompt: 'Which data structure strictly enforces Last-In, First-Out (LIFO) ordering?',
        options: ['Queue', 'Stack', 'Hash Table', 'Min-Heap'],
        correct_index: 1,
        explanation:
          'A stack pushes and pops elements from the top, making the most recently inserted element the first removed.',
      },
      {
        id: 'q-cs110-3',
        prompt:
          'Which traversal of a Binary Search Tree visits nodes in ascending sorted order?',
        options: ['Pre-order', 'In-order', 'Post-order', 'Level-order'],
        correct_index: 1,
        explanation:
          'In-order traversal visits Left subtree, Root, then Right subtree, producing sorted keys in a BST.',
      },
      {
        id: 'q-cs110-4',
        prompt: 'Why is a hash table expected lookup O(1) while worst-case lookup is O(n)?',
        options: [
          'Sorting overhead',
          'Hash collisions chaining all keys into one bucket',
          'Recursive stack overflow',
          'Disk paging',
        ],
        correct_index: 1,
        explanation:
          'If a poor hash function maps all keys to the same bucket, lookup degrades to a linear scan of n items.',
      },
      {
        id: 'q-cs110-5',
        prompt: 'Which sorting algorithm guarantees O(n log n) worst-case time and is stable?',
        options: ['Quick Sort', 'Merge Sort', 'Selection Sort', 'Bubble Sort'],
        correct_index: 1,
        explanation:
          'Merge Sort always splits and merges in O(n log n) time and preserves the relative order of equal keys.',
      },
    ],
  },
  {
    id: STARTER_QUIZLET_IDS.LA101,
    title: 'Constitutional Law & Separation of Powers Essentials',
    course_code: 'LA101',
    topic: 'Constitutionalism, Judicial Review & Fundamental Rights',
    program_id: null,
    institution_id: null,
    created_at: '2026-12-01T08:00:00.000Z',
    questions_json: [
      {
        id: 'q-la101-1',
        prompt:
          'Under constitutional supremacy in Zambia, any ordinary statute inconsistent with the Constitution is:',
        options: [
          'Valid until Parliament amends the Constitution',
          'Void to the extent of the inconsistency',
          'Enforceable only by statutory instrument',
          'Suspended for 90 days',
        ],
        correct_index: 1,
        explanation:
          'Article 1 of the Constitution establishes constitutional supremacy: inconsistent laws are void to the extent of their inconsistency.',
      },
      {
        id: 'q-la101-2',
        prompt:
          'Which constitutional doctrine prevents one arm of government from usurping the core functions of another?',
        options: [
          'Parliamentary sovereignty',
          'Separation of powers',
          'Stare decisis',
          'Ultra vires',
        ],
        correct_index: 1,
        explanation:
          'Separation of powers allocates legislative, executive, and judicial functions among distinct organs with checks and balances.',
      },
      {
        id: 'q-la101-3',
        prompt:
          'In administrative law, acting beyond powers conferred by an enabling Act is known as:',
        options: ['Res judicata', 'Ultra vires', 'Obiter dictum', 'Ratio decidendi'],
        correct_index: 1,
        explanation:
          'Ultra vires means beyond legal authority; courts quash public decisions taken outside statutory jurisdiction.',
      },
      {
        id: 'q-la101-4',
        prompt:
          'The principle of natural justice requiring a decision-maker to hear both sides is:',
        options: [
          'Nemo judex in causa sua',
          'Audi alteram partem',
          'Pacta sunt servanda',
          'Volenti non fit injuria',
        ],
        correct_index: 1,
        explanation:
          'Audi alteram partem means hear the other side, ensuring fair notice and an opportunity to respond.',
      },
      {
        id: 'q-la101-5',
        prompt:
          'Which Zambian court has original and final jurisdiction over presidential election petitions and constitutional interpretation?',
        options: [
          'High Court',
          'Court of Appeal',
          'Constitutional Court',
          'Subordinate Court',
        ],
        correct_index: 2,
        explanation:
          'The Constitutional Court exercises original and final jurisdiction over constitutional interpretation and presidential petitions.',
      },
    ],
  },
];

export const STARTER_PRACTICE_EXAMS: PracticeExam[] = [
  {
    id: STARTER_PRACTICE_EXAM_IDS.EC201,
    title: 'Macroeconomics & Zambian Monetary Policy Mock Paper',
    course_code: 'EC201',
    academic_year: 2026,
    duration_mins: 30,
    difficulty: 'medium',
    program_id: null,
    institution_id: null,
    created_at: '2026-12-01T08:00:00.000Z',
    questions_json: [
      {
        id: 'ex-ec201-1',
        type: 'mcq',
        prompt:
          'When the Bank of Zambia raises the Monetary Policy Rate (MPR) to curb inflation, the immediate intended effect is to:',
        options: [
          'Reduce commercial bank lending rates and expand credit',
          'Increase borrowing costs and cool aggregate demand',
          'Fix exchange rates permanently',
          'Eliminate fiscal deficits',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer:
          'Higher MPR raises market interest rates, discouraging excessive credit growth and aggregate demand.',
      },
      {
        id: 'ex-ec201-2',
        type: 'mcq',
        prompt:
          'Which component is excluded when converting Gross Domestic Product (GDP) from nominal to real terms?',
        options: [
          'Physical output volume',
          'Changes in the general price level (inflation)',
          'Export quantities',
          'Government consumption volume',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer:
          'Real GDP removes price-level inflation using constant base-year prices.',
      },
      {
        id: 'ex-ec201-3',
        type: 'mcq',
        prompt:
          'Raising commercial banks’ statutory reserve ratio primarily affects the economy by:',
        options: [
          'Increasing the money multiplier',
          'Reducing excess liquidity available for lending',
          'Lowering import tariffs automatically',
          'Raising personal income tax rates',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer:
          'Higher reserve requirements lock up bank deposits, shrinking credit creation and liquidity.',
      },
      {
        id: 'ex-ec201-4',
        type: 'mcq',
        prompt:
          'Which indicator captures changes in the cost of a fixed basket of goods and services bought by households?',
        options: [
          'Producer Price Index (PPI)',
          'Consumer Price Index (CPI)',
          'Balance of Payments surplus',
          'Capital adequacy ratio',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'CPI measures household consumer price inflation using a representative basket.',
      },
      {
        id: 'ex-ec201-5',
        type: 'mcq',
        prompt:
          'An unexpected drought that reduces maize yields and pushes up food prices illustrates:',
        options: [
          'Demand-pull inflation',
          'Cost-push (supply-shock) inflation',
          'Liquidity trap deflation',
          'Frictional unemployment',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'Negative agricultural supply shocks shift SRAS left, raising price levels while lowering output.',
      },
      {
        id: 'ex-ec201-6',
        type: 'mcq',
        prompt:
          'In the expenditure approach (Y = C + I + G + NX), copper exports shipped from Zambia are recorded in:',
        options: [
          'Consumption (C)',
          'Government spending (G)',
          'Net exports (NX)',
          'Private inventory adjustment only',
        ],
        correct_index: 2,
        max_marks: 1,
        rubric_or_answer: 'Exports enter GDP positively inside net exports (NX = X − M).',
      },
      {
        id: 'ex-ec201-7',
        type: 'mcq',
        prompt:
          'If a government persistently finances fiscal deficits by selling treasury bills to domestic banks, a key risk is:',
        options: [
          'Crowding out private-sector credit',
          'Zero sovereign borrowing costs',
          'Automatic current-account surpluses',
          'Eliminating exchange-rate volatility',
        ],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'Heavy domestic sovereign borrowing absorbs bank liquidity and pushes up yields, crowding out private borrowers.',
      },
      {
        id: 'ex-ec201-8',
        type: 'mcq',
        prompt:
          'When copper world prices fall sharply for an export-dependent economy, the primary near-term pressure is on:',
        options: [
          'Foreign exchange inflows and the local currency',
          'Domestic agricultural land fertility',
          'Population growth rates',
          'Fixed capital depreciation rules',
        ],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'Lower export earnings reduce FX supply, pressuring the exchange rate and fiscal mineral revenues.',
      },
      {
        id: 'ex-ec201-9',
        type: 'mcq',
        prompt:
          'The fiscal multiplier tends to be smaller when:',
        options: [
          'Households spend almost all extra income domestically',
          'A high share of extra income leaks into imports and savings',
          'The economy has substantial idle capacity',
          'Tax rates are zero',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'High marginal propensities to save, pay tax, or import dampen the spending multiplier.',
      },
      {
        id: 'ex-ec201-10',
        type: 'mcq',
        prompt:
          'Which statement best distinguishes the current account from the financial account in the Balance of Payments?',
        options: [
          'The current account records trade in goods, services, income, and transfers; the financial account tracks asset and capital flows.',
          'The current account records only central bank gold reserves.',
          'Both accounts record identical transactions in different currencies.',
          'The financial account measures domestic CPI inflation.',
        ],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'Current account captures real flows and income transfers; financial account records cross-border investment flows.',
      },
      {
        id: 'ex-ec201-11',
        type: 'short_answer',
        prompt:
          'Case Study — Inflation Dynamics & Supply Shocks: Between Q1 and Q4, Zambia experienced a 14% Kwacha depreciation alongside drought-related energy deficits that raised milling and transport costs. Simultaneously, credit to private construction grew by 19%.\n(a) Distinguish clearly between cost-push inflation and demand-pull inflation, classifying each driver in the scenario accurately. [4 marks]\n(b) Trace how both shocks interact using AD–AS reasoning to affect headline inflation and real GDP growth over the next 12 months. [5 marks]\n(c) Evaluate two coordinated monetary and supply-side policy measures the authorities can use to lower inflation without triggering a deep recession. [5 marks]',
        options: [],
        correct_index: null,
        max_marks: 14,
        rubric_or_answer:
          'Total 14 marks: (a) [4m] Demand-pull = excess aggregate demand (19% credit expansion); Cost-push = rising production/import costs (14% FX depreciation + power/food shocks). (b) [5m] SRAS shifts left (higher P, lower Y) while AD shifts right (higher P, higher Y), creating upward price pressure and stagflationary risk. (c) [5m] Measured MPR tightening/liquidity management anchored to inflation expectations paired with energy diversification, agricultural input logistics, and FX transparency.',
      },
      {
        id: 'ex-ec201-12',
        type: 'short_answer',
        prompt:
          'Applied Policy Brief — Exchange Rate Depreciation & Sovereign Debt: An economy earns 68% of its export revenue from copper while holding 55% of public debt denominated in US dollars. Assume annual USD debt service stands at USD 1.1 billion and the exchange rate shifts from ZMW 24/USD to ZMW 28/USD.\n(a) Calculate the local-currency (ZMW) increase in annual external debt service resulting solely from the depreciation. Show all steps clearly. [4 marks]\n(b) Explain two transmission channels through which persistent depreciation feeds into domestic consumer inflation and household purchasing power. [4 marks]\n(c) Discuss why relying solely on central bank FX reserve sales is unsustainable long term, and outline two structural policies that stabilize the balance of payments. [5 marks]',
        options: [],
        correct_index: null,
        max_marks: 13,
        rubric_or_answer:
          'Total 13 marks: (a) [4m] Old = 1.1B × 24 = ZMW 26.4B; New = 1.1B × 28 = ZMW 30.8B; Increase = ZMW 4.4B (+16.7%). (b) [4m] Direct pass-through on imported fuel/medicine/capital inputs and second-round transport/wage price adjustments eroding real wages. (c) [5m] Reserves are finite and deplete market confidence; structural measures include export diversification (agro-processing/services), domestic revenue mobilization, value addition, and fiscal consolidation.',
      },
      {
        id: 'ex-ec201-13',
        type: 'short_answer',
        prompt:
          'Fiscal Strategy — Jobs vs. Debt Sustainability: The Ministry of Finance faces strong public pressure to boost youth employment while maintaining primary fiscal balance targets under a medium-term debt restructuring plan.\n(a) Explain the trade-off between expansionary fiscal stimulus, domestic borrowing yields, and crowding out of private enterprises. [4 marks]\n(b) Evaluate two targeted fiscal instruments (e.g., SME credit guarantees, vocational/agri-value-chain incentives, or reallocating recurrent subsidies into productive capital) using cost-effectiveness and multiplier criteria. [5 marks]\n(c) Propose three measurable fiscal monitoring benchmarks to ensure employment programs remain debt-sustainable over a 3-year horizon. [4 marks]',
        options: [],
        correct_index: null,
        max_marks: 13,
        rubric_or_answer:
          'Total 13 marks: (a) [4m] Deficit spending raises T-bill/bond demand, pushing yields up and reducing credit access for private firms. (b) [5m] High-multiplier, well-targeted investments and reallocation outperform untargeted recurrent spending on job yield per ZMW. (c) [4m] Primary balance ratio, debt-service-to-revenue ratio, execution/cost-per-job placed, and tax-revenue-to-GDP growth.',
      },
    ],
  },
  {
    id: STARTER_PRACTICE_EXAM_IDS.CS210,
    title: 'Database Systems & Web Architecture Practice Exam',
    course_code: 'CS210',
    academic_year: 2026,
    duration_mins: 30,
    difficulty: 'medium',
    program_id: null,
    institution_id: null,
    created_at: '2026-12-01T08:00:00.000Z',
    questions_json: [
      {
        id: 'ex-cs210-1',
        type: 'mcq',
        prompt:
          'Which normal form removes transitive functional dependencies between non-key attributes?',
        options: [
          'First Normal Form (1NF)',
          'Second Normal Form (2NF)',
          'Third Normal Form (3NF)',
          'Unnormalized Form',
        ],
        correct_index: 2,
        max_marks: 1,
        rubric_or_answer:
          '3NF requires 2NF plus no non-key attribute transitively dependent on the primary key.',
      },
      {
        id: 'ex-cs210-2',
        type: 'mcq',
        prompt: 'What does Row-Level Security (RLS) in PostgreSQL enforce?',
        options: [
          'Faster disk compression',
          'Per-row access policies evaluated against the authenticated user context',
          'Automatic JSON validation',
          'Zero-downtime backups',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer:
          'RLS restricts which table rows a query can read or modify using user identity policies such as auth.uid().',
      },
      {
        id: 'ex-cs210-3',
        type: 'mcq',
        prompt: 'Which SQL constraint guarantees a payment reference cannot be recorded twice?',
        options: ['DEFAULT', 'UNIQUE', 'LIKE', 'ORDER BY'],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'UNIQUE enforces column uniqueness to support idempotent payment processing.',
      },
      {
        id: 'ex-cs210-4',
        type: 'mcq',
        prompt: 'Which HTTP status code should an API return when an authenticated user lacks permission for a paid resource?',
        options: ['200 OK', '302 Found', '403 Forbidden', '404 Not Found'],
        correct_index: 2,
        max_marks: 1,
        rubric_or_answer: '403 Forbidden signals authenticated access denied due to missing entitlement.',
      },
      {
        id: 'ex-cs210-5',
        type: 'mcq',
        prompt: 'In relational design, a many-to-many relationship between Students and ShortCourses is resolved by:',
        options: [
          'Storing comma-separated course IDs in a text column',
          'Creating a junction table (e.g., enrollments) with foreign keys to both tables',
          'Duplicating the Students table once per course',
          'Removing primary keys',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'A junction/associative table cleanly models M:N relationships with composite/unique constraints.',
      },
      {
        id: 'ex-cs210-6',
        type: 'mcq',
        prompt: 'Which PostgreSQL index structure is used by default for equality and range lookups?',
        options: ['B-tree', 'Heap scan', 'Sequential filter', 'Full table lock'],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'B-tree indexes accelerate equality (=) and ordered range (<, >, BETWEEN) predicates.',
      },
      {
        id: 'ex-cs210-7',
        type: 'mcq',
        prompt: 'Why should SQL queries use parameterized placeholders instead of string concatenation?',
        options: [
          'To skip query parsing completely',
          'To prevent SQL injection attacks and handle escaping safely',
          'To disable transactions',
          'To bypass foreign key checks',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'Parameterized statements separate executable SQL syntax from untrusted user input data.',
      },
      {
        id: 'ex-cs210-8',
        type: 'mcq',
        prompt: 'Which header best prevents browsers from caching a private paid PDF download on shared devices?',
        options: [
          'Cache-Control: public, max-age=31536000',
          'Cache-Control: private, no-store',
          'Access-Control-Allow-Origin: *',
          'Content-Type: text/html',
        ],
        correct_index: 1,
        max_marks: 1,
        rubric_or_answer: 'private, no-store instructs browsers and intermediaries not to persist sensitive payloads.',
      },
      {
        id: 'ex-cs210-9',
        type: 'mcq',
        prompt: 'In transaction isolation, a "lost update" occurs when:',
        options: [
          'Two concurrent transactions read the same balance and overwrite each other’s changes',
          'A database backup runs nightly',
          'An index is rebuilt during low traffic',
          'A query uses SELECT COUNT(*)',
        ],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'Concurrent unsynchronized read-modify-write sequences overwrite committed changes.',
      },
      {
        id: 'ex-cs210-10',
        type: 'mcq',
        prompt: 'Which principle requires an API endpoint verifying a mobile-money webhook to succeed safely if called twice?',
        options: ['Idempotency', 'Polymorphism', 'Recursion', 'Minification'],
        correct_index: 0,
        max_marks: 1,
        rubric_or_answer: 'Idempotent handlers produce the same state on duplicate retries, preventing double credit.',
      },
      {
        id: 'ex-cs210-11',
        type: 'short_answer',
        prompt:
          'Case Study — Mobile-Money Transactions & ACID Guarantees: A Zambian e-learning platform processes ZMW 120 course enrollments via mobile money. During peak release hours, a network drop occurred immediately after debiting a student’s wallet but before inserting the enrollment row.\n(a) Explain each of the four ACID properties and illustrate how each protects this payment-to-enrollment workflow. [4 marks]\n(b) Trace how a database transaction using BEGIN, atomic balance/payment update, unique reference constraint, and COMMIT/ROLLBACK prevents inconsistent state and double-charging. [5 marks]\n(c) Recommend a retry-safe idempotency design for incoming payment webhooks, explaining how duplicate callbacks are handled safely. [5 marks]',
        options: [],
        correct_index: null,
        max_marks: 14,
        rubric_or_answer:
          'Total 14 marks: (a) [4m] Atomicity (all-or-nothing), Consistency (invariants/FKs hold), Isolation (no double-spend/dirty reads), Durability (committed enrollment survives crashes). (b) [5m] Atomic transaction rolls back debit/status if enrollment insert fails; UNIQUE(payment_reference) blocks duplicates. (c) [5m] Store webhook event/reference IDs with UNIQUE lock, check terminal status before crediting, return HTTP 200 idempotently on replays.',
      },
      {
        id: 'ex-cs210-12',
        type: 'short_answer',
        prompt:
          'Security Architecture — Server-Side Secrets & Paid Content Paywalls: A startup initially shipped its privileged database service key inside the React frontend bundle and used a client-side boolean flag to hide the "Download Workbook PDF" button for unpaid users.\n(a) Explain two critical vulnerabilities created by placing privileged admin keys inside browser JavaScript bundles. [4 marks]\n(b) Trace how an unpaid user could bypass the frontend-only PDF button lock and detail the exact HTTP status codes and checks a hardened backend download route must perform. [5 marks]\n(c) Propose a defense-in-depth deployment checklist covering environment variables, RLS policies, response headers, and audit logging. [4 marks]',
        options: [],
        correct_index: null,
        max_marks: 13,
        rubric_or_answer:
          'Total 13 marks: (a) [4m] Browser bundles are publicly readable; attackers extract service key to bypass RLS, exfiltrate user tables, or forge payments. (b) [5m] Calling the download URL directly bypasses disabled UI; server must validate bearer token (401), verify course-scoped enrollment excluding general subscriptions (403), validate courseId pattern (400), and stream PDF bytes with nosniff + no-store. (c) [4m] Server-only secrets in process.env, least-privilege RLS, private/no-store headers, and structured access logs.',
      },
      {
        id: 'ex-cs210-13',
        type: 'short_answer',
        prompt:
          'Schema Design & Normalization — Short-Course Enrollment Platform: You are designing the relational PostgreSQL schema for a multi-unit short-course platform supporting user profiles, paid course enrollments, unit workbook downloads, and payment verification references.\n(a) Propose a normalized 3NF schema listing at least 4 tables with primary keys, foreign keys, and key constraints (e.g., UNIQUE/CHECK). [5 marks]\n(b) Explain two anomalies (update, insertion, or deletion) that would occur if enrollments, payments, and course metadata were stored in one denormalized table. [4 marks]\n(c) Specify two targeted indexes to accelerate checking whether a student has active paid access to a given courseId and justify your column order. [4 marks]',
        options: [],
        correct_index: null,
        max_marks: 13,
        rubric_or_answer:
          'Total 13 marks: (a) [5m] profiles(id PK), short_courses(id PK, price_zmw CHECK > 0), payments(id PK, user_id FK, course_id FK, payment_reference UNIQUE, status), short_course_enrollments(id PK, user_id FK, course_id FK, status, UNIQUE(user_id, course_id)). (b) [4m] Update anomaly (editing course price across many rows), deletion anomaly (removing last student loses course details), insertion anomaly (cannot add course before first payment). (c) [4m] Composite index on short_course_enrollments(user_id, course_id) matching equality lookup and unique enforcement, plus payments(payment_reference) / (user_id, course_id, status).',
      },
    ],
  },
];

interface StarterUnitSpec {
  id: string;
  title: string;
  week: number;
  content: string;
  keyTakeaways: string;
  quizPrompt: string;
  quizRubric: string;
  workedExample: SlideWorkedExample;
  comparisonTable: SlideComparisonTable;
  checklist: string[];
  pitfallNote: string;
}

function buildStarterUnit(
  courseTitle: string,
  unit: StarterUnitSpec,
  unitIndex: number,
  totalUnits: number
) {
  const objectives = [
    `Define the core identity, mechanism, and scope of ${unit.title}.`,
    `Execute the worked calculation or technical trace accurately under timed exam conditions.`,
    `Spot common conceptual traps and verify assumptions with the unit checklist.`,
  ];
  const prerequisites =
    unitIndex === 0
      ? [
          `Introductory familiarity with ${courseTitle} terms and symbols.`,
          'Download the formatted PDF workbook to complete exercises offline.',
        ]
      : [
          `Completion of Unit ${unitIndex} worked examples and self-check prompt.`,
          'Working notes from earlier units in your course workbook.',
        ];

  const slides: ShortCourseSlide[] = [
    {
      id: `${unit.id}-s1`,
      title: 'Objectives & Unit Roadmap',
      sectionType: 'objectives',
      body: [
        `Welcome to Unit ${unitIndex + 1} of ${totalUnits} (Week ${unit.week}) of ${courseTitle}: "${unit.title}". Rather than skimming a two-minute briefing, this unit builds full examination and workplace command through structured core concepts, a numerical or technical worked example, a side-by-side reference comparison table, edge-case diagnostics, an interactive verification checklist, and an applied self-check exercise.`,
        `Why This Unit Matters: In rigorous assessments and real analytical work—whether interpreting Zambian macroeconomic policy briefings, defending technical designs, or auditing production queries—examiners look past surface memorization. They reward candidates who state clear assumptions, execute reproducible steps, catch boundary traps, and justify trade-offs concisely.`,
        `How to Work Through This Unit: Treat each slide as a focused 4–6 minute study block. Attempt worked calculations on scratch paper before checking the final solution line, tick off checklist gates honestly, and write your own answer to each Self-Check Question before revealing the grading rubric.`,
      ].join('\n\n'),
      keyPoints: [
        ...objectives,
        'Take active scratch notes and verify every intermediate step rather than skimming.',
      ],
      commonPitfalls: [
        'Skimming slide headers passively without working through intermediate steps independently.',
        'Jumping directly into practice questions before confirming definitions and prerequisites.',
      ],
      speakerNotes: `Introduce how "${unit.title}" connects directly to both conceptual and high-mark structured questions in ${courseTitle}. Encourage learners to inspect the prerequisite checklist before advancing and remind them that deep recall comes from working through examples cold without peeking at answers.`,
      checklist: [
        `Reviewed all learning objectives for Unit ${unit.week}: ${unit.title}`,
        prerequisites[0],
        'Set aside focus time with scratch paper or the enrolled PDF workbook',
        'Ready to attempt worked examples and self-check prompts independently',
      ],
      practicePrompt: {
        prompt: `In 2–3 sentences, explain what core skill "${unit.title}" builds and identify one type of exam question where you expect to apply it.`,
        hint: objectives[0],
        rubric: 'Clear identification of the core mechanism plus one realistic exam or applied scenario.',
      },
    },
    {
      id: `${unit.id}-s2`,
      title: 'Core Concepts & Key Distinctions',
      sectionType: 'concepts',
      body: [
        unit.content,
        `Deep-Dive Context: Every formula, rule, or architectural distinction in "${unit.title}" exists to protect accuracy when real-world conditions get messy. Whenever you encounter a multi-part examination scenario, pause to separate definitions, structural mechanisms, and boundary exclusions before performing calculations or writing SQL/policy prose.`,
        `Regional & Practical Framing: Think about how these distinctions behave in everyday Zambian and Southern African contexts—for instance comparing nominal vs real growth during high-inflation periods, tracing mobile-money consistency under network timeouts, or guarding relational reports against double counting across branches. Examiners consistently award top-band credit when students link crisp theoretical rules to concrete real-world mechanisms.`,
        `Study every row of the comparison table below to lock down the exact boundary distinctions before moving to the worked trace.`,
      ].join('\n\n'),
      keyPoints: [
        unit.keyTakeaways,
        'State definitions and formulas explicitly before substituting numbers or writing queries.',
        'Contrast adjacent concepts side by side to eliminate mix-ups under exam pressure.',
        'Note exclusions, lags, and assumptions directly alongside every rule.',
      ],
      commonPitfalls: [
        unit.pitfallNote,
        'Confusing closely related definitions or mixing base units inside the same expression.',
      ],
      speakerNotes: `Pause on every bolded term, identity, or comparison row. Ask learners to close their notes briefly and restate each distinction in plain English using a local or practical example. Emphasize that crisp opening definitions set up strong method marks in long-form essay questions.`,
      comparisonTable: unit.comparisonTable,
      practicePrompt: {
        prompt: `Choose two rows from the comparison table above and explain in 3–4 sentences why mixing them up would change an analytical conclusion or cost marks in an exam.`,
        hint: unit.keyTakeaways,
        rubric: 'Accurate contrast of both items plus clear impact of confusing them.',
      },
    },
    {
      id: `${unit.id}-s3`,
      title: 'Step-by-Step Worked Example',
      sectionType: 'worked_example',
      body: [
        `Core Concept Breakdown: Study this complete worked walkthrough closely before attempting the practice prompt. Strong problem solvers never leap straight from raw numbers to a final answer—they write down the governing identity or rule, substitute labeled values step by step, verify units and signs at every transition, and conclude with a concise sanity check.`,
        `How to Study Worked Traces Effectively: Cover the Solution / Check box first and work through each numbered step independently on paper. Comparing your intermediate sub-totals reveals exactly where assumptions diverge, whereas reading the printed solution passively creates false confidence that evaporates during a timed exam.`,
        `Partial-Mark Protection Strategy: In heavy university-style exams carrying 10–15 marks per structured question, clean step-by-step working ensures you earn credit for sound method and logical structure even if a minor arithmetic slip occurs on the final line.`,
      ].join('\n\n'),
      keyPoints: [
        'Write down the base formula, identity, or query pattern before substituting values.',
        'Show every intermediate calculation clearly so method marks are protected.',
        'Confirm units, currency labels, signs, and edge conditions on the final line.',
        'Check whether the magnitude of your answer makes intuitive practical sense.',
      ],
      commonPitfalls: [
        'Omitting units, currency tags, or sign conventions when computing intermediate steps.',
        'Rounding too early inside multi-step problems, causing drift in the final answer.',
        unit.pitfallNote,
      ],
      speakerNotes: `Walk through each numbered step sequentially and pause deliberately before revealing the Solution / Check line. Ask learners what single assumption in the problem statement, if altered slightly, would flip or significantly shift the final result.`,
      workedExample: unit.workedExample,
      practicePrompt: {
        prompt: `Rework "${unit.workedExample.title}" by slightly changing one core input (e.g., increasing a value by 20% or changing a condition) and trace how the final result shifts.`,
        hint: 'Follow the exact same numbered step sequence and label every unit.',
        rubric: 'Consistent step sequence, accurate revised figure, and brief explanation of the directional change.',
      },
    },
    {
      id: `${unit.id}-s4`,
      title: 'Common Pitfalls & Edge-Case Diagnostics',
      sectionType: 'edge_cases',
      body: [
        `Core Concept Breakdown: Most avoidable exam deductions and real-world analytical failures inside "${unit.title}" happen at boundary conditions rather than standard textbook averages. Pay special attention to this recurring failure trap: ${unit.pitfallNote}`,
        `Why Smart Students Fall Into This Trap: Under strict countdown timers, the brain looks for familiar surface keywords and runs memorized shortcuts without checking whether boundary conditions still hold. That is how double counting slips into GDP questions, right-table filters silently break LEFT JOIN queries, or nominal rates get subtracted from real growth rates.`,
        `Diagnostic Habit to Build: Before moving past any answer, ask three fast questions: (1) What item could be double-counted or wrongly excluded here? (2) What happens if an input is zero, NULL, missing, or negative? (3) Are all rates, prices, and units measured on the same consistent basis?`,
      ].join('\n\n'),
      keyPoints: [
        unit.pitfallNote,
        'Double-check excluded items, boundary inputs, and sign conventions before finalizing.',
        'Never leave unstated assumptions buried inside multi-step exam responses.',
        'Use a quick 10-second sanity check after every calculation or query block.',
      ],
      commonPitfalls: [
        unit.pitfallNote,
        'Assuming textbook ideal conditions hold when the prompt explicitly introduces a constraint or shock.',
      ],
      speakerNotes: `Walk through real marking scenarios explaining why this exact trap costs students 3–5 marks effortlessly on timed papers. Reinforce that spotting edge cases explicitly is one of the clearest signals of distinction-level mastery (75%+).`,
      practicePrompt: {
        prompt: `In 3–4 sentences, explain what goes wrong if a student or analyst ignores this trap: "${unit.pitfallNote}" Include one concrete check that prevents it.`,
        hint: unit.keyTakeaways,
        rubric: 'Accurate identification of the distortion, clear explanation of why the answer becomes wrong, and one repeatable preventive rule.',
      },
    },
    {
      id: `${unit.id}-s5`,
      title: 'Pre-Submission Verification Checklist',
      sectionType: 'checklist',
      body: [
        `Core Concept Breakdown: Run this formal quality gate whenever "${unit.title}" appears in a test, timed practice exam, or applied project. Reliable accuracy comes from repeatable verification habits rather than hoping memory catches mistakes during the final stressful minute of a paper.`,
        `How to Apply the Gate: Tick off each control item below against actual evidence in your draft—not against what you assume you wrote. If a single check fails, pause and fix the root cause upstream before recalculating dependent totals or moving to your conclusion.`,
        `Consistency Across Assessments: Combining strong conceptual knowledge with disciplined checklist verification is what consistently moves exam scripts from borderline passes into solid merit and distinction bands (75%+).`,
      ].join('\n\n'),
      keyPoints: [
        ...unit.checklist.slice(0, 3),
        'Verify every completed step against actual written evidence before submitting.',
      ],
      commonPitfalls: [
        'Ticking verification items from memory instead of checking the actual line or formula.',
        'Skipping final review altogether because too much time went into early low-mark items.',
      ],
      speakerNotes: `Encourage students to practice using this exact checklist interactively on screen and during their timed Practice Exams inside My Scholar. Note that building verification discipline pays compounding dividends across every university module.`,
      checklist: unit.checklist,
      practicePrompt: {
        prompt: `Which single item in the checklist above is easiest to forget under exam time pressure? Explain how you will remember to verify it before handing in your paper.`,
        hint: 'Write a concrete observable check triggered by finishing the question.',
        rubric: 'Identifies a specific checklist item and proposes a practical, repeatable exam-time trigger.',
      },
    },
    {
      id: `${unit.id}-s6`,
      title: 'Applied Practice Prompt & Synthesis',
      sectionType: 'exercise',
      body: [
        `Core Concept Breakdown: Consolidate Unit ${unitIndex + 1} with a focused, closed-book self-check. Retrieving concepts actively—writing a crisp definition, structured mechanism, worked step, and limiting condition without scrolling up—strengthens long-term exam recall far better than passively re-reading notes or highlighting textbook paragraphs.`,
        `Core Takeaway to Anchor Your Response: ${unit.keyTakeaways}`,
        `Applied Context & Exam Strategy: In formal university papers and professional reviews across Zambia and Southern Africa, top marks go to candidates who connect theory directly to realistic data, policy shocks, or technical constraints. Structure your answer with labeled sub-parts, define terms precisely, show intermediate steps clearly, and state at least one boundary condition where your primary conclusion could shift.`,
        `Self-Grading Protocol: Spend 8–10 minutes drafting your complete answer first on scratch paper or in your workbook. Once finished, expand the Self-Check Rubric below and grade yourself strictly. If you miss any point, return to the matching slide inside this unit and review the worked trace or pitfall note before moving forward to the next unit.`,
      ].join('\n\n'),
      keyPoints: [
        unit.keyTakeaways,
        'Draft a complete structured response before peeking at the rubric criteria.',
        'Include labeled steps, clear reasoning, and at least one limiting condition or check.',
        'Revisit any missed rubric element before moving on to the next unit.',
      ],
      commonPitfalls: [
        'Writing a single brief sentence instead of explaining the full mechanism or working steps.',
        'Reading the rubric before attempting a genuine draft from memory.',
      ],
      speakerNotes: `Give learners 8–10 minutes to answer cold without checking earlier slides, then review every rubric element line by line. Encourage them to note down one recurring weakness in their study log and verify it against later Practice Exams. Close by connecting "${unit.title}" to the next unit in ${courseTitle} and emphasizing consistent pacing.`,
      practicePrompt: {
        prompt: unit.quizPrompt,
        hint: unit.keyTakeaways,
        rubric: unit.quizRubric,
      },
    },
  ];

  const worksheetOutline = [
    `${courseTitle} - Unit ${unitIndex + 1}: ${unit.title}`,
    '',
    'Learning Objectives:',
    ...objectives.map((o, i) => `${i + 1}. ${o}`),
    '',
    'Key Takeaways:',
    unit.keyTakeaways,
    '',
    'Checklist:',
    ...unit.checklist.map((c) => `- [ ] ${c}`),
    '',
    'Practice Prompt:',
    unit.quizPrompt,
    '',
    'Rubric:',
    unit.quizRubric,
  ].join('\n');

  return {
    id: unit.id,
    title: unit.title,
    week: unit.week,
    content: unit.content,
    keyTakeaways: unit.keyTakeaways,
    quizPrompt: unit.quizPrompt,
    quizRubric: unit.quizRubric,
    learningObjectives: objectives,
    prerequisites,
    slides,
    worksheetOutline,
  };
}

const MACRO_UNITS: StarterUnitSpec[] = [
  {
    id: 'sc1-unit-1',
    title: 'Unit 1: Output, GDP & Price Deflators',
    week: 1,
    content: [
      '### Core National Income Accounting',
      '',
      'Nominal GDP values output at **current market prices**, while Real GDP values output at **constant base-year prices** so inflation does not distort real growth.',
      '',
      '- **Expenditure Identity:** Y = C + I + G + (X - M)',
      '- **GDP Deflator:** (Nominal GDP / Real GDP) x 100',
      '- Transfer payments (social cash transfers, pensions) are **excluded** from G because no current good or service is produced in return.',
    ].join('\n'),
    keyTakeaways:
      'Always distinguish nominal vs real growth before interpreting macro data; transfer payments never enter GDP directly.',
    quizPrompt:
      "Why are intermediate copper concentrates excluded when measuring Zambia's final GDP?",
    quizRubric:
      'To avoid double counting, because the value of intermediate inputs is already embedded in the final exported or manufactured product.',
    workedExample: {
      title: 'Nominal vs Real GDP & Deflator Calculation',
      problem:
        'An economy produces 100 units at ZMW 50 in Year 1 (base year) and 110 units at ZMW 60 in Year 2. Compute Nominal GDP, Real GDP, and the GDP Deflator for Year 2.',
      steps: [
        'Nominal GDP (Year 2) = 110 x ZMW 60 = ZMW 6,600.',
        'Real GDP (Year 2 at base prices) = 110 x ZMW 50 = ZMW 5,500.',
        'GDP Deflator = (6,600 / 5,500) x 100 = 120.0.',
        'Real Output Growth = (5,500 - 5,000) / 5,000 = +10.0%, while Price Inflation = +20.0%.',
      ],
      solution: 'Nominal GDP ZMW 6,600 | Real GDP ZMW 5,500 | Deflator 120.0 (+20% price rise).',
    },
    comparisonTable: {
      caption: 'Nominal GDP vs Real GDP vs CPI',
      headers: ['Measure', 'Price Basis', 'Captures Imports?', 'Primary Use'],
      rows: [
        ['Nominal GDP', 'Current prices', 'No (domestic output)', 'Debt/GDP & budget ratios'],
        ['Real GDP', 'Constant base prices', 'No (domestic output)', 'True volume growth rate'],
        ['CPI Basket', 'Fixed consumer basket', 'Yes (imported goods)', 'Household cost of living'],
      ],
    },
    checklist: [
      'Separate intermediate goods from final goods to avoid double counting',
      'Exclude pensions, grants, and cash transfers from government spending G',
      'Use constant base-year prices whenever quoting real economic growth',
      'Label base year clearly when calculating the GDP deflator',
    ],
    pitfallNote:
      'Counting raw copper concentrates AND refined copper cathodes exported in the same year double-counts GDP.',
  },
  {
    id: 'sc1-unit-2',
    title: 'Unit 2: Aggregate Demand & Multiplier Effects',
    week: 1,
    content: [
      '### How Spending Ripples Through the Economy',
      '',
      'An autonomous rise in government infrastructure spending or investment raises total income by more than the initial kwacha injection because recipients re-spend part of their income.',
      '',
      '- **Keynesian Multiplier:** k = 1 / (1 - MPC(1 - t) + MPM)',
      '- Higher **marginal propensity to import (MPM)** leaks demand abroad and shrinks the domestic multiplier.',
      '- In exam problems, explicitly list each leakage: savings, taxes, and imports.',
    ].join('\n'),
    keyTakeaways:
      'High import dependence weakens fiscal multipliers; always subtract taxes and imports when computing open-economy multipliers.',
    quizPrompt:
      'If MPC = 0.75 in a closed no-tax economy, what is the spending multiplier?',
    quizRubric:
      'k = 1 / (1 - 0.75) = 4. A ZMW 10m injection expands income by ZMW 40m.',
    workedExample: {
      title: 'Open-Economy Fiscal Multiplier',
      problem:
        'Suppose MPC = 0.80, proportional tax rate t = 0.20, and MPM = 0.14. Compute the change in equilibrium GDP from a ZMW 50m road project.',
      steps: [
        'Calculate MPC(1 - t) = 0.80 x (1 - 0.20) = 0.64.',
        'Compute denominator: 1 - 0.64 + 0.14 = 0.50.',
        'Compute multiplier k = 1 / 0.50 = 2.0.',
        'Change in GDP = 2.0 x ZMW 50m = ZMW 100m.',
      ],
      solution: 'k = 2.0; equilibrium GDP increases by ZMW 100m (half the closed-economy size).',
    },
    comparisonTable: {
      caption: 'Multiplier Size Across Economy Assumptions',
      headers: ['Economy Type', 'Leakages Included', 'Relative k Size'],
      rows: [
        ['Closed, no taxes', 'Savings only (MPS)', 'Largest (e.g., 4.0)'],
        ['Closed, with income tax', 'Savings + Taxes', 'Moderate (e.g., 2.8)'],
        ['Open, with tax & imports', 'Savings + Taxes + Imports', 'Smallest (e.g., 2.0)'],
      ],
    },
    checklist: [
      'Confirm whether the prompt assumes a closed or open economy',
      'Include tax rate t inside MPC(1 - t) when taxes are proportional',
      'Add MPM positively in the denominator as an external leakage',
      'State both the multiplier k and total change in GDP Delta Y',
    ],
    pitfallNote:
      'Subtracting MPM instead of adding it in the denominator artificially inflates the open-economy multiplier.',
  },
  {
    id: 'sc1-unit-3',
    title: 'Unit 3: Money Supply & Bank of Zambia Tools',
    week: 2,
    content: [
      '### Monetary Policy Transmission',
      '',
      'The **Bank of Zambia (BoZ)** anchors inflation through the **Monetary Policy Rate (MPR)**, open-market operations, and statutory reserve ratios.',
      '',
      '1. Raising MPR increases interbank overnight rates.',
      '2. Commercial banks tighten lending rates and credit growth slows.',
      '3. Higher local yields attract portfolio inflows and stabilize the Kwacha, dampening imported inflation.',
    ].join('\n'),
    keyTakeaways:
      'Trace the full transmission chain from MPR -> interbank rate -> credit & exchange rate -> CPI inflation.',
    quizPrompt:
      'Trace two channels through which a higher BoZ policy rate reduces CPI inflation.',
    quizRubric:
      '(1) Interest-rate channel reduces borrowing and aggregate demand; (2) Exchange-rate channel supports the Kwacha and lowers import costs.',
    workedExample: {
      title: 'Money Multiplier & Reserve Requirement Change',
      problem:
        'Commercial banks hold ZMW 200m in excess deposits. If the statutory reserve ratio rises from 10% to 20% (no cash leakage), how does maximum credit creation change?',
      steps: [
        'At 10% reserve ratio: money multiplier m = 1 / 0.10 = 10.0.',
        'At 20% reserve ratio: money multiplier m = 1 / 0.20 = 5.0.',
        'Initial maximum expansion: 10 x 200m = ZMW 2,000m.',
        'New maximum expansion: 5 x 200m = ZMW 1,000m (credit shrinks by half).',
      ],
      solution: 'Doubling the reserve ratio cuts the simple money multiplier from 10 to 5.',
    },
    comparisonTable: {
      caption: 'Key Monetary Policy Instruments',
      headers: ['Tool', 'Tightening Action', 'Immediate Effect'],
      rows: [
        ['Policy Rate (MPR)', 'Increase rate', 'Raises interbank & lending rates'],
        ['Open Market Ops', 'Sell T-bills/bonds', 'Withdraws bank liquidity'],
        ['Reserve Ratio', 'Increase required %', 'Lowers money multiplier'],
      ],
    },
    checklist: [
      'Name the central bank tool clearly before tracing effects',
      'Trace both interest-rate (demand) and exchange-rate (import price) channels',
      'Note transmission lags (typically 2–4 quarters) in policy evaluation',
      'Check whether excess bank liquidity weakens reserve-ratio changes',
    ],
    pitfallNote:
      'Jumping straight from "MPR increases" to "inflation falls" without tracing intermediate credit and FX channels forfeits mechanism marks.',
  },
  {
    id: 'sc1-unit-4',
    title: 'Unit 4: Fiscal Deficits & Debt Sustainability',
    week: 2,
    content: [
      '### Primary Balance vs Overall Balance',
      '',
      '- **Primary Deficit** = Non-interest spending minus revenue.',
      '- **Overall Deficit** = Primary deficit plus interest payments on public debt.',
      '- When real interest rate **r** exceeds real GDP growth **g** (r > g), the debt-to-GDP ratio rises automatically unless the government runs a primary surplus.',
    ].join('\n'),
    keyTakeaways:
      'Quote the r vs g debt dynamic formula in upper-year macro essays to score distinction marks.',
    quizPrompt:
      'What fiscal condition must hold for debt-to-GDP to stabilize if r > g?',
    quizRubric:
      'The government must run a sufficiently large primary budget surplus to offset the r - g snowball effect.',
    workedExample: {
      title: 'Debt-to-GDP Dynamic Check (r vs g)',
      problem:
        'A country starts with Debt/GDP = 60%, real interest rate r = 8%, and real GDP growth g = 4%. Compute the minimum primary surplus (% of GDP) needed to stabilize debt.',
      steps: [
        'Use stabilizing rule: pb = ((r - g) / (1 + g)) x d (or approx (r - g) x d).',
        'Calculate interest-growth spread: r - g = 0.08 - 0.04 = 0.04.',
        'Approximate required primary surplus: 0.04 x 60% = 2.4% of GDP.',
        'Exact check: (0.04 / 1.04) x 60% = 2.31% of GDP.',
      ],
      solution: 'Minimum stabilizing primary surplus is approximately 2.3%–2.4% of GDP.',
    },
    comparisonTable: {
      caption: 'Primary Balance vs Overall Fiscal Balance',
      headers: ['Balance Type', 'Includes Interest?', 'Analytical Insight'],
      rows: [
        ['Primary Balance', 'No', 'Measures current-year policy stance'],
        ['Overall Balance', 'Yes', 'Total financing/borrowing requirement'],
        ['Cyclical Adjusted', 'Usually excluded', 'Strips out commodity/recession swings'],
      ],
    },
    checklist: [
      'Distinguish primary balance from overall balance explicitly',
      'Compare real interest rate r against real GDP growth g',
      'Flag FX valuation risk when debt is denominated in USD',
      'State policy trade-offs between austerity and social protection',
    ],
    pitfallNote:
      'Comparing nominal interest rate r to real GDP growth g mixes price bases and distorts the debt-stabilizing calculation.',
  },
  {
    id: 'sc1-unit-5',
    title: 'Unit 5: Exchange Rates & Balance of Payments',
    week: 3,
    content: [
      '### Current Account & Copper Terms of Trade',
      '',
      "Zambia's current account is strongly influenced by **copper export earnings** and **fuel/fertilizer imports**.",
      '',
      '- **Current Account:** Trade in goods, services, primary income (dividends/interest), and secondary transfers.',
      '- **Financial Account:** Foreign direct investment (FDI), portfolio flows, and external loans.',
      '- Under a floating exchange rate, balance of payments pressures adjust primarily through Kwacha depreciation or appreciation.',
    ].join('\n'),
    keyTakeaways:
      'Separate primary income (debt interest & mining dividends) from trade balance when analyzing current account deficits.',
    quizPrompt:
      'How do foreign mining dividend repatriations appear in the Balance of Payments?',
    quizRubric:
      'As a debit (outflow) under Primary Income in the Current Account.',
    workedExample: {
      title: 'Balance of Payments Identity Check',
      problem:
        'A nation records Goods Balance +ZMW 8b, Services -ZMW 2b, Primary Income -ZMW 5b, Secondary Transfers +ZMW 1b. Find the Current Account and implied net capital/financial inflow.',
      steps: [
        'Current Account = 8 - 2 - 5 + 1 = +ZMW 2b (surplus).',
        'Notice that Goods surplus (+8b) is largely offset by Primary Income outflows (-5b).',
        'Ignoring errors & omissions, CA + FA = 0 -> Financial Account net = -ZMW 2b (net lending/reserve accumulation).',
      ],
      solution: 'Current Account surplus of +ZMW 2b; balanced by -ZMW 2b net financial outflow.',
    },
    comparisonTable: {
      caption: 'Balance of Payments Account Classification',
      headers: ['Item', 'Account', 'Sign (+/-)'],
      rows: [
        ['Copper exports', 'Current (Goods)', '+ Credit'],
        ['Fuel & machinery imports', 'Current (Goods)', '- Debit'],
        ['Mining dividend repatriation', 'Current (Primary Income)', '- Debit'],
        ['New foreign equity FDI', 'Financial Account', '+ Credit (inflow)'],
      ],
    },
    checklist: [
      'Classify goods, services, primary income, and transfers accurately',
      'Separate FDI inflows (Financial) from profit repatriations (Current)',
      'Explain J-curve timing lags after an exchange rate depreciation',
      'Verify errors & omissions note when reconciling BoZ tables',
    ],
    pitfallNote:
      'Placing dividend or interest payments inside the Financial Account confuses income flows with asset ownership changes.',
  },
  {
    id: 'sc1-unit-6',
    title: 'Unit 6: Exam Essay Blueprint & Final Check',
    week: 3,
    content: [
      '### Structuring 20-Mark Macro Questions',
      '',
      '1. **Define** the core concept precisely in 2 lines.',
      '2. **Model** the shift using clear AD/AS or IS-LM equilibrium mechanisms.',
      '3. **Contextualize** with current Zambian monetary/fiscal trade-offs.',
      '4. **Evaluate** lags, crowding out, and distributional trade-offs before concluding.',
    ].join('\n'),
    keyTakeaways:
      'High-scoring essays combine clean diagrams and identities with realistic policy trade-offs.',
    quizPrompt:
      'Explain why a simultaneous tightening of monetary policy and expansionary fiscal policy can crowd out private investment.',
    quizRubric:
      'Expansionary fiscal policy shifts IS right raising rates, while tighter monetary policy shifts LM left raising rates further, discouraging private borrowing (crowding out).',
    workedExample: {
      title: '20-Mark Essay Mark-Allocation Plan',
      problem:
        'You have 35 minutes to answer: "Evaluate the effectiveness of fiscal stimulus in an open economy with high inflation."',
      steps: [
        'Minutes 0–4: Define fiscal stimulus, open-economy multiplier, and crowding out.',
        'Minutes 4–15: Show IS rightward shift, rising interest rates, and AD/AS inflation impact.',
        'Minutes 15–25: Apply local context (import leakage, BoZ tightening response, debt cost).',
        'Minutes 25–35: Evaluate lags, targeted infrastructure vs consumption, and deliver balanced verdict.',
      ],
      solution: 'Structured response hits knowledge, diagram logic, application, and evaluation bands.',
    },
    comparisonTable: {
      caption: 'Exam Answer Quality Bands',
      headers: ['Band', 'Typical Content', 'Mark Range'],
      rows: [
        ['Pass', 'Definitions & basic direction only', '50–59%'],
        ['Merit', 'Correct equations + diagram shifts', '60–74%'],
        ['Distinction', 'Mechanisms + context + balanced evaluation', '75%+'],
      ],
    },
    checklist: [
      'Label axes, initial equilibrium, shift direction, and new equilibrium on every diagram',
      'Quote exact macro identities (Y=C+I+G+NX, k, r-g)',
      'Address at least two limitations (lags, crowding out, import leakage)',
      'Close with a clear policy conclusion answering the exact prompt',
    ],
    pitfallNote:
      'Writing long narrative paragraphs with no labeled axes, identities, or evaluation caps essays below distinction.',
  },
];

const ALGO_UNITS: StarterUnitSpec[] = [
  {
    id: 'sc2-unit-1',
    title: 'Unit 1: Big-O Complexity & Recurrences',
    week: 1,
    content: [
      '### Measuring Algorithmic Growth',
      '',
      'Asymptotic notation ignores constant factors and focuses on how runtime scales as input size **n** grows large.',
      '',
      '- **O(1):** Direct array index or hash lookup.',
      '- **O(log n):** Binary search or balanced tree lookup.',
      '- **O(n log n):** Merge sort and heap sort.',
      '- **O(n^2):** Nested loops comparing all pairs.',
    ].join('\n'),
    keyTakeaways:
      'Always drop lower-order terms and constant multipliers when simplifying Big-O expressions.',
    quizPrompt:
      'What is the simplified Big-O time complexity of 3n^2 + 12n log n + 50?',
    quizRubric:
      'O(n^2) because n^2 dominates n log n and constants as n approaches infinity.',
    workedExample: {
      title: 'Master Theorem on Merge Sort Recurrence',
      problem: 'Solve the recurrence T(n) = 2T(n/2) + cn for n > 1 using the Master Theorem.',
      steps: [
        'Identify parameters: a = 2 subproblems, b = 2 split factor, f(n) = cn.',
        'Compute n^(log_b a) = n^(log_2 2) = n^1 = n.',
        'Compare f(n) = Theta(n) with n^(log_b a) = n -> Case 2 applies.',
        'Conclude T(n) = Theta(n log n).',
      ],
      solution: 'Time complexity is O(n log n); auxiliary merge space is O(n).',
    },
    comparisonTable: {
      caption: 'Common Algorithm Growth Rates (n = 1,024)',
      headers: ['Complexity', 'Approx Ops', 'Example Algorithm'],
      rows: [
        ['O(1)', '1', 'Hash lookup / array access'],
        ['O(log n)', '10', 'Binary search'],
        ['O(n)', '1,024', 'Linear scan'],
        ['O(n log n)', '10,240', 'Merge sort / Heap sort'],
        ['O(n^2)', '1,048,576', 'Bubble / Insertion worst case'],
      ],
    },
    checklist: [
      'Drop constant coefficients and lower-order terms in final Big-O',
      'Distinguish best, average, and worst-case runtimes clearly',
      'Always report auxiliary space complexity alongside time complexity',
      'Verify base case and shrinking parameter on every recurrence',
    ],
    pitfallNote:
      'Forgetting recursion call-stack frames causes learners to report O(1) space for recursive algorithms with O(log n) or O(n) stack depth.',
  },
  {
    id: 'sc2-unit-2',
    title: 'Unit 2: Linear Structures — Stacks vs Queues',
    week: 1,
    content: [
      '### Choosing the Right Container',
      '',
      '- **Stack (LIFO):** Function call frames, undo history, bracket matching, DFS traversal.',
      '- **Queue (FIFO):** Print spoolers, breadth-first search (BFS), background job queues.',
      '- **Deque:** Double-ended queue allowing O(1) push/pop on both ends (sliding window maximums).',
    ].join('\n'),
    keyTakeaways:
      'Match DFS to stacks/recursion and BFS (shortest unweighted path) to FIFO queues.',
    quizPrompt: 'Why does Breadth-First Search use a queue instead of a stack?',
    quizRubric:
      'A queue processes vertices in order of distance (level by level), guaranteeing the shortest unweighted path first.',
    workedExample: {
      title: 'Balanced Brackets Validation Using a Stack',
      problem: 'Trace stack state on input "{[()]}" and detect whether it is balanced.',
      steps: [
        'Push "{", "[", "(" -> stack = ["{", "[", "("].',
        'Read ")": top is "(" -> match & pop -> stack = ["{", "["].',
        'Read "]": top is "[" -> match & pop -> stack = ["{"].',
        'Read "}": top is "{" -> match & pop -> stack is empty (VALID).',
      ],
      solution: 'Input is balanced in O(n) time and O(n) worst-case space.',
    },
    comparisonTable: {
      caption: 'Stack vs Queue vs Deque Summary',
      headers: ['Structure', 'Order Rule', 'Core Ops', 'Key Use Case'],
      rows: [
        ['Stack', 'LIFO', 'push / pop O(1)', 'DFS, undo, parsing'],
        ['Queue', 'FIFO', 'enqueue / dequeue O(1)', 'BFS, job scheduling'],
        ['Deque', 'Both ends', 'push/pop front/back O(1)', 'Sliding window extrema'],
      ],
    },
    checklist: [
      'Guard pop/dequeue calls against empty container underflow',
      'Use a circular buffer or linked queue (not Array.shift()) for O(1) dequeue',
      'Verify stack is empty at end of bracket-matching scans',
      'Mark BFS vertices visited when enqueued, not when dequeued',
    ],
    pitfallNote:
      'Marking a node visited only after dequeuing in BFS allows the same node to be pushed into the queue multiple times.',
  },
  {
    id: 'sc2-unit-3',
    title: 'Unit 3: Hashing, Collisions & Trade-offs',
    week: 2,
    content: [
      '### Fast Lookups in Practice',
      '',
      'A hash table maps keys via a deterministic **hash function** into array buckets.',
      '',
      '- **Separate Chaining:** Each bucket holds a linked list or dynamic array of colliding keys.',
      '- **Open Addressing:** Probing (linear, quadratic, double hashing) finds the next open slot.',
      '- Keep the load factor **alpha = n / m** below ~0.75 by resizing.',
    ].join('\n'),
    keyTakeaways:
      'Always mention load factor and hash function quality when justifying O(1) average lookup.',
    quizPrompt:
      'What happens to lookup performance if load factor approaches 1.0 under linear probing?',
    quizRubric:
      'Primary clustering increases probe lengths dramatically, degrading operations toward O(n).',
    workedExample: {
      title: 'Linear Probing Insertion Trace',
      problem: 'Table size m = 7, hash h(k) = k mod 7. Insert keys 10, 17, and 24 with linear probing.',
      steps: [
        'Insert 10: 10 mod 7 = 3 -> slot 3 is free -> store 10 at index 3.',
        'Insert 17: 17 mod 7 = 3 (collision) -> probe slot 4 -> free -> store 17 at index 4.',
        'Insert 24: 24 mod 7 = 3 (collision) -> probe 4 (full) -> slot 5 -> store 24 at index 5.',
        'Load factor alpha = 3 / 7 = 0.43 (cluster of length 3 formed).',
      ],
      solution: 'Indices 3, 4, 5 hold [10, 17, 24]; resizing is recommended before alpha reaches 0.75.',
    },
    comparisonTable: {
      caption: 'Collision Resolution Strategies',
      headers: ['Method', 'Clustering Risk', 'Memory Overhead', 'Deletion Handling'],
      rows: [
        ['Separate Chaining', 'Low', 'Pointers/lists', 'Simple list remove'],
        ['Linear Probing', 'High (primary)', 'Very low', 'Requires tombstone marker'],
        ['Double Hashing', 'Very low', 'Very low', 'Requires tombstone marker'],
      ],
    },
    checklist: [
      'Check load factor alpha = n / m and double table size when > 0.75',
      'Use tombstone markers when deleting under open addressing',
      'Ensure hashCode and equality contract agree for custom key objects',
      'Never assume worst-case O(1) without noting adversarial collisions',
    ],
    pitfallNote:
      'Replacing a deleted slot with NULL under linear probing breaks search chains for keys inserted past the collision.',
  },
  {
    id: 'sc2-unit-4',
    title: 'Unit 4: Relational SQL Joins & Indexing',
    week: 2,
    content: [
      '### Writing Fast Exam SQL Queries',
      '',
      '- **INNER JOIN:** Keeps only rows matching on both sides.',
      '- **LEFT JOIN:** Keeps all left rows plus matching right rows (NULL when absent).',
      '- **B-Tree Indexes:** Speed up WHERE, JOIN, and ORDER BY filters from O(n) table scans to O(log n) index seeks.',
    ].join('\n'),
    keyTakeaways:
      'Put WHERE filters on indexed columns and avoid wrapping indexed columns in functions inside predicates.',
    quizPrompt:
      'When would you choose LEFT JOIN instead of INNER JOIN in a student enrollment report?',
    quizRubric:
      'When you need to list all courses (or students) even if they currently have zero enrollments.',
    workedExample: {
      title: 'Finding Courses With Zero Enrollments Safely',
      problem:
        'List every course_id and title with zero active enrollments using LEFT JOIN without dropping rows in the WHERE clause.',
      steps: [
        'Start FROM courses c LEFT JOIN enrollments e ON e.course_id = c.id AND e.status = \'active\'.',
        'Notice status filter lives in ON (not WHERE) so unmatched courses remain with NULL e.id.',
        'Filter unmatched courses: WHERE e.id IS NULL.',
        'Count distinct ids whenever reporting totals alongside joins.',
      ],
      solution: 'Returns all zero-enrollment courses cleanly without turning LEFT JOIN into INNER JOIN.',
    },
    comparisonTable: {
      caption: 'SQL Join Types & Row Retention',
      headers: ['Join Type', 'Left Unmatched', 'Right Unmatched', 'Typical Use'],
      rows: [
        ['INNER JOIN', 'Dropped', 'Dropped', 'Matched transactions only'],
        ['LEFT JOIN', 'Kept (NULL right)', 'Dropped', 'Include zero-activity records'],
        ['FULL OUTER', 'Kept', 'Kept', 'Reconciling two ledgers'],
      ],
    },
    checklist: [
      'Keep right-table filters inside ON clause on LEFT JOIN queries',
      'Use NOT EXISTS instead of NOT IN when subqueries may return NULL',
      'Index foreign keys and high-selectivity WHERE predicates',
      'Avoid wrapping indexed date columns in YEAR(col) inside WHERE',
    ],
    pitfallNote:
      'Putting a right-table condition like e.status = \'active\' in WHERE silently turns a LEFT JOIN into an INNER JOIN.',
  },
  {
    id: 'sc2-unit-5',
    title: 'Unit 5: Concurrency, Locks & Transactions',
    week: 3,
    content: [
      '### Preventing Race Conditions',
      '',
      'When multiple requests update the same balance or reward status simultaneously:',
      '',
      '1. Use atomic conditional updates (WHERE status = pending AND reward_granted = false).',
      '2. Wrap multi-table state changes inside database transactions.',
      '3. Enforce uniqueness constraints in SQL (not only in UI state) to block double credits.',
    ].join('\n'),
    keyTakeaways:
      'Database-level UNIQUE constraints and conditional WHERE predicates defeat race conditions reliably.',
    quizPrompt:
      'Why is a UI-only duplicate check insufficient to block double reward submissions?',
    quizRubric:
      'Concurrent or direct API requests bypass browser state; server and database constraints enforce atomicity and uniqueness.',
    workedExample: {
      title: 'Atomic Conditional Debit Inside a Transaction',
      problem:
        'Prevent two concurrent withdrawals of ZMW 80 from overdrawing an account holding ZMW 100.',
      steps: [
        'Begin transaction (READ COMMITTED or SERIALIZABLE).',
        'Run: UPDATE wallets SET balance = balance - 80 WHERE user_id = $1 AND balance >= 80 RETURNING balance;',
        'Check affected rows: exactly 1 request succeeds (balance = 20).',
        'Second request sees 0 updated rows and returns HTTP 409 Insufficient Funds.',
      ],
      solution: 'Single atomic statement eliminates the check-then-act race window entirely.',
    },
    comparisonTable: {
      caption: 'Concurrency Control Techniques',
      headers: ['Pattern', 'Prevents Race?', 'Cost / Contention'],
      rows: [
        ['UI disable button only', 'No', 'Bypassed by double-tab / API'],
        ['App read -> check -> write', 'No', 'Lost update window'],
        ['Atomic conditional UPDATE', 'Yes', 'Low lock duration'],
        ['UNIQUE constraint + Tx', 'Yes', 'Strongest integrity guarantee'],
      ],
    },
    checklist: [
      'Replace read-then-write balance updates with atomic conditional SQL',
      'Wrap paired ledger inserts and balance updates in one transaction',
      'Add UNIQUE constraints on idempotency keys and payment references',
      'Always acquire row locks in a consistent order to prevent deadlocks',
    ],
    pitfallNote:
      'Acquiring locks in opposite orders across two endpoints (A->B vs B->A) creates classic circular deadlocks under load.',
  },
  {
    id: 'sc2-unit-6',
    title: 'Unit 6: Practical Exam Walkthrough & Final Quiz',
    week: 3,
    content: [
      '### Exam Checklist Before Submitting',
      '',
      '- State **base case** and **recursive step** cleanly.',
      '- Show **time AND space complexity** (recursion stack counts as O(h) space).',
      '- Validate inputs, boundary cases (empty array, duplicate keys), and SQL null semantics.',
    ].join('\n'),
    keyTakeaways:
      'Stating space complexity explicitly often earns the extra 1–2 marks missed by most students.',
    quizPrompt:
      'What is the auxiliary space complexity of recursive Merge Sort on an array of n numbers?',
    quizRubric:
      'O(n) because merging requires a temporary array of size n (plus O(log n) call stack, dominated by O(n)).',
    workedExample: {
      title: 'Boundary-Case Verification Matrix for Sort/Search Functions',
      problem:
        'Test a binary search exam solution quickly on paper before moving to the next question.',
      steps: [
        'Test empty array [] -> must return -1 without indexing.',
        'Test single element [5] with target 5 (found at 0) and target 3 (return -1).',
        'Test target at first index (0) and last index (n - 1).',
        'Verify mid calculation uses low + Math.floor((high - low) / 2) to prevent overflow.',
      ],
      solution: 'Four 30-second boundary checks catch off-by-one and infinite loop bugs reliably.',
    },
    comparisonTable: {
      caption: 'Exam Rubric Breakdown (Coding & SQL Questions)',
      headers: ['Criterion', 'Typical Weight', 'Fast Check'],
      rows: [
        ['Correct Logic', '50%', 'Trace small example by hand'],
        ['Edge Cases / NULLs', '20%', 'Empty, single, duplicate, NULL'],
        ['Time & Space Big-O', '20%', 'Count loops + stack depth'],
        ['Clarity & Style', '10%', 'Clear names & base cases'],
      ],
    },
    checklist: [
      'Test empty, single-element, and duplicate-key inputs on every function',
      'State both time complexity and auxiliary space complexity explicitly',
      'Verify SQL queries for NULL behavior and unintended fan-out',
      'Confirm base case terminates recursion on every branch',
    ],
    pitfallNote:
      'Using low = mid instead of low = mid + 1 in binary search can trap the loop infinitely when high = low + 1.',
  },
];

export const STARTER_SHORT_COURSES: ShortCourse[] = [
  {
    id: STARTER_SHORT_COURSE_IDS.MACRO_SPRINT,
    title: 'Zambian Macroeconomics & Fiscal Policy Sprint',
    summary:
      'Master GDP accounting, fiscal multipliers, Bank of Zambia policy tools, debt dynamics, BoP, and essay structure across 6 full units (36 slides + PDF workbook).',
    category: 'Economics & Finance',
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI',
    lecturer_id: null,
    price_zmw: 35,
    created_at: '2026-12-01T08:00:00.000Z',
    modules_json: MACRO_UNITS.map((unit, idx) =>
      buildStarterUnit('Zambian Macroeconomics & Fiscal Policy Sprint', unit, idx, MACRO_UNITS.length)
    ),
  },
  {
    id: STARTER_SHORT_COURSE_IDS.ALGORITHMS_SQL,
    title: 'Algorithms, SQL & Exam Problem Solving',
    summary:
      'Build deep exam mastery across Big-O recurrences, linear data structures, hashing, SQL joins, concurrency, and debugging across 6 full units (36 slides + PDF workbook).',
    category: 'Computer Science',
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI',
    lecturer_id: null,
    price_zmw: 40,
    created_at: '2026-12-01T08:00:00.000Z',
    modules_json: ALGO_UNITS.map((unit, idx) =>
      buildStarterUnit('Algorithms, SQL & Exam Problem Solving', unit, idx, ALGO_UNITS.length)
    ),
  },
];

export function mergeWithStarterSeed<T extends { id: string }>(
  dbRows: T[],
  starterRows: T[]
): T[] {
  const byId = new Map<string, T>();
  for (const row of dbRows) {
    if (row && row.id) {
      byId.set(row.id, row);
    }
  }
  for (const starter of starterRows) {
    if (!byId.has(starter.id)) {
      byId.set(starter.id, starter);
    }
  }
  return Array.from(byId.values());
}

export function buildStarterSeedPayload(): {
  quizlets: Quizlet[];
  practiceExams: PracticeExam[];
  shortCourses: ShortCourse[];
} {
  return {
    quizlets: STARTER_QUIZLETS.map((q) => sanitizeAndValidateQuizlet(q)),
    practiceExams: STARTER_PRACTICE_EXAMS.map((e) => sanitizeAndValidatePracticeExam(e)),
    shortCourses: STARTER_SHORT_COURSES,
  };
}
