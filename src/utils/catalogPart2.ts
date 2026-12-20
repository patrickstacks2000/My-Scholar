import { buildCatalogCourse } from './catalogBuilder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const CATALOG_PART_2: ShortCourse[] = [
  // MCOO6: DAT-201
  buildCatalogCourse({
    index: 6,
    courseNumber: 'MCOO6',
    trackCode: 'DAT-201',
    title: 'Power BI / Tableau Visual Reporting',
    category: 'Data & Analytics',
    difficulty: 'intermediate',
    durationWeeks: 3,
    priceZmw: 75,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Design executive BI dashboards using star-schema data models, DAX/calculated measures, chart selection rules, and interactive drill-through reporting.',
    checkpointTitle: 'DAT-201 Star Schema & Measure Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'In a Star Schema, which table holds numeric transaction metrics like `revenue` and `quantity`?',
        options: ['Dimension table', 'Fact table', 'Lookup slicer table', 'Metadata theme table'],
        correct: 1,
        explanation: 'Fact tables store measurable events and foreign keys pointing to descriptive dimension tables.',
        points: 2,
      },
      {
        prompt: 'Why use `DIVIDE(SUM(Sales[Profit]), SUM(Sales[Revenue]))` instead of `AVERAGE(Sales[MarginPct])`?',
        options: [
          'It eliminates unweighted average distortion across differently sized transactions',
          'AVERAGE does not exist in DAX',
          'DIVIDE only works on text fields',
          'It hides negative profit rows automatically',
        ],
        correct: 0,
        explanation: 'A ZMW 10 sale at 50% margin and a ZMW 1,000 sale at 10% margin yield 10.4% true margin, not 30%.',
        points: 2,
      },
      {
        prompt: 'Which chart best displays monthly revenue trend over 24 consecutive months?',
        options: ['Pie chart', 'Line chart', 'Stacked funnel', 'Radial gauge'],
        correct: 1,
        explanation: 'Continuous time-series trends belong on line charts with chronological x-axes.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Truncating a bar chart’s Y-axis above zero can visually exaggerate small differences.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Bar lengths encode magnitude proportionally, so bars must start at zero.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Star Schema Modeling & Grain Discipline',
        week: 1,
        content:
          'Before dragging charts onto a canvas, model data into a clean **Star Schema**: one central Fact table (one row per order line, invoice, or ticket) surrounded by conformed Dimension tables (`dim_date`, `dim_product`, `dim_customer`, `dim_region`).\n\nAvoid flat giant spreadsheets packed with duplicated customer names, and avoid bidirectional many-to-many relationships that cause ambiguous filter propagation and slow DAX queries.\n\nAlways create an explicit continuous Date table marked as the calendar dimension so year-to-date (`YTD`) and prior-year comparisons never break across missing sales days.',
        keyTakeaways:
          'State the exact grain of every fact table. Connect dimensions via single-direction `1-to-many` relationships.',
        quizPrompt: 'Define "table grain" and why mixing daily and monthly rows in one fact table breaks BI totals.',
        quizRubric: 'Grain is what one row represents. Mixing grains double-counts sums when aggregated without extra filters.',
        quizQuestions: [
          {
            prompt: 'Which relationship direction is preferred in Power BI star schemas?',
            options: ['Many-to-many bidirectional', 'Single-direction one-to-many from Dimension to Fact', 'Unrelated floating tables', 'Circular triangle joins'],
            correct: 1,
            explanation: 'Clean `1 -> *` filter flow prevents ambiguous paths and speeds up VertiPaq queries.',
          },
          {
            prompt: 'Why mark a dedicated continuous `dim_date` table?',
            options: [
              'Time intelligence functions require uninterrupted date sequences',
              'Pie charts require date tables',
              'It compresses image logos',
              'SQL servers forbid built-in dates',
            ],
            correct: 0,
            explanation: 'Functions like `SAMEPERIODLASTYEAR` misalign if transaction dates skip weekends or holidays.',
          },
          {
            type: 'true_false',
            prompt: 'Descriptive attributes like Customer Segment and Product Category belong in Dimension tables rather than repeated in every Fact row.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Separating attributes shrinks memory footprint and simplifies updates.',
          },
        ],
      },
      {
        title: 'KPI Measures: DAX & Tableau Calculated Fields',
        week: 2,
        content:
          'Prefer **explicit Measures** over calculated columns for ratios, totals, and period variances. Calculated columns consume memory and evaluate statically row-by-row; measures compute dynamically respecting every active slicer and visual filter.\n\nIn Power BI, master `CALCULATE(SUM(Fact[Sales]), DimDate[Year] = 2026)` to modify filter context deliberately, and `DIVIDE(num, den, 0)` to guard zero denominators. In Tableau, distinguish row-level calculations from `SUM()`/`AGG()` aggregates and use `FIXED` LOD expressions carefully.',
        keyTakeaways:
          'Write explicit ratio measures using `DIVIDE` or `SUM(a)/SUM(b)`. Understand row context vs. filter context.',
        quizPrompt: 'When should you create a calculated column instead of a measure?',
        quizRubric: 'When you need the value as a slicer/axis category (e.g., Price Tier bucket: Low/Med/High) rather than an aggregated metric.',
        quizQuestions: [
          {
            prompt: 'Where do you use a calculated column instead of a dynamic measure?',
            options: [
              'Computing Profit Margin % across filtered regions',
              'Creating a static Age Band or Order Size tier used on a chart axis/slicer',
              'Calculating Year-over-Year revenue growth',
              'Summing dynamic filtered sales',
            ],
            correct: 1,
            explanation: 'Measures cannot sit directly on slicer axes; row-level classification tiers belong in columns (or Power Query).',
          },
          {
            prompt: 'What does `CALCULATE` uniquely do in DAX?',
            options: ['Exports PDF slides', 'Modifies the active filter context before evaluating an expression', 'Formats currency strings', 'Deletes duplicate rows'],
            correct: 1,
            explanation: '`CALCULATE` is the core filter-context engine of DAX.',
          },
          {
            type: 'true_false',
            prompt: 'Measures consume less RAM than storing pre-computed ratio columns across millions of rows.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Measures calculate on the fly for the small visible slice requested by the visual.',
          },
        ],
      },
      {
        title: 'Visual Perception & Chart Selection Discipline',
        week: 2,
        content:
          'Match chart geometry to the analytical question: **Line** for trends over time, **Horizontal Bar** for ranked categories with long labels, **Scatter Plot** for correlations across two continuous metrics, and **KPI Card with Delta** for headline targets.\n\nReserve Pie/Donut charts strictly for 2–3 parts of a whole where exact comparison is unnecessary. Eliminate 3D distortions, rainbow palettes, redundant legends, and heavy gridlines.\n\nHighlight only the critical series in a saturated accent color while keeping benchmarks or secondary series in muted grey.',
        keyTakeaways:
          'Use bars for ranking, lines for time, scatter for correlation. Use grey + one accent color to direct executive attention.',
        quizPrompt: 'Why is a horizontal bar chart better than a vertical column chart for 12 branch names?',
        quizRubric: 'Long branch labels stay horizontal and readable without tilted or truncated text.',
        quizQuestions: [
          {
            prompt: 'Which visual best compares correlation between ad spend and monthly leads across 30 campaigns?',
            options: ['Pie chart', 'Scatter plot', 'Donut chart', 'Stacked bar chart'],
            correct: 1,
            explanation: 'Scatter plots encode two continuous variables simultaneously and expose outliers/clusters.',
          },
          {
            prompt: 'How should color be used on a business KPI dashboard?',
            options: [
              'Assign a different bright rainbow hue to every bar',
              'Use neutral muted tones for context and one accent hue to highlight the key insight or alert',
              'Put red backgrounds behind every card',
              'Cycle random gradients per page',
            ],
            correct: 1,
            explanation: 'Selective accent color prevents cognitive overload and highlights variances instantly.',
          },
          {
            type: 'true_false',
            prompt: '3D pie charts improve readability by adding visual depth to slices.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Perspective distortion makes front slices look larger than back slices of identical value.',
          },
        ],
      },
      {
        title: 'Dashboard UX, Drill-Through & Data Refresh Governance',
        week: 3,
        content:
          'Structure dashboards with an inverted pyramid: **Top Row** (3–5 headline KPI cards with Target & Variance), **Middle Row** (primary trend + breakdown visual), **Bottom Row** (detail table or drill-through trigger for root-cause investigation).\n\nKeep one screen focused on 5–7 visuals max so executives do not drown in scroll clutter. Add tooltips, a "Last Refreshed" timestamp, and explicit metric definitions (e.g., "Active = ordered within 90 days").\n\nApply Row-Level Security (`RLS`) when sharing one report across regional managers so each user sees only their authorized branch rows.',
        keyTakeaways:
          'Follow KPI -> Trend -> Detail layout. Add refresh timestamps, metric definitions, and Row-Level Security before publishing.',
        quizPrompt: 'List three items that belong in a dashboard header or info tooltip.',
        quizRubric: 'Report purpose/title, date filter scope, last data refresh timestamp, and plain-English KPI formula definitions.',
        quizQuestions: [
          {
            prompt: 'Why apply Row-Level Security (RLS) instead of publishing 12 duplicate copies of the same dashboard?',
            options: [
              'It maintains one single source of truth while restricting rows per authorized user role',
              'Duplicate files cannot display numbers',
              'RLS speeds up Wi-Fi downloads',
              'It hides chart axes',
            ],
            correct: 0,
            explanation: 'Centralized RLS avoids version drift while enforcing data access boundaries.',
          },
          {
            prompt: 'What belongs in the top band of an executive summary dashboard?',
            options: [
              'A 200-row raw transaction export',
              '3–5 headline KPI cards showing current value, target/prior period, and variance',
              'Database SQL connection strings',
              'A glossary of chart types',
            ],
            correct: 1,
            explanation: 'Headline KPIs answer "Are we winning or slipping?" within 3 seconds.',
          },
          {
            type: 'true_false',
            prompt: 'Displaying the latest data refresh timestamp prevents stakeholders from acting on stale numbers unknowingly.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Data freshness transparency is essential for operational decisions.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which table stores foreign keys alongside quantitative measures such as Invoice Amount and Units Sold?',
        options: ['Dimension table', 'Fact table', 'Theme table', 'Security role table'],
        correct: 1,
        explanation: 'Fact tables record business events and measurable numeric facts.',
        points: 2,
      },
      {
        prompt: 'Branch A sold ZMW 100 at 50% margin; Branch B sold ZMW 900 at 10% margin. What is true combined margin %?',
        options: ['30%', '14%', '25%', '40%'],
        correct: 1,
        explanation: 'Total profit = `50 + 90 = 140`; Total sales = `1,000`; `140 / 1,000 = 14%`.',
        points: 2,
      },
      {
        prompt: 'Which chart accurately shows proportional category rankings across 9 regions?',
        options: ['Sorted horizontal bar chart starting at zero', '3D exploded pie chart', 'Unordered radar chart', 'Nine-slice donut chart'],
        correct: 0,
        explanation: 'Sorted horizontal bars starting at zero make exact length comparison effortless.',
        points: 2,
      },
      {
        prompt: 'Why should bar chart axes always begin at 0?',
        options: [
          'Color themes require zero',
          'Because viewers judge values by bar length; starting higher exaggerates gaps',
          'Negative numbers are illegal in BI tools',
          'Line charts forbid zero baselines',
        ],
        correct: 1,
        explanation: 'Truncated bar baselines visually distort relative magnitudes.',
        points: 2,
      },
      {
        prompt: 'A regional manager must view only North branch sales inside a shared corporate report. Which feature enforces this cleanly?',
        options: ['Hiding the filter pane', 'Row-Level Security (RLS)', 'Publishing screenshots over email', 'Changing font color to white'],
        correct: 1,
        explanation: 'RLS restricts accessible dataset rows at query time based on authenticated identity.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Bidirectional many-to-many joins are the recommended default for Power BI star schemas.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Single-direction one-to-many joins preserve predictable filter behavior and performance.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Defining metric formulas inside visual tooltips reduces stakeholder confusion over KPI definitions.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Inline definitions ensure everyone interprets churn, margin, or conversion identically.',
        points: 1,
      },
    ],
  }),

  // MCOO7: OPS-202
  buildCatalogCourse({
    index: 7,
    courseNumber: 'MCOO7',
    trackCode: 'OPS-202',
    title: 'Project Scope Budgets & Risk Logs',
    category: 'Business & Operations',
    difficulty: 'intermediate',
    durationWeeks: 3,
    priceZmw: 75,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Control delivery timelines, work breakdown structures, cost baselines, earned value metrics, and RAID risk registers across multi-stakeholder projects.',
    checkpointTitle: 'OPS-202 EVM & Scope Control Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'A project has EV = ZMW 40,000, AC = ZMW 50,000, and PV = ZMW 40,000. What is its status?',
        options: ['On schedule, over budget', 'Ahead of schedule, under budget', 'Behind schedule, on budget', 'On schedule, under budget'],
        correct: 0,
        explanation: 'SPI = EV/PV = 1.0 (on schedule); CPI = EV/AC = 0.8 (over budget, spending ZMW 1.25 per ZMW 1 earned).',
        points: 2,
      },
      {
        prompt: 'Which document formally states both what IS included and what is explicitly OUT of scope?',
        options: ['Expense receipt log', 'Scope Statement / Project Charter', 'Attendance register', 'Vendor invoice'],
        correct: 1,
        explanation: 'Documenting explicit exclusions prevents silent scope creep.',
        points: 2,
      },
      {
        prompt: 'What separates a Risk from an Issue in a RAID log?',
        options: [
          'Issues are more expensive than risks',
          'A risk is an uncertain future event; an issue has already occurred',
          'Risks are internal; issues are external',
          'They mean the exact same thing',
        ],
        correct: 1,
        explanation: 'Risks need probabilities & mitigations; issues need immediate remediation actions.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Contingency reserves cover identified ("known-unknown") risks inside the approved cost baseline.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Management reserves cover unforeseen "unknown-unknown" events outside the PM’s cost baseline.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Project Charter, Scope Statement & WBS Decomposition',
        week: 1,
        content:
          'Most failing projects slip not from poor execution, but from undefined deliverables. Anchor kickoff with a **Project Charter** naming sponsor, objective, success criteria, budget envelope, and authority.\n\nBreak deliverables down using a **Work Breakdown Structure (WBS)** focused on noun-based outputs ("Migrated Billing Database"), not vague verbs ("Work on IT"). Follow the **100% Rule**: child work packages must add up to 100% of parent scope—no hidden extras, no missing items.\n\nAlways publish an explicit **Out of Scope** list so late stakeholder requests trigger formal change control instead of unpaid drift.',
        keyTakeaways:
          'Use noun-based deliverables in a WBS under the 100% rule. Publish explicit exclusions to block scope creep.',
        quizPrompt: 'Give an example of a change request that requires trade-off sign-off on the triple constraint.',
        quizRubric: 'Adding a new mobile app module mid-build requires adjusting budget, schedule, or cutting equivalent scope.',
        quizQuestions: [
          {
            prompt: 'What does the WBS "100% Rule" guarantee?',
            options: [
              'Every team member works 100% overtime',
              'Child work packages completely capture 100% of parent deliverable scope with nothing omitted or added',
              'Budgets are spent completely before quarter-end',
              'Zero risks remain open',
            ],
            correct: 1,
            explanation: 'Complete hierarchical decomposition prevents unbudgeted gaps and gold-plating.',
          },
          {
            prompt: 'What is "gold-plating" in project delivery?',
            options: [
              'Using high-contrast presentation slides',
              'Adding unrequested extra features without sponsor approval or budget adjustment',
              'Completing milestones ahead of schedule',
              'Setting up a reserve fund',
            ],
            correct: 1,
            explanation: 'Unapproved extras consume budget and introduce testing risk.',
          },
          {
            type: 'true_false',
            prompt: 'Formal change control records cost, schedule, and risk impact before approving scope additions.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Sponsors must see trade-offs explicitly prior to saying yes.',
          },
        ],
      },
      {
        title: 'Critical Path Scheduling & Milestone Buffers',
        week: 2,
        content:
          'Map logical dependencies (`Finish-to-Start`, `Start-to-Start`) between tasks to identify the **Critical Path**—the longest chain of dependent tasks with zero float (slack). Delaying any task on the critical path delays the entire launch date.\n\nAdd explicit buffers only where risk concentrates (external procurement approvals, regulatory sign-offs) rather than padding every individual line quietly.\n\nTrack milestone slippage visually with RAG (Red/Amber/Green) indicators tied to objective thresholds—never subjective gut feel.',
        keyTakeaways:
          'Focus daily executive tracking on zero-float critical path tasks. Avoid silent line-item padding; manage visible schedule buffers.',
        quizPrompt: 'Task A (4 days) and Task B (9 days) both precede Task C (2 days). What is the critical path and float on A?',
        quizRubric: 'Critical path is B -> C (11 days). Task A has `9 - 4 = 5` days of float.',
        quizQuestions: [
          {
            prompt: 'How much float (slack) do tasks on the Critical Path possess?',
            options: ['Zero', '10% of budget', '5 business days', 'Equal to team headcount'],
            correct: 0,
            explanation: 'Any slip on a critical-path activity shifts the overall project completion date.',
          },
          {
            prompt: 'What is "fast-tracking" a schedule?',
            options: [
              'Adding extra budget to hire contractors',
              'Executing previously sequential activities in parallel to compress duration (raising rework risk)',
              'Deleting quality testing permanently',
              'Extending the deadline quietly',
            ],
            correct: 1,
            explanation: 'Fast-tracking overlaps phases (unlike "crashing," which adds cost/resources).',
          },
          {
            type: 'true_false',
            prompt: 'Crashing a schedule typically lowers total project cost while saving time.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Crashing adds overtime, expedited freight, or extra staff, increasing direct cost.',
          },
        ],
      },
      {
        title: 'Cost Baselines, Contingency & Earned Value (EVM)',
        week: 2,
        content:
          'Time-phase the approved budget across months to build a **Cost Baseline** (`Planned Value, PV`). Track **Actual Cost (`AC`)** spent and **Earned Value (`EV` = % complete × total budget)**.\n\nCompute two ratios immediately: **CPI = EV / AC** (`< 1.0` means over budget) and **SPI = EV / PV** (`< 1.0` means behind schedule). Forecast total cost at completion using **EAC = BAC / CPI** when current efficiency trends persist.\n\nKeep **Contingency Reserve** inside the baseline for identified risks, and **Management Reserve** outside it for true surprises.',
        keyTakeaways:
          'Track EV against both PV and AC—never compare spend alone against budget without measuring physical progress.',
        quizPrompt: 'If BAC = 100k and CPI = 0.80, what is the forecast Estimate at Completion (EAC = BAC/CPI)?',
        quizRubric: '`100,000 / 0.80 = 125,000` (ZMW 25,000 projected overrun).',
        quizQuestions: [
          {
            prompt: 'Comparing only Actual Spend vs. Budget ignores what critical variable?',
            options: ['Office location', 'How much actual work (Earned Value) was completed for that spend', 'File naming rules', 'Team birthdays'],
            correct: 1,
            explanation: 'Spending 50% of budget when only 25% of work is complete is a severe overrun, not "on track."',
          },
          {
            prompt: 'If `CPI = 1.15` and `SPI = 0.82`, the project is:',
            options: [
              'Under budget and behind schedule',
              'Over budget and ahead of schedule',
              'Under budget and ahead of schedule',
              'Over budget and behind schedule',
            ],
            correct: 0,
            explanation: 'CPI > 1 is cost-efficient (under budget); SPI < 1 means progress lags plan.',
          },
          {
            type: 'true_false',
            prompt: 'An EAC of BAC / CPI assumes future cost efficiency mirrors performance to date.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'It extrapolates historical CPI across the remaining work.',
          },
        ],
      },
      {
        title: 'RAID Logs, Risk Scoring & Escalation Cadence',
        week: 3,
        content:
          'Maintain a living **RAID Log**: **R**isks (uncertain future threats/opportunities), **A**ssumptions (things assumed true for planning), **I**ssues (active problems happening now), and **D**ependencies (external handoffs).\n\nWrite risks using Cause-Event-Impact phrasing: "Because customs clearance averages 14 days (cause), hardware may arrive late (event), delaying UAT launch by 2 weeks (impact)." Score `Severity = Probability (1–5) × Impact (1–5)`.\n\nChoose a response strategy deliberately: **Avoid**, **Mitigate**, **Transfer** (insurance/fixed-price contract), or **Accept** (monitor with reserve).',
        keyTakeaways:
          'Assign one named owner (never "Team") to every top risk and issue. Review the RAID log weekly.',
        quizPrompt: 'Convert the vague risk "Budget problem" into proper Cause-Event-Impact phrasing.',
        quizRubric: 'Because steel quotes fluctuate with FX rates, materials may exceed ZMW 40k budget, requiring reserve drawdown or spec change.',
        quizQuestions: [
          {
            prompt: 'Purchasing cargo transit insurance is an example of which risk response strategy?',
            options: ['Avoid', 'Transfer', 'Ignore', 'Accept passively'],
            correct: 1,
            explanation: 'Insurance shifts financial impact to a third party for a known premium.',
          },
          {
            prompt: 'Why should every RAID entry name a single individual owner rather than "Operations Team"?',
            options: [
              'Shared ownership diffuses accountability so triggers go unnoticed',
              'Teams cannot read spreadsheets',
              'Software blocks plural names',
              'It reduces risk probability to zero',
            ],
            correct: 0,
            explanation: 'Clear single ownership guarantees timely monitoring and escalation.',
          },
          {
            type: 'true_false',
            prompt: 'Unvalidated planning assumptions can silently turn into project issues if never tested.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Track critical assumptions in RAID and validate them early.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'A project has BAC = ZMW 200,000, EV = 80,000, PV = 100,000, AC = 100,000. Compute CPI and SPI.',
        options: ['CPI = 0.80, SPI = 0.80', 'CPI = 1.25, SPI = 1.25', 'CPI = 0.80, SPI = 1.00', 'CPI = 1.00, SPI = 0.80'],
        correct: 0,
        explanation: '`CPI = 80k/100k = 0.80`; `SPI = 80k/100k = 0.80` — both behind schedule and over budget.',
        points: 2,
      },
      {
        prompt: 'Using those figures (BAC = 200,000, CPI = 0.80), what is the forecast EAC = BAC / CPI?',
        options: ['ZMW 160,000', 'ZMW 200,000', 'ZMW 220,000', 'ZMW 250,000'],
        correct: 3,
        explanation: '`200,000 / 0.80 = ZMW 250,000`.',
        points: 2,
      },
      {
        prompt: 'Which tool maps parent deliverables down to 100% of assignable work packages?',
        options: ['Organization chart', 'Work Breakdown Structure (WBS)', 'Email thread', 'Invoice register'],
        correct: 1,
        explanation: 'The WBS breaks deliverables hierarchically following the 100% rule.',
        points: 2,
      },
      {
        prompt: 'Adding developers at extra cost to shorten a critical-path task is called:',
        options: ['Fast-tracking', 'Crashing', 'Gold-plating', 'Smoothing'],
        correct: 1,
        explanation: 'Crashing trades higher cost for compressed duration on critical tasks.',
        points: 2,
      },
      {
        prompt: 'A vendor just informed you a critical shipment is stuck at port and delayed 10 days. Where does this go?',
        options: ['Issues log (active event)', 'Assumptions log only', 'Out-of-scope list', 'Archive folder'],
        correct: 0,
        explanation: 'Because the delay has already occurred, it is now an Issue requiring immediate remediation.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Documenting explicit "Out of Scope" items helps control stakeholder expectations and scope creep.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Clear boundaries make change-control conversations objective.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Contingency reserves are meant to cover unapproved feature additions requested mid-project.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Contingency reserves cover identified risks; new scope requires formal change approval and funding.',
        points: 1,
      },
    ],
  }),

  // MCOO8: OPS-203
  buildCatalogCourse({
    index: 8,
    courseNumber: 'MCOO8',
    trackCode: 'OPS-203',
    title: 'Procurement & Vendor Evaluation',
    category: 'Business & Operations',
    difficulty: 'intermediate',
    durationWeeks: 3,
    priceZmw: 80,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Run transparent sourcing cycles from needs specification and RFP issuance through weighted vendor scorecards, total cost of ownership, SLAs, and contract governance.',
    checkpointTitle: 'OPS-203 Weighted Scorecard & TCO Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Vendor A scores Technical 90 (wt 60%) and Price 60 (wt 40%). Vendor B scores Technical 70 (wt 60%) and Price 95 (wt 40%). Who wins?',
        options: ['Vendor A (78 vs 80)', 'Vendor B (80 vs 78)', 'Tie at 75', 'Vendor A (84 vs 72)'],
        correct: 1,
        explanation: 'Vendor A: `54 + 24 = 78`; Vendor B: `42 + 38 = 80`. Vendor B leads on weighted total.',
        points: 2,
      },
      {
        prompt: 'Which concept captures purchase price PLUS shipping, training, maintenance, energy, and disposal costs?',
        options: ['Unit Invoice Price', 'Total Cost of Ownership (TCO)', 'List MSRP', 'Spot Quote'],
        correct: 1,
        explanation: 'TCO exposes hidden lifecycle expenses that make cheap upfront bids costly over 3–5 years.',
        points: 2,
      },
      {
        prompt: 'What segregation-of-duties control blocks phantom-vendor fraud?',
        options: [
          'Allowing the requester to create vendor master records and approve payment',
          'Separating requisitioning, vendor setup, goods receipt, and payment approval across roles',
          'Paying cash on delivery without receipts',
          'Deleting rejected bids immediately',
        ],
        correct: 1,
        explanation: 'Three-way matching and role separation prevent fictitious invoicing.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'A three-way match reconciles Purchase Order, Goods Received Note, and Supplier Invoice before payment.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Three-way matching ensures quantities and prices billed match what was ordered and actually delivered.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Sourcing Cycle & Specification Writing (RFQ vs RFP)',
        week: 1,
        content:
          'Match solicitation document to complexity: use an **RFQ (Request for Quotation)** for standardized commodities where price and delivery date decide the winner, and an **RFP (Request for Proposal)** when methodology, support SLAs, and implementation quality vary across vendors.\n\nWrite performance-based specifications ("Minimum 99.5% uptime, 4-hour replacement SLA") rather than copy-pasting one favored brand’s model number. Declare evaluation criteria and weights BEFORE opening bids so scoring remains defensible and audit-ready.',
        keyTakeaways:
          'RFQ for commodities; RFP for complex solutions. Publish neutral specifications and lock scoring weights before bids arrive.',
        quizPrompt: 'Why is locking vendor evaluation weights BEFORE opening proposals critical?',
        quizRubric: 'Prevents retroactive tailoring of weights to favor a pre-selected supplier and strengthens audit integrity.',
        quizQuestions: [
          {
            prompt: 'Which tender document fits buying 500 reams of standard A4 printing paper?',
            options: ['RFP', 'RFQ', 'Joint Venture MOU', 'Audit Charter'],
            correct: 1,
            explanation: 'Standardized commodities with clear specs are best procured via competitive price RFQ.',
          },
          {
            prompt: 'What risk arises from copying one vendor’s proprietary brochure specs into an RFP?',
            options: ['Too many competing bids', 'Unfair bid restriction that eliminates viable competitors and inflates cost', 'Faster audit sign-off', 'Lower TCO'],
            correct: 1,
            explanation: 'Vendor-tailored specs undermine competition and raise compliance red flags.',
          },
          {
            type: 'true_false',
            prompt: 'Evaluation criteria weights must be finalized before vendor bids are unsealed.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Pre-committed weights guarantee fair, objective comparison.',
          },
        ],
      },
      {
        title: 'Weighted Vendor Scorecards & Pass/Fail Gates',
        week: 2,
        content:
          'Screen proposals in two stages. First apply **Mandatory Pass/Fail Gates** (valid tax clearance, required licenses, conflict-of-interest declaration, insurance). Disqualified bids do not move to commercial scoring.\n\nNext score qualifying bids against weighted criteria such as Technical Capability (35%), Implementation & Support (20%), References/Track Record (15%), and Commercial TCO (30%). Normalize price scores fairly using `Lowest Bid / Vendor Bid × 100` so small price gaps do not distort ratings.',
        keyTakeaways:
          'Run mandatory compliance pass/fail gates first. Normalize pricing objectively and document scorer rationale.',
        quizPrompt: 'Lowest bid = ZMW 80,000; Vendor X = ZMW 100,000. Compute Vendor X’s normalized price score (0–100).',
        quizRubric: '`(80,000 / 100,000) × 100 = 80`.',
        quizQuestions: [
          {
            prompt: 'What should happen to a vendor who lacks a legally mandatory operating license?',
            options: [
              'Give them extra technical points if cheap',
              'Fail them at the mandatory Pass/Fail compliance gate before scoring price',
              'Ignore the license if references sound strong',
              'Average their score across other bidders',
            ],
            correct: 1,
            explanation: 'Low prices cannot override legal or safety non-compliance.',
          },
          {
            prompt: 'If lowest compliant bid is ZMW 50,000 and Bidder B quotes ZMW 62,500, Bidder B’s normalized price score is:',
            options: ['62.5', '75', '80', '125'],
            correct: 2,
            explanation: '`(50,000 / 62,500) × 100 = 80`.',
          },
          {
            type: 'true_false',
            prompt: 'Independent scoring by committee members before consensus discussion reduces anchoring bias.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Blind initial scoring prevents the loudest voice from skewing independent reviews.',
          },
        ],
      },
      {
        title: 'Total Cost of Ownership (TCO) & Negotiation Levers',
        week: 2,
        content:
          'Never compare unit price alone. Build a 3-to-5-year **TCO Sheet** covering purchase price, freight/customs duties, installation, annual licenses/maintenance, consumables, operator training, downtime risk, and decommissioning.\n\nNegotiate beyond headline discounts: target payment terms (`Net 45` instead of `100% upfront`), warranty extensions, fixed FX/price-cap clauses, free onboarding, or volume rebates. Establish your **BATNA** (Best Alternative To a Negotiated Agreement) before entering talks.',
        keyTakeaways:
          'Compare bids over equal multi-year horizons via TCO. Always anchor negotiations with a verified BATNA.',
        quizPrompt: 'Name three lifecycle cost lines often omitted from an equipment quote.',
        quizRubric: 'Freight/duties, spare parts/consumables, annual maintenance/support, installation/training, energy use, and warranty extensions.',
        quizQuestions: [
          {
            prompt: 'Printer A costs ZMW 6,000 (toner ZMW 4,000/yr). Printer B costs ZMW 9,000 (toner ZMW 1,500/yr). Which has lower 3-year TCO?',
            options: ['Printer A (18,000 vs 13,500)', 'Printer B (13,500 vs 18,000)', 'Equal TCO', 'Printer A (10,000 vs 10,500)'],
            correct: 1,
            explanation: 'Printer A 3-yr = `6,000 + 12,000 = 18,000`; Printer B 3-yr = `9,000 + 4,500 = 13,500`.',
          },
          {
            prompt: 'What does BATNA represent during vendor negotiations?',
            options: [
              'Your final budget ceiling',
              'Your strongest credible fallback option if current talks fail',
              'The vendor’s secret profit margin',
              'A tax exemption code',
            ],
            correct: 1,
            explanation: 'Knowing your fallback prevents accepting unfavorable terms under pressure.',
          },
          {
            type: 'true_false',
            prompt: 'Extending payment terms from 100% upfront to milestone-based Net 30 protects buyer working capital and leverage.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Tying payment to verified delivery milestones reduces non-performance risk.',
          },
        ],
      },
      {
        title: 'Contracts, SLAs, 3-Way Match & Ethics Controls',
        week: 3,
        content:
          'Convert the winning proposal into a signed contract with clear deliverables, acceptance criteria, **Service Level Agreements (SLAs)** (response time, uptime %, service credits for breaches), termination clauses, and price-escalation caps.\n\nEnforce **3-way matching** prior to Accounts Payable disbursement: Purchase Order (authorized qty/price) = Goods Received Note (verified physical delivery) = Supplier Invoice (amount billed).\n\nMaintain conflict-of-interest disclosures for every evaluation panelist and archive the full bid trail for external audit.',
        keyTakeaways:
          'Enforce measurable SLA remedies and 3-way matching before payment. Document conflict-of-interest declarations.',
        quizPrompt: 'Describe a practical SLA metric and remedy for an outsourced IT helpdesk.',
        quizRubric: 'P1 critical ticket acknowledgment within 30 minutes and resolution within 4 hours; 5% monthly fee credit if missed > 2 times.',
        quizQuestions: [
          {
            prompt: 'Which three documents must agree in a standard three-way match?',
            options: [
              'Quote, Brochure, Business Card',
              'Purchase Order, Goods Received Note, Supplier Invoice',
              'Email, Receipt, Cash Voucher',
              'RFP, Contract, Press Release',
            ],
            correct: 1,
            explanation: 'Matching PO, GRN, and Invoice prevents paying for undelivered goods or unapproved prices.',
          },
          {
            prompt: 'Why attach service credits to SLA misses?',
            options: [
              'They convert vague promises into enforceable financial accountability',
              'They eliminate the need for support staff',
              'They replace tax filings',
              'They void warranty terms',
            ],
            correct: 0,
            explanation: 'Measurable remedies incentivize consistent vendor performance.',
          },
          {
            type: 'true_false',
            prompt: 'An evaluation panelist with a family stake in a bidding supplier should recuse themselves in writing.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Mandatory recusal protects procurement integrity and legal defensibility.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Machine X costs ZMW 20,000 + ZMW 8,000/yr maintenance. Machine Y costs ZMW 30,000 + ZMW 3,000/yr maintenance. What is 3-year TCO difference?',
        options: ['X is ZMW 5,000 cheaper', 'Y is ZMW 5,000 cheaper', 'Tied at ZMW 39,000', 'Y is ZMW 15,000 more expensive'],
        correct: 1,
        explanation: 'X = `20k + 24k = 44k`; Y = `30k + 9k = 39k`. Y saves ZMW 5,000 over 3 years.',
        points: 2,
      },
      {
        prompt: 'Which solicitation fits hiring a cybersecurity firm where methodology and incident-response capability matter heavily?',
        options: ['RFQ', 'RFP', 'Petty cash voucher', 'Direct phone order'],
        correct: 1,
        explanation: 'RFPs evaluate qualitative approach, team expertise, and SLAs alongside commercial cost.',
        points: 2,
      },
      {
        prompt: 'A vendor delivers 85 units against a PO for 100 units, but invoices for 100 units. What should 3-way matching trigger?',
        options: ['Pay full invoice immediately', 'Hold/short-pay payment and request a credit note or revised invoice for 85 units', 'Delete the GRN', 'Increase the PO to 120 units'],
        correct: 1,
        explanation: 'Never pay for unreceived goods; reconcile invoice quantity to verified GRN.',
        points: 2,
      },
      {
        prompt: 'Weights: Quality 50%, Delivery 20%, Price 30%. Bidder scores Quality 80, Delivery 90, Price 70. Weighted score:',
        options: ['78', '79', '80', '82'],
        correct: 1,
        explanation: '`0.5(80) + 0.2(90) + 0.3(70) = 40 + 18 + 21 = 79`.',
        points: 2,
      },
      {
        prompt: 'Lowest compliant bid = ZMW 40,000. Vendor Z quotes ZMW 50,000. Normalized price score is:',
        options: ['75', '80', '90', '125'],
        correct: 1,
        explanation: '`(40,000 / 50,000) × 100 = 80`.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Allowing the same employee to raise a PO, certify delivery, and approve bank payout creates severe fraud risk.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Segregation of duties prevents fictitious vendor and kickback schemes.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Modifying RFP evaluation weights after reviewing vendor prices is acceptable if it saves money.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Post-bid weight changes invalidate fair competition and fail procurement audits.',
        points: 1,
      },
    ],
  }),

  // MCOO9: MKT-204
  buildCatalogCourse({
    index: 9,
    courseNumber: 'MCOO9',
    trackCode: 'MKT-204',
    title: 'Digital Funnels UTM & ROI Analytics',
    category: 'Business & Operations',
    difficulty: 'intermediate',
    durationWeeks: 3,
    priceZmw: 80,
    assessmentPlan: '4 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Measure acquisition funnels end-to-end with standardized UTM tracking, conversion rate diagnostics, CAC/LTV economics, ROAS, and channel attribution.',
    checkpointTitle: 'MKT-204 Funnel Economics & UTM Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'A campaign spends ZMW 12,000, generating 4,000 clicks, 200 leads, and 20 paying customers (ZMW 1,500 gross profit each). What is CAC?',
        options: ['ZMW 3', 'ZMW 60', 'ZMW 600', 'ZMW 1,500'],
        correct: 2,
        explanation: '`CAC = Total Spend / New Customers = 12,000 / 20 = ZMW 600`.',
        points: 2,
      },
      {
        prompt: 'Which UTM parameter identifies the platform sending traffic (e.g., `facebook`, `linkedin`, `newsletter`)?',
        options: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term'],
        correct: 0,
        explanation: '`utm_source` names the specific origin; `utm_medium` names the channel type (`cpc`, `email`, `social`).',
        points: 2,
      },
      {
        prompt: 'If gross revenue = ZMW 40,000, COGS = ZMW 24,000, and ad spend = ZMW 8,000, what is marketing ROI % on gross profit?',
        options: ['50%', '100%', '200%', '400%'],
        correct: 1,
        explanation: 'Gross profit = `16,000`; `ROI = (16,000 - 8,000) / 8,000 = 100%`.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Consistent lowercase naming across UTM tags prevents analytics tools from splitting `LinkedIn` and `linkedin` into separate channels.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Most analytics platforms treat UTM tags as case-sensitive strings.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Full-Funnel Architecture & Conversion Diagnostics',
        week: 1,
        content:
          'Break customer journeys into measurable stage transitions: **Impressions -> Clicks (CTR) -> Landing Page Leads (CVR) -> Qualified Leads (MQL/SQL) -> Paid Customers -> Repeat/Retention**.\n\nCalculate stage-by-stage drop-off rates to target the highest-leverage bottleneck. Improving a 2% checkout CVR to 3% lifts revenue by 50% without spending an extra kwacha on ads.\n\nTrack micro-conversions (add-to-cart, form starts) separately from primary revenue outcomes so traffic volume never masks low lead quality.',
        keyTakeaways:
          'Isolate each stage transition rate (CTR, CVR, Close Rate). Fix the leakiest high-volume bottleneck before scaling ad spend.',
        quizPrompt: 'A campaign gets 10,000 impressions, 300 clicks, and 6 leads. Compute CTR and landing-page CVR.',
        quizRubric: 'CTR = `300/10,000 = 3.0%`; CVR = `6/300 = 2.0%`.',
        quizQuestions: [
          {
            prompt: 'A campaign gets high CTR (4.5%) but very low landing-page conversion (0.2%). Where should you investigate first?',
            options: [
              'Ad creative colors only',
              'Message mismatch, slow page load, broken form, or weak offer on the landing page',
              'Increasing ad budget 5x immediately',
              'Removing UTM parameters',
            ],
            correct: 1,
            explanation: 'Strong CTR proves the ad attracts clicks; low CVR isolates friction after arrival.',
          },
          {
            prompt: 'Raising conversion rate from 2% to 4% at constant traffic and order value changes revenue by:',
            options: ['+2%', '+50%', '+100% (doubles revenue)', '+200%'],
            correct: 2,
            explanation: 'Doubling the conversion rate doubles customer count and revenue.',
          },
          {
            type: 'true_false',
            prompt: 'A high click-through rate guarantees profitable return on ad spend.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Clicks mean little if visitors bounce or never convert profitably.',
          },
        ],
      },
      {
        title: 'UTM Governance & Clean Link Taxonomy',
        week: 2,
        content:
          'Tag every external campaign link with the three core UTM parameters (`utm_source`, `utm_medium`, `utm_campaign`) plus optional `utm_content` (creative variant) and `utm_term` (paid keyword).\n\nMaintain a shared UTM governance sheet enforcing lowercase hyphenated slugs (`facebook`, `paid-social`, `q2-enrollment-promo`). **Never** attach UTM parameters to internal website links—doing so overwrites the original acquisition source and breaks session attribution!',
        keyTakeaways:
          'Use lowercase, hyphenated UTMs consistently. Never put UTMs on internal navigation links.',
        quizPrompt: 'Spot two taxonomy mistakes in: `?utm_source=FB&utm_medium=email&utm_campaign=Launch 2026`.',
        quizRubric: 'Uppercase `FB` (use `facebook`), spaces in `Launch 2026` (use `launch-2026`), and mismatched medium if posted on social rather than email.',
        quizQuestions: [
          {
            prompt: 'Which parameter differentiates two A/B banner creatives running inside the exact same campaign?',
            options: ['utm_source', 'utm_medium', 'utm_content', 'utm_host'],
            correct: 2,
            explanation: '`utm_content` tracks specific links, buttons, or ad variants.',
          },
          {
            prompt: 'Why must you NEVER put UTM tags on internal homepage-to-pricing links?',
            options: [
              'Browsers block internal UTMs',
              'They start a new session and overwrite the true external acquisition source',
              'They raise Google Ads bid cost',
              'They delete CSS stylesheets',
            ],
            correct: 1,
            explanation: 'Internal UTMs corrupt attribution by replacing original referrer channels.',
          },
          {
            type: 'true_false',
            prompt: '`utm_source=Instagram` and `utm_source=instagram` can split reporting into two separate rows.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Standardizing lowercase eliminates fragmented reporting.',
          },
        ],
      },
      {
        title: 'CAC, LTV, Payback Period & ROAS vs ROI',
        week: 2,
        content:
          'Distinguish **ROAS** (`Attributed Revenue / Ad Spend`) from **Profit ROI** (`(Gross Profit - Total Marketing Cost) / Total Marketing Cost`). High ROAS on thin-margin products can still lose money!\n\nCompute **CAC = Total Sales & Marketing Cost / New Paying Customers**, and **LTV = (Average Order Value × Purchase Frequency × Gross Margin %) / Churn Rate** (or × average lifespan). Healthy sustainable unit economics typically target **LTV:CAC ≥ 3:1** with CAC payback under 12 months.',
        keyTakeaways:
          'Judge channels by gross-margin ROI and LTV:CAC—not vanity revenue ROAS alone.',
        quizPrompt: 'Ad spend = ZMW 5,000, Revenue = ZMW 15,000, Gross Margin = 25%. Compute ROAS and net gross-profit outcome.',
        quizRubric: 'ROAS = 3.0x (`15k/5k`), but Gross Profit = `3,750`, yielding a **ZMW 1,250 loss** after ad spend!',
        quizQuestions: [
          {
            prompt: 'A product has 20% gross margin. What minimum ROAS is needed purely to break even on ad spend?',
            options: ['1.2x', '2.0x', '5.0x', '10.0x'],
            correct: 2,
            explanation: '`1 / 0.20 = 5.0x` ROAS (`ZMW 5` revenue yields `ZMW 1` gross profit to cover `ZMW 1` ad spend).',
          },
          {
            prompt: 'Which metric measures how many months of gross profit are required to recover acquisition spend?',
            options: ['CTR', 'CAC Payback Period', 'Bounce Rate', 'Domain Authority'],
            correct: 1,
            explanation: 'Short payback periods protect cash flow when scaling growth spend.',
          },
          {
            type: 'true_false',
            prompt: 'A 4.0x ROAS campaign is always profitable regardless of product gross margin.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'If gross margin is under 25%, a 4.0x ROAS generates less gross profit than the ad spend.',
          },
        ],
      },
      {
        title: 'Attribution Models & Incrementality Testing',
        week: 3,
        content:
          'Single-touch models distort reality: **Last-Click** over-credits branded search and discounts awareness channels; **First-Click** ignores closing nurture emails. Multi-touch models (**Linear**, **Time-Decay**, **Position-Based**) distribute credit across touches.\n\nEven multi-touch cannot prove causation alone. Run simple **geo-holdout or PSA incrementality tests** (pause ads in matched test regions vs. control regions) to separate incremental conversions from buyers who would have purchased organically anyway.',
        keyTakeaways:
          'Avoid judging upper-funnel channels on Last-Click alone. Use holdout tests to measure true incremental lift.',
        quizPrompt: 'Why does Last-Click attribution routinely exaggerate branded search performance?',
        quizRubric: 'Returning customers who discovered the brand via social or video often type the brand name last before buying.',
        quizQuestions: [
          {
            prompt: 'Which attribution model assigns 100% credit to the final interaction immediately before purchase?',
            options: ['First-Click', 'Last-Click', 'Linear', 'Data-Driven Holdout'],
            correct: 1,
            explanation: 'Last-Click ignores earlier discovery and nurture touchpoints.',
          },
          {
            prompt: 'How do marketers verify whether paid ads create truly NEW sales rather than capturing organic intent?',
            options: [
              'Increase click tracking pixels',
              'Run a controlled holdout / incrementality test comparing exposed vs. unexposed groups',
              'Switch font styles on reports',
              'Count social likes as revenue',
            ],
            correct: 1,
            explanation: 'Control groups establish the organic baseline so lift is measured causally.',
          },
          {
            type: 'true_false',
            prompt: 'Correlation between ad spend peaks and seasonal sales spikes proves the ads caused the spike.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Seasonality (e.g., holidays, paydays) drives both demand and spend simultaneously.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'A store sells items at 40% gross margin. Break-even ROAS on ad spend is:',
        options: ['1.4x', '2.5x', '4.0x', '0.4x'],
        correct: 1,
        explanation: '`1 / 0.40 = 2.5x` ROAS.',
        points: 2,
      },
      {
        prompt: 'Campaign spend = ZMW 20,000 yields 100 new customers. Monthly gross profit per customer = ZMW 100; avg lifetime = 10 months. Compute LTV:CAC.',
        options: ['2:1', '3:1', '5:1', '10:1'],
        correct: 2,
        explanation: '`CAC = 200`, `LTV = 100 × 10 = 1,000`, so `LTV:CAC = 5:1`.',
        points: 2,
      },
      {
        prompt: 'Which UTM parameter stores `email`, `cpc`, or `paid-social`?',
        options: ['utm_source', 'utm_medium', 'utm_campaign', 'utm_id'],
        correct: 1,
        explanation: '`utm_medium` classifies the marketing channel/delivery type.',
        points: 2,
      },
      {
        prompt: 'What happens if marketers add UTM parameters to internal website menu links?',
        options: [
          'Improves SEO ranking',
          'Overwrites the original external acquisition source mid-visit',
          'Prevents duplicate page views',
          'Doubles conversion tracking accuracy',
        ],
        correct: 1,
        explanation: 'Internal UTMs reset session attribution incorrectly.',
        points: 2,
      },
      {
        prompt: '10,000 ad impressions -> 250 clicks -> 25 signups -> 5 paid customers. What is overall click-to-customer conversion rate?',
        options: ['0.05%', '2.0%', '10.0%', '20.0%'],
        correct: 1,
        explanation: '`5 / 250 = 0.02 = 2.0%`.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Last-Click attribution systematically under-credits top-of-funnel discovery campaigns.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Discovery channels introduce buyers early before branded search or email closes them.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'A 3.5x ROAS always signals positive net profit regardless of unit COGS.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Profitability depends on gross margin after COGS, fulfillment, and discounts.',
        points: 1,
      },
    ],
  }),

  // MCOO10: RES-205
  buildCatalogCourse({
    index: 10,
    courseNumber: 'MCOO10',
    trackCode: 'RES-205',
    title: 'SPSS & STATA Data Cleaning Lab',
    category: 'Data & Analytics',
    difficulty: 'intermediate',
    durationWeeks: 4,
    priceZmw: 90,
    assessmentPlan: '5 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Prepare survey and panel datasets reproducibly in SPSS syntax and STATA `.do` files: variable labels, missing-value codes, duplicate audits, recoding, and outlier checks.',
    checkpointTitle: 'RES-205 Reproducible Cleaning Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'A survey codes "Refused to answer" as `99` in an `age` variable. What happens if you run `summarize age` without recoding `99` to missing?',
        options: [
          'STATA ignores 99 automatically',
          'Mean and standard deviation become severely inflated upward',
          'Regression fails to load',
          '99 is converted to zero automatically',
        ],
        correct: 1,
        explanation: 'Numeric sentinel codes must be declared missing (`mvdecode` / SPSS Missing Values) before statistics.',
        points: 2,
      },
      {
        prompt: 'Why should raw survey CSV/DTA files NEVER be overwritten during cleaning?',
        options: [
          'Raw files are read-only by operating system law',
          'Preserving raw data guarantees full auditability and lets you rerun cleaning scripts cleanly from scratch',
          'Cleaning scripts cannot read modified files',
          'SPSS deletes old labels on overwrite',
        ],
        correct: 1,
        explanation: 'Always read from `data/raw/` and save cleaned outputs to `data/clean/` via syntax/`.do` scripts.',
        points: 2,
      },
      {
        prompt: 'Which STATA command checks whether `household_id` uniquely identifies every row?',
        options: ['isid household_id', 'drop household_id', 'collapse household_id', 'encode household_id'],
        correct: 0,
        explanation: '`isid` asserts uniqueness and halts the `.do` file immediately if duplicates exist.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Merging two STATA datasets using `m:m` is generally unsafe and should be avoided in favor of `1:1`, `m:1`, or `1:m`.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Many-to-many merges pair rows unpredictably; specify unique keys explicitly.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Reproducible Folder Layout & Script Hygiene',
        week: 1,
        content:
          'Stop clicking blindly through SPSS/STATA GUI menus. Manual edits cannot be audited or repeated when revised survey waves arrive. Save every step in an annotated SPSS `.sps` syntax file or STATA `.do` file.\n\nOrganize every research project into separate folders: `01_raw/` (immutable originals), `02_scripts/` (numbered cleaning/analysis scripts), `03_clean/` (generated analytic datasets), and `04_outputs/` (tables, logs, figures). Start every script by clearing memory, setting relative paths, and logging execution.',
        keyTakeaways:
          'Never touch `01_raw/` files directly. Script every transformation so peers can reproduce identical tables in one click.',
        quizPrompt: 'Give two reasons a reviewer asks for your `.do` or `.sps` script rather than only the final `.dta`/`.sav` file.',
        quizRubric: 'To verify how missing codes, outliers, recodes, and merges were handled and to reproduce exact published outputs.',
        quizQuestions: [
          {
            prompt: 'Where should cleaned analytic datasets be saved?',
            options: [
              'Overwriting the original file in `01_raw/`',
              'As a new versioned file inside `03_clean/` generated by script',
              'Inside the Downloads folder without naming',
              'Inside emailed screenshots',
            ],
            correct: 1,
            explanation: 'Immutable raw files protect recovery when an assumption or recode changes.',
          },
          {
            prompt: 'What does logging (`log using ...` in STATA) provide?',
            options: [
              'Automatic email delivery',
              'A timestamped record of every command run and printed audit output',
              'Encrypted backups on USB',
              'Higher survey response rates',
            ],
            correct: 1,
            explanation: 'Logs prove exactly what data counts and diagnostics produced each table.',
          },
          {
            type: 'true_false',
            prompt: 'Relying solely on manual spreadsheet/GUI edits satisfies modern research reproducibility standards.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Reproducible research requires scriptable, auditable code pipelines.',
          },
        ],
      },
      {
        title: 'Variable Metadata, String Parsing & Value Labels',
        week: 2,
        content:
          'Give every variable a concise `snake_case` name (`hh_income_zmw`), a human-readable variable label, and attached value labels (`1 = "Urban"`, `2 = "Rural"`). In STATA, convert categorical strings to labeled integers with `encode var, gen(var_num)`—never `destring` text categories!\n\nUse `destring` only for numbers mistakenly imported as text (inspect `force` warnings carefully so legitimate decimals or typos aren’t silently turned to missing). Trim spaces and unify casing (`lower(trim(region))`) before tabulating.',
        keyTakeaways:
          'Use `encode` for categorical text labels and `destring` for numeric strings. Inspect non-numeric exceptions before forcing conversion.',
        quizPrompt: 'Explain the difference between STATA `encode` and `destring`.',
        quizRubric: '`destring` parses numeric digits stored as text (e.g., `"45.2"` -> `45.2`). `encode` assigns integer codes + value labels to category text (e.g., `"North"` -> `1`).',
        quizQuestions: [
          {
            prompt: 'Which STATA command converts `"1200"` and `"850"` stored as strings into real numbers?',
            options: ['encode', 'destring', 'tostring', 'label define'],
            correct: 1,
            explanation: '`destring` converts digit strings to numeric values.',
          },
          {
            prompt: 'Why is running `destring price, replace force` blindly risky?',
            options: [
              'It silently converts values like `"ZMW 500"` or `"1,200"` to missing instead of flagging them for cleaning',
              'It doubles every value',
              'It deletes variable labels',
              'It sorts randomly',
            ],
            correct: 0,
            explanation: 'Clean currency prefixes and commas explicitly before converting.',
          },
          {
            type: 'true_false',
            prompt: 'In SPSS, storing numeric codes with explicit Value Labels supports both statistical routines and readable output tables.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Labeled numeric codes work cleanly in modeling and display human text in tables.',
          },
        ],
      },
      {
        title: 'Missing Value Codes & Skip-Pattern Logic',
        week: 2,
        content:
          'Survey instruments commonly encode non-response as `-99`, `99`, `888`, or `999`. Distinguish **three distinct missing types**: `.a` (Not Applicable due to skip logic, e.g., pregnancy status for male respondents), `.b` (Don’t Know), and `.c` (Refused).\n\nIn STATA run `mvdecode _all, mv(-99=.c \ -88=.b \ -77=.a)`; in SPSS declare Discrete Missing Values per variable. Never replace missing values blindly with `0`—zero represents a valid measured quantity, not absence of measurement!',
        keyTakeaways:
          'Separate Not Applicable, Refused, and Don’t Know using extended missing codes. Never impute missing income as `0`.',
        quizPrompt: 'A respondent answered "No" to "Do you own a business?" so "Annual business profit" is skipped. Should profit be coded `0` or Not Applicable?',
        quizRubric: 'Depends on the estimand: keep distinct as `.a` (Not Applicable) for profit-among-owners analysis; set to `0` only if analyzing total household business income across all households.',
        quizQuestions: [
          {
            prompt: 'In STATA, how do system missing values (`.`) sort relative to real numbers during `if income > 5000`?',
            options: [
              'Smaller than negative infinity',
              'Larger than every positive real number, so `if income > 5000` mistakenly INCLUDES missing rows!',
              'Excluded automatically in every expression',
              'Equal to zero',
            ],
            correct: 1,
            explanation: 'In STATA `.` > all finite numbers; always write `if income > 5000 & !missing(income)`.',
          },
          {
            prompt: 'Coding `-99` ("Refused") as a regular number in regression analysis causes:',
            options: ['Zero impact', 'Severe bias in coefficients and summary statistics', 'Higher R-squared legitimately', 'Automatic listwise deletion'],
            correct: 1,
            explanation: 'Statistical routines treat `-99` literally unless declared missing.',
          },
          {
            type: 'true_false',
            prompt: 'Checking cross-tabulations of skip-pattern parent and child items catches broken field-app routing early.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Cross-tabs verify that respondents who skipped a gate question have no erroneous child entries.',
          },
        ],
      },
      {
        title: 'Duplicates, Merging & Append Diagnostics',
        week: 3,
        content:
          'Audit primary keys before merging waves or rosters: run `duplicates report id` and `isid id` in STATA, or Identify Duplicate Cases in SPSS. Never blindly run `duplicates drop`—first inspect whether duplicates differ in timestamps, completion status, or typos.\n\nUse `merge 1:1`, `merge m:1`, or `merge 1:m` and always tabulate `_merge` (`1` master only, `2` using only, `3` matched). Investigate unmatched records before dropping them.',
        keyTakeaways:
          'Inspect duplicates before dropping. Audit `_merge` counts every time you join tables.',
        quizPrompt: 'After merging `households` (1,000 rows) and `clinic_visits` (`1:m`), `_merge == 2` shows 42 rows. What does that mean?',
        quizRubric: '42 clinic visit records reference a household ID not present in the master households file—possible ID typo or missing baseline record.',
        quizQuestions: [
          {
            prompt: 'In STATA `merge`, what does `_merge == 3` indicate?',
            options: ['Row exists only in master dataset', 'Row exists only in using dataset', 'Row matched successfully in both datasets', 'Row contains missing values'],
            correct: 2,
            explanation: '`_merge` codes: 1 = master only, 2 = using only, 3 = matched.',
          },
          {
            prompt: 'What is the danger of running `duplicates drop id, force` without inspection?',
            options: [
              'It can arbitrarily delete the most complete/recent survey record and keep an empty draft',
              'It encrypts the dataset',
              'It converts integers to strings',
              'It fixes broken formulas automatically',
            ],
            correct: 0,
            explanation: 'Always sort by completeness/timestamp and inspect conflicting values before deduplicating.',
          },
          {
            type: 'true_false',
            prompt: '`append` stacks datasets vertically (adding rows/waves), whereas `merge` joins datasets horizontally (adding columns).',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Ensure matching variable names and compatible types before appending waves.',
          },
        ],
      },
      {
        title: 'Outlier Audits, Reverse Coding & Scale Reliability',
        week: 4,
        content:
          'Screen numeric distributions with histograms, boxplots, and percentile tables (`p1`, `p5`, `p50`, `p95`, `p99`). Distinguish **data entry errors** (age = `240`, likely typo `24` or missing) from **true extreme values** (one large commercial farm in a smallholder sample).\n\nNever delete valid outliers silently; run sensitivity analyses comparing raw, winsorized (e.g., capped at 1st/99th percentile), and log-transformed specifications. Before summing Likert scales, reverse-code negatively worded items and verify internal consistency with **Cronbach’s alpha** (typically `≥ 0.70` acceptable for exploratory scales).',
        keyTakeaways:
          'Document every outlier decision and run sensitivity checks. Reverse-code negative Likert items before computing totals or alpha.',
        quizPrompt: 'On a 1–5 Likert scale, what formula reverse-codes a negatively phrased item?',
        quizRubric: '`6 - x` (maps 1->5, 2->4, 3->3, 4->2, 5->1).',
        quizQuestions: [
          {
            prompt: 'What is "winsorizing" at the 1st and 99th percentiles?',
            options: [
              'Deleting the top and bottom 10% of observations',
              'Capping extreme tails to the exact 1st and 99th percentile values without dropping sample size',
              'Replacing all values with the median',
              'Converting income to binary flags',
            ],
            correct: 1,
            explanation: 'Winsorizing bounds outlier leverage while preserving observation counts.',
          },
          {
            prompt: 'For a 5-point Likert scale (1–5), a negatively worded item scored `2` should reverse-code to:',
            options: ['1', '2', '3', '4'],
            correct: 3,
            explanation: '`(min + max) - x = (1 + 5) - 2 = 4`.',
          },
          {
            type: 'true_false',
            prompt: 'Forgetting to reverse-code negative Likert items can depress or turn Cronbach’s alpha negative.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Opposite item polarity creates negative inter-item correlations.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'In STATA, what does `summarize age if age > 60` accidentally include if `age` has system missing values (`.`)?',
        options: ['Ages below 18', 'All observations where `age` is missing (`.`)', 'Zero rows', 'Duplicate IDs only'],
        correct: 1,
        explanation: 'STATA treats `.` as positive infinity, so guard with `& !missing(age)`.',
        points: 2,
      },
      {
        prompt: 'Which STATA command converts `"Urban"` and `"Rural"` into integer codes with attached text labels?',
        options: ['destring', 'encode', 'mvdecode', 'rename'],
        correct: 1,
        explanation: '`encode` creates a labeled numeric categorical variable.',
        points: 2,
      },
      {
        prompt: 'A dataset has two rows with the same `patient_id`. What is the correct first step?',
        options: [
          'Run `duplicates drop patient_id, force` immediately',
          'Inspect both rows side-by-side to distinguish true duplicate entry from distinct visits or ID typos',
          'Average their birthdates',
          'Delete the entire variable',
        ],
        correct: 1,
        explanation: 'Blind deletion destroys legitimate multi-visit records or better-quality entries.',
        points: 2,
      },
      {
        prompt: 'In a 1–7 Likert questionnaire, item `q4` is worded negatively and scored `2`. Reverse-coded `q4_r` equals:',
        options: ['5', '6', '4', '2'],
        correct: 1,
        explanation: '`(1 + 7) - 2 = 6`.',
        points: 2,
      },
      {
        prompt: 'Which project practice guarantees full reproducibility when peer reviewers audit your paper?',
        options: [
          'Editing numbers directly in Excel with no notes',
          'Keeping immutable raw files and running clean `.do`/`.sps` scripts saving logs and outputs',
          'Replacing missing codes with `0` manually',
          'Deleting outliers without logging criteria',
        ],
        correct: 1,
        explanation: 'Scripted pipelines from immutable raw data are completely auditable.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: '`_merge == 2` in STATA indicates rows found only in the incoming (`using`) dataset.',
        options: ['True', 'False'],
        correct: true,
        explanation: '1 = master only, 2 = using only, 3 = matched in both.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Numeric refusal codes like `999` should be left uncoded when computing descriptive means.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Uncoded sentinel numbers severely distort averages, SDs, and regressions.',
        points: 1,
      },
    ],
  }),
];
