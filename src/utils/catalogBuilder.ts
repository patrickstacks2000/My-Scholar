import type {
  CatalogAssessment,
  CatalogAssessmentQuestion,
  ShortCourse,
  ShortCourseDifficulty,
  ShortCourseModule,
  ShortCourseSlide,
} from './shortCourses.ts';
import { FINAL_EXAM_MAX_ATTEMPTS, FINAL_EXAM_PASS_MARK_PERCENT } from './shortCourses.ts';

export interface QuestionSeed {
  prompt: string;
  options: [string, string, string, string] | [string, string];
  correct: number | boolean;
  explanation: string;
  points?: number;
  type?: 'mcq' | 'true_false';
}

export interface ModuleSeed {
  title: string;
  week: number;
  content: string;
  keyTakeaways: string;
  quizPrompt: string;
  quizRubric: string;
  moduleType?: ShortCourseModule['moduleType'];
  quizQuestions: QuestionSeed[];
}

export interface CourseSeedInput {
  index: number; // 1..25
  courseNumber: string; // MCOO1..MCOO25
  trackCode: string;
  title: string;
  category: string;
  difficulty: ShortCourseDifficulty;
  durationWeeks: number;
  priceZmw: number;
  summary: string;
  assessmentPlan: string;
  instructorDisplayName?: string;
  modules: ModuleSeed[];
  checkpointTitle?: string;
  checkpointKind?: 'checkpoint' | 'midterm' | 'capstone';
  checkpointQuestions?: QuestionSeed[];
  finalExamQuestions: QuestionSeed[];
}

export function makeCatalogCourseId(index: number): string {
  return `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`;
}

export function makeCatalogSlug(trackCode: string, title: string): string {
  const cleanTitle = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `${trackCode.toLowerCase()}-${cleanTitle}`;
}

interface DomainWorkedExamples {
  baselineFormula: string;
  traceSnippet: string;
  sensitivityCase: string;
  edgeCaseDetail: string;
  checklistFocus: string;
}

