import { buildCatalogCourse } from './catalogBuilder.ts';
import type { ShortCourse } from './shortCourses.ts';

export const CATALOG_PART_3: ShortCourse[] = [
  // MCOO11: DAT-206
  buildCatalogCourse({
    index: 11,
    courseNumber: 'MCOO11',
    trackCode: 'DAT-206',
    title: 'Python for Data & CSV Automation',
    category: 'Data & Analytics',
    difficulty: 'intermediate',
    durationWeeks: 4,
    priceZmw: 95,
    assessmentPlan: '5 quizzes + 1 checkpoint + final (75% 1 attempt)',
    summary:
      'Automate messy CSV pipelines with Python, `pathlib`, `pandas` cleaning and joins, vectorized calculations, exception handling, and reproducible Excel/CSV exports.',
    checkpointTitle: 'DAT-206 Pandas Pipeline Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Why specify `dtype={"account_code": str}` when reading CSVs with `pandas.read_csv()`?',
        options: [
          'It speeds up network requests',
          'It preserves leading zeros in IDs/codes instead of parsing them as integers',
          'It converts strings to floats',
          'It drops blank lines automatically',
        ],
        correct: 1,
        explanation: 'Without explicit string dtype, codes like `"00412"` become integer `412`.',
        points: 2,
      },
      {
        prompt: 'Which `pandas` call aggregates revenue by region cleanly while resetting the index to columns?',
        options: [
          'df.groupby("region", as_index=False)["revenue"].sum()',
          'df.sum("region", "revenue")',
          'df.sort_values("region").count()',
          'df.merge("region")',
        ],
        correct: 0,
        explanation: '`as_index=False` keeps `region` as a flat column ready for export or downstream merges.',
        points: 2,
      },
      {
        prompt: 'What does `pd.merge(..., validate="many_to_one")` protect against?',
        options: [
          'Missing CSV headers',
          'Unexpected duplicate keys in the right lookup table causing silent row explosion',
          'File encoding errors',
          'Zero division',
        ],
        correct: 1,
        explanation: '`validate=` raises an immediate error if join cardinality violates assumptions.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Vectorized `pandas` column operations are typically orders of magnitude faster than row-by-row Python `iterrows()` loops.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Vectorized NumPy/pandas routines run in optimized C loops rather than Python bytecode per row.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Python Environments, Files & Pathlib Automation',
        week: 1,
        content:
          'Isolate project dependencies using virtual environments (`python -m venv .venv`) and pin versions in `requirements.txt`. Stop hardcoding fragile Windows/Mac slashes—use `pathlib.Path` (`Path("data/raw").glob("*.csv")`) so scripts run identically on any machine.\n\nAlways pass explicit `encoding="utf-8"` (or `"utf-8-sig"` for Excel BOM files) when opening CSVs to prevent garbled currency symbols or `UnicodeDecodeError`.',
        keyTakeaways:
          'Use `pathlib.Path` for portable folder loops and always declare `encoding="utf-8"` when reading or writing text files.',
        quizPrompt: 'Why is `Path("reports") / "2026" / "summary.csv"` safer than `"reports\\2026\\summary.csv"`?',
        quizRubric: '`pathlib.Path` automatically handles OS path separators across Windows, Linux, and macOS.',
        quizQuestions: [
          {
            prompt: 'Which standard-library module cleanly discovers every `.csv` file in a folder across operating systems?',
            options: ['math', 'pathlib', 'random', 'urllib'],
            correct: 1,
            explanation: '`Path(folder).glob("*.csv")` is concise and cross-platform.',
          },
          {
            prompt: 'Which encoding safely handles Excel-exported UTF-8 CSV files carrying a leading byte-order mark (BOM)?',
            options: ['ascii', 'utf-8-sig', 'hex', 'binary'],
            correct: 1,
            explanation: '`utf-8-sig` strips the invisible BOM prefix cleanly so the first column header matches properly.',
          },
          {
            type: 'true_false',
            prompt: 'Using a virtual environment isolates package versions per project and avoids breaking unrelated scripts.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Per-project environments guarantee reproducible dependencies.',
          },
        ],
      },
      {
        title: 'Loading, Typing & Auditing DataFrames in Pandas',
        week: 2,
        content:
          'Right after `pd.read_csv(...)`, run a fast structural check: `df.shape`, `df.info()`, `df.isna().sum()`, and `df.duplicated().sum()`. Catch silent type drift early—dates stuck as `object`, amounts polluted by commas, or IDs missing leading zeros.\n\nUse `pd.to_numeric(s, errors="coerce")` and `pd.to_datetime(s, errors="coerce")` intentionally—then immediately inspect rows that coerced to `NaN`/`NaT` so real malformed entries are surfaced and logged rather than silently lost.',
        keyTakeaways:
          'Validate shape, dtypes, nulls, and duplicates immediately after ingestion. Inspect every row coerced to NaN.',
        quizPrompt: 'What should happen immediately after running `pd.to_datetime(df["tx_date"], errors="coerce")`?',
        quizRubric: 'Check count of newly created `NaT` rows compared to original nulls and log/inspect invalid date strings.',
        quizQuestions: [
          {
            prompt: 'What does `errors="coerce"` do inside `pd.to_numeric()`?',
            options: [
              'Crashes immediately on the first bad row',
              'Converts unparseable strings into `NaN` so you can audit and handle them cleanly',
              'Deletes the entire column',
              'Replaces letters with zeros silently',
            ],
            correct: 1,
            explanation: 'Coercing lets you isolate and inspect malformed entries quantitatively.',
          },
          {
            prompt: 'Which attribute returns `(row_count, column_count)` of a DataFrame?',
            options: ['df.size', 'df.shape', 'df.len()', 'df.dims'],
            correct: 1,
            explanation: '`df.shape` returns a `(rows, cols)` tuple.',
          },
          {
            type: 'true_false',
            prompt: 'Using `dtype=str` on postal codes, phone numbers, and ledger codes protects leading zeros.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Numeric inference discards leading zeros permanently during ingestion.',
          },
        ],
      },
      {
        title: 'Cleaning Strings, Deduplication & Conditional Logic',
        week: 2,
        content:
          'Standardize text keys with chained `.str` accessors: `df["city"] = df["city"].str.strip().str.lower()`. Strip currency strings safely using `.str.replace(",", "", regex=False)` before numeric conversion.\n\nUse `df.drop_duplicates(subset=["invoice_id"], keep="last")` only AFTER sorting explicitly by timestamp/status. Express multi-branch logic cleanly via `np.where()` or `np.select()` instead of slow row loops.',
        keyTakeaways:
          'Normalize string keys before grouping or merging. Sort explicitly before `drop_duplicates(keep="last")`.',
        quizPrompt: 'Why sort by `updated_at` before calling `drop_duplicates(subset=["id"], keep="last")`?',
        quizRubric: 'Without deterministic sorting, `keep="last"` may preserve an older row instead of the latest authoritative update.',
        quizQuestions: [
          {
            prompt: 'Which expression removes leading/trailing spaces and converts values to lowercase across a pandas Series?',
            options: ['df["k"].trim().lower()', 'df["k"].str.strip().str.lower()', 'strip(df["k"])', 'df["k"].clean()'],
            correct: 1,
            explanation: 'Pandas exposes vectorized string helpers under the `.str` accessor.',
          },
          {
            prompt: 'Which NumPy helper replaces nested `if/elif/else` row loops cleanly for vectorized tagging?',
            options: ['np.select', 'np.random', 'np.loop', 'np.append'],
            correct: 0,
            explanation: '`np.select(conditions, choices, default=...)` executes multi-condition labeling vectorized.',
          },
          {
            type: 'true_false',
            prompt: 'Calling `drop_duplicates(subset=["invoice_id"])` mutates `df` permanently unless `inplace=True` or reassigned.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Most pandas methods return a new DataFrame by default; assign `df = df.drop_duplicates(...)`.',
          },
        ],
      },
      {
        title: 'Batch Concatenation, Validated Merges & Groupby',
        week: 3,
        content:
          'Combine dozens of monthly exports in three lines: read each CSV into a list, tag `frame["source_file"] = path.name` for lineage, and call `pd.concat(frames, ignore_index=True)`.\n\nAlways specify `how=`, `on=`, `validate=`, and `indicator=True` on `pd.merge()` so unmatched keys surface immediately. Aggregate KPI tables with named aggregations: `df.groupby("dept", as_index=False).agg(total=("amount", "sum"), tx_count=("id", "nunique"))`.',
        keyTakeaways:
          'Stamp `source_file` before concatenating batch exports. Validate join cardinality with `validate=` and `indicator=True`.',
        quizPrompt: 'What does adding `indicator=True` to `pd.merge()` create?',
        quizRubric: 'A `_merge` column marking each row as `left_only`, `right_only`, or `both` for audit checks.',
        quizQuestions: [
          {
            prompt: 'Why attach `frame["source_file"] = path.name` before `pd.concat(frames)`?',
            options: [
              'Pandas requires it to save Excel files',
              'It preserves full lineage to trace anomalous rows back to the exact raw CSV',
              'It compresses memory by 50%',
              'It sorts files alphabetically',
            ],
            correct: 1,
            explanation: 'Lineage makes reconciling batch discrepancies fast and accurate.',
          },
          {
            prompt: 'Which `validate` argument enforces that lookup keys on the right table are unique?',
            options: ['many_to_one', 'many_to_many', 'unsafe', 'allow_dupes'],
            correct: 0,
            explanation: '`many_to_one` asserts uniqueness on the right-hand key.',
          },
          {
            type: 'true_false',
            prompt: '`nunique()` counts distinct non-null identifiers inside a groupby aggregation.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Use `nunique()` instead of `count()` when counting unique customers or orders across multi-line rows.',
          },
        ],
      },
      {
        title: 'Defensive Error Handling, Logging & Scheduled Outputs',
        week: 4,
        content:
          'Wrap file I/O and schema assertions in structured functions with Python’s `logging` module instead of bare `print()` statements. Fail loudly when mandatory columns vanish (`missing = required - set(df.columns); if missing: raise ValueError(...)`).\n\nWrite outputs with `index=False` so unwanted `0, 1, 2...` columns do not pollute Excel sheets. Write to a temporary filename and atomically replace on success so downstream dashboards never read a half-written CSV.',
        keyTakeaways:
          'Validate required columns upfront, log row counts in/out, export with `index=False`, and fail loudly on schema breaks.',
        quizPrompt: 'Why avoid `try: ... except: pass` in automated data pipelines?',
        quizRubric: 'Silent exception swallowing hides failed runs and leaves stakeholders relying on stale or partial numbers.',
        quizQuestions: [
          {
            prompt: 'Why pass `index=False` to `df.to_csv("out.csv", index=False)`?',
            options: [
              'To encrypt the CSV',
              'To omit pandas’ internal row numbers from appearing as an unnamed extra column',
              'To strip column headers',
              'To compress rows',
            ],
            correct: 1,
            explanation: 'Clean exports contain only intentional business columns.',
          },
          {
            prompt: 'What is the safest response if an incoming vendor CSV is missing the mandatory `invoice_amount` column?',
            options: [
              'Silently fill the column with 0 and continue',
              'Raise a clear validation error and log the missing column name so no corrupt report overwrites live outputs',
              'Ignore the exception with `except: pass`',
              'Rename a random column to `invoice_amount`',
            ],
            correct: 1,
            explanation: 'Fail-fast schema guards prevent publishing corrupted downstream KPIs.',
          },
          {
            type: 'true_false',
            prompt: 'Recording input row count, dropped duplicate count, and output row count in logs verifies pipeline integrity.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Reconciliation metrics prove no records disappeared unexpectedly.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Which parameter protects account codes like `"00123"` from losing leading zeros in `pd.read_csv()`?',
        options: ['index=False', 'dtype={"account_code": str}', 'header=None', 'skiprows=1'],
        correct: 1,
        explanation: 'Explicit string dtype keeps leading zeros intact.',
        points: 2,
      },
      {
        prompt: 'A right lookup table accidentally has duplicate `product_id` keys. Which `pd.merge()` option catches this immediately?',
        options: ['how="outer"', 'validate="many_to_one"', 'suffixes=("_a","_b")', 'copy=True'],
        correct: 1,
        explanation: '`many_to_one` raises a `MergeError` when the right-hand key is not unique.',
        points: 2,
      },
      {
        prompt: 'Which code cleanly checks missing values per column across `df`?',
        options: ['df.nulls()', 'df.isna().sum()', 'df.missing.count()', 'isna(df).all'],
        correct: 1,
        explanation: '`df.isna().sum()` returns null counts column by column.',
        points: 2,
      },
      {
        prompt: 'To combine 12 monthly CSVs stacked row-by-row with matching columns, use:',
        options: ['pd.concat(frames, ignore_index=True)', 'pd.merge(frames)', 'df.pivot()', 'df.transpose()'],
        correct: 0,
        explanation: '`pd.concat` appends DataFrames vertically while resetting sequential row indices.',
        points: 2,
      },
      {
        prompt: 'Why should batch automation scripts use Python `logging` + fail-fast schema checks rather than `except: pass`?',
        options: [
          'Silent failures leave stale or broken reports unnoticed by decision-makers',
          'Logging makes floats more accurate',
          'Pandas disables `groupby` without logging',
          'CSV files reject `except` keywords',
        ],
        correct: 0,
        explanation: 'Explicit alerts protect downstream data reliability.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Using `df.to_csv(..., index=False)` prevents writing an unnamed row-index column.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Exporting with `index=False` keeps exports clean for Excel/BI tools.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: '`df.iterrows()` is faster than vectorized pandas expressions for 500,000-row arithmetic.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Vectorized operations outperform Python loops dramatically.',
        points: 1,
      },
    ],
  }),

  // MCOO12: FIN-301
  buildCatalogCourse({
    index: 12,
    courseNumber: 'MCOO12',
    trackCode: 'FIN-301',
    title: '3-Statement Financial Modeling',
    category: 'Economics & Finance',
    difficulty: 'advanced',
    durationWeeks: 4,
    priceZmw: 105,
    assessmentPlan: '5 quizzes + 1 model lab + final (75% 1 attempt)',
    summary:
      'Construct fully integrated Income Statement, Balance Sheet, and Cash Flow models with supporting PP&E, working capital, and debt schedules that balance to zero.',
    checkpointTitle: 'FIN-301 Integrated 3-Statement Model Lab',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Accounts Receivable increases by ZMW 12,000 from last year. What is the Cash Flow from Operations (CFO) impact?',
        options: ['+ZMW 12,000', '-ZMW 12,000', 'ZMW 0', '+ZMW 24,000'],
        correct: 1,
        explanation: 'An increase in an operating asset (receivables) represents revenue booked but not yet collected in cash (`-12,000`).',
        points: 2,
      },
      {
        prompt: 'Which line links the Income Statement directly to Retained Earnings on the Balance Sheet (assuming zero dividends)?',
        options: ['EBITDA', 'Gross Profit', 'Net Income', 'Depreciation'],
        correct: 2,
        explanation: '`Ending Retained Earnings = Beginning Retained Earnings + Net Income - Dividends`.',
        points: 2,
      },
      {
        prompt: 'If a model includes interest expense on average debt balance `(Beg + End)/2`, what modeling feature is introduced?',
        options: ['Circular reference requiring iterative calculation or clean beginning-balance plug', 'Double depreciation', 'Negative tax rate', 'Off-balance-sheet lease error'],
        correct: 0,
        explanation: 'Average debt depends on ending cash/revolver, which depends on interest expense—a circularity.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Ending Cash on the Balance Sheet must always be linked directly to Ending Cash on the Cash Flow Statement—never plugged.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'If the Balance Sheet fails to balance (`Assets - L&E != 0`), an error exists in your linkages or signs.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Historical Normalization & Driver-Based Income Statement',
        week: 1,
        content:
          'Start every 3-statement model with 3–5 historical periods standardized into clean rows. Strip non-recurring one-offs when establishing normalized EBITDA margins.\n\nProject revenue bottom-up from operational drivers (`Units × Average Price` or `Active Customers × ARPU`) rather than arbitrary flat percentages. Link COGS and variable SG&A as `% of Revenue` while modeling fixed overhead with step-up capacity schedules.\n\nLeave Depreciation and Interest Expense blank initially—they link strictly from the PP&E and Debt schedules built in later tabs.',
        keyTakeaways:
          'Model revenue from operational price × volume drivers. Link D&A and Interest from dedicated supporting schedules.',
        quizPrompt: 'Why avoid projecting Interest Expense as a flat percentage of Revenue?',
        quizRubric: 'Interest depends on debt principal balance and interest rate, not sales volume.',
        quizQuestions: [
          {
            prompt: 'Which metric strips out capital structure, taxes, and non-cash depreciation/amortization?',
            options: ['Net Income', 'EBITDA', 'Gross Profit', 'Free Cash Flow to Equity'],
            correct: 1,
            explanation: 'EBITDA = Earnings Before Interest, Taxes, Depreciation, and Amortization.',
          },
          {
            prompt: 'Which expense line should flow from the PP&E roll-forward schedule into the Income Statement?',
            options: ['Accounts Payable', 'Depreciation Expense', 'Share Capital', 'Inventory Purchases'],
            correct: 1,
            explanation: 'PP&E schedule computes period depreciation tied to asset base and CapEx.',
          },
          {
            type: 'true_false',
            prompt: 'Building revenue from Price × Volume drivers enables cleaner sensitivity analysis than flat growth guesses.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Driver models test pricing power vs. volume demand independently.',
          },
        ],
      },
      {
        title: 'Working Capital Schedule (DSO, DIO, DPO)',
        week: 2,
        content:
          'Forecast operating working capital using activity days:\n- **AR = (DSO / 365) × Revenue**\n- **Inventory = (DIO / 365) × COGS**\n- **AP = (DPO / 365) × COGS**\n\nCompute Cash Conversion Cycle: **CCC = DSO + DIO - DPO**. Remember cash-flow sign discipline: **Asset UP = Cash DOWN** (`-(End - Beg)`); **Liability UP = Cash UP** (`+(End - Beg)`). Growing businesses with positive CCC absorb cash as they expand.',
        keyTakeaways:
          'Anchor AR to Revenue and Inventory/AP to COGS. Double-check Cash Flow working-capital signs.',
        quizPrompt: 'Compute CCC when DSO = 45 days, DIO = 30 days, and DPO = 25 days.',
        quizRubric: '`45 + 30 - 25 = 50 days` of working capital financed between cash outflow and collection.',
        quizQuestions: [
          {
            prompt: 'Inventory rises by ZMW 20,000 while Accounts Payable rises by ZMW 8,000. Net CFO impact from these two lines:',
            options: ['+12,000', '-12,000', '-28,000', '+28,000'],
            correct: 1,
            explanation: 'Inventory up = `-20,000`; AP up = `+8,000`; net = `-12,000` cash.',
          },
          {
            prompt: 'Which Income Statement denominator pairs correctly with DPO (Days Payable Outstanding)?',
            options: ['Revenue', 'COGS', 'Interest Expense', 'Dividends'],
            correct: 1,
            explanation: 'Supplier payables arise from inventory/cost purchases captured in COGS.',
          },
          {
            type: 'true_false',
            prompt: 'A negative Cash Conversion Cycle means customers pay cash before the firm must settle supplier invoices.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Negative CCC generates operating float that helps self-fund growth.',
          },
        ],
      },
      {
        title: 'PP&E Roll-Forward & Depreciation Waterfall',
        week: 2,
        content:
          'Build a clean **corkscrew (roll-forward)** for Net PP&E: `Beginning Net PP&E + CapEx - Depreciation - Disposals = Ending Net PP&E`. Tie CapEx explicitly to maintenance (% of revenue or matching depreciation) plus growth projects.\n\nEnsure depreciation never pushes Ending Net PP&E below zero. Separate old-asset depreciation runoff from new CapEx cohorts for higher accuracy in asset-heavy firms.',
        keyTakeaways:
          'Use corkscrew schedules (`Beg + Additions - Reductions = End`) for PP&E, Retained Earnings, and Debt.',
        quizPrompt: 'Beg Net PP&E = 100, CapEx = 25, Depreciation = 15, Disposals = 0. What is Ending Net PP&E?',
        quizRubric: '`100 + 25 - 15 = 110`.',
        quizQuestions: [
          {
            prompt: 'Where does annual CapEx cash outflow appear on the Cash Flow Statement?',
            options: ['Operating Activities', 'Investing Activities', 'Financing Activities', 'Retained Earnings'],
            correct: 1,
            explanation: 'Purchasing long-lived productive assets is a Cash Flow from Investing (CFI) outflow.',
          },
          {
            prompt: 'Depreciation is added back in CFO because:',
            options: [
              'It generates tax-free cash profit out of thin air',
              'It is a non-cash expense previously subtracted to compute Net Income',
              'It reduces Debt principal automatically',
              'It increases Revenue',
            ],
            correct: 1,
            explanation: 'Adding back D&A removes the non-cash deduction while keeping its tax shield effect intact.',
          },
          {
            type: 'true_false',
            prompt: 'A corkscrew schedule links prior-period ending balance directly to current-period beginning balance.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Roll-forwards eliminate gaps and guarantee balance-sheet continuity.',
          },
        ],
      },
      {
        title: 'Debt Schedule, Cash Sweep & Circularity Control',
        week: 3,
        content:
          'Compute **Cash Available for Debt Service** before discretionary repayments so mandatory amortization is met first and excess cash sweeps down revolving credit automatically (`MIN(Beginning Revolver, MAX(0, Cash Before Sweep))`).\n\nHandle interest circularity intentionally: using **Beginning Debt Balance** eliminates circularity completely with a clean, stable model. If using **Average Debt Balance**, add a circuit-breaker toggle (`IF(Switch=1, Avg, Beg)`) so accidental `#DIV/0!` errors never freeze the entire workbook.',
        keyTakeaways:
          'Prefer Beginning Debt interest or install a circuit-breaker switch around Average Debt interest circularities.',
        quizPrompt: 'Explain what happens when a circular Excel model encounters a single `#REF!` or `#DIV/0!` error without a switch.',
        quizRubric: 'The error circulates infinitely through Cash -> Debt -> Interest -> Net Income -> Cash and contaminates the entire workbook even after fixing the original cell.',
        quizQuestions: [
          {
            prompt: 'What cleanly eliminates circular references in a 3-statement debt schedule?',
            options: [
              'Calculating interest expense on Beginning-of-Period debt balance',
              'Hard-coding Net Income',
              'Omitting the Cash Flow Statement',
              'Deleting Retained Earnings',
            ],
            correct: 0,
            explanation: 'Beginning balance is already known prior to current-period cash flow calculations.',
          },
          {
            prompt: 'Where do debt repayments and dividend payouts appear on the Cash Flow Statement?',
            options: ['Operating (CFO)', 'Investing (CFI)', 'Financing (CFF)', 'Gross Margin'],
            correct: 2,
            explanation: 'Capital flows between the firm, lenders, and shareholders sit inside CFF.',
          },
          {
            type: 'true_false',
            prompt: 'Using `MIN(Beg_Debt, MAX(0, Cash_Excess))` ensures optional cash sweeps never turn debt negative.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'You can only repay up to the remaining outstanding principal balance.',
          },
        ],
      },
      {
        title: 'Balance Sheet Checks, Scenarios & Executive Output',
        week: 4,
        content:
          'Install a permanent **Balance Check** row directly beneath the Balance Sheet: `=ROUND(Total_Assets - (Total_Liabilities + Total_Equity), 2)`. Every forecast column must equal **`0.00`**—add a master check banner on the cover tab (`=IF(MAX(ABS(CheckRow))>0.01, "ERROR", "OK")`).\n\nBuild Base, Upside, and Downside cases controlled by a single scenario selector (`CHOOSE`/`INDEX`), and stress-test minimum cash balance, net leverage (`Net Debt / EBITDA`), and interest coverage (`EBIT / Interest`).',
        keyTakeaways:
          'Never hide Balance Sheet imbalances with plugs. Add a top-level Check cell and build switchable Base/Upside/Downside scenarios.',
        quizPrompt: 'Name two common causes if your projected Balance Sheet is off by exactly `2 × ΔAR`.',
        quizRubric: 'A reversed sign on Change in Accounts Receivable inside the Cash Flow Statement (`+ΔAR` instead of `-ΔAR`).',
        quizQuestions: [
          {
            prompt: 'A Balance Sheet is off by exactly `2 × Depreciation`. What is the classic bug?',
            options: [
              'Depreciation was subtracted instead of added back in CFO',
              'Revenue doubled',
              'Tax rate was zero',
              'Dividends were missing',
            ],
            correct: 0,
            explanation: 'A sign flip creates a discrepancy equal to twice the line item value.',
          },
          {
            prompt: 'Which ratio measures how easily operating earnings cover annual debt interest expense?',
            options: ['DSO', 'Interest Coverage (EBIT / Interest)', 'Gross Margin', 'Current Ratio'],
            correct: 1,
            explanation: 'Lenders track EBIT/Interest (or EBITDA/Interest) covenants closely.',
          },
          {
            type: 'true_false',
            prompt: 'Inserting a balance-sheet plug to force `Assets = L + E` conceals modeling bugs and invalidates model integrity.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Every single imbalance has an identifiable linkage or sign root cause.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Compute Cash Conversion Cycle: DSO = 40, DIO = 50, DPO = 30.',
        options: ['20 days', '60 days', '90 days', '120 days'],
        correct: 1,
        explanation: '`40 + 50 - 30 = 60 days`.',
        points: 2,
      },
      {
        prompt: 'If Accounts Payable declines by ZMW 15,000, CFO changes by:',
        options: ['+ZMW 15,000', '-ZMW 15,000', 'ZMW 0', '+ZMW 30,000'],
        correct: 1,
        explanation: 'Paying down supplier liabilities uses cash (`-15,000`).',
        points: 2,
      },
      {
        prompt: 'Beg Net PP&E = 500, CapEx = 120, Depreciation = 80. Ending Net PP&E equals:',
        options: ['460', '540', '620', '700'],
        correct: 1,
        explanation: '`500 + 120 - 80 = 540`.',
        points: 2,
      },
      {
        prompt: 'Your Balance Sheet check shows a mismatch equal to EXACTLY twice the annual change in Inventory. Likely error:',
        options: [
          'Inventory omitted from Balance Sheet',
          'Wrong sign (`+` instead of `-`) on Change in Inventory inside CFO',
          'Wrong tax rate',
          'Wrong share count',
        ],
        correct: 1,
        explanation: 'A flipped cash-flow sign swings the check by `2 × amount`.',
        points: 2,
      },
      {
        prompt: 'Which statement item connects directly to Ending Cash on the Balance Sheet?',
        options: ['EBITDA', 'Ending Cash on the Cash Flow Statement', 'Net Income', 'Working Capital'],
        correct: 1,
        explanation: 'Ending Cash is always linked from the bottom of the Cash Flow Statement.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Using Beginning-of-Period Debt balance to calculate interest expense removes circular reference risk cleanly.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Prior ending debt is predetermined before current-period cash sweep.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Debt principal repayments are deducted inside Operating Income (EBIT).',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Only interest hits the Income Statement; principal repayment sits in CFF.',
        points: 1,
      },
    ],
  }),

  // MCOO13: POL-302
  buildCatalogCourse({
    index: 13,
    courseNumber: 'MCOO13',
    trackCode: 'POL-302',
    title: 'M&E Logframes & Donor Reporting',
    category: 'Policy & M&E',
    difficulty: 'advanced',
    durationWeeks: 4,
    priceZmw: 105,
    assessmentPlan: '5 quizzes + 1 brief + final (75% 1 attempt)',
    summary:
      'Design rigorous Theory of Change models, 4x4 Logical Frameworks, SMART indicators, Means of Verification, baseline/endline designs, and donor-ready quarterly briefs.',
    checkpointTitle: 'POL-302 Logframe & Indicator Brief Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Which level of a logframe describes tangible products delivered directly by project activities (e.g., "400 nurses trained")?',
        options: ['Impact / Goal', 'Outcome / Purpose', 'Output', 'Assumption'],
        correct: 2,
        explanation: 'Outputs are direct deliverables under team control; Outcomes measure behavioral/system change.',
        points: 2,
      },
      {
        prompt: 'In the 4x4 Logframe matrix, which column records the exact survey, registry, or audit log proving target achievement?',
        options: ['Intervention Logic', 'Objectively Verifiable Indicators (OVIs)', 'Means of Verification (MoV)', 'Assumptions'],
        correct: 2,
        explanation: 'MoV specifies exact data source, frequency, and custodian.',
        points: 2,
      },
      {
        prompt: 'What separates an Outcome from an Output?',
        options: [
          'Outputs cost more than Outcomes',
          'Outputs are direct deliveries (workshops held); Outcomes are resulting changes in behavior, access, or performance',
          'Outcomes happen before Activities',
          'There is no difference',
        ],
        correct: 1,
        explanation: 'Training 200 farmers is an Output; 60% adopting drought-tolerant seed next season is an Outcome.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Monitoring tracks ongoing implementation fidelity continuously, whereas Evaluation assesses causal effectiveness and value periodically.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Monitoring answers "Did we deliver as planned?" while Evaluation answers "Did it work and why?"',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Theory of Change & Causal Pathways',
        week: 1,
        content:
          'A **Theory of Change (ToC)** visualizes *how* and *why* desired social or policy change unfolds via **If–Then** causal links: *If* inputs fund clinics and mobile outreach (Activities), *then* timely prenatal visits rise (Outputs), *then* skilled deliveries increase (Outcomes), contributing to lower maternal mortality (Impact).\n\nExplicitly annotate **causal assumptions** on the arrows—conditions outside your control required for one level to trigger the next (e.g., drug supply chains remain stocked).',
        keyTakeaways:
          'Test every arrow in a Theory of Change with an explicit "Why does X lead to Y?" assumption check.',
        quizPrompt: 'State one critical assumption connecting "Clinicians trained in triage" (Output) to "Faster patient wait times" (Outcome).',
        quizRubric: 'Staff retention stays stable, adequate beds/supplies exist, and facility leadership enforces the new triage protocol.',
        quizQuestions: [
          {
            prompt: 'Which element distinguishes a Theory of Change from a simple activity checklist?',
            options: [
              'Color-coded budget rows',
              'Explicit causal pathways and testable assumptions explaining how outputs produce outcomes',
              'Longer appendix tables',
              'Monthly receipt scans',
            ],
            correct: 1,
            explanation: 'ToC articulates the causal mechanism connecting action to systemic change.',
          },
          {
            prompt: 'If an assumption is BOTH critical for success AND impossible to meet, the project is called:',
            options: ['Low risk', 'A killer assumption requiring redesign', 'Completed', 'Self-sustaining'],
            correct: 1,
            explanation: 'Killer assumptions invalidate the pathway unless the intervention itself addresses them.',
          },
          {
            type: 'true_false',
            prompt: 'Programs generally exercise direct operational control over Activities and Outputs, not long-term Impact.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'External macro factors also influence long-term Impact.',
          },
        ],
      },
      {
        title: 'The 4×4 Logical Framework Matrix',
        week: 2,
        content:
          'Translate the ToC into a compact **4×4 Logframe**: rows cover **Impact**, **Outcome**, **Outputs**, and **Activities**; columns cover **Narrative Summary**, **Indicators (OVIs)**, **Means of Verification (MoV)**, and **Assumptions**.\n\nApply **If–And–Then horizontal/vertical logic**: `IF Activity + Assumptions hold -> THEN Output occurs`. `IF Output + Assumptions hold -> THEN Outcome occurs`. Never dump internal deliverables inside the Assumptions column!',
        keyTakeaways:
          'Verify vertical logic bottom-up with IF + AND = THEN. Keep assumptions strictly external to your direct control.',
        quizPrompt: 'Correct the misplaced statement "Staff complete workshop manual on time" sitting in the Assumptions column.',
        quizRubric: 'Internal timeliness is within team control—move it to Activities/Outputs rather than Assumptions.',
        quizQuestions: [
          {
            prompt: 'Which row sits at the top of a standard 4×4 logframe?',
            options: ['Activities', 'Inputs', 'Impact / Goal', 'Receipts'],
            correct: 2,
            explanation: 'Top-to-bottom reads Impact -> Outcome -> Outputs -> Activities.',
          },
          {
            prompt: 'In vertical logframe logic, *Activities + Assumptions* lead directly to:',
            options: ['Inputs', 'Outputs', 'Donor Audit', 'Overhead Fees'],
            correct: 1,
            explanation: 'Completed activities under favorable assumptions generate tangible outputs.',
          },
          {
            type: 'true_false',
            prompt: 'A well-written Assumption describes an external condition needed for success, phrased positively.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'E.g., "District clinics receive uninterrupted grid power" rather than "Power fails."',
          },
        ],
      },
      {
        title: 'SMART Indicators, Disaggregation & PIRS Sheets',
        week: 2,
        content:
          'Every indicator must be **SMART** (Specific, Measurable, Achievable, Relevant, Time-bound) and documented in a **Performance Indicator Reference Sheet (PIRS)** defining exact numerator, denominator, disaggregation (sex, age band, rural/urban), data collection frequency, and baseline/target values.\n\nBe explicit with percentages: reporting `68%` without stating `(n = 340 / 500 sampled households)` hides sample precision and masks denominator shifts.',
        keyTakeaways:
          'Publish exact numerators, denominators, and disaggregation dimensions inside a PIRS sheet so field teams count identically.',
        quizPrompt: 'Upgrade the vague indicator "Improved youth literacy" into a SMART indicator.',
        quizRubric: '"% of enrolled Grade 5 learners (disaggregated by sex and rural/urban) meeting minimum reading fluency benchmark by Dec 2027 (Baseline: 34%, Target: 58%)."',
        quizQuestions: [
          {
            prompt: 'Why report both numerator and denominator alongside a percentage indicator?',
            options: [
              'Percentages are illegal without fractions',
              'It exposes sample size precision and prevents misleading denominator shifts',
              'It shortens PDF page counts',
              'It removes the need for baselines',
            ],
            correct: 1,
            explanation: 'Jumping from 1/2 (50%) to 2/2 (100%) differs radically from 500/1,000 to 1,000/1,000.',
          },
          {
            prompt: 'Which document locks exact formula definitions, collection frequency, and responsible staff per indicator?',
            options: ['Meeting agenda', 'Performance Indicator Reference Sheet (PIRS)', 'Travel voucher', 'Press release'],
            correct: 1,
            explanation: 'PIRS sheets ensure consistent measurement across multiple quarters and districts.',
          },
          {
            type: 'true_false',
            prompt: 'Disaggregating metrics by sex, age, and geography can uncover equity gaps hidden inside overall averages.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Aggregate averages routinely conceal lagging subgroups.',
          },
        ],
      },
      {
        title: 'Data Quality Audits (DQA) & Counterfactuals',
        week: 3,
        content:
          'Verify reported figures before submission using the **5 Data Quality Dimensions**: Validity, Reliability, Precision, Integrity, and Timeliness. Conduct random source-record spot checks reconciling summarized quarterly tables back to signed attendance sheets or facility registers.\n\nAvoid claiming **attribution** ("our program caused 100% of the drop") from simple before-after charts. Without a comparison group (difference-in-differences, RCT, or matched cohort), frame results honestly as **contribution** while documenting external confounders.',
        keyTakeaways:
          'Spot-check raw source records before signing donor reports. Distinguish before-after correlation from causal counterfactual impact.',
        quizPrompt: 'Name two classic data-quality failures caught by reconciling quarterly totals back to signed registers.',
        quizRubric: 'Double-counting repeat beneficiaries across months, arithmetic errors, missing signatures, or fabricated entries.',
        quizQuestions: [
          {
            prompt: 'Why does a simple before-after comparison fail to prove causal program impact?',
            options: [
              'It lacks a counterfactual showing what would have happened without the program',
              'It uses too many decimals',
              'It ignores staff salaries',
              'Donors reject baselines',
            ],
            correct: 0,
            explanation: 'Weather, prices, or parallel programs can shift outcomes independently.',
          },
          {
            prompt: 'Double-counting the same patient who visited a clinic in Jan, Feb, and Mar as "3 unique beneficiaries" violates:',
            options: ['Timeliness', 'Validity / Precision of unique reach definition', 'Font standards', 'Branding guidelines'],
            correct: 1,
            explanation: 'Report "unique beneficiaries" separately from "total visits/contacts."',
          },
          {
            type: 'true_false',
            prompt: 'An M&E report should transparently state methodological limitations and external confounders.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Honest limitations increase donor credibility and guide adaptive management.',
          },
        ],
      },
      {
        title: 'Donor Briefs, Burn Rate & Adaptive Management',
        week: 4,
        content:
          'Pair technical indicator tables with financial performance inside every quarterly brief: compare **Financial Burn Rate (`Actual Spend / Approved Budget`)** against **Physical Progress (`Outputs Achieved / Target`)**. Explain any variance > ±10% immediately with concrete corrective actions.\n\nClose reports with a 1-page **Lessons & Adaptive Actions** table linking observed bottlenecks, root causes, adjustments approved for next quarter, and named owners.',
        keyTakeaways:
          'Always explain variances over ±10% between spend and physical achievement. Turn M&E data into concrete next-quarter course corrections.',
        quizPrompt: 'A program spent 82% of its annual budget by Q2 while delivering only 35% of planned outputs. What immediate governance flag fires?',
        quizRubric: 'Severe negative efficiency/burn-rate variance requiring cost audit, procurement freeze review, and realistic revised workplan.',
        quizQuestions: [
          {
            prompt: 'Which comparison detects inefficient spending fastest in a donor quarterly brief?',
            options: [
              'Slide count vs. word count',
              'Financial Burn Rate % vs. Physical Output Achievement %',
              'Total emails sent vs. meetings held',
              'Logo size vs. margin width',
            ],
            correct: 1,
            explanation: 'High spend paired with low physical delivery exposes bottlenecks or unit-cost overruns early.',
          },
          {
            prompt: 'What belongs in an Adaptive Management section of a donor report?',
            options: [
              'Only positive success photos',
              'Evidence-backed course corrections addressing underperforming indicators or external shocks',
              'Unedited raw GPS dumps',
              'Personal grievances',
            ],
            correct: 1,
            explanation: 'Donors value timely honest adaptation backed by data over hiding shortfalls.',
          },
          {
            type: 'true_false',
            prompt: 'Explaining a 25% output shortfall clearly alongside a recovery plan strengthens donor trust.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Transparent variance management demonstrates mature program governance.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: '"600 rural boreholes constructed" is classified as which logframe level?',
        options: ['Impact', 'Outcome', 'Output', 'Assumption'],
        correct: 2,
        explanation: 'Physical infrastructure delivered directly by project execution is an Output.',
        points: 2,
      },
      {
        prompt: '"% of households within 500m of safe water using it year-round" measures which level?',
        options: ['Input', 'Activity', 'Outcome', 'Overhead'],
        correct: 2,
        explanation: 'Sustained access and behavioral use represent an Outcome.',
        points: 2,
      },
      {
        prompt: 'Which column of a 4×4 logframe records exact data source, instrument, and collection frequency?',
        options: ['Narrative Summary', 'Indicators (OVIs)', 'Means of Verification (MoV)', 'Budget Notes'],
        correct: 2,
        explanation: 'MoV links every indicator to an auditable verification source.',
        points: 2,
      },
      {
        prompt: 'Counting the same returning beneficiary three times across Q1–Q3 inflates "unique individuals reached." Which control catches this?',
        options: ['Data Quality Audit reconciling unique IDs against signed primary registers', 'Increasing font size', 'Removing disaggregation', 'Rounding to nearest hundred'],
        correct: 0,
        explanation: 'DQA spot checks catch deduplication failures and arithmetic errors.',
        points: 2,
      },
      {
        prompt: 'Burn rate is 75% at midpoint while physical outputs stand at 40%. Best donor report response:',
        options: [
          'Conceal budget spend until final year',
          'Flag the ±35 pp variance, diagnose unit-cost or delay causes, and submit a costed corrective action plan',
          'Stop reporting outputs completely',
          'Shift outputs into the Assumptions column',
        ],
        correct: 1,
        explanation: 'Direct variance diagnosis enables joint adaptive management before funds run out.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Before-and-after monitoring charts alone prove causal attribution with zero risk of confounding.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Causal claims require a valid counterfactual comparison group.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Reporting denominators alongside percentages guards against small-sample distortion.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Both `n` and `%` are essential for transparent interpretation.',
        points: 1,
      },
    ],
  }),

  // MCOO14: HLT-303
  buildCatalogCourse({
    index: 14,
    courseNumber: 'MCOO14',
    trackCode: 'HLT-303',
    title: 'Health Claims Tariffs & Denials',
    category: 'Healthcare Operations',
    difficulty: 'advanced',
    durationWeeks: 4,
    priceZmw: 115,
    assessmentPlan: '5 quizzes + 1 audit lab + final (75% 1 attempt)',
    summary:
      'Analyze clinical coding accuracy, payer tariff schedules, pre-authorization controls, claim denial root causes, appeals packets, and clean-claim KPI tracking.',
    checkpointTitle: 'HLT-303 Claims Audit & Denial Lab Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Out of 1,000 claims submitted, 880 pass adjudication on first submission without rework. What is the Clean Claim Rate (CCR)?',
        options: ['12%', '75%', '88%', '96%'],
        correct: 2,
        explanation: '`CCR = 880 / 1,000 = 88%`. Top-performing revenue cycles target `≥ 95%`.',
        points: 2,
      },
      {
        prompt: 'A high-cost surgical claim is denied because prior approval was never obtained before admission. This is a:',
        options: ['Coding typo', 'Front-end Pre-Authorization denial', 'Duplicate charge', 'Timely filing bonus'],
        correct: 1,
        explanation: 'Missing pre-authorization is a preventable front-end registration/benefit-verification failure.',
        points: 2,
      },
      {
        prompt: 'Why apply **contractual adjustment** write-offs separately from bad debt?',
        options: [
          'They hide total hospital revenue',
          'Contractual adjustments reflect agreed payer tariff discounts, whereas bad debt reflects uncollectible patient/owed balances',
          'Tax rules forbid contractual accounts',
          'Bad debt improves Clean Claim Rate',
        ],
        correct: 1,
        explanation: 'Separating tariff variance from collection failure lets managers price and negotiate accurately.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Upcoding a visit severity above documented clinical notes is fraudulent and fails payer audits.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Billed codes must strictly match objective clinical documentation.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Claims Lifecycle & Clean Claim Economics',
        week: 1,
        content:
          'Every medical claim traverses three zones: **Front-End** (eligibility verification, policy caps, pre-authorization), **Mid-Cycle** (clinical documentation, ICD-10 diagnosis + procedure/tariff coding), and **Back-End** (claim scrubbing, submission, remittance posting, denials/appeals).\n\nFixing a claim at registration costs a fraction of appealing a denied remittance 45 days later. Track **Clean Claim Rate (`accepted first pass / submitted`)**, **Initial Denial Rate**, and **Days in Accounts Receivable (DAR)** weekly.',
        keyTakeaways:
          'Most costly denials originate in Front-End eligibility and authorization gaps. Prevent errors upstream via claim scrubbers.',
        quizPrompt: 'If 1,200 claims are submitted and 108 are initially rejected/denied, compute First-Pass Clean Claim Rate.',
        quizRubric: '`(1,200 - 108) / 1,200 = 1,092 / 1,200 = 91.0%`.',
        quizQuestions: [
          {
            prompt: 'Which stage prevents expired-policy and missing-pre-auth denials before care begins?',
            options: ['Back-end collections', 'Front-end eligibility & authorization verification', 'Payroll export', 'Annual audit'],
            correct: 1,
            explanation: 'Verifying active cover and benefit limits upfront avoids uncollectible care delivery.',
          },
          {
            prompt: 'What does a rising Days in AR (DAR) metric signal?',
            options: [
              'Faster insurer payments',
              'Slower cash collection tied to billing backlogs, denials, or payer delays',
              'Lower clinical volume',
              'Higher tariff rates',
            ],
            correct: 1,
            explanation: 'Higher DAR squeezes working capital and increases bad-debt aging risk.',
          },
          {
            type: 'true_false',
            prompt: 'Submitting claims electronically through automated scrubbers cuts simple formatting rejections significantly.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Pre-submission rules catch missing member IDs, invalid dates, and mismatched codes before payer routing.',
          },
        ],
      },
      {
        title: 'Diagnosis/Procedure Coding & Medical Necessity',
        week: 2,
        content:
          'Payers reimburse based on documented **medical necessity**—linking an accurate diagnosis code (`ICD-10` *why* the patient needed care) to every billed procedure/tariff item (*what* was done).\n\nGuard against three compliance traps: **Upcoding** (billing higher complexity than documented), **Unbundling** (billing separate tariff lines for components already included in a bundled package), and **Non-specificity** (using unspecified codes when exact laterality/severity is documented).',
        keyTakeaways:
          'Code strictly what is documented—never unbundle package tariffs or guess severity without clinician confirmation.',
        quizPrompt: 'Define "unbundling" in health claims billing and why automated payer edits flag it.',
        quizRubric: 'Billing individual component fees separately when a single lower comprehensive package tariff covers all steps together.',
        quizQuestions: [
          {
            prompt: 'Billing three separate minor procedure codes instead of one comprehensive surgical package tariff is called:',
            options: ['Bundling discount', 'Unbundling', 'Capitation', 'Co-insurance'],
            correct: 1,
            explanation: 'Unbundling artificially inflates reimbursement beyond agreed package rules.',
          },
          {
            prompt: 'What connects a lab test line item to payer reimbursement eligibility?',
            options: ['Hospital logo', 'A supporting diagnosis code establishing medical necessity', 'Room wall color', 'Patient middle name'],
            correct: 1,
            explanation: 'Without matching clinical justification, payers deny diagnostic orders as non-covered.',
          },
          {
            type: 'true_false',
            prompt: 'If clinical notes lack specificity, coders should issue a neutral query to the clinician rather than assuming the highest-paid code.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Neutral clinician queries preserve legal and coding integrity.',
          },
        ],
      },
      {
        title: 'Tariff Schedules, Fee-for-Service vs Bundled/Capitation',
        week: 2,
        content:
          'Compare three primary payer reimbursement structures: **Fee-for-Service (FFS)** (paid per item/tariff line—rewards volume, demands tight utilization edits), **Case-Based / DRG / Bundled Episode** (single fixed fee per admission/episode—rewards clinical efficiency), and **Capitation** (fixed per-member-per-month payment—shifts utilization risk to the provider).\n\nReconcile every **Electronic Remittance Advice (ERA)** against contracted tariff schedules to spot **underpayments** (payers silently reimbursing below signed tariff rates).',
        keyTakeaways:
          'Audit remittance payouts against contracted tariff tables to recover silent payer underpayments.',
        quizPrompt: 'Under a fixed DRG/case-rate bundle of ZMW 18,000, a hospital spends ZMW 14,500 vs. ZMW 21,000. Who bears the variance?',
        quizRubric: 'The hospital keeps the ZMW 3,500 surplus when efficient, and absorbs the ZMW 3,000 loss on cost overruns.',
        quizQuestions: [
          {
            prompt: 'Under which payment model does a provider receive a fixed monthly sum per enrolled member regardless of visits?',
            options: ['Fee-for-Service', 'Capitation', 'Direct retail cash', 'Cost-plus invoicing'],
            correct: 1,
            explanation: 'Capitation transfers utilization risk to the provider, incentivizing preventive care.',
          },
          {
            prompt: 'Contracted tariff is ZMW 850, billed charge is ZMW 1,100, insurer pays ZMW 700 (zero co-pay). What is the ZMW 150 gap?',
            options: ['Standard contractual adjustment', 'Underpayment variance requiring payer recovery/reconciliation', 'Patient bad debt', 'Profit tax'],
            correct: 1,
            explanation: 'Contractual adjustment is `1,100 - 850 = 250`; paying `700` vs `850` contracted is a `150` underpayment.',
          },
          {
            type: 'true_false',
            prompt: 'Contractual adjustments should be written off to Bad Debt expense.',
            options: ['True', 'False'],
            correct: false,
            explanation: 'Contractual tariff discounts reduce gross-to-net revenue separately from uncollectible bad debt.',
          },
        ],
      },
      {
        title: 'Denial Taxonomy & Root-Cause Pareto Analysis',
        week: 3,
        content:
          'Classify every denial consistently into standardized buckets: **Hard Denials** (non-recoverable loss, e.g., missed timely filing limit or non-covered service) vs. **Soft Denials** (recoverable via correction/appeal, e.g., missing clinical attachment or typo).\n\nRun a **Pareto (80/20) analysis** by **dollar value AND count** grouped by payer and reason code. Often 3 root causes drive 70% of denied kwacha—fixing one pre-auth rule beats chasing individual appeal letters forever.',
        keyTakeaways:
          'Distinguish recoverable Soft Denials from permanent Hard Denials. Prioritize fixes by Pareto dollar impact.',
        quizPrompt: 'Which is more urgent to prevent: 100 missing-attachment soft denials ($10 each) or 10 missed-timely-filing hard denials ($5,000 each)?',
        quizRubric: 'The 10 hard denials ($50,000 permanent non-recoverable loss) vastly outweigh $1,000 in recoverable rework.',
        quizQuestions: [
          {
            prompt: 'A claim rejected solely because it exceeded the insurer’s 90-day submission window is typically a:',
            options: ['Soft denial', 'Hard denial (often permanently unrecoverable)', 'Bonus credit', 'Pre-authorization approval'],
            correct: 1,
            explanation: 'Missed timely-filing deadlines rarely overturn unless proof of timely initial submission exists.',
          },
          {
            prompt: 'Why rank denial categories by both dollar value AND claim volume?',
            options: [
              'High-count low-dollar errors mask massive surgical/inpatient dollar losses',
              'Volume is never important',
              'Insurers require Pareto pies',
              'Software blocks single-metric sorts',
            ],
            correct: 0,
            explanation: 'Prioritizing by total financial exposure directs audit effort to highest ROI.',
          },
          {
            type: 'true_false',
            prompt: 'Eliminating root causes upstream yields far better ROI than expanding back-end appeals headcount indefinitely.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Preventing denials saves rework labor and accelerates cash flow.',
          },
        ],
      },
      {
        title: 'Appeals Packets, Timely Filing & Governance Dashboards',
        week: 4,
        content:
          'Build concise, evidence-anchored **Appeal Packets**: (1) Claim/remittance identifiers + denial code, (2) Policy clause or contracted tariff excerpt, (3) Highlighted clinical record proving medical necessity or proof of pre-auth, (4) Specific reimbursement amount requested and submission deadline.\n\nTrack **Appeal Overturn Rate %**, **Timely Filing Aging (<30, 31–60, 61–90 days)**, and **Net Collection Rate (`cash collected / allowed amount`)** monthly with clinical and finance leadership.',
        keyTakeaways:
          'Reference exact contract/policy clauses inside appeals. Escalate aging unbilled claims before timely filing windows close.',
        quizPrompt: 'List three mandatory items inside a persuasive medical-necessity denial appeal letter.',
        quizRubric: 'Claim ID/denial code, exact policy/tariff clause reference, highlighted objective clinical excerpt supporting necessity, and proof of timely filing.',
        quizQuestions: [
          {
            prompt: 'What metric measures total payments actually collected relative to contracted ALLOWED amounts?',
            options: ['Gross Charge Ratio', 'Net Collection Rate (NCR)', 'Bed Occupancy %', 'Staff Turnover'],
            correct: 1,
            explanation: 'NCR isolates true collection effectiveness after removing contracted discounts.',
          },
          {
            prompt: 'Why track unsubmitted claims approaching 60 days old separately?',
            options: [
              'To maximize permanent write-offs',
              'To prevent crossing insurer timely-filing cutoffs that turn collectible work into Hard Denials',
              'To skip coding checks',
              'To increase AR days',
            ],
            correct: 1,
            explanation: 'Early escalation protects revenue before statutory or contract filing limits expire.',
          },
          {
            type: 'true_false',
            prompt: 'Generic copy-pasted appeal letters without highlighted clinical evidence rarely overturn payer denials.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Medical reviewers require objective, case-specific clinical documentation.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Gross billed = ZMW 2,000; contracted tariff = ZMW 1,500; payer remits ZMW 1,250 (no patient share). Identify adjustments.',
        options: [
          'ZMW 500 contractual adjustment; ZMW 250 payer underpayment',
          'ZMW 750 bad debt',
          'ZMW 250 contractual adjustment; ZMW 500 profit',
          'Zero variance',
        ],
        correct: 0,
        explanation: 'Contractual = `2,000 - 1,500 = 500`; Underpayment vs contracted tariff = `1,500 - 1,250 = 250`.',
        points: 2,
      },
      {
        prompt: 'Out of 500 claims submitted, 460 paid cleanly on first pass. Clean Claim Rate is:',
        options: ['82%', '88%', '92%', '95%'],
        correct: 2,
        explanation: '`460 / 500 = 92%`.',
        points: 2,
      },
      {
        prompt: 'Billing component tariff codes separately instead of one bundled package code is called:',
        options: ['Capitation', 'Unbundling', 'Net collection', 'Prior auth'],
        correct: 1,
        explanation: 'Unbundling improperly splits bundled procedures for higher charges.',
        points: 2,
      },
      {
        prompt: 'Which denial type is usually permanently unrecoverable?',
        options: ['Missing lab attachment', 'Missed timely-filing deadline without proof of prior transmission', 'Transposed member middle initial', 'Pending secondary attachment'],
        correct: 1,
        explanation: 'Expired filing limits constitute hard denials under payer contracts.',
        points: 2,
      },
      {
        prompt: 'Which reimbursement model places utilization risk primarily on the provider via a fixed monthly per-enrollee fee?',
        options: ['Fee-for-Service', 'Capitation', 'Out-of-pocket cash', 'Charge-master billing'],
        correct: 1,
        explanation: 'Capitation pays PMPM regardless of visit volume.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Querying clinicians neutrally when notes are unclear preserves coding compliance and audit defense.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Never guess unstated diagnoses or upcode severity.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Payer contractual tariff discounts belong inside Bad Debt expense.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'They are contractual revenue adjustments distinct from uncollectible debt.',
        points: 1,
      },
    ],
  }),

  // MCOO15: AGR-304
  buildCatalogCourse({
    index: 15,
    courseNumber: 'MCOO15',
    trackCode: 'AGR-304',
    title: 'Agribusiness Unit Economics & Margins',
    category: 'Agribusiness',
    difficulty: 'advanced',
    durationWeeks: 4,
    priceZmw: 120,
    assessmentPlan: '5 quizzes + 1 costing sheet + final (75% 1 attempt)',
    summary:
      'Analyze farm and agro-processing profitability with cost-of-production sheets, yield break-even modeling, shrink/post-harvest loss adjustments, and working-capital cycles.',
    checkpointTitle: 'AGR-304 Crop Costing & Break-Even Checkpoint',
    checkpointKind: 'checkpoint',
    checkpointQuestions: [
      {
        prompt: 'Variable cost = ZMW 12,000/ha, Fixed cost = ZMW 6,000/ha, Selling price = ZMW 4.50/kg. What yield (kg/ha) breaks even on total cost?',
        options: ['2,667 kg/ha', '3,000 kg/ha', '4,000 kg/ha', '4,500 kg/ha'],
        correct: 2,
        explanation: 'Total cost = `18,000`; `18,000 / 4.50 = 4,000 kg/ha`.',
        points: 2,
      },
      {
        prompt: 'A farmer harvests 10,000 kg of tomatoes but loses 15% to transit spoilage before market sale. What is the true unit cost if total cost is ZMW 34,000?',
        options: ['ZMW 3.40/kg', 'ZMW 4.00/kg', 'ZMW 2.89/kg', 'ZMW 5.10/kg'],
        correct: 1,
        explanation: 'Marketable volume = `8,500 kg`; `34,000 / 8,500 = ZMW 4.00/kg` (vs ZMW 3.40 before shrink!).',
        points: 2,
      },
      {
        prompt: 'Why separate Gross Margin (`Revenue - Direct Variable Costs`) from Net Margin across crop enterprises?',
        options: [
          'Fixed overheads never exist on farms',
          'Gross Margin shows which crops contribute most per hectare to cover shared land/equipment overhead',
          'Net Margin hides seed costs',
          'Buyers demand Gross Margin on receipts',
        ],
        correct: 1,
        explanation: 'Comparing enterprise gross margins per hectare/labor-day guides optimal crop mix.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Ignoring unpaid family labor overstates true economic profitability of smallholder enterprises.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Impute opportunity cost of family labor to compare enterprises accurately.',
        points: 1,
      },
    ],
    modules: [
      {
        title: 'Enterprise Costing: Variable vs Fixed & Overhead',
        week: 1,
        content:
          'Separate **Direct Variable Costs** (seed, fertilizer, crop protection, casual harvest labor, packing bags, transport per ton—scale with area/yield) from **Fixed Costs** (land lease, permanent salaries, depreciation on tractors/irrigation, insurance—occur even at zero yield).\n\nAlways impute fair market cost for **saved seed, manure, and unpaid family labor** so enterprise profitability is comparable across commercial and smallholder systems.',
        keyTakeaways:
          'Separate variable inputs from fixed overhead. Include imputed family labor and own-input costs to see true economic profit.',
        quizPrompt: 'Classify: Basal fertilizer, tractor annual depreciation, casual picking wages per crate, farm manager salary.',
        quizRubric: 'Variable, Fixed, Variable, Fixed.',
        quizQuestions: [
          {
            prompt: 'Which item is a direct variable cost scaled by output quantity?',
            options: ['Annual tractor insurance', 'Harvest crates / packaging sacks per ton', 'Permanent watchman salary', 'Land title lease fee'],
            correct: 1,
            explanation: 'Packaging rises proportionally with harvested units sold.',
          },
          {
            prompt: 'Omitting tractor depreciation from crop budgets causes:',
            options: ['Understated profit', 'Overstated net margin and inability to fund equipment replacement', 'Higher yields', 'Lower tax bills'],
            correct: 1,
            explanation: 'Depreciation represents real capital consumption over the machine’s working life.',
          },
          {
            type: 'true_false',
            prompt: 'Gross Margin per hectare equals Total Revenue per hectare minus Direct Variable Costs per hectare.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Gross Margin measures contribution toward fixed farm overheads and profit.',
          },
        ],
      },
      {
        title: 'Post-Harvest Shrink, Grading & Effective Unit Cost',
        week: 2,
        content:
          'Agricultural revenue is earned on **sellable weight delivered**, never gross field weight harvested. Calculate **Effective Yield = Field Harvest × (1 - Moisture/Shrink Loss %)**.\n\nSplit grades carefully: if 70% grades A (ZMW 12/kg), 20% grades B (ZMW 7/kg), and 10% is cull waste (ZMW 0/kg), blended realized price is `(0.7×12) + (0.2×7) + (0.1×0) = ZMW 9.80/kg`—far below the Grade A headline price!',
        keyTakeaways:
          'Always divide total cost by *net marketable kilograms* and price against *grade-blended realized prices*.',
        quizPrompt: 'Field harvest = 5,000 kg; moisture/spoilage shrink = 12%; total cost = ZMW 22,000. Compute cost per marketable kg.',
        quizRubric: 'Marketable = `4,400 kg`; Effective unit cost = `22,000 / 4,400 = ZMW 5.00/kg`.',
        quizQuestions: [
          {
            prompt: 'Harvest grades: 60% Grade A (ZMW 10/kg), 30% Grade B (ZMW 5/kg), 10% waste (ZMW 0). Blended price per harvested kg:',
            options: ['ZMW 5.00', 'ZMW 7.50', 'ZMW 8.50', 'ZMW 10.00'],
            correct: 1,
            explanation: '`0.6(10) + 0.3(5) + 0.1(0) = 6.0 + 1.5 = ZMW 7.50/kg`.',
          },
          {
            prompt: 'Which operational investment typically reduces post-harvest shrink margins fastest in perishables?',
            options: ['Ignoring sorting', 'Cold-chain storage, rigid crates, and faster dispatch scheduling', 'Over-packing sacks', 'Delaying harvest past maturity'],
            correct: 1,
            explanation: 'Cutting spoilage immediately increases marketable volume without growing extra hectares.',
          },
          {
            type: 'true_false',
            prompt: 'Dividing production cost by gross field weight instead of sold weight understates true break-even selling price.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Unsold waste generates zero revenue yet carries full growing and harvest cost.',
          },
        ],
      },
      {
        title: 'Yield × Price Sensitivity Matrix & Break-Even Tools',
        week: 2,
        content:
          'Single-point budgets hide agricultural volatility. Build a **2D Sensitivity Grid** crossing **Yield (-30%, -15%, Base, +15%)** against **Market Price (-25%, -10%, Base, +10%, +25%)** to show net margin per hectare across 20 states.\n\nCompute BOTH break-evens: **Break-Even Price = Total Cost / Expected Marketable Yield** and **Break-Even Yield = Total Cost / Expected Selling Price**. Highlight cells that breach debt-service covenants or cash reserve limits.',
        keyTakeaways:
          'Stress-test Yield × Price simultaneously—weather shocks often correlate with regional price moves.',
        quizPrompt: 'Total cost = ZMW 15,000/ha; expected yield = 3,000 kg/ha. What is Break-Even Price?',
        quizRubric: '`15,000 / 3,000 = ZMW 5.00/kg`.',
        quizQuestions: [
          {
            prompt: 'If Break-Even Price is ZMW 6.20/kg and current harvest spot price is ZMW 5.80/kg, the farm:',
            options: [
              'Earns ZMW 0.40/kg net profit',
              'Loses ZMW 0.40/kg on total cost (still check whether price covers variable cost in short run)',
              'Breaks even exactly',
              'Should plant double area immediately',
            ],
            correct: 1,
            explanation: 'Below total break-even incurs economic loss; compare vs. variable-cost floor for short-run shut-down decisions.',
          },
          {
            prompt: 'In the short run, continuing to harvest an already-grown crop makes sense as long as selling price exceeds:',
            options: ['Historical land purchase cost', 'Incremental harvest + transport + selling variable costs', 'Office depreciation', 'CEO bonus'],
            correct: 1,
            explanation: 'Sunk planting costs cannot be recovered; harvest if marginal revenue > marginal harvest/delivery cost.',
          },
          {
            type: 'true_false',
            prompt: 'Two-way Yield × Price grids reveal combined downside risk better than optimistic base-case forecasts.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Sensitivity matrices expose exact stress points before signing input loans.',
          },
        ],
      },
      {
        title: 'Seasonal Cash Flow & Input-Financing Cycles',
        week: 3,
        content:
          'Annual crop profitability means nothing if cash runs out 6 weeks before harvest! Map monthly **Cash Outflows** (land prep, seed, top-dressing, weeding, harvest labor) against **Cash Inflows** (harvest sales or staggered storage releases).\n\nSize peak **Working Capital Deficit** accurately—plus interest cost on seasonal input credit—and evaluate **Store-vs-Sell** trade-offs: holding grain pays only if expected post-harvest price appreciation exceeds `Storage Fees + Interest Cost + Shrink Loss %`.',
        keyTakeaways:
          'Size working capital by *peak cumulative cash deficit*. Store grain only when price gain exceeds storage + finance + shrink cost.',
        quizPrompt: 'If storage + financing + shrink cost totals 14% over 4 months, when does holding maize pay off?',
        quizRubric: 'Only when the expected price after 4 months is more than 14% above the immediate harvest price.',
        quizQuestions: [
          {
            prompt: 'A profitable annual crop farm can still default mid-season because:',
            options: [
              'Cash outflows occur months before harvest inflows, creating a peak working-capital gap',
              'Revenue exceeds costs',
              'Yield is too high',
              'Fertilizer expires slowly',
            ],
            correct: 0,
            explanation: 'Timing mismatch demands aligned seasonal liquidity or phased crop diversification.',
          },
          {
            prompt: 'Which three costs govern the "Sell at Harvest vs. Store" financial decision?',
            options: [
              'Advertising, web design, branding',
              'Storage fee, financing/interest cost of tied-up cash, and storage shrink/pest loss',
              'Seed brand, tractor paint, land title',
              'Export license only',
            ],
            correct: 1,
            explanation: 'Carrying cost sets the minimum price jump required for storage to beat immediate cash sale.',
          },
          {
            type: 'true_false',
            prompt: 'Staggering planting dates or adding shorter-cycle crops helps smooth seasonal cash-flow troughs.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Cash-flow smoothing lowers peak debt borrowing and interest burden.',
          },
        ],
      },
      {
        title: 'Channel Margins, Value-Addition & Offtake Terms',
        week: 4,
        content:
          'Compare net **Farm-Gate Realization** across marketing channels after subtracting packaging, loading, haulage, market levies, brokerage commissions, and delayed payment financing.\n\nEvaluate processing/value-addition using **Incremental Margin**: `(Processed Product Revenue - Raw Material Opportunity Cost - Processing/Packaging Cost)`. Verify offtake contracts for grade tolerances, moisture deductions, payment timeline (`Net 7` vs `Net 60`), and force majeure clauses.',
        keyTakeaways:
          'Compare channels on *net cash received at farm-gate* after logistics and levies—not gross urban headline prices.',
        quizPrompt: 'City market pays ZMW 8/kg (haulage + levies = ZMW 2.20/kg); local buyer pays ZMW 6.10/kg farm-gate. Which wins?',
        quizRubric: 'City net = `5.80/kg`; local buyer = `6.10/kg` farm-gate (better by ZMW 0.30/kg plus less transit risk!).',
        quizQuestions: [
          {
            prompt: 'Urban wholesale pays ZMW 12/kg but haulage, crates, levies, and shrink cost ZMW 4.50/kg. Local aggregator pays ZMW 8.00/kg cash at gate. Which yields higher net margin?',
            options: ['Urban wholesale (7.50/kg)', 'Local aggregator (8.00/kg)', 'Equal', 'Neither'],
            correct: 1,
            explanation: 'Net realization: `12 - 4.50 = 7.50` vs `8.00` cash at farm gate.',
          },
          {
            prompt: 'In value-addition analysis (e.g., milling maize to flour), raw grain must be valued at:',
            options: ['Zero because you grew it', 'Its market opportunity cost (what you could sell raw grain for)', 'Seed invoice price only', 'Half of retail flour price'],
            correct: 1,
            explanation: 'Valuing own feedstock at market price tests whether milling genuinely adds incremental profit.',
          },
          {
            type: 'true_false',
            prompt: 'A 60-day payment delay from a retail buyer carries a real financing cost that reduces effective net price.',
            options: ['True', 'False'],
            correct: true,
            explanation: 'Time value of money and working-capital interest erode nominal contract prices.',
          },
        ],
      },
    ],
    finalExamQuestions: [
      {
        prompt: 'Total cost = ZMW 24,000/ha; field harvest = 5,000 kg; transit shrink = 20%. Effective cost per marketable kg:',
        options: ['ZMW 4.80/kg', 'ZMW 5.76/kg', 'ZMW 6.00/kg', 'ZMW 3.84/kg'],
        correct: 2,
        explanation: 'Marketable = `5,000 × 0.80 = 4,000 kg`; `24,000 / 4,000 = ZMW 6.00/kg`.',
        points: 2,
      },
      {
        prompt: 'Variable cost = ZMW 10,000/ha, Fixed cost = ZMW 8,000/ha, Price = ZMW 6.00/kg. Break-even marketable yield:',
        options: ['1,667 kg/ha', '2,000 kg/ha', '3,000 kg/ha', '4,500 kg/ha'],
        correct: 2,
        explanation: '`18,000 / 6.00 = 3,000 kg/ha`.',
        points: 2,
      },
      {
        prompt: 'Grade mix: 50% Grade A (ZMW 14/kg), 40% Grade B (ZMW 8/kg), 10% waste (ZMW 0). Blended price per harvested kg:',
        options: ['ZMW 10.20', 'ZMW 11.00', 'ZMW 9.40', 'ZMW 12.60'],
        correct: 0,
        explanation: '`0.5(14) + 0.4(8) + 0.1(0) = 7.0 + 3.2 = ZMW 10.20/kg`.',
        points: 2,
      },
      {
        prompt: 'Storing grain for 3 months costs 4% storage + 5% financing interest + 3% shrink. Minimum price jump needed to justify holding:',
        options: ['4%', '9%', '12%', '18%'],
        correct: 2,
        explanation: 'Combined carrying cost ≈ `4% + 5% + 3% = 12%`.',
        points: 2,
      },
      {
        prompt: 'When evaluating a maize-milling unit using home-grown grain, what feedstock cost should enter the milling P&L?',
        options: ['ZMW 0', 'Market opportunity cost of raw grain', 'Original seed bill only', 'Retail flour price'],
        correct: 1,
        explanation: 'Otherwise profitable farming hides an unprofitable milling operation.',
        points: 2,
      },
      {
        type: 'true_false',
        prompt: 'Comparing urban headline prices without deducting freight, levies, and shrink overstates city-channel profitability.',
        options: ['True', 'False'],
        correct: true,
        explanation: 'Always rank channels on farm-gate net realization.',
        points: 1,
      },
      {
        type: 'true_false',
        prompt: 'Break-even yield ignores fixed costs like depreciation and land rent.',
        options: ['True', 'False'],
        correct: false,
        explanation: 'Full break-even covers both fixed and variable costs.',
        points: 1,
      },
    ],
  }),
];
