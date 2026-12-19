import {
  sanitizeAndValidatePracticeExam,
  sanitizeAndValidateQuizlet,
  type PracticeExam,
  type Quizlet,
} from './examFolder.ts';
import type { ShortCourse } from './shortCourses.ts';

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
        max_marks: 2,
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
        max_marks: 2,
        rubric_or_answer:
          'Real GDP removes price-level inflation using constant base-year prices.',
      },
      {
        id: 'ex-ec201-3',
        type: 'short_answer',
        prompt:
          'Distinguish between cost-push inflation and demand-pull inflation using a practical Zambian economic example for each.',
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Demand-pull arises when aggregate demand exceeds productive capacity (e.g., rapid fiscal or credit expansion). Cost-push arises when production costs surge (e.g., fuel, electricity tariff, or fertilizer import shocks from Kwacha depreciation), shifting SRAS left.',
      },
      {
        id: 'ex-ec201-4',
        type: 'short_answer',
        prompt:
          "Explain how persistent Kwacha depreciation affects both inflation and Zambia's external debt service burden.",
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Depreciation raises landed ZMW cost of imported fuel, inputs, and consumer goods (imported inflation), and increases the ZMW revenue needed to pay USD-denominated external debt interest and principal.',
      },
      {
        id: 'ex-ec201-5',
        type: 'short_answer',
        prompt:
          'Evaluate two fiscal policy measures the Ministry of Finance can use to stimulate youth employment without destabilizing debt sustainability.',
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Targeted vocational/agri-value-chain incentives, SME credit guarantees, or re-allocating recurrent waste into productive capital projects paired with domestic revenue mobilization.',
      },
    ],
  },
  {
    id: STARTER_PRACTICE_EXAM_IDS.CS210,
    title: 'Database Systems & Web Architecture Practice Exam',
    course_code: 'CS210',
    academic_year: 2026,
    duration_mins: 30,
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
        max_marks: 2,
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
        max_marks: 2,
        rubric_or_answer:
          'RLS restricts which table rows a query can read or modify using user identity policies such as auth.uid().',
      },
      {
        id: 'ex-cs210-3',
        type: 'short_answer',
        prompt:
          'Explain the ACID properties of relational database transactions with a mobile-money transfer example.',
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Atomicity (debit and credit both succeed or roll back), Consistency (balances obey constraints), Isolation (concurrent transfers do not double-spend), Durability (committed balances survive crashes).',
      },
      {
        id: 'ex-cs210-4',
        type: 'short_answer',
        prompt:
          'Why must privileged administrative keys remain strictly on the server rather than inside frontend JavaScript bundles?',
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Any bundle shipped to the browser is readable by users; exposing privileged service keys allows attackers to bypass RLS, alter balances, or read private user tables directly.',
      },
      {
        id: 'ex-cs210-5',
        type: 'short_answer',
        prompt:
          'Design a normalized schema (tables and foreign keys) for students enrolling in short courses and submitting payment references.',
        options: [],
        correct_index: null,
        max_marks: 6,
        rubric_or_answer:
          'Profiles(id PK), short_courses(id PK), payments(id PK, user_id FK, payment_reference UNIQUE, status), short_course_enrollments(id PK, user_id FK, course_id FK, UNIQUE(user_id, course_id)).',
      },
    ],
  },
];

export const STARTER_SHORT_COURSES: ShortCourse[] = [
  {
    id: STARTER_SHORT_COURSE_IDS.MACRO_SPRINT,
    title: 'Zambian Macroeconomics & Fiscal Policy Sprint',
    summary:
      'Master IS-LM, inflation dynamics, Bank of Zambia monetary tools, and exam essay technique across 6 crisp slides plus a graded final check.',
    category: 'Economics & Finance',
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI',
    lecturer_id: null,
    price_zmw: 35,
    created_at: '2026-12-01T08:00:00.000Z',
    modules_json: [
      {
        id: 'sc1-slide-1',
        title: 'Slide 1: Output, GDP & Price Deflators',
        content: [
          '### Core National Income Accounting',
          '',
          'Nominal GDP values output at **current market prices**, while Real GDP values output at **constant base-year prices** so inflation does not distort real growth.',
          '',
          '- **Expenditure Identity:** Y = C + I + G + (X - M)',
          '- **GDP Deflator:** (Nominal GDP / Real GDP) x 100',
          '- Watch out for transfer payments: social cash transfers and pensions are **excluded** from G because no current good or service is produced in return.',
        ].join('\n'),
        keyTakeaways:
          'Always distinguish nominal vs real growth before interpreting macro data; transfer payments never enter GDP directly.',
        quizPrompt:
          "Why are intermediate copper concentrates excluded when measuring Zambia's final GDP?",
        quizRubric:
          'To avoid double counting, because the value of intermediate inputs is already embedded in the final exported or manufactured product.',
      },
      {
        id: 'sc1-slide-2',
        title: 'Slide 2: Aggregate Demand & Multiplier Effects',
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
      },
      {
        id: 'sc1-slide-3',
        title: 'Slide 3: Money Supply & Bank of Zambia Tools',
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
      },
      {
        id: 'sc1-slide-4',
        title: 'Slide 4: Fiscal Deficits & Debt Sustainability',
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
      },
      {
        id: 'sc1-slide-5',
        title: 'Slide 5: Exchange Rates & Balance of Payments',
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
      },
      {
        id: 'sc1-slide-6',
        title: 'Slide 6: Exam Essay Blueprint & Final Check',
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
      },
    ],
  },
  {
    id: STARTER_SHORT_COURSE_IDS.ALGORITHMS_SQL,
    title: 'Algorithms, SQL & Exam Problem Solving',
    summary:
      'Build fast exam mastery across asymptotic complexity, recursion, relational SQL joins, and clean API security across 6 guided slides.',
    category: 'Computer Science',
    instructor_type: 'kuzipa',
    instructor_display_name: 'Kuzipa AI',
    lecturer_id: null,
    price_zmw: 40,
    created_at: '2026-12-01T08:00:00.000Z',
    modules_json: [
      {
        id: 'sc2-slide-1',
        title: 'Slide 1: Big-O Complexity & Recurrences',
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
      },
      {
        id: 'sc2-slide-2',
        title: 'Slide 2: Linear Structures — Stacks vs Queues',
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
      },
      {
        id: 'sc2-slide-3',
        title: 'Slide 3: Hashing, Collisions & Trade-offs',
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
      },
      {
        id: 'sc2-slide-4',
        title: 'Slide 4: Relational SQL Joins & Indexing',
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
      },
      {
        id: 'sc2-slide-5',
        title: 'Slide 5: Concurrency, Locks & Transactions',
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
      },
      {
        id: 'sc2-slide-6',
        title: 'Slide 6: Practical Exam Walkthrough & Final Quiz',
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
      },
    ],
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