function getDomainExamples(trackCode: string): DomainWorkedExamples {
  const prefix = trackCode.split('-')[0]?.toUpperCase() || 'GEN';
  switch (prefix) {
    case 'FIN':
      return {
        baselineFormula:
          'Gross Margin (%) = (Revenue - COGS) / Revenue. With Revenue = ZMW 240,000 and COGS = ZMW 144,000, Gross Margin = ZMW 96,000 / 240,000 = 40.0%. Apply =IFERROR((B4-C4)/B4, 0) rather than hardcoding 0.40.',
        traceSnippet:
          'Cash Flow Bridge: Opening Cash (ZMW 45,000) + Operating Cash Flow (ZMW 32,000) - CapEx (ZMW 18,000) - Debt Repayment (ZMW 9,000) = Closing Cash (ZMW 50,000). Verify Balance Sheet Cash equals ZMW 50,000.',
        sensitivityCase:
          'Sensitivity Matrix: Vary Revenue Growth (+3%, +6%, +9%) against Cost Inflation (4%, 7%, 10%). When Inflation exceeds Growth by 4 points, Operating Margin compresses by 210 bps.',
        edgeCaseDetail:
          'Circularity occurs when Interest Expense depends on Ending Debt while Ending Cash sweeps excess liquidity into the Revolver. Break the loop using Beginning Debt or an explicit circularity toggle.',
        checklistFocus:
          'Balance Sheet balances to 0.00 across every forecast column; Assets = Liabilities + Equity verified via check row.',
      };
    case 'ACC':
      return {
        baselineFormula:
          'Accounting Equation Check: Assets (ZMW 310,000) = Liabilities (ZMW 125,000) + Equity (ZMW 185,000). Every journal entry must sum Debits - Credits = 0.00.',
        traceSnippet:
          'Accrual Adjustment Trace: Unbilled service of ZMW 14,500 at month-end -> Dr Accounts Receivable ZMW 14,500 / Cr Service Revenue ZMW 14,500. Reverses cleanly when invoice posts.',
        sensitivityCase:
          'Inventory Costing Variance: Under FIFO, rising unit purchase prices (ZMW 20 -> ZMW 24) yield higher Ending Inventory and lower COGS than Weighted Average, increasing taxable profit.',
        edgeCaseDetail:
          'Suspense Account or Unbalanced Trial Balance entries signal missing credit legs, reversed signs, or misposted tax control codes.',
        checklistFocus:
          'Sub-ledger totals (AR, AP, Inventory) reconcile cleanly to General Ledger control accounts prior to period close.',
      };
    case 'DAT':
      return {
        baselineFormula:
          'SQL Aggregation Guard: SELECT course_id, COUNT(DISTINCT user_id) AS learners FROM enrollments WHERE status = \'active\' GROUP BY course_id HAVING COUNT(DISTINCT user_id) >= 5;',
        traceSnippet:
          'Pipeline Idempotency Trace: Read CSV/table -> validate schema & non-null primary keys -> normalize ISO timestamps -> execute UPSERT ON CONFLICT (record_id) DO UPDATE.',
        sensitivityCase:
          'Query Fan-Out Example: Joining Orders (1,000 rows) directly to OrderLines (3,200 rows) inflates header totals 3.2x unless OrderLines is pre-aggregated before joining.',
        edgeCaseDetail:
          'NULL propagation in SQL NOT IN (subquery) returns zero rows if any subquery value is NULL; always prefer NOT EXISTS or LEFT JOIN ... WHERE key IS NULL.',
        checklistFocus:
          'Row-count reconciliation and primary-key uniqueness assertions pass before publishing tables or BI dashboards.',
      };
    case 'AI':
      return {
        baselineFormula:
          'Structured Prompt Contract: [Role] + [Bounded Context] + [Explicit Constraints] + [JSON/Table Output Schema] + [Verification Step requiring exact citations or refusal on missing facts].',
        traceSnippet:
          'Verification Workflow: Prompt -> Raw Model Output -> Claim Extraction -> Source-Text Lookup -> Confidence & Edge-Case Audit -> Approved Deliverable.',
        sensitivityCase:
          'Temperature Tuning Trade-off: Dropping temperature from 0.8 to 0.1 improves JSON schema adherence and deterministic grading consistency, while eliminating fabricated citations.',
        edgeCaseDetail:
          'Context-window dilution causes models to ignore constraints buried in the middle of long instructions; keep hard format rules at the top and bottom of the prompt.',
        checklistFocus:
          'Every numeric figure, legal citation, and API identifier is verified against authoritative source documents.',
      };
    case 'RES':
      return {
        baselineFormula:
          'Data Cleaning Pipeline: Total Sample N = 420 -> remove 12 duplicates (408) -> inspect outliers via IQR [Q1 - 1.5*IQR, Q3 + 1.5*IQR] -> log missingness pattern before imputation.',
        traceSnippet:
          'Reproducible Command Log: In STATA/SPSS, record raw-to-clean variable recodes in a scripted .do/.sps file rather than manual spreadsheet edits so every transformation is auditable.',
        sensitivityCase:
          'Complete-Case vs Multiple Imputation: When >12% of income responses are missing conditionally on region, listwise deletion introduces downward bias in regression slopes.',
        edgeCaseDetail:
          'Treating numeric survey codes (e.g., 99 = "Prefer not to answer") as continuous quantities silently distorts means and standard deviations.',
        checklistFocus:
          'Codebook value labels, missing-value flags, and descriptive N counts match the final analytical script.',
      };
    case 'OPS':
      return {
        baselineFormula:
          'Earned Value Metrics: Schedule Performance Index (SPI) = EV / PV; Cost Performance Index (CPI) = EV / AC. If EV = ZMW 80,000 and AC = ZMW 100,000, CPI = 0.80 (cost overrun).',
        traceSnippet:
          'Weighted Vendor Scoring: Technical Spec (40%) + Unit Price (30%) + Lead Time SLA (20%) + Compliance (10%). Vendor A scores (85*0.4)+(70*0.3)+(90*0.2)+(100*0.1) = 83.0.',
        sensitivityCase:
          'Critical Path Slack Analysis: A 4-day supplier delay on a zero-float task delays project handover by 4 days, whereas a 4-day slip on a task with 6 days of float keeps the milestone intact.',
        edgeCaseDetail:
          'Single-source bottleneck risk arises when price weighting dominates over delivery capacity or warranty terms.',
        checklistFocus:
          'All procurement bids, risk owners, mitigation triggers, and sign-off thresholds are logged in the change register.',
      };
    case 'MKT':
      return {
        baselineFormula:
          'Funnel & ROI Math: Clicks = 2,000 -> Signups = 200 (10% CVR) -> Paid Orders = 30 (15% Close Rate) at ZMW 180 Margin = ZMW 5,400 Contribution vs ZMW 2,400 Ad Spend -> ROI = 125%.',
        traceSnippet:
          'UTM Hygiene Check: utm_source=social&utm_medium=cpc&utm_campaign=q4_launch. Lowercase enforcement prevents split reporting rows.',
        sensitivityCase:
          'CAC vs LTV Check: Raising Customer Acquisition Cost from ZMW 80 to ZMW 140 while Average Contribution LTV is ZMW 160 compresses payback margin below safety threshold.',
        edgeCaseDetail:
          'Tagging internal navigation links with UTM parameters overwrites original acquisition source attribution in analytics sessions.',
        checklistFocus:
          'Conversion events fire once per transaction and exclude internal QA traffic prior to computing ROAS.',
      };
    case 'POL':
      return {
        baselineFormula:
          'Logframe Chain: Inputs -> Activities -> Outputs (immediate deliverables) -> Outcomes (behavior/system change) -> Impact (long-term shift), each anchored by Baseline, Target, and Means of Verification.',
        traceSnippet:
          'Grant Burn-Rate Trace: Approved Budget ZMW 500,000 over 10 months = ZMW 50,000/month planned pace. Month 5 cumulative spend of ZMW 190,000 shows 24% underspend variance.',
        sensitivityCase:
          'Indicator Disaggregation: Aggregate training attendance of 82% can hide a 45% completion gap in rural districts unless gender, age, and district disaggregations are tracked.',
        edgeCaseDetail:
          'Double-counting repeat workshop attendees as unique beneficiaries inflates reach metrics in donor quarterly reports.',
        checklistFocus:
          'Every reported output aligns with signed attendance logs, procurement vouchers, and grant agreement allowable-cost clauses.',
      };
    case 'HLT':
      return {
        baselineFormula:
          'Clean Claim Rate = (Claims Accepted on First Pass / Total Claims Submitted) x 100. Raising first-pass acceptance from 78% to 94% on 1,500 monthly claims eliminates 240 rework cycles.',
        traceSnippet:
          'Tariff Reconciliation Trace: Billed Tariff ZMW 420 vs Contracted Fee Schedule ZMW 380 -> Contractual Adjustment ZMW 40 + Co-Pay ZMW 30 -> Expected Payer Remittance ZMW 350.',
        sensitivityCase:
          'Denial Root-Cause Pareto: If 62% of rejections stem from missing pre-authorization numbers and invalid ICD diagnosis linkage, front-desk validation fixes most revenue leakage.',
        edgeCaseDetail:
          'Bundled procedure tariffs prohibit billing component consumables separately unless payer policy specifies an carve-out modifier.',
        checklistFocus:
          'Patient eligibility, pre-authorization reference, diagnosis-procedure pairing, and filing deadline checks pass before batch submission.',
      };
    case 'AGR':
      return {
        baselineFormula:
          'Unit Contribution Margin = Realized Farm-Gate Price (ZMW 6.80/kg) - Variable Cost (ZMW 4.30/kg including seed, fertilizer, harvest, shrinkage) = ZMW 2.50/kg contribution.',
        traceSnippet:
          'Shrinkage-Adjusted Break-Even: Harvested 10,000 kg -> 8% post-harvest moisture/spoilage loss -> 9,200 kg sellable yield. Fixed overhead ZMW 18,400 requires selling price >= ZMW 2.00/kg above variable cost.',
        sensitivityCase:
          'Route-to-Market Trade-off: Direct wholesale yields ZMW 6.80/kg minus ZMW 0.90/kg transport & spoilage risk (ZMW 5.90 net) vs aggregator pick-up at ZMW 5.50/kg immediate cash.',
        edgeCaseDetail:
          'Computing profit per harvested ton rather than sellable grade-A weight overstates cash margin when sorting rejects reach 10–15%.',
        checklistFocus:
          'Weight-ticket reconciliation, moisture/spoilage deduction, and transport cost per kg are verified per lot.',
      };
    case 'SYS':
      return {
        baselineFormula:
          'System Backup Rule (3-2-1): Maintain 3 copies of research files across 2 distinct media types with 1 copy stored off-site or versioned in cloud storage with verified restore tests.',
        traceSnippet:
          'Citation Traceability Workflow: Primary Source -> Unique Citation Key -> Verbatim Quote Page Ref -> Paraphrase Synthesis -> Bibliography Verification.',
        sensitivityCase:
          'Folder & Version Hygiene: Replacing ad-hoc names like "final_v2_REAL.docx" with ISO dates (2026-12-19_report_v03.docx) eliminates overwritten revisions during team collaboration.',
        edgeCaseDetail:
          'Untested cloud backups or unindexed PDF scans fail when rapid evidence retrieval is required under exam or audit deadlines.',
        checklistFocus:
          'File permissions, version history, source citations, and device security updates are verified on schedule.',
      };
    default: // COM & general
      return {
        baselineFormula:
          'BLUF Executive Structure: [1-Sentence Decision/Recommendation] + [3 Quantified Evidence Points] + [Risk & Trade-off] + [Next Action with Owner and Deadline].',
        traceSnippet:
          'Editing Compression Pass: Cut a 42-word passive clause ("It is recommended by the team that management consider reviewing...") down to 11 active words ("Review supplier terms by Friday to cut Q3 delays 18%.").',
        sensitivityCase:
          'Audience Calibration: Technical appendix carries detailed sensitivity tables while the 1-page executive brief highlights decision criteria, cost impact, and deadline.',
        edgeCaseDetail:
          'Burying the core recommendation on page 3 behind background narrative causes busy decision-makers to miss the primary ask.',
        checklistFocus:
          'Every paragraph opens with a clear topic claim, numbers match source tables, and action owners/dates are explicit.',
      };
  }
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function buildRichModuleSlides(
  seed: CourseSeedInput,
  mod: ModuleSeed,
  modIndex: number
): {
  slides: ShortCourseSlide[];
  learningObjectives: string[];
  prerequisites: string[];
  worksheetOutline: string;
} {
  const codeSlug = seed.trackCode.toLowerCase();
  const modId = `${codeSlug}-m${modIndex + 1}`;
  const examples = getDomainExamples(seed.trackCode);
  const sentences = splitSentences(mod.content);
  const sentenceA = sentences[0] || mod.content;
  const sentenceB = sentences.slice(1, 3).join(' ') || mod.content;
  const sentenceC = sentences.slice(3).join(' ') || mod.keyTakeaways;
  const takeawayLines = mod.keyTakeaways
    .split(/[.;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 6);

  const learningObjectives = [
    `Explain the core principles and workflow behind ${mod.title} in ${seed.trackCode}.`,
    `Apply step-by-step analytical formulas, controls, or implementation patterns without manual guesswork.`,
    `Diagnose common edge cases, reconciliation mismatches, and execution failures before sign-off.`,
    `Complete the ${seed.trackCode} verification checklist and justify decisions under graded assessment conditions.`,
  ];

  const prerequisites =
    modIndex === 0
      ? [
          `Foundational familiarity with ${seed.category} terminology and structured problem-solving.`,
          `Willingness to test every worked calculation or workflow step in your own study workbook.`,
        ]
      : [
          `Completion of Module ${modIndex}: ${seed.modules[modIndex - 1]?.title || 'prior module'} concepts and checklist.`,
          `Working grasp of key takeaways from Week ${seed.modules[modIndex - 1]?.week ?? 1}.`,
        ];

  const q1 = mod.quizQuestions[0];
  const q2 = mod.quizQuestions[1];
  const q3 = mod.quizQuestions[2];

  const baseSlides: Array<Omit<ShortCourseSlide, 'id'>> = [
    {
      title: 'Learning Objectives & Prerequisites',
      sectionType: 'objectives',
      body: `This module (${seed.trackCode} · Module ${modIndex + 1}, Week ${mod.week}) equips you with operational mastery of "${mod.title}". Before moving into worked calculations and applied exercises, align your study focus with the four target outcomes and verify that prerequisite concepts from earlier lessons are solid.`,
      keyPoints: [
        learningObjectives[0],
        learningObjectives[1],
        `Prerequisite: ${prerequisites[0]}`,
      ],
      speakerNotes: `Frame why ${mod.title} appears at Week ${mod.week} of ${seed.title}. Ask learners to review the module quiz rubric early so they notice which verification checks will be tested.`,
    },
    {
      title: 'Core Concepts & Mental Model',
      sectionType: 'concepts',
      body: `${sentenceA} In ${seed.category}, practitioners treat ${mod.title.toLowerCase()} as a repeatable system rather than an ad-hoc task—separating raw inputs, transformation rules, and output validation checks so any colleague can audit the work.`,
      keyPoints: [
        takeawayLines[0] || `Anchor every decision in ${mod.title} on verifiable source inputs.`,
        'Separate assumptions, transformation logic, and presentation outputs cleanly.',
        `Difficulty context: ${seed.difficulty.toUpperCase()} standard expected in assessments.`,
      ],
      speakerNotes: `Walk slowly through the foundational definitions in "${sentenceA}". Contrast ad-hoc shortcuts with structured, auditable workflows.`,
    },
    {
      title: 'Step-by-Step Operational Workflow',
      sectionType: 'concepts',
      body: `${sentenceB} Executing this workflow consistently involves four sequential stages: (1) validate input completeness and format, (2) apply transparent rules or formulas, (3) cross-check sub-totals against control expectations, and (4) document exceptions prior to final delivery.`,
      keyPoints: [
        'Stage 1: Inspect source inputs for missing fields, unit mismatches, or stale dates.',
        'Stage 2: Apply named parameters or documented rules instead of hidden constants.',
        'Stage 3: Reconcile control totals before sharing outputs with stakeholders.',
      ],
      speakerNotes: 'Encourage students to map each stage to an actual file, table, or deliverable they manage in practice.',
    },
    {
      title: 'Inputs, Controls & Data Integrity Standards',
      sectionType: 'concepts',
      body: `${sentenceC} Strong output quality depends on preventive controls built upstream. Rather than hunting for anomalies after a deadline passes, design explicit validation gates that flag broken references, duplicated records, or out-of-range parameters immediately.`,
      keyPoints: [
        takeawayLines[1] || 'Enforce upfront schema, range, and sign conventions before processing.',
        'Keep an explicit change log whenever assumptions or rules are updated.',
        examples.checklistFocus,
      ],
      speakerNotes: 'Explain why preventive validation saves 5x more time than downstream debugging during exam sprints or client reviews.',
    },
    {
      title: 'Worked Example 1 — Baseline Calculation & Setup',
      sectionType: 'worked_example',
      body: `Apply the module rule to a clean baseline scenario: ${examples.baselineFormula} Notice how stating units, naming inputs explicitly, and recording the exact formula syntax prevent silent miscalculations when inputs scale.`,
      keyPoints: [
        'State all input quantities and units explicitly before running the calculation.',
        'Avoid hardcoded multipliers inside formulas or inline scripts.',
        'Verify the intermediate numerator/denominator magnitudes for sanity.',
      ],
      speakerNotes: 'Work through every step line-by-line on screen and ask learners to compute the same baseline output independently before revealing the result.',
    },
    {
      title: 'Worked Example 2 — Formula / Logic Execution Trace',
      sectionType: 'worked_example',
      body: `Trace how inputs flow step-by-step into final outputs: ${examples.traceSnippet} Tracking intermediate states makes debugging trivial whenever an aggregate figure disagrees with your benchmark.`,
      keyPoints: [
        'Inspect intermediate state transitions rather than only checking the final output.',
        'Confirm sign conventions, join keys, or account debits/credits at every step.',
        takeawayLines[2] || 'Reproducibility requires documenting each transformation step.',
      ],
      speakerNotes: 'Demonstrate where beginners commonly flip a sign, mis-join a table, or skip a reversal entry during this exact trace.',
    },
    {
      title: 'Worked Example 3 — Parameter Sensitivity & Reconciliation',
      sectionType: 'worked_example',
      body: `Real-world scenarios rarely hold steady at baseline assumptions. Consider this sensitivity test: ${examples.sensitivityCase} Evaluating boundary swings reveals which single assumption drives the majority of output variance.`,
      keyPoints: [
        'Stress-test key assumptions across conservative, base, and upside cases.',
        'Identify which variable creates the steepest marginal change in outcomes.',
        'Document reconciliation variances whenever historical actuals differ from projections.',
      ],
      speakerNotes: 'Show how sensitivity analysis upgrades a static answer into decision-ready insight tested on checkpoints and final exams.',
    },
    {
      title: 'Worked Example 4 — Applied Exam & Case Decision',
      sectionType: 'worked_example',
      body: q1
        ? `Exam-style scenario check: "${q1.prompt}" The correct reasoning confirms: ${q1.explanation} Always justify why competing alternatives fail structural or quantitative controls.`
        : `Decision walkthrough for ${mod.title}: evaluate competing options using documented rubric criteria (${mod.quizRubric || mod.keyTakeaways}) and reject choices that omit audit controls.`,
      keyPoints: [
        q1 ? `Target conclusion: ${q1.options[typeof q1.correct === 'number' ? q1.correct : q1.correct ? 0 : 1]}` : 'Anchor recommendations on quantified evidence.',
        'Rule out distractors by testing whether they preserve control totals.',
        'Link final recommendation directly to risk tolerance and deadline constraints.',
      ],
      speakerNotes: 'Discuss why distractors look plausible at first glance and teach the fast elimination check students can run during the timed Final Exam.',
    },
    {
      title: 'Edge Cases & Common Pitfalls (Part 1)',
      sectionType: 'edge_cases',
      body: `High-performing analysts anticipate failure cases before they corrupt results. Critical structural hazard: ${examples.edgeCaseDetail} Whenever an automated calculation looks unexpectedly clean or suspiciously zero, test specifically for this trap.`,
      keyPoints: [
        'Never ignore silent coercion, circular links, or NULL propagation.',
        'Test boundary inputs (zero, negative, missing, or duplicate keys) deliberately.',
        'Inspect exception rows separately instead of hiding errors with blanket suppression.',
      ],
      speakerNotes: 'Share concrete warning signs that signal this pitfall has occurred in live student or workplace deliverables.',
    },
    {
      title: 'Failure Modes & Diagnostic Recovery (Part 2)',
      sectionType: 'edge_cases',
      body: q2
        ? `Consider this diagnostic scenario: "${q2.prompt}" Key insight: ${q2.explanation} Rapid recovery relies on isolating the faulty input layer before rewriting downstream summaries.`
        : `When a reconciliation fails in ${mod.title}, bisect the pipeline from raw source -> transformation -> summary output. Fixing root-cause logic once resolves all downstream discrepancies cleanly.`,
      keyPoints: [
        'Isolate upstream data defects from formula/query logic errors first.',
        'Replace manual one-off overrides with systemic fixes in source rules.',
        'Re-run the full verification suite after every logic patch.',
      ],
      speakerNotes: 'Emphasize systematic root-cause debugging rather than patching symptoms manually in final report cells.',
    },
    {
      title: 'Boundary Conditions & Exception Governance',
      sectionType: 'edge_cases',
      body: `Every framework in ${seed.trackCode} has explicit scope limits. Document edge-case exceptions (such as partial periods, currency conversions, schema drift, or payer policy exclusions) in an exception log with owner approval rather than silently coercing records to fit.`,
      keyPoints: [
        'Flag scope exceptions explicitly with rationale and reviewer sign-off.',
        'Verify date-cutoff and currency/unit consistency across merged datasets.',
        'Confirm backward compatibility before altering shared templates or definitions.',
      ],
      speakerNotes: 'Remind learners that clear exception notes earn full rubric marks even when underlying real-world data is messy.',
    },
    {
      title: 'Verification & Audit Checklist',
      sectionType: 'checklist',
      body: `Before marking ${mod.title} complete or submitting graded work, run this mandatory quality gate: ${examples.checklistFocus} Keep zero unverified external claims and verify every calculation step twice.`,
      keyPoints: [
        'Checklist 1: Source inputs logged with dates, units, and owner accountability.',
        'Checklist 2: Logic/formulas inspected for hardcoding, edge-case traps, and sign accuracy.',
        `Checklist 3: ${examples.checklistFocus}`,
        'Checklist 4: Plain-language summary clearly states assumptions, result, and next step.',
      ],
      speakerNotes: 'Have learners adopt this 4-point checklist directly into their downloadable module worksheet.',
    },
    {
      title: 'Applied Mini-Exercise & Grading Rubric',
      sectionType: 'exercise',
      body: `Practice Task: ${mod.quizPrompt || `Design and validate a complete mini-deliverable applying ${mod.title} for ${seed.trackCode}.`} Evaluate your own draft against the official rubric before asking Kuzipa to mark it: ${mod.quizRubric || mod.keyTakeaways}`,
      keyPoints: [
        `Deliverable Prompt: ${mod.quizPrompt || `Apply ${mod.title} end-to-end with verification checks.`}`,
        `Grading Rubric: ${mod.quizRubric || mod.keyTakeaways}`,
        'Time target: 10–15 minutes structured response with clear reasoning.',
      ],
      speakerNotes: 'Give students time to attempt the mini-exercise cold without peeking at takeaways, then score against each rubric criterion.',
    },
    {
      title: 'Module Synthesis & Final Exam Readiness',
      sectionType: 'summary',
      body: `Summary of ${mod.title} (${seed.trackCode}): ${mod.keyTakeaways} ${q3 ? `Remember for exam review: "${q3.prompt}" — ${q3.explanation}` : ''} Note that the course Final Exam allows strictly 1 attempt with a 75% pass mark, so verify your module quiz mastery before launching the Final Exam.`,
      keyPoints: [
        takeawayLines[0] || `Mastered core mechanics of ${mod.title}.`,
        'Module quizzes remain retakable for unlimited practice.',
        'Final Exam requires 75%+ on 1 single attempt to unlock course certificate.',
      ],
      speakerNotes: 'Recap how this module links into the mid-course checkpoint / Final Exam and remind learners to download the worksheet outline for offline revision.',
    },
  ];

  // For 6-week courses, expand to 17 slides (within 15–22+ requirement)
  if (seed.durationWeeks >= 6) {
    baseSlides.push(
      {
        title: 'Extended Case Scenario — Multi-Variable Stress Test',
        sectionType: 'worked_example',
        body: `In 6-week mastery tracks (${seed.trackCode}), variables interact simultaneously. Combine baseline mechanics (${examples.baselineFormula}) with sensitivity shifts (${examples.sensitivityCase}) to trace second-order impacts on cash, accuracy, or operational SLAs across multiple reporting cycles.`,
        keyPoints: [
          'Model simultaneous stress shocks rather than single-variable changes in isolation.',
          'Quantify compounding effects across consecutive weeks or periods.',
          'Prepare contingency triggers for downside scenarios breaching policy thresholds.',
        ],
        speakerNotes: 'Walk through how multi-period compounding exposes weaknesses invisible in single-period textbook problems.',
      },
      {
        title: 'Peer Review & Documentation Sign-Off Protocol',
        sectionType: 'checklist',
        body: `Production-grade deliverables in ${seed.title} require clean handover. Package your workbook, scripts, or briefs with an executive readme listing input sources, version history, assumption bounds, and unresolved risks so another analyst can take over in under 10 minutes.`,
        keyPoints: [
          'Include a concise assumption & version table at the top of every deliverable.',
          'Confirm zero unverified external claims or orphaned temporary tabs.',
          'Attach clear reproduction steps for every table, chart, or KPI.',
        ],
        speakerNotes: 'Emphasize clarity and auditability as core differentiators of intermediate/advanced practitioners.',
      },
      {
        title: 'Capstone Readiness Drill & Diagnostic Check',
        sectionType: 'exercise',
        body: `Synthesize ${mod.title} with earlier ${seed.trackCode} modules: draft a 1-page diagnostic memo identifying one baseline metric, one edge-case risk (${examples.edgeCaseDetail}), and one measurable control check that protects output integrity under time pressure.`,
        keyPoints: [
          'Connect upstream inputs directly to executive KPIs and audit controls.',
          'Verify all calculations against control totals before drafting conclusions.',
          'Review checkpoint & capstone rubric standards prior to the 1-attempt Final Exam.',
        ],
        speakerNotes: 'Use this readiness drill as a bridge between weekly practice quizzes and the graded capstone/mid-term.',
      }
    );
  }

  const slides: ShortCourseSlide[] = baseSlides.map((s, idx) => ({
    ...s,
    id: `${modId}-s${idx + 1}`,
  }));

  const worksheetOutline = [
    `# ${seed.trackCode} — ${seed.title}`,
    `## Module ${modIndex + 1} Workbook & Checklist: ${mod.title} (Week ${mod.week})`,
    '',
    '### Learning Objectives',
    ...learningObjectives.map((obj, idx) => `${idx + 1}. ${obj}`),
    '',
    '### Prerequisites',
    ...prerequisites.map((pre) => `- ${pre}`),
    '',
    '### Worked Formula / Reference Trace',
    `- Baseline: ${examples.baselineFormula}`,
    `- Execution Trace: ${examples.traceSnippet}`,
    `- Sensitivity Note: ${examples.sensitivityCase}`,
    '',
    '### Edge-Case Guardrail',
    `- Watch out for: ${examples.edgeCaseDetail}`,
    '',
    '### Pre-Submission Audit Checklist',
    '- [ ] All raw inputs verified for completeness, units, and valid date ranges',
    '- [ ] Zero hardcoded constants inside calculated formulas or query filters',
    `- [ ] ${examples.checklistFocus}`,
    '- [ ] Key assumptions and exceptions documented clearly',
    '',
    '### Applied Mini-Exercise',
    mod.quizPrompt || `Complete an applied walkthrough demonstrating ${mod.title}.`,
    '',
    '### Self-Grading Rubric',
    mod.quizRubric || mod.keyTakeaways,
    '',
    `> Assessment Policy: Module quizzes are retakable for practice. The ${seed.trackCode} Final Exam enforces a 75% pass mark with strictly 1 attempt.`,
  ].join('\n');

  return {
    slides,
    learningObjectives,
    prerequisites,
    worksheetOutline,
  };
}

function buildQuestions(prefix: string, seeds: QuestionSeed[]): CatalogAssessmentQuestion[] {
  return seeds.map((q, idx) => {
    const isTf = q.type === 'true_false' || typeof q.correct === 'boolean' || q.options.length === 2;
    return {
      id: `${prefix}-q${idx + 1}`,
      question_type: isTf ? 'true_false' : 'mcq',
      prompt: q.prompt,
      options: [...q.options],
      correct_answer: q.correct,
      points: q.points ?? (isTf ? 1 : 2),
      explanation: q.explanation,
    };
  });
}

export function buildCatalogCourse(seed: CourseSeedInput): ShortCourse {
  const courseId = makeCatalogCourseId(seed.index);
  const codeSlug = seed.trackCode.toLowerCase();

  const modules: ShortCourseModule[] = seed.modules.map((m, idx) => {
    const rich = buildRichModuleSlides(seed, m, idx);
    return {
      id: `${codeSlug}-m${idx + 1}`,
      title: m.title,
      week: m.week,
      moduleType: m.moduleType ?? 'lesson',
      content: m.content.trim(),
      keyTakeaways: m.keyTakeaways.trim(),
      quizPrompt: m.quizPrompt.trim(),
      quizRubric: m.quizRubric.trim(),
      learningObjectives: rich.learningObjectives,
      prerequisites: rich.prerequisites,
      slides: rich.slides,
      worksheetOutline: rich.worksheetOutline,
    };
  });

  const assessments: CatalogAssessment[] = [];

  // Module quizzes (retakable for practice)
  seed.modules.forEach((m, idx) => {
    const moduleId = `${codeSlug}-m${idx + 1}`;
    const assessId = `${codeSlug}-quiz-${idx + 1}`;
    assessments.push({
      id: assessId,
      course_id: courseId,
      title: `Module ${idx + 1} Quiz: ${m.title}`,
      assessment_type: 'module_quiz',
      module_id: moduleId,
      time_limit_seconds: 600,
      pass_mark_percent: 60,
      max_attempts: null,
      is_graded: false,
      questions: buildQuestions(assessId, m.quizQuestions),
    });
  });

  // Graded checkpoint / mid-term / capstone if provided
  if (seed.checkpointQuestions && seed.checkpointQuestions.length > 0) {
    const kind = seed.checkpointKind ?? 'checkpoint';
    const assessId = `${codeSlug}-${kind}`;
    const defaultTitle =
      kind === 'midterm'
        ? `${seed.trackCode} Mid-Term Practical Assessment`
        : kind === 'capstone'
        ? `${seed.trackCode} Capstone Graded Review`
        : `${seed.trackCode} Mid-Course Checkpoint`;

    assessments.push({
      id: assessId,
      course_id: courseId,
      title: seed.checkpointTitle ?? defaultTitle,
      assessment_type: kind,
      module_id: modules[Math.floor(modules.length / 2)]?.id ?? null,
      time_limit_seconds: kind === 'capstone' ? 1800 : 1200,
      pass_mark_percent: 65,
      max_attempts: 2,
      is_graded: true,
      questions: buildQuestions(assessId, seed.checkpointQuestions),
    });
  }

  // Strict 1-attempt Final Exam (75% pass mark)
  const finalId = `${codeSlug}-final-exam`;
  assessments.push({
    id: finalId,
    course_id: courseId,
    title: `${seed.trackCode} Final Exam: ${seed.title}`,
    assessment_type: 'final_exam',
    module_id: null,
    time_limit_seconds: seed.durationWeeks >= 6 ? 2700 : 1800,
    pass_mark_percent: FINAL_EXAM_PASS_MARK_PERCENT,
    max_attempts: FINAL_EXAM_MAX_ATTEMPTS,
    is_graded: true,
    questions: buildQuestions(finalId, seed.finalExamQuestions),
  });

  return {
    id: courseId,
    course_number: seed.courseNumber,
    track_code: seed.trackCode,
    difficulty: seed.difficulty,
    duration_weeks: seed.durationWeeks,
    assessment_plan: seed.assessmentPlan,
    final_exam_pass_percent: FINAL_EXAM_PASS_MARK_PERCENT,
    final_exam_max_attempts: FINAL_EXAM_MAX_ATTEMPTS,
    assessments_config: assessments,
    title: seed.title,
    slug: makeCatalogSlug(seed.trackCode, seed.title),
    summary: seed.summary,
    category: seed.category,
    instructor_type: 'kuzipa',
    instructor_display_name: seed.instructorDisplayName ?? 'Kuzipa AI Faculty',
    lecturer_id: null,
    price_zmw: seed.priceZmw,
    modules_json: modules,
    created_at: '2026-12-19T00:00:00.000Z',
  };
}
