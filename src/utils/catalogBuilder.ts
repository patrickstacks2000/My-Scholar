import type {
  CatalogAssessment,
  CatalogAssessmentQuestion,
  ShortCourse,
  ShortCourseDifficulty,
  ShortCourseModule,
  ShortCourseSlide,
  SlideComparisonTable,
  SlideWorkedExample,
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
  workedExample: SlideWorkedExample;
  comparisonTable: SlideComparisonTable;
  sensitivityTable: SlideComparisonTable;
  checklistItems: string[];
  domainLabel: string;
}

function getDomainExamples(trackCode: string): DomainWorkedExamples {
  const prefix = trackCode.split('-')[0]?.toUpperCase() || 'GEN';
  switch (prefix) {
    case 'FIN':
      return {
        domainLabel: 'Financial Modelling & Analysis',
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
        workedExample: {
          title: 'Cash Flow Bridge & Margin Reconciliation',
          problem:
            'A trading firm records Opening Cash ZMW 45,000, Operating Cash Flow ZMW 32,000, CapEx ZMW 18,000, and Debt Repayment ZMW 9,000. Revenue is ZMW 240,000 with COGS ZMW 144,000.',
          steps: [
            'Compute Gross Profit: ZMW 240,000 - ZMW 144,000 = ZMW 96,000 (40.0% gross margin).',
            'Compute Free Cash Flow after CapEx: ZMW 32,000 - ZMW 18,000 = ZMW 14,000.',
            'Subtract Financing Outflow (Debt Repayment): ZMW 14,000 - ZMW 9,000 = ZMW 5,000 net cash change.',
            'Add Net Cash Change to Opening Cash: ZMW 45,000 + ZMW 5,000 = ZMW 50,000 Closing Cash.',
          ],
          solution: 'Closing Cash = ZMW 50,000; Balance Sheet check row must return 0.00 variance.',
        },
        comparisonTable: {
          caption: 'Model Hygiene: Fragile vs Audit-Ready Workbook Design',
          headers: ['Criterion', 'Fragile Approach', 'Audit-Ready Standard'],
          rows: [
            ['Assumptions', 'Embedded inside cell formulas', 'Dedicated blue-font Inputs tab'],
            ['Balance Check', 'Eyeballed manually at close', 'Automated Assets - (L+E) = 0.00 row'],
            ['Error Handling', 'Silent #DIV/0! or blank cells', 'Explicit IFERROR with audit warning flag'],
          ],
        },
        sensitivityTable: {
          caption: 'Operating Margin Impact Matrix (bps vs Base)',
          headers: ['Scenario', 'Rev Growth', 'Cost Inflation', 'Margin Impact'],
          rows: [
            ['Conservative', '+3.0%', '7.0%', '-210 bps'],
            ['Base Case', '+6.0%', '6.0%', '0 bps'],
            ['Upside', '+9.0%', '4.0%', '+240 bps'],
          ],
        },
        checklistItems: [
          'Color-code hardcoded inputs separately from linked formulas',
          'Verify Assets = Liabilities + Equity returns 0.00 in every period',
          'Break debt-interest circularity using Beginning Debt or toggle',
          'Reconcile Cash Flow ending balance directly to Balance Sheet cash',
        ],
      };
    case 'ACC':
      return {
        domainLabel: 'Accounting & Ledger Control',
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
        workedExample: {
          title: 'Month-End Accrual & Trial Balance Verification',
          problem:
            'Unbilled consulting services of ZMW 14,500 are earned before period close, and total pre-adjustment Assets stand at ZMW 310,000 (Liabilities ZMW 125,000, Equity ZMW 185,000).',
          steps: [
            'Post accrual entry: Dr Accounts Receivable ZMW 14,500 / Cr Service Revenue ZMW 14,500.',
            'Verify entry balance: ZMW 14,500 Debits - ZMW 14,500 Credits = 0.00.',
            'Update equation: Assets = ZMW 324,500; Equity rises by ZMW 14,500 revenue to ZMW 199,500.',
            'Confirm equation check: ZMW 324,500 = ZMW 125,000 + ZMW 199,500.',
          ],
          solution: 'Balanced post-adjustment equation at ZMW 324,500 with zero suspense items.',
        },
        comparisonTable: {
          caption: 'Inventory Costing Comparison (Rising Unit Prices)',
          headers: ['Method', 'Ending Inventory', 'COGS Impact', 'Reported Profit'],
          rows: [
            ['FIFO', 'Highest (newer costs)', 'Lowest', 'Highest'],
            ['Weighted Average', 'Intermediate', 'Moderate', 'Moderate'],
            ['Specific ID', 'Exact lot cost', 'Exact lot cost', 'Exact match'],
          ],
        },
        sensitivityTable: {
          caption: 'Reconciliation Tolerance & Close Status',
          headers: ['Control Area', 'Target Variance', 'Action if Breached'],
          rows: [
            ['AR Sub-Ledger vs GL', 'ZMW 0.00', 'Audit unposted credit notes'],
            ['Bank vs Cashbook', 'ZMW 0.00 after timing', 'Log deposits in transit'],
            ['VAT Control Account', 'Matches return schedule', 'Trace tax code mapping'],
          ],
        },
        checklistItems: [
          'Confirm every journal entry sums Debits = Credits exactly',
          'Reconcile AR, AP, and Inventory sub-ledgers to GL control accounts',
          'Review suspense and clearing accounts down to zero before close',
          'Archive supporting invoices and approval signatures by period',
        ],
      };
    case 'DAT':
      return {
        domainLabel: 'Data Analytics & SQL Engineering',
        baselineFormula:
          "SQL Aggregation Guard: SELECT course_id, COUNT(DISTINCT user_id) AS learners FROM enrollments WHERE status = 'active' GROUP BY course_id HAVING COUNT(DISTINCT user_id) >= 5;",
        traceSnippet:
          'Pipeline Idempotency Trace: Read CSV/table -> validate schema & non-null primary keys -> normalize ISO timestamps -> execute UPSERT ON CONFLICT (record_id) DO UPDATE.',
        sensitivityCase:
          'Query Fan-Out Example: Joining Orders (1,000 rows) directly to OrderLines (3,200 rows) inflates header totals 3.2x unless OrderLines is pre-aggregated before joining.',
        edgeCaseDetail:
          'NULL propagation in SQL NOT IN (subquery) returns zero rows if any subquery value is NULL; always prefer NOT EXISTS or LEFT JOIN ... WHERE key IS NULL.',
        checklistFocus:
          'Row-count reconciliation and primary-key uniqueness assertions pass before publishing tables or BI dashboards.',
        workedExample: {
          title: 'Fixing a Many-to-One Join Fan-Out',
          problem:
            'Orders has 1,000 rows (total order_tax = ZMW 12,000). Joining directly to OrderLines (3,200 rows) reports SUM(order_tax) = ZMW 38,400.',
          steps: [
            'Diagnose grain mismatch: Orders grain is 1 row/order; OrderLines grain is 1 row/item.',
            'Pre-aggregate OrderLines by order_id inside a CTE: SUM(line_amount) AS items_total.',
            'Join Orders to the aggregated CTE on order_id (now strictly 1:1).',
            'Re-check row count (1,000 rows) and SUM(order_tax) = ZMW 12,000.',
          ],
          solution: 'Pre-aggregation eliminates the 3.2x inflation and preserves exact reconciliation.',
        },
        comparisonTable: {
          caption: 'SQL Join & Anti-Join Patterns',
          headers: ['Pattern', 'NULL Behavior', 'When to Use'],
          rows: [
            ['INNER JOIN', 'Drops non-matching rows', 'Records required on both tables'],
            ['LEFT JOIN', 'Preserves left with NULL right', 'Finding zero-activity accounts'],
            ['NOT EXISTS', 'Safe against NULL values', 'Reliable anti-join filtering'],
            ['NOT IN (subquery)', 'Returns 0 rows if any NULL', 'Avoid on nullable columns'],
          ],
        },
        sensitivityTable: {
          caption: 'Pipeline Quality Gate Matrix',
          headers: ['Check', 'Threshold', 'Failure Action'],
          rows: [
            ['Primary Key Uniqueness', '100% unique', 'Halt load and quarantine dupes'],
            ['Row-Count Drift', 'Within ±1% of source', 'Alert owner and compare dates'],
            ['Null Rate (Required Cols)', '0% nulls', 'Reject malformed batch'],
          ],
        },
        checklistItems: [
          'Verify table grain before writing any multi-table JOIN',
          'Use COUNT(DISTINCT id) and pre-aggregation CTEs to prevent fan-out',
          'Replace NOT IN subqueries with NOT EXISTS on nullable keys',
          'Reconcile published dashboard KPIs back to raw source row counts',
        ],
      };
    case 'AI':
      return {
        domainLabel: 'Applied AI & Verification Workflows',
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
        workedExample: {
          title: 'Hardening a Summary Prompt Against Unsupported Claims',
          problem:
            'An open-ended prompt produces confident statistics that do not exist in the attached policy memo.',
          steps: [
            'Bound the source context inside clear delimiters (<<<SOURCE>>> ... <<<END>>>).',
            'Add a hard refusal rule: "If a figure is absent from SOURCE, output NOT PROVIDED."',
            'Require a structured table with Claim, Source Quote, and Verification Status columns.',
            'Lower temperature to 0.1 and audit every numeric figure against the raw memo.',
          ],
          solution: 'Zero unsupported numbers leak into the final brief; missing facts are flagged cleanly.',
        },
        comparisonTable: {
          caption: 'Prompt Design Controls & Reliability Impact',
          headers: ['Setting / Pattern', 'Loose Prompt', 'Structured Contract'],
          rows: [
            ['Temperature', '0.7 - 1.0 (variable)', '0.0 - 0.2 (deterministic)'],
            ['Output Format', 'Free-form prose', 'Strict JSON or table schema'],
            ['Missing Facts', 'Risk of guessing', 'Explicit "Not in source" refusal'],
          ],
        },
        sensitivityTable: {
          caption: 'Constraint Placement vs Instruction Adherence',
          headers: ['Placement', 'Adherence Level', 'Recommendation'],
          rows: [
            ['Buried mid-prompt', 'Moderate / drops under length', 'Avoid for critical rules'],
            ['Top system block', 'High', 'State role and hard limits'],
            ['Top + closing echo', 'Highest', 'Repeat exact output schema'],
          ],
        },
        checklistItems: [
          'Enclose authoritative source material in explicit delimiters',
          'Require explicit refusal when requested facts are missing from context',
          'Validate JSON/table outputs programmatically before downstream use',
          'Verify every statistic, name, and citation against primary records',
        ],
      };
    case 'RES':
      return {
        domainLabel: 'Research Design & Quantitative Analysis',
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
        workedExample: {
          title: 'IQR Outlier Screening & Survey Code Audit',
          problem:
            'A household survey (N = 420) contains 12 duplicate IDs and an income column where "99" occasionally represents "Declined to state" alongside valid values (Q1 = 18, Q3 = 42).',
          steps: [
            'Deduplicate strictly by respondent_id: 420 - 12 = 408 unique observations.',
            'Recode sentinel code 99 (non-response) to system missing BEFORE computing summaries.',
            'Compute IQR = Q3 - Q1 = 42 - 18 = 24; upper fence = 42 + 1.5(24) = 78.',
            'Inspect flagged observations > 78 for entry errors versus legitimate high earners.',
          ],
          solution: 'Clean analytical sample with documented N counts and unbiased summary statistics.',
        },
        comparisonTable: {
          caption: 'Handling Missing Survey Responses',
          headers: ['Strategy', 'Bias Risk', 'Appropriate Condition'],
          rows: [
            ['Listwise Deletion', 'High if MAR/MNAR', 'Missingness < 5% and random'],
            ['Mean Imputation', 'Understates variance', 'Avoid in inferential regression'],
            ['Multiple Imputation', 'Low under MAR', 'Missingness > 10% with auxiliaries'],
          ],
        },
        sensitivityTable: {
          caption: 'Sample Reconciliation Flow',
          headers: ['Cleaning Step', 'Removed / Flagged', 'Remaining N'],
          rows: [
            ['Raw Export', '0', '420'],
            ['Duplicate ID Removal', '12', '408'],
            ['Sentinel Code Recode', '14 marked missing', '394 valid income'],
          ],
        },
        checklistItems: [
          'Keep raw survey files read-only and script all recodes reproducibly',
          'Convert sentinel codes (e.g., 99, -999) to missing prior to statistics',
          'Document exact sample attrition N at every cleaning step',
          'Verify Cronbach/regression diagnostics match published codebook labels',
        ],
      };
    case 'OPS':
      return {
        domainLabel: 'Operations, Procurement & Project Delivery',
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
        workedExample: {
          title: 'Earned Value Health Check & Weighted Vendor Bid',
          problem:
            'At Month 3, Planned Value PV = ZMW 100,000, Earned Value EV = ZMW 80,000, and Actual Cost AC = ZMW 100,000. Two vendors bid for a recovery package.',
          steps: [
            'Compute SPI = EV / PV = 80,000 / 100,000 = 0.80 (20% behind schedule).',
            'Compute CPI = EV / AC = 80,000 / 100,000 = 0.80 (ZMW 0.80 value earned per ZMW 1 spent).',
            'Score Vendor A: (85 x 0.40) + (70 x 0.30) + (90 x 0.20) + (100 x 0.10) = 83.0.',
            'Verify delivery lead time protects critical path zero-float tasks.',
          ],
          solution: 'Project requires corrective recovery plan; Vendor A leads weighted technical evaluation at 83.0.',
        },
        comparisonTable: {
          caption: 'Earned Value Variance Interpretation',
          headers: ['Metric', 'Formula', '< 1.0 Meaning', '>= 1.0 Meaning'],
          rows: [
            ['SPI', 'EV / PV', 'Behind schedule', 'On or ahead of schedule'],
            ['CPI', 'EV / AC', 'Over budget', 'On or under budget'],
            ['Float (Slack)', 'LS - ES', 'Critical delay risk', 'Schedule buffer available'],
          ],
        },
        sensitivityTable: {
          caption: 'Weighted Procurement Scoring Matrix',
          headers: ['Criterion', 'Weight', 'Vendor A Raw', 'Weighted Score'],
          rows: [
            ['Technical Spec', '40%', '85', '34.0'],
            ['Unit Price', '30%', '70', '21.0'],
            ['Lead Time SLA', '20%', '90', '18.0'],
            ['Compliance', '10%', '100', '10.0'],
          ],
        },
        checklistItems: [
          'Lock baseline scope, budget, and milestone dates before execution',
          'Track SPI and CPI jointly — never report schedule without cost',
          'Document vendor scoring weights prior to opening commercial bids',
          'Assign one named owner and trigger date to every critical-path risk',
        ],
      };
    case 'MKT':
      return {
        domainLabel: 'Marketing Analytics & Funnel Optimization',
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
        workedExample: {
          title: 'Campaign Contribution ROI & CAC Calculation',
          problem:
            'A campaign spends ZMW 2,400, earns 2,000 clicks, generates 200 signups, and converts 30 paid orders at ZMW 180 unit contribution margin.',
          steps: [
            'Signup Conversion Rate = 200 / 2,000 = 10.0%.',
            'Close Rate = 30 / 200 = 15.0%.',
            'Total Contribution = 30 x ZMW 180 = ZMW 5,400.',
            'ROI = (ZMW 5,400 - ZMW 2,400) / ZMW 2,400 = 125%; CAC = ZMW 2,400 / 30 = ZMW 80.',
          ],
          solution: 'Campaign generates 125% net ROI at ZMW 80 CAC (well below ZMW 180 contribution).',
        },
        comparisonTable: {
          caption: 'Vanity Metrics vs Decision Metrics',
          headers: ['Channel Stage', 'Vanity Metric', 'Decision Metric'],
          rows: [
            ['Acquisition', 'Raw impressions', 'Cost per Qualified Click'],
            ['Activation', 'Page views', 'Signup Conversion Rate (%)'],
            ['Revenue', 'Gross revenue only', 'Contribution Margin vs CAC'],
          ],
        },
        sensitivityTable: {
          caption: 'CAC Sensitivity vs LTV Payback',
          headers: ['CAC (ZMW)', 'Contribution LTV (ZMW)', 'Net Margin / Customer'],
          rows: [
            ['80', '160', '+80 (Healthy)'],
            ['110', '160', '+50 (Monitor)'],
            ['140', '160', '+20 (Risk zone)'],
          ],
        },
        checklistItems: [
          'Enforce lowercase UTM naming taxonomy across all external links',
          'Never place UTM tags on internal site navigation buttons',
          'Deduplicate conversion events using unique order transaction IDs',
          'Report ROAS alongside net contribution margin and CAC',
        ],
      };
    case 'POL':
      return {
        domainLabel: 'Policy, Grant Management & M&E',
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
        workedExample: {
          title: 'Grant Burn-Rate Variance & Indicator Audit',
          problem:
            'A 10-month grant totals ZMW 500,000. At the end of Month 5, cumulative expenditure is ZMW 190,000 while reported training reach is 410 participants.',
          steps: [
            'Compute planned linear burn at Month 5: ZMW 500,000 x (5/10) = ZMW 250,000.',
            'Compute variance: (ZMW 190,000 - ZMW 250,000) / ZMW 250,000 = -24.0% (underspend).',
            'Deduplicate attendance registers by participant ID to verify unique reach.',
            'Flag procurement bottlenecks causing underspend before Q3 donor review.',
          ],
          solution: '24% underspend variance logged with recovery timeline and audited unique headcount.',
        },
        comparisonTable: {
          caption: 'Results Chain Indicator Levels',
          headers: ['Level', 'Definition', 'Verification Source'],
          rows: [
            ['Input', 'Budget, staff, equipment', 'Approved budget & HR log'],
            ['Output', 'Immediate workshops/kits', 'Signed attendance & delivery note'],
            ['Outcome', 'Sustained practice change', 'Follow-up survey / test'],
          ],
        },
        sensitivityTable: {
          caption: 'Disaggregation Diagnostic Example',
          headers: ['Segment', 'Target Rate', 'Actual Rate', 'Action'],
          rows: [
            ['Urban Districts', '80%', '88%', 'Maintain delivery'],
            ['Rural Districts', '80%', '45%', 'Add mobile outreach'],
            ['Aggregate', '80%', '82%', 'Do not stop at aggregate!'],
          ],
        },
        checklistItems: [
          'Link every indicator to Baseline, Target, Frequency, and Means of Verification',
          'Deduplicate beneficiary IDs before reporting cumulative quarterly reach',
          'Disaggregate headline metrics by gender, age, and district',
          'Match all claimed expenses against grant allowable-cost clauses',
        ],
      };
    case 'HLT':
      return {
        domainLabel: 'Healthcare Operations & Revenue Cycle',
        baselineFormula:
          'Clean Claim Rate = (Claims Accepted on First Pass / Total Claims Submitted) x 100. Raising first-pass acceptance from 78% to 94% on 1,500 monthly claims eliminates 240 rework cycles.',
        traceSnippet:
          'Tariff Reconciliation Trace: Billed Tariff ZMW 420 vs Contracted Fee Schedule ZMW 380 -> Contractual Adjustment ZMW 40 + Co-Pay ZMW 30 -> Expected Payer Remittance ZMW 350.',
        sensitivityCase:
          'Denial Root-Cause Pareto: If 62% of rejections stem from missing pre-authorization numbers and invalid ICD diagnosis linkage, front-desk validation fixes most revenue leakage.',
        edgeCaseDetail:
          'Bundled procedure tariffs prohibit billing component consumables separately unless payer policy specifies a carve-out modifier.',
        checklistFocus:
          'Patient eligibility, pre-authorization reference, diagnosis-procedure pairing, and filing deadline checks pass before batch submission.',
        workedExample: {
          title: 'Tariff Reconciliation & Clean Claim Impact',
          problem:
            'A clinic submits 1,500 claims/month with 78% first-pass acceptance. On a sample procedure billed at ZMW 420, the contracted fee is ZMW 380 and patient co-pay is ZMW 30.',
          steps: [
            'Calculate contractual adjustment: ZMW 420 - ZMW 380 = ZMW 40 (write-off, not collectible).',
            'Calculate expected payer remittance: ZMW 380 - ZMW 30 co-pay = ZMW 350.',
            'Compute rework volume at 78% clean claim rate: 1,500 x 0.22 = 330 reworked claims.',
            'Raising clean claims to 94% leaves only 90 reworks (240 cycles saved monthly).',
          ],
          solution: 'Expected payer remittance is ZMW 350; front-end checks eliminate 240 rework claims/month.',
        },
        comparisonTable: {
          caption: 'Claim Denial Categories & Preventive Controls',
          headers: ['Denial Reason', 'Share of Rework', 'Preventive Gate'],
          rows: [
            ['Missing Pre-Auth', '38%', 'Front-desk auth check before service'],
            ['Diagnosis-Code Mismatch', '24%', 'Clinical coding validation table'],
            ['Timely Filing Breach', '18%', '48-hour post-discharge queue alert'],
          ],
        },
        sensitivityTable: {
          caption: 'Clean Claim Rate Operational Impact (1,500 claims/mo)',
          headers: ['Clean Claim %', 'Rejected Claims', 'Estimated Admin Hours'],
          rows: [
            ['78%', '330', '82.5 hrs'],
            ['88%', '180', '45.0 hrs'],
            ['94%', '90', '22.5 hrs'],
          ],
        },
        checklistItems: [
          'Verify active member eligibility and benefit caps before service',
          'Attach valid pre-authorization references to applicable claims',
          'Confirm ICD diagnosis code justifies every billed procedure line',
          'Check bundled tariff rules to avoid duplicate consumable billing',
        ],
      };
    case 'AGR':
      return {
        domainLabel: 'Agribusiness & Supply Chain Economics',
        baselineFormula:
          'Unit Contribution Margin = Realized Farm-Gate Price (ZMW 6.80/kg) - Variable Cost (ZMW 4.30/kg including seed, fertilizer, harvest, shrinkage) = ZMW 2.50/kg contribution.',
        traceSnippet:
          'Shrinkage-Adjusted Break-Even: Harvested 10,000 kg -> 8% post-harvest moisture/spoilage loss -> 9,200 kg sellable yield. Fixed overhead ZMW 18,400 requires selling price >= ZMW 2.00/kg above variable cost.',
        sensitivityCase:
          'Route-to-Market Trade-off: Direct wholesale yields ZMW 6.80/kg minus ZMW 0.90/kg transport & spoilage risk (ZMW 5.90 net) vs aggregator pick-up at ZMW 5.50/kg immediate cash.',
        edgeCaseDetail:
          'Computing profit per harvested ton rather than sellable grade-A weight overstates cash margin when sorting rejects reach 10-15%.',
        checklistFocus:
          'Weight-ticket reconciliation, moisture/spoilage deduction, and transport cost per kg are verified per lot.',
        workedExample: {
          title: 'Shrinkage-Adjusted Lot Margin & Break-Even',
          problem:
            'A grower harvests 10,000 kg with 8% post-harvest shrinkage, variable cost ZMW 4.30/kg (on sellable weight), fixed overhead ZMW 18,400, and market price ZMW 6.80/kg.',
          steps: [
            'Calculate sellable volume: 10,000 x (1 - 0.08) = 9,200 kg.',
            'Compute contribution margin/kg: ZMW 6.80 - ZMW 4.30 = ZMW 2.50/kg.',
            'Total contribution: 9,200 x ZMW 2.50 = ZMW 23,000.',
            'Net lot profit: ZMW 23,000 - ZMW 18,400 fixed overhead = ZMW 4,600.',
          ],
          solution: 'Lot generates ZMW 4,600 net profit; break-even margin above variable cost is ZMW 2.00/kg.',
        },
        comparisonTable: {
          caption: 'Route-to-Market Net Price Comparison',
          headers: ['Channel', 'Gross Price/kg', 'Logistics & Risk/kg', 'Net Cash/kg'],
          rows: [
            ['Direct Wholesale', 'ZMW 6.80', 'ZMW 0.90', 'ZMW 5.90'],
            ['Aggregator Pick-up', 'ZMW 5.50', 'ZMW 0.00', 'ZMW 5.50'],
            ['Retail Contract', 'ZMW 7.20', 'ZMW 1.50 (grading)', 'ZMW 5.70'],
          ],
        },
        sensitivityTable: {
          caption: 'Post-Harvest Shrinkage Impact on Sellable Yield (10,000 kg)',
          headers: ['Shrinkage %', 'Sellable kg', 'Contribution @ ZMW 2.50/kg'],
          rows: [
            ['4%', '9,600', 'ZMW 24,000'],
            ['8%', '9,200', 'ZMW 23,000'],
            ['14%', '8,600', 'ZMW 21,500'],
          ],
        },
        checklistItems: [
          'Reconcile harvest weight tickets against net weighed sale tickets',
          'Deduct moisture loss, spoilage, and grade rejects before pricing',
          'Include handling, sacks, and transport per kg in variable cost',
          'Compare net realized cash price and payment delay across buyers',
        ],
      };
    case 'SYS':
      return {
        domainLabel: 'Digital Systems & Productivity Governance',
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
        workedExample: {
          title: 'Designing a 3-2-1 Backup & Naming Standard',
          problem:
            'A research team stores dissertation drafts and raw datasets only on one laptop desktop using names like final_LATEST_fixed.docx.',
          steps: [
            'Apply ISO naming convention: YYYY-MM-DD_project_doc_vNN.ext.',
            'Keep Copy 1 on local working drive with structured /01_Raw, /02_Working, /03_Final folders.',
            'Sync Copy 2 automatically to encrypted cloud storage with version history enabled.',
            'Export Copy 3 monthly to an offline external drive and test opening one archived file.',
          ],
          solution: 'Resilient 3-2-1 archive with tested recovery and zero ambiguous draft overwrites.',
        },
        comparisonTable: {
          caption: 'File Organization: Ad-Hoc vs Structured System',
          headers: ['Practice', 'Ad-Hoc Habit', 'Structured Standard'],
          rows: [
            ['File Naming', 'final_v2_REAL.docx', '2026-12-19_thesis_v03.docx'],
            ['Raw Data', 'Edited directly in place', 'Read-only /01_Raw folder'],
            ['Backups', 'Single laptop drive', '3-2-1 rule + restore test'],
          ],
        },
        sensitivityTable: {
          caption: 'Recovery Time & Risk Exposure',
          headers: ['Backup Tier', 'Data Loss Risk', 'Restore Effort'],
          rows: [
            ['No backup', 'Total loss on theft/failure', 'Impossible'],
            ['Cloud sync only', 'Low (watch deletions)', 'Minutes'],
            ['3-2-1 + versions', 'Minimal', 'Fast & verified'],
          ],
        },
        checklistItems: [
          'Enforce ISO date prefixes (YYYY-MM-DD) and sequential version numbers',
          'Separate read-only raw sources from working analytical files',
          'Maintain 3-2-1 backups and perform a quarterly restore check',
          'Verify sharing permissions follow least-privilege access rules',
        ],
      };
    default: // COM & general
      return {
        domainLabel: 'Executive Communication & Structured Writing',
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
        workedExample: {
          title: 'Compressing a Passive Memo into a BLUF Brief',
          problem:
            'A draft opens with 2 pages of historical context and writes: "It is recommended by the team that management consider reviewing supplier terms in order to possibly improve delivery."',
          steps: [
            'Move the core recommendation directly into line 1 (BLUF).',
            'Replace passive phrasing with an active verb, owner, and deadline.',
            'Add one quantified impact figure verified against the operations table.',
            'Place background methodology into a concise appendix below the decision ask.',
          ],
          solution:
            'Revised opener: "Review Tier-1 supplier terms by Friday to cut Q3 delivery delays by 18%."',
        },
        comparisonTable: {
          caption: 'Academic Narrative vs Executive Brief Style',
          headers: ['Element', 'Buried Narrative', 'BLUF Executive Brief'],
          rows: [
            ['Opening Line', 'Historical background', 'Clear decision recommendation'],
            ['Evidence', 'Long paragraphs', '3 quantified bullet points'],
            ['Closing', 'General summary', 'Named owner + specific deadline'],
          ],
        },
        sensitivityTable: {
          caption: 'Reader Attention by Document Placement',
          headers: ['Section', 'Executive Read Rate', 'Content Priority'],
          rows: [
            ['Page 1 Top Box', '95%+', 'Decision ask + key numbers'],
            ['Body Headings', '65%', 'Claim-led topic sentences'],
            ['Appendix Tables', '20% (reference)', 'Full formulas & raw sensitivity'],
          ],
        },
        checklistItems: [
          'Lead with the primary recommendation in the first two sentences',
          'Quantify claims using exact figures verified against source tables',
          'Convert passive hedging clauses into active subject-verb statements',
          'End with concrete next actions, named owners, and target deadlines',
        ],
      };
  }
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function buildRichUnitSlides(
  seed: CourseSeedInput,
  mod: ModuleSeed,
  unitIndex: number,
  totalUnits: number,
  isExtendedUnit: boolean,
  unitId: string
): {
  slides: ShortCourseSlide[];
  learningObjectives: string[];
  prerequisites: string[];
  worksheetOutline: string;
} {
  const examples = getDomainExamples(seed.trackCode);
  const sentences = splitSentences(mod.content);
  const sentenceA = sentences[0] || mod.content;
  const sentenceB = sentences.slice(1, 3).join(' ') || mod.content;
  const sentenceC = sentences.slice(3).join(' ') || mod.keyTakeaways;
  const takeawayLines = mod.keyTakeaways
    .split(/[.;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 6);

  const slidesPerUnit = seed.durationWeeks >= 6 ? 8 : 7;

  const learningObjectives = [
    `Explain the core principles and operational workflow behind ${mod.title} in ${seed.trackCode}.`,
    `Apply step-by-step ${examples.domainLabel.toLowerCase()} formulas, checks, and reference tables reliably.`,
    `Diagnose common edge cases, reconciliation mismatches, and execution traps prior to sign-off.`,
    `Complete the applied practice exercise and audit checklist for Unit ${unitIndex + 1} of ${totalUnits}.`,
  ];

  const prerequisites =
    unitIndex === 0
      ? [
          `Foundational familiarity with ${seed.category} terminology and structured problem-solving.`,
          `Download the Unit 1 PDF workbook to work through tables and lined exercises offline.`,
        ]
      : [
          `Completion of Unit ${unitIndex} concepts, worked example trace, and verification checklist.`,
          `Working grasp of key takeaways and error-handling standards from earlier weeks.`,
        ];

  const q1 = mod.quizQuestions[0];
  const q2 = mod.quizQuestions[1];
  const q3 = mod.quizQuestions[2];

  const regionalFraming = `In Zambian and wider Southern African organizations—whether managing Kwacha-denominated operating budgets in Lusaka, coordinating regional supply chains across the Copperbelt, or auditing institutional datasets—practitioners are judged not just on knowing a textbook definition, but on proving how raw evidence becomes a defensible decision under real constraints such as intermittent connectivity, fluctuating input costs, or incomplete source logs.`;

  const commonPitfallBase = [
    `Skipping input verification before applying "${mod.title}" formulas or rules—always check units, currency (ZMW vs USD), dates, and missing/sentinel records first.`,
    examples.edgeCaseDetail,
    `Reporting a headline number or conclusion without stating the underlying assumptions and reconciliation check row.`,
  ];

  const rawSlides: Array<Omit<ShortCourseSlide, 'id'>> = [
    {
      title: 'Objectives, Scope & Unit Roadmap',
      sectionType: 'objectives',
      body: [
        `Welcome to Unit ${unitIndex + 1} of ${totalUnits} (${seed.trackCode} · Week ${mod.week}): "${mod.title}". This unit is designed as a full university-level lecture module rather than a brief executive summary. Over the next ${slidesPerUnit} structured lessons, we build from foundational principles into transparent step-by-step workflows, numerical worked cases, boundary-condition diagnostics, quality-assurance gates, and exam-ready practice prompts.`,
        `Core Concept Breakdown: ${sentenceA} Before diving into formulas or technical templates, pause to map why this topic sits at this exact position in the ${seed.title} curriculum. In ${seed.category}, downstream decisions fail whenever teams jump straight into tools without agreeing on scope, definitions, reporting boundaries, and sign-off criteria.`,
        regionalFraming,
        `How to Study This Unit: Read each concept block carefully, attempt the worked example steps on paper before revealing the final check line, tick off every item in the interactive audit checklist, and record your written answer to the Self-Check Question at the bottom of each slide. Remember that practice quizzes inside each unit can be retaken freely for mastery, whereas the ${seed.trackCode} Final Exam enforces a strict 75% pass mark with 1 attempt only.`,
      ].join('\n\n'),
      keyPoints: [
        learningObjectives[0],
        learningObjectives[1],
        `Prerequisite: ${prerequisites[0]}`,
        `Mastery Standard: Aim for >= 80% on unit practice checks before attempting the 1-attempt Final Exam.`,
      ],
      commonPitfalls: [
        `Treating Unit ${unitIndex + 1} as passive skimming instead of working through calculations and reflection prompts actively.`,
        `Jumping to the final worked result without reproducing the intermediate setup steps.`,
      ],
      speakerNotes: `Open the session by explaining how "${mod.title}" connects directly to both workplace deliverables and graded examination marks in ${seed.title}. Ask learners to identify one real file, budget, dataset, or report from their current studies or employment where unclear scope caused rework. Emphasize that strong performance on the 75% Final Exam comes from disciplined reading and independent scratch-work rather than last-minute cramming.`,
      checklist: [
        `Reviewed all ${slidesPerUnit} slides in the Unit ${unitIndex + 1} roadmap for "${mod.title}"`,
        prerequisites[0],
        'Set aside uninterrupted focus time with scratch paper or the enrolled PDF workbook',
        'Identified the core decision or exam question this unit equips you to answer',
      ],
      practicePrompt: {
        prompt: `In 3–4 sentences, describe one real academic or workplace problem in ${seed.category} where applying "${mod.title}" systematically would prevent costly rework or marking deductions.`,
        hint: `Connect your answer directly to ${learningObjectives[0]}`,
        rubric: 'Full credit names a concrete scenario, identifies what breaks without structured scope, and states the exact deliverable you expect to verify by the end of this unit.',
      },
    },
    {
      title: 'Core Concepts & Structured Framework',
      sectionType: 'concepts',
      body: [
        `Core Concept Breakdown: ${sentenceA} ${sentenceB} In rigorous ${seed.category} practice, mastering a concept means being able to separate three distinct layers at all times: (1) raw source evidence and stated assumptions, (2) transparent transformation logic or analytical rules, and (3) final interpreted outputs formatted for review by lecturers, managers, auditors, or stakeholders.`,
        `Why Structural Separation Matters: ${examples.domainLabel} breaks down when practitioners mix assumptions directly inside formulas, bury key definitions inside narrative paragraphs, or skip documenting intermediate steps. When an error is later spotted—or when a peer asks why a result shifted after a fuel-price, tax, or sample change—only a layered structure lets you trace and defend the answer in minutes rather than rebuilding from scratch.`,
        `${isExtendedUnit ? `Applied Integration Context: As an extended workshop in ${seed.trackCode}, this unit deliberately links ideas from earlier weeks into a complete decision-ready artefact. Notice how upstream data quality dictates the ceiling on downstream analytical credibility.` : `Real-World Framing: ${regionalFraming}`}`,
        `Study the comparison table below closely. Contrast every weak/ad-hoc habit against the audit-ready professional standard, and ask yourself which column currently describes your own coursework drafts, spreadsheets, queries, or memos.`,
      ].join('\n\n'),
      keyPoints: [
        takeawayLines[0] || `Anchor every decision in ${mod.title} on verifiable source inputs.`,
        'Separate assumptions, calculation rules, and presentation outputs cleanly.',
        `Curriculum standard: ${seed.difficulty.toUpperCase()} depth across all ${totalUnits} units.`,
        'Every reported claim must trace directly back to documented evidence or a clear formula.',
      ],
      commonPitfalls: commonPitfallBase,
      speakerNotes: `Walk slowly across each row of the comparison table. Have learners call out examples of fragile habits they have encountered in past exams or group assignments—such as hardcoded assumptions, unlabeled tables, or unstated definitions. Highlight the exam grading nuance: markers award partial method marks only when your framework separates setup, logic, and final conclusion visibly.`,
      comparisonTable: examples.comparisonTable,
      practicePrompt: {
        prompt: `Pick one row from the comparison table above and explain in 120–150 words how shifting from the fragile habit to the audit-ready standard protects accuracy in "${mod.title}".`,
        hint: `Focus on ${takeawayLines[0] || examples.checklistFocus}`,
        rubric: 'Clear contrast of both approaches, specific error prevented, and concrete habit you can apply immediately in assignments or exams.',
      },
    },
    {
      title: 'Step-by-Step Operational Workflow',
      sectionType: 'concepts',
      body: [
        `Core Concept Breakdown: Understanding definitions is only the first third of mastery; reliable execution under timed exam or project deadlines depends on a repeatable operational workflow. ${sentenceB} ${sentenceC}`,
        `The Four-Stage Execution Protocol: Stage 1 (Input Inspection) requires checking completeness, reporting dates, unit consistency, currency tags (such as ZMW vs USD), and duplicate or missing records before calculating anything. Stage 2 (Transparent Transformation) applies explicit formulas, legal tests, SQL joins, or analytical rules with zero hidden constants. Stage 3 (Independent Control Reconciliation) cross-checks intermediate sub-totals against a second independent identity or row count. Stage 4 (Exception Documentation) records approved judgment calls, rounding rules, and data limitations cleanly before handover.`,
        `Case Context in Practice: Across fast-moving regional teams—for example when closing monthly branch accounts in Lusaka, reconciling agro-dealer stock logs in Eastern Province, or auditing survey returns across multiple districts—most expensive mistakes occur during Stage 1 or when tired practitioners skip Stage 3 to save five minutes. Running Stage 3 early routinely catches sign errors, fan-out joins, and omitted fees while they are still trivial to fix.`,
        `Trace the worked operational walkthrough below step by step, verifying how each stage feeds a clean audit trail into the next.`,
      ].join('\n\n'),
      keyPoints: [
        'Stage 1: Inspect inputs for missing fields, sentinel codes, currency, or unit mismatches.',
        'Stage 2: Apply documented rules rather than hidden constants or manual overrides.',
        'Stage 3: Reconcile independent control totals before publishing outputs or submitting exams.',
        'Stage 4: Log assumptions, exceptions, and limitations transparently for peer review.',
      ],
      commonPitfalls: [
        'Jumping directly into Stage 2 calculations without checking raw source integrity first.',
        'Deleting anomalous rows silently instead of flagging and documenting why they were excluded.',
        'Trusting a single output number with no independent cross-check or control row.',
      ],
      speakerNotes: `Emphasize that Stage 3 (control reconciliation) is the highest-leverage habit in university examinations and real jobs alike. Tell learners explicitly: in a 60- or 90-minute exam paper, spending 60 seconds running a quick reasonableness check on each worked section consistently recovers 8–15% in preventable arithmetic and logic losses. Walk through the Process Trace card line by line and pause after Step 2 to ask what could break silently if Stage 1 were skipped.`,
      workedExample: {
        title: `Process Trace — ${mod.title}`,
        problem: `Apply the ${seed.trackCode} operational trace to a realistic raw dataset or brief: ${examples.traceSnippet}`,
        steps: [
          'Validate input completeness, schema/units, currency basis, and reporting period cutoff.',
          'Execute the core transformation, formula, or analytical reasoning step transparently.',
          'Cross-check intermediate sub-totals against an independent control identity or source total.',
          'Record approved exceptions, rounding policies, and assumptions before final sign-off.',
        ],
        solution: `Fully auditable output ready for peer review, stakeholder briefing, or graded examination.`,
      },
      practicePrompt: {
        prompt: `Map out a 4-stage execution workflow tailored to a task inside "${mod.title}". Specify exactly one control check you will run at Stage 3 to catch silent errors.`,
        hint: `Model your Stage 3 check on: ${examples.checklistFocus}`,
        rubric: 'All four stages present in logical order, concrete domain-relevant inputs named, and a falsifiable Stage 3 reconciliation check.',
      },
    },
    {
      title: 'Worked Example — Numerical & Applied Walkthrough',
      sectionType: 'worked_example',
      body: [
        `Core Concept Breakdown: ${sentenceC} Theory cements itself permanently only when traced through concrete numbers, transactions, queries, or structured case facts. ${examples.baselineFormula}`,
        `Why You Should Work It Cold First: Passive reading creates the illusion of fluency—every step looks obvious when already printed on screen. Cover the Solution / Check line below, grab a notebook or spreadsheet, write down every given input with its exact unit, and compute each numbered step independently. Compare both your intermediate sub-totals and your final check line against the reference walkthrough.`,
        `Exam Technique Nuance: Examiners grade on clear working trails. Even if a minor arithmetic slip changes your final digit, writing the governing formula in symbols first, labeling units (ZMW, %, kg, rows, bps), and presenting clean numbered steps secures the majority of method marks. Conversely, writing an unsupported final figure with zero derivation risks zero credit whenever that number is slightly off.`,
        `Study every step of the worked case study below, paying close attention to why each line follows strictly from the line above it.`,
      ].join('\n\n'),
      keyPoints: [
        examples.baselineFormula,
        'Always write governing identities in words or symbols before substituting numerical inputs.',
        'State units, currencies, time periods, and sign conventions explicitly on every line.',
        takeawayLines[1] || 'Verify intermediate sub-totals before interpreting the headline result.',
      ],
      commonPitfalls: [
        'Substituting values directly into a calculator without recording the symbolic formula or units.',
        'Rounding intermediate steps aggressively, which creates compounding drift in the final figure.',
        'Omitting a sanity check on whether the final sign (+/-) and magnitude make practical sense.',
      ],
      speakerNotes: `Pause between Step 2 and Step 3 during live teaching or self-study so learners actually compute the intermediate value before reading ahead. Highlight common exam mistakes on this exact calculation pattern—such as inverted ratios, missed sign changes, or double-counted items—and show how a clean formula structure eliminates hardcoding errors across multi-period tables.`,
      workedExample: examples.workedExample,
      practicePrompt: {
        prompt: `Modify one core input in "${examples.workedExample.title}" by +10% (e.g., cost, volume, price, or sample size) and recompute the final result step by step. Explain briefly whether the outcome moved more or less than 10% and why.`,
        hint: `Keep units consistent and show every intermediate line just like the worked trace above.`,
        rubric: 'Accurate recomputation of modified inputs, clear intermediate working, correct directional interpretation, and explicit reasonableness check.',
      },
    },
    {
      title: 'Sensitivity Analysis, Edge Cases & Pitfalls',
      sectionType: 'edge_cases',
      body: [
        `Core Concept Breakdown: Average or "base case" numbers rarely survive first contact with the real world. High-performing practitioners in ${seed.category} stress-test key assumptions systematically before presenting conclusions to decision-makers or examiners. ${examples.sensitivityCase}`,
        `Primary Structural Hazard to Catch Early: ${examples.edgeCaseDetail} Notice how insidious this failure mode is—the output can appear formatted cleanly and completely error-free while silently skewing results by double-digit percentages. In practical Zambian and regional settings (such as exchange-rate swings, seasonal harvest shrinkage, power-tariff changes, or missing rural reporting batches), fragile single-point estimates mislead budgets and policy choices rapidly.`,
        `How to Stress-Test Systematically: Construct at least three explicit regimes—Conservative (adverse conditions), Base Case (most likely documented baseline), and Upside (favorable conditions)—changing only well-defined driver variables while holding accounting identities and logic rules constant. Inspect boundary conditions explicitly: zero denominators, negative balances, missing/null records, duplicate IDs, and extreme outliers.`,
        `Examine the sensitivity table below and identify which single variable produces the widest swing in your target metric.`,
      ].join('\n\n'),
      keyPoints: [
        'Stress-test conservative, base, and upside cases rather than trusting single-point estimates.',
        'Inspect boundary inputs (zero, negative, null/missing, duplicate, and outlier records) explicitly.',
        q2 ? `Diagnostic reminder: ${q2.explanation}` : 'Fix root-cause logic upstream rather than patching headline outputs manually.',
        'Document threshold values that trigger corrective operational or policy action.',
      ],
      commonPitfalls: [
        examples.edgeCaseDetail,
        'Varying multiple assumptions simultaneously without isolating single-variable sensitivity.',
        'Masking calculation errors with blanket zero-fill rules instead of investigating why an error fired.',
      ],
      speakerNotes: `Point out that top-band exam essays and professional reports always include a boundary or sensitivity limitation paragraph. Walk through the comparison matrix row by row and ask: "If you could verify only ONE assumption in this table before a board meeting tomorrow morning, which variable carries the highest downside risk?" Emphasize root-cause debugging rather than superficial output overrides.`,
      comparisonTable: examples.sensitivityTable,
      practicePrompt: {
        prompt: `Describe one concrete failure scenario where "${examples.edgeCaseDetail}" distorts a real decision in ${seed.category}. State the exact diagnostic check that catches it before publication.`,
        hint: q2 ? `Review this diagnostic concept: ${q2.explanation}` : `Focus on isolating boundary inputs upstream.`,
        rubric: 'Clear explanation of the silent distortion mechanism, realistic operational impact, and one specific preventive or detective validation test.',
      },
    },
    {
      title: 'Audit Checklist & Verification Gate',
      sectionType: 'checklist',
      body: [
        `Core Concept Breakdown: Technical skill tells you how to build a solution; verification discipline ensures you do not ship avoidable mistakes. Before marking Unit ${unitIndex + 1} complete—or before submitting any timed exam, dissertation chapter, or financial/data deliverable—run a formal quality-assurance gate: ${examples.checklistFocus}`,
        `Why Checklists Beat Memory Under Pressure: Research across aviation, healthcare, accounting, and software engineering consistently proves that even senior specialists miss obvious steps when rushed, tired, or interrupted. Under exam countdown pressure or month-end reporting deadlines, your working memory is fully occupied solving the hard parts of the problem, leaving little bandwidth to remember basic formatting, unit tags, sign checks, or backup hygiene.`,
        `Implementing the Pre-Submission Gate: Treat the interactive checklist below as mandatory rather than optional. Verify each control item against primary evidence (not against what you assume you typed). Whenever an item fails, fix the upstream cause and re-run dependent checks from top to bottom rather than ticking the box provisionally.`,
        `Tick off every check below right now, and apply the exact same habit to your final written exam review window.`,
      ].join('\n\n'),
      keyPoints: [
        examples.checklistItems[0],
        examples.checklistItems[1],
        examples.checklistItems[2],
        examples.checklistItems[3] || 'Archive verified outputs with clear period dates and version labels.',
      ],
      commonPitfalls: [
        'Ticking checklist items from memory instead of opening and inspecting the actual underlying cell, record, or citation.',
        'Running checks out of order—verifying presentation formatting before raw input accuracy is confirmed.',
        'Leaving unresolved warning flags or rounding differences unexplained with a "check later" note.',
      ],
      speakerNotes: `Encourage learners to adopt a 3-minute "Verification Gate" at the end of every practice exam they take inside My Scholar. Point out that catching even one reversed sign, unstated unit, or skipped sub-part (b)/(c) during review often bridges the gap between 68% and the 75% Final Exam distinction/pass threshold.`,
      checklist: examples.checklistItems,
      practicePrompt: {
        prompt: `Select one checklist item above that you most often skip when rushed. Write down a 2-sentence personal rule describing exactly WHEN and HOW you will verify it during your next timed test or assignment.`,
        hint: `Keep your rule concrete and observable (e.g., "Before clicking submit, check...").`,
        rubric: 'Identifies a specific failure habit plus a concrete, repeatable verification trigger and exact evidence checked.',
      },
    },
    {
      title: 'Applied Practice Exercise & Unit Synthesis',
      sectionType: 'exercise',
      body: [
        `Core Concept Breakdown: You have now covered the conceptual framework, operational workflow, numerical worked trace, sensitivity/edge-case diagnostics, and verification checklist for "${mod.title}". Consolidation happens when you retrieve these ideas from memory and synthesize them into a clear, structured written response without looking back at earlier slides.`,
        `Synthesis Takeaway: ${mod.keyTakeaways} ${q1 ? `Remember this core exam insight tested frequently in ${seed.trackCode}: ${q1.explanation}` : ''}`,
        `Timed Practice Discipline: Give yourself 12–15 minutes to draft a full response to the practice prompt below. Open with a crisp definition or core recommendation, show explicit steps or quantified evidence, address one relevant edge case or trade-off, and close with your verification check. Only expand the Self-Check Rubric AFTER you have written your full answer—checking early undermines long-term recall.`,
        `Assessment Policy Reminder: Unit practice quizzes may be retaken unlimited times to sharpen weak areas. When you complete the curriculum and move to the ${seed.trackCode} Final Exam, remember the strict course rule: 75% pass mark and 1 attempt only.`,
      ].join('\n\n'),
      keyPoints: [
        takeawayLines[0] || `Consolidate key concepts from ${mod.title}.`,
        'Attempt the full exercise cold before expanding the self-check rubric.',
        'Include labeled units, steps, assumptions, and at least one verification check.',
        'Confirm >= 75% readiness across unit quizzes before launching the 1-attempt Final Exam.',
      ],
      commonPitfalls: [
        'Peeking at the rubric before drafting a complete attempt from memory.',
        'Writing vague bullet fragments instead of justified, step-by-step analytical prose.',
        'Ignoring edge-case limitations or failing to tie the conclusion back to the exact prompt.',
      ],
      speakerNotes: `Reserve 15 minutes for cold written practice followed by structured rubric self-scoring. Have learners score themselves strictly against every criterion: if they miss a criterion, note which earlier slide covers that gap and revisit it before advancing to Unit ${Math.min(totalUnits, unitIndex + 2)}. Preview how Unit ${unitIndex + 1} bridges directly into upcoming units and the capstone/final exam.`,
      practicePrompt: {
        prompt:
          mod.quizPrompt ||
          `Design and verify a complete, structured deliverable applying "${mod.title}" with labeled assumptions, step-by-step logic, one control check, and one edge-case mitigation.`,
        hint: q3
          ? `Exam checkpoint clue: ${q3.prompt}`
          : `Anchor your answer on: ${takeawayLines[0] || examples.checklistFocus}`,
        rubric: mod.quizRubric || mod.keyTakeaways,
      },
    },
  ];

  // For 6-week mastery courses, add Slide 8 (10 units x 8 slides = 80 slides total)
  if (slidesPerUnit >= 8) {
    rawSlides.push({
      title: 'Mastery Extension — Capstone Case Integration',
      sectionType: 'summary',
      body: [
        `Core Concept Breakdown: Six-week mastery tracks (${seed.trackCode}) expect cross-unit synthesis rather than isolated chapter recall. Real analytical problems rarely wear a single unit label—budgeting overlaps with risk sensitivity, SQL grain design shapes dashboard integrity, and procurement governance interacts directly with project scheduling.`,
        `Building the Executive Handover: Connect "${mod.title}" directly with at least one prior unit by drafting a compact 1-page decision brief that integrates (a) your baseline calculation or framework, (b) a conservative-vs-upside sensitivity test, (c) a documented exception or limitation log, and (d) one concrete next action with an owner and review deadline.`,
        regionalFraming,
        `Final Exam Bridge: Practising cross-unit synthesis now builds the exact analytical stamina required for high-mark structured essays and the 1-attempt, 75%-pass Final Exam at the end of ${seed.title}.`,
      ].join('\n\n'),
      keyPoints: [
        'Link upstream source quality directly to final KPI and decision reliability.',
        'Quantify compounding effects across multi-week assumptions rather than isolated formulas.',
        'Package assumptions, version notes, and rubric evidence cleanly for peer or executive review.',
        'End every analytical brief with a named action owner, metric, and verification deadline.',
      ],
      commonPitfalls: [
        'Treating earlier units as siloed chapters instead of linked inputs into the final deliverable.',
        'Presenting complex appendix calculations without an actionable 2-line executive summary.',
      ],
      speakerNotes: `Use this 8th mastery slide to bridge weekly coursework into the graded capstone and the 1-attempt 75% Final Exam. Coach learners to evaluate trade-offs calmly and quantify uncertainty cleanly rather than pretending baseline figures are guaranteed.`,
      practicePrompt: {
        prompt: `Write a 180–250 word executive diagnostic linking "${mod.title}" to one risk or concept from an earlier ${seed.trackCode} unit. Include one quantified metric, one sensitivity swing, and one concrete mitigation check.`,
        hint: `Reference the control standard: ${examples.checklistFocus}`,
        rubric:
          'Full marks require: (1) accurate cross-unit linkage, (2) one verified quantitative metric, (3) sensitivity or boundary risk analysis, (4) explicit mitigation check, and (5) clear active-voice recommendation.',
      },
    });
  }

  const slides: ShortCourseSlide[] = rawSlides.map((s, idx) => ({
    ...s,
    id: `${unitId}-s${idx + 1}`,
  }));

  const worksheetOutline = [
    `${seed.trackCode} - ${seed.title}`,
    `Unit ${unitIndex + 1} of ${totalUnits}: ${mod.title} (Week ${mod.week})`,
    '',
    'Learning Objectives:',
    ...learningObjectives.map((obj, idx) => `${idx + 1}. ${obj}`),
    '',
    'Prerequisites:',
    ...prerequisites.map((pre) => `- ${pre}`),
    '',
    'Worked Formula / Reference Trace:',
    `- Baseline: ${examples.baselineFormula}`,
    `- Trace: ${examples.traceSnippet}`,
    `- Sensitivity: ${examples.sensitivityCase}`,
    '',
    'Pre-Submission Checklist:',
    ...examples.checklistItems.map((item) => `- [ ] ${item}`),
    '',
    'Applied Exercise:',
    mod.quizPrompt || `Complete an applied walkthrough demonstrating ${mod.title}.`,
    '',
    'Self-Grading Rubric:',
    mod.quizRubric || mod.keyTakeaways,
  ].join('\n');

  return {
    slides,
    learningObjectives,
    prerequisites,
    worksheetOutline,
  };
}

function getTargetUnitCount(durationWeeks: number, seedModuleCount: number): number {
  if (durationWeeks >= 6) return Math.max(10, seedModuleCount);
  if (durationWeeks >= 4) return Math.max(8, seedModuleCount);
  if (durationWeeks === 3) return Math.max(7, seedModuleCount);
  return Math.max(6, seedModuleCount);
}

function buildAppliedWorkshopUnits(seed: CourseSeedInput, needed: number): ModuleSeed[] {
  if (needed <= 0) return [];
  const examples = getDomainExamples(seed.trackCode);
  const templates: Array<{
    title: string;
    weekOffset: number;
    moduleType: ShortCourseModule['moduleType'];
    content: string;
    keyTakeaways: string;
    quizPrompt: string;
    quizRubric: string;
  }> = [
    {
      title: 'Applied Lab: End-to-End Worked Case',
      weekOffset: 0,
      moduleType: 'lesson',
      content: `This hands-on laboratory walks through an end-to-end ${examples.domainLabel.toLowerCase()} scenario combining concepts from earlier units in ${seed.title}. Learners inspect raw inputs, execute the full baseline trace (${examples.baselineFormula}), reconcile every intermediate check, and write a defensible recommendation.`,
      keyTakeaways: `Combine upstream input validation, transparent step execution, and final control checks in every ${seed.trackCode} deliverable.`,
      quizPrompt: `Walk through an end-to-end case for ${seed.trackCode}, showing your input assumptions, key calculation or logic trace, and one reconciliation check.`,
      quizRubric: `Must include labeled inputs, reproducible step-by-step logic, verified final result, and explicit control check.`,
    },
    {
      title: 'Edge-Case & Troubleshooting Clinic',
      weekOffset: 0,
      moduleType: 'checkpoint',
      content: `Most exam errors and workplace rework happen at boundary conditions rather than textbook averages. This clinic dissects the primary structural hazard in ${seed.trackCode} (${examples.edgeCaseDetail}), teaches root-cause bisection from final output back to raw inputs, and builds repeatable diagnostic habits.`,
      keyTakeaways: `Diagnose upstream anomalies systematically before editing outputs; document boundary exceptions with clear rationale.`,
      quizPrompt: `Identify one high-risk edge case in ${seed.trackCode} and describe the exact diagnostic check that catches it before submission.`,
      quizRubric: `Full credit names the failure mode, explains its silent distortion on results, and specifies a preventive validation rule.`,
    },
    {
      title: 'Sensitivity, Reconciliation & Quality Audit',
      weekOffset: 0,
      moduleType: 'lesson',
      content: `Decision-makers rarely rely on a single deterministic output. In this workshop, apply structured stress testing (${examples.sensitivityCase}) and execute the full pre-submission audit checklist (${examples.checklistFocus}) so your deliverables hold up under peer and executive scrutiny.`,
      keyTakeaways: `Test conservative, base, and upside bounds; verify every control total against independent source records prior to sign-off.`,
      quizPrompt: `Build a three-case sensitivity comparison (conservative, base, upside) for a core ${seed.trackCode} variable and state which threshold triggers corrective action.`,
      quizRubric: `Clear assumptions across all three cases, accurate directional impact, and explicit decision trigger.`,
    },
    {
      title: 'Capstone Integration & Exam Strategy Workshop',
      weekOffset: 0,
      moduleType: 'capstone',
      content: `Prepare for the timed ${seed.trackCode} Final Exam (strictly 1 attempt, 75% pass mark) by synthesizing all prior units into a cohesive problem-solving playbook. Practice rapid distractor elimination, time allocation per question, and concise justification writing under exam pressure.`,
      keyTakeaways: `Master time-boxed elimination checks, verify control math before committing answers, and achieve consistent practice scores above 80% before launching the Final Exam.`,
      quizPrompt: `Outline a concise 4-step exam-day playbook for ${seed.trackCode}, naming the two checks you will always run before submitting your Final Exam.`,
      quizRubric: `Covers pacing, formula/logic verification, edge-case sanity check, and calm review of flagged items.`,
    },
  ];

  const extras: ModuleSeed[] = [];
  for (let i = 0; i < needed; i++) {
    const tpl = templates[i % templates.length];
    const sourceMod = seed.modules[i % seed.modules.length];
    extras.push({
      title: tpl.title,
      week: Math.min(seed.durationWeeks, Math.max(1, seed.durationWeeks - Math.max(0, needed - 1 - i))),
      moduleType: tpl.moduleType,
      content: tpl.content,
      keyTakeaways: tpl.keyTakeaways,
      quizPrompt: tpl.quizPrompt,
      quizRubric: tpl.quizRubric,
      quizQuestions: sourceMod?.quizQuestions ?? [],
    });
  }
  return extras;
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

  const targetUnits = getTargetUnitCount(seed.durationWeeks, seed.modules.length);
  const extraUnits = buildAppliedWorkshopUnits(seed, targetUnits - seed.modules.length);
  const combinedUnitSeeds: Array<{ seedMod: ModuleSeed; unitId: string; isExtended: boolean }> = [
    ...seed.modules.map((seedMod, idx) => ({
      seedMod,
      unitId: `${codeSlug}-m${idx + 1}`,
      isExtended: false,
    })),
    ...extraUnits.map((seedMod, idx) => ({
      seedMod,
      unitId: `${codeSlug}-u${seed.modules.length + idx + 1}`,
      isExtended: true,
    })),
  ];

  const modules: ShortCourseModule[] = combinedUnitSeeds.map(({ seedMod, unitId, isExtended }, idx) => {
    const rich = buildRichUnitSlides(seed, seedMod, idx, combinedUnitSeeds.length, isExtended, unitId);
    return {
      id: unitId,
      title: seedMod.title,
      week: seedMod.week,
      moduleType: seedMod.moduleType ?? 'lesson',
      content: seedMod.content.trim(),
      keyTakeaways: seedMod.keyTakeaways.trim(),
      quizPrompt: seedMod.quizPrompt.trim(),
      quizRubric: seedMod.quizRubric.trim(),
      learningObjectives: rich.learningObjectives,
      prerequisites: rich.prerequisites,
      slides: rich.slides,
      worksheetOutline: rich.worksheetOutline,
    };
  });

  const assessments: CatalogAssessment[] = [];

  // Module quizzes (retakable for practice) — keep linked to original primary module_ids
  seed.modules.forEach((m, idx) => {
    const moduleId = `${codeSlug}-m${idx + 1}`;
    const assessId = `${codeSlug}-quiz-${idx + 1}`;
    assessments.push({
      id: assessId,
      course_id: courseId,
      title: `Unit ${idx + 1} Quiz: ${m.title}`,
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
